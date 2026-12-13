import crypto from 'crypto';
import {
  generateAuthTokens,
  verifyRefreshToken,
  hashPassword,
  hashPasswordSync,
  verifyPassword,
  hasPermission,
  REFRESH_TOKEN_TTL_SECONDS,
  SYSTEM_ROLES,
  SYSTEM_PERMISSIONS,
} from '@chikitsaalye/auth';
import { env } from '@chikitsaalye/config';
import type { UserStatus, AuthTokens, LoginResult, AuthContext, HospitalSummary } from '@chikitsaalye/types';
import { prisma, Prisma, currentHospitalId, getDefaultHospitalId } from '@chikitsaalye/database';
import {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
} from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';

export interface StoredUser {
  id: string;
  organizationId: string;
  username: string;
  email: string;
  fullName: string;
  passwordHash: string;
  status: UserStatus;
  department?: string | null;
  phone?: string | null;
  designation?: string | null;
  avatarUrl?: string | null;
  patientId?: string | null;
  personId?: string | null;
  /** Hospitals this account is a member of (staff). */
  hospitalIds: string[];
  /** The membership marked default (or the only one). */
  defaultHospitalId?: string | null;
  /** The hospital of the account's own patient registration (patient app accounts). */
  patientHospitalId?: string | null;
  failedLoginAttempts: number;
  lockoutUntil?: Date | null;
  mfaEnabled: boolean;
  mfaSecret?: string | null;
  lastLoginAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  roles: string[]; // Role codes
}

export interface StoredRole {
  id: string;
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: string[];
  createdAt: Date;
  updatedAt: Date;
}

/** Everything the request pipeline needs to know about the caller, loaded fresh from the database. */
export interface ResolvedSession {
  user: StoredUser;
  permissions: string[];
  sessionId: string;
  /** The hospital the session works in (chosen at sign-in, switchable). */
  hospitalId: string;
}

type RequestContext = { ipAddress?: string; userAgent?: string; requestId?: string; hospitalId?: string };
type ActorContext = RequestContext & { actorId: string; actor?: AuthContext };

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

/**
 * Used to keep login timing identical whether or not the username exists (prevents user
 * enumeration), and as an unusable password for test fixtures. Nobody knows the input.
 */
const DUMMY_PASSWORD_HASH = hashPasswordSync(crypto.randomBytes(32).toString('hex'));

const userInclude = {
  userRoles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
  hospitals: { select: { hospitalId: true, isDefault: true } },
  patient: { select: { hospitalId: true } },
} satisfies Prisma.UserInclude;

type UserWithRoles = Prisma.UserGetPayload<{ include: typeof userInclude }>;

function toStoredUser(u: UserWithRoles): StoredUser {
  return {
    id: u.id,
    organizationId: u.organizationId,
    username: u.username,
    email: u.email,
    fullName: u.fullName,
    passwordHash: u.passwordHash,
    status: u.status as UserStatus,
    department: u.department,
    phone: u.phone,
    designation: u.designation,
    avatarUrl: u.avatarUrl,
    patientId: u.patientId,
    personId: u.personId,
    hospitalIds: u.hospitals.map((h) => h.hospitalId),
    defaultHospitalId: (u.hospitals.find((h) => h.isDefault) ?? (u.hospitals.length === 1 ? u.hospitals[0] : undefined))?.hospitalId ?? null,
    patientHospitalId: u.patient?.hospitalId ?? null,
    failedLoginAttempts: u.failedLoginAttempts,
    lockoutUntil: u.lockoutUntil,
    mfaEnabled: u.mfaEnabled,
    mfaSecret: u.mfaSecret,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    roles: u.userRoles.map((ur) => ur.role.code),
  };
}

function permissionsOf(u: UserWithRoles): string[] {
  const set = new Set<string>();
  for (const ur of u.userRoles) {
    for (const rp of ur.role.permissions) set.add(rp.permission.code);
  }
  return Array.from(set);
}

function isSuperAdmin(auth?: { roles?: string[] } | null): boolean {
  return Boolean(auth?.roles?.includes(SYSTEM_ROLES.SUPER_ADMIN));
}

const hospitalSelect = { id: true, code: true, name: true, shortName: true, city: true, logoUrl: true } as const;

/**
 * Hospitals an account may work in.
 * - Super admins: every active hospital.
 * - Staff: their memberships (user_hospitals); an account with none works in its home hospital.
 * - Patient app accounts: the hospital of their own registration (the app picks others per request).
 */
export async function hospitalsForUser(user: Pick<StoredUser, 'id' | 'roles' | 'organizationId' | 'hospitalIds' | 'patientHospitalId'>): Promise<HospitalSummary[]> {
  if (isSuperAdmin(user)) {
    const all = await prisma.hospitalOrganization.findMany({ where: { isActive: true }, select: hospitalSelect, orderBy: { name: 'asc' } });
    return all.map((h) => ({ ...h, isDefault: h.id === user.organizationId }));
  }
  if (user.roles.includes(SYSTEM_ROLES.PATIENT) && user.roles.length === 1) {
    const id = user.patientHospitalId ?? user.organizationId;
    const h = await prisma.hospitalOrganization.findUnique({ where: { id }, select: hospitalSelect });
    return h ? [{ ...h, isDefault: true }] : [];
  }
  const rows = await prisma.userHospital.findMany({
    where: { userId: user.id, hospital: { isActive: true } },
    select: { isDefault: true, hospital: { select: hospitalSelect } },
  });
  if (rows.length) {
    return rows.map((r) => ({ ...r.hospital, isDefault: r.isDefault })).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
  }
  const home = await prisma.hospitalOrganization.findUnique({ where: { id: user.organizationId }, select: hospitalSelect });
  return home ? [{ ...home, isDefault: true }] : [];
}

/** True when the account may work in this hospital right now (membership revocations apply at once). */
function mayWorkIn(user: StoredUser, hospitalId: string): boolean {
  if (isSuperAdmin(user)) return true;
  if (user.roles.includes(SYSTEM_ROLES.PATIENT) && user.roles.length === 1) return true; // patient routes resolve the registration per request
  if (user.hospitalIds.length) return user.hospitalIds.includes(hospitalId);
  return hospitalId === user.organizationId;
}

export class AuthService {
  // --------------------------------------------------------------------------
  // Authentication
  // --------------------------------------------------------------------------
  async login(usernameOrEmail: string, plainPassword: string, context: RequestContext = {}): Promise<LoginResult> {
    const identifier = usernameOrEmail.trim().toLowerCase();

    const found = await prisma.user.findFirst({
      where: {
        OR: [
          { username: { equals: identifier, mode: 'insensitive' } },
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
      },
      include: userInclude,
    });

    if (!found) {
      // Spend the same time as a real password check so attackers cannot detect valid usernames.
      await verifyPassword(plainPassword, DUMMY_PASSWORD_HASH);
      await auditService.logEvent({
        actor: { id: 'anonymous', type: 'SYSTEM', ipAddress: context.ipAddress, userAgent: context.userAgent },
        action: 'LOGIN_FAILURE',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { reason: 'User not found' },
      });
      throw new UnauthorizedError('Invalid credentials');
    }

    const user = toStoredUser(found);
    const auditActor = { id: user.id, type: 'USER' as const, ipAddress: context.ipAddress, userAgent: context.userAgent };

    if (user.lockoutUntil && user.lockoutUntil > new Date()) {
      const waitMinutes = Math.ceil((user.lockoutUntil.getTime() - Date.now()) / 60000);
      await auditService.logEvent({
        actor: auditActor,
        action: 'LOGIN_FAILURE',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { reason: 'Account locked due to consecutive failed attempts' },
      });
      throw new ForbiddenError(`Account temporarily locked due to failed attempts. Please retry in ${waitMinutes} minute(s).`);
    }

    // Check the password BEFORE revealing account status, so status cannot be probed without the password.
    const isPasswordValid = await verifyPassword(plainPassword, user.passwordHash);
    if (!isPasswordValid) {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: { increment: 1 } },
        select: { failedLoginAttempts: true },
      });
      let locked = false;
      if (updated.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
        locked = true;
        await prisma.user.update({
          where: { id: user.id },
          data: { lockoutUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000), failedLoginAttempts: 0 },
        });
      }
      await auditService.logEvent({
        actor: auditActor,
        action: 'LOGIN_FAILURE',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { reason: 'Invalid password', failedAttempts: updated.failedLoginAttempts, locked },
      });
      throw new UnauthorizedError('Invalid credentials');
    }

    if (user.status === 'SUSPENDED') {
      await auditService.logEvent({
        actor: auditActor,
        action: 'LOGIN_FAILURE',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { reason: 'Account suspended' },
      });
      throw new ForbiddenError('Account is suspended. Please contact hospital administration.');
    }

    if (user.status !== 'ACTIVE') {
      await auditService.logEvent({
        actor: auditActor,
        action: 'LOGIN_FAILURE',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { reason: `Account status ${user.status}` },
      });
      throw new ForbiddenError('Account is disabled. Access denied.');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockoutUntil: null, lastLoginAt: new Date() },
    });

    const hospitals = await hospitalsForUser(user);
    let hospital: HospitalSummary | undefined = hospitals.find((h) => h.isDefault) ?? hospitals[0];
    if (context.hospitalId) {
      hospital = hospitals.find((h) => h.id === context.hospitalId || h.code === context.hospitalId);
      if (!hospital) throw new ForbiddenError('You are not a member of that hospital');
    }
    if (!hospital) throw new ForbiddenError('This account is not attached to any active hospital');
    const { tokens, sessionId } = await this.openSession(user.id, context, hospital.id);
    const permissions = permissionsOf(found);

    await auditService.logEvent({
      actor: {
        ...auditActor,
        type: user.roles.includes(SYSTEM_ROLES.PATIENT) && user.roles.length === 1 ? 'PATIENT' : 'USER',
        department: user.department || undefined,
      },
      action: 'LOGIN_SUCCESS',
      resource: 'auth',
      requestId: context.requestId || 'req_unknown',
      metadata: { sessionId, roles: user.roles, hospitalId: hospital.id },
    });

    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        roles: user.roles,
        permissions,
        patientId: user.patientId,
        department: user.department,
      },
      tokens,
      hospital,
      hospitals,
    };
  }

  private async openSession(userId: string, context: RequestContext, hospitalId?: string): Promise<{ tokens: AuthTokens; sessionId: string }> {
    const sessionId = crypto.randomUUID();
    const issued = generateAuthTokens(userId, sessionId);
    await prisma.session.create({
      data: {
        id: sessionId,
        userId,
        token: crypto.randomBytes(32).toString('hex'),
        refreshJti: issued.refreshJti,
        userAgent: context.userAgent?.slice(0, 500),
        ipAddress: context.ipAddress,
        hospitalId: hospitalId ?? null,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
      },
    });
    const { refreshJti: _omit, ...tokens } = issued;
    return { tokens, sessionId };
  }

  /** Issues a session for an already-verified user (e.g. after patient OTP sign-in). */
  async issueSession(userId: string, context: RequestContext = {}): Promise<LoginResult> {
    const found = await prisma.user.findUnique({ where: { id: userId }, include: userInclude });
    if (!found) throw new NotFoundError('User not found');
    const user = toStoredUser(found);
    if (user.status !== 'ACTIVE') throw new ForbiddenError(`Account is ${user.status.toLowerCase()}`);
    await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date(), failedLoginAttempts: 0, lockoutUntil: null } });
    const { tokens, sessionId } = await this.openSession(userId, context);
    await auditService.logEvent({
      actor: { id: userId, type: user.roles.includes(SYSTEM_ROLES.PATIENT) ? 'PATIENT' : 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
      action: 'LOGIN_SUCCESS',
      resource: 'auth',
      requestId: context.requestId || 'req_unknown',
      metadata: { sessionId, method: 'OTP' },
    });
    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        roles: user.roles,
        permissions: permissionsOf(found),
        patientId: user.patientId,
        department: user.department,
      },
      tokens,
    };
  }

  /**
   * Loads the caller's session, user, roles and permissions in one query.
   * Returns null when the session is unknown, revoked or expired.
   */
  async resolveSession(userId: string, sessionId: string): Promise<ResolvedSession | null> {
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: { user: { include: userInclude } },
    });
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt <= new Date()) {
      return null;
    }
    const user = toStoredUser(session.user);
    const hospitalId = session.hospitalId ?? user.patientHospitalId ?? user.defaultHospitalId ?? user.organizationId;
    // Removed from this hospital since signing in: the session no longer works anywhere.
    if (!mayWorkIn(user, hospitalId)) return null;
    return {
      user,
      permissions: permissionsOf(session.user),
      sessionId: session.id,
      hospitalId,
    };
  }

  /** Hospitals the signed-in account may work in, with the current one marked. */
  async listHospitals(auth: AuthContext): Promise<{ current: string; hospitals: HospitalSummary[] }> {
    const found = await prisma.user.findUnique({ where: { id: auth.userId }, include: userInclude });
    if (!found) throw new NotFoundError('User not found');
    return { current: auth.hospitalId, hospitals: await hospitalsForUser(toStoredUser(found)) };
  }

  /**
   * Moves the current staff session to another hospital the account is a member of.
   * The tokens stay the same: every request reads the session's hospital afresh.
   */
  async switchHospital(auth: AuthContext, hospitalId: string, context: RequestContext = {}): Promise<{ hospital: HospitalSummary }> {
    if (!auth.sessionId) throw new UnauthorizedError('No session');
    const found = await prisma.user.findUnique({ where: { id: auth.userId }, include: userInclude });
    if (!found) throw new NotFoundError('User not found');
    const user = toStoredUser(found);
    if (user.roles.includes(SYSTEM_ROLES.PATIENT) && user.roles.length === 1) {
      throw new ValidationError('The patient app chooses a hospital per request (X-Hospital-Id)');
    }
    const hospital = (await hospitalsForUser(user)).find((h) => h.id === hospitalId || h.code === hospitalId);
    if (!hospital) throw new ForbiddenError('You are not a member of that hospital');
    await prisma.session.update({ where: { id: auth.sessionId }, data: { hospitalId: hospital.id } });
    await auditService.logEvent({
      actor: { id: auth.userId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
      action: 'HOSPITAL_SWITCHED',
      resource: 'auth',
      requestId: context.requestId || 'req_unknown',
      metadata: { sessionId: auth.sessionId, from: auth.hospitalId, to: hospital.id },
    });
    return { hospital };
  }

  async logout(sessionId: string | undefined, context: RequestContext & { userId?: string } = {}): Promise<void> {
    if (sessionId) {
      await prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    if (context.userId) {
      await auditService.logEvent({
        actor: { id: context.userId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
        action: 'LOGOUT',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { sessionId },
      });
    }
  }

  /**
   * Refresh-token rotation: every refresh token can be used exactly once.
   * Re-use of an old refresh token means it was stolen, so the whole session is revoked.
   */
  async refreshToken(refreshTokenStr: string, context: RequestContext = {}): Promise<AuthTokens> {
    let decoded;
    try {
      decoded = verifyRefreshToken(refreshTokenStr);
    } catch {
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    const session = await prisma.session.findUnique({ where: { id: decoded.sessionId }, include: { user: true } });
    if (!session || session.userId !== decoded.sub || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedError('Session has expired or been terminated');
    }
    if (session.user.status !== 'ACTIVE') {
      throw new UnauthorizedError('User account not eligible for token refresh');
    }

    const issued = generateAuthTokens(session.userId, session.id);
    // Conditional update makes rotation atomic: only one concurrent refresh can win.
    const rotated = await prisma.session.updateMany({
      where: { id: session.id, refreshJti: decoded.jti, revokedAt: null },
      data: { refreshJti: issued.refreshJti, lastUsedAt: new Date() },
    });

    if (rotated.count === 0) {
      await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      await auditService.logEvent({
        actor: { id: session.userId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        resource: 'auth',
        requestId: context.requestId || 'req_unknown',
        metadata: { sessionId: session.id },
      });
      throw new UnauthorizedError('Refresh token has already been used; session terminated for safety');
    }

    const { refreshJti: _omit, ...tokens } = issued;
    return tokens;
  }

  async changePassword(userId: string, currentPass: string, newPass: string, context: RequestContext = {}): Promise<void> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundError('User not found');

    const isValid = await verifyPassword(currentPass, user.passwordHash);
    if (!isValid) throw new UnauthorizedError('Current password is incorrect');

    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(newPass) } }),
      // Revoke every session (including the current one) so a leaked token stops working.
      prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);

    await auditService.logEvent({
      actor: { id: userId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
      action: 'PASSWORD_CHANGE',
      resource: 'users',
      resourceId: userId,
      requestId: context.requestId || 'req_unknown',
      metadata: { reason: 'User-initiated password change' },
    });
  }

  // --------------------------------------------------------------------------
  // Users
  // --------------------------------------------------------------------------
  async getUser(userId: string): Promise<StoredUser | null> {
    const u = await prisma.user.findUnique({ where: { id: userId }, include: userInclude });
    return u ? toStoredUser(u) : null;
  }

  async getUserPermissions(userId: string): Promise<string[]> {
    const u = await prisma.user.findUnique({ where: { id: userId }, include: userInclude });
    return u ? permissionsOf(u) : [];
  }

  async listUsers(
    filter: { search?: string; status?: string; role?: string } = {},
    paging: { page: number; pageSize: number } = { page: 1, pageSize: 20 }
  ): Promise<{ items: StoredUser[]; total: number }> {
    const where: Prisma.UserWhereInput = {};
    if (filter.search) {
      const q = filter.search;
      where.OR = [
        { username: { contains: q, mode: 'insensitive' } },
        { fullName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { department: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (filter.status) where.status = filter.status as any;
    if (filter.role) where.userRoles = { some: { role: { code: filter.role } } };

    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: userInclude,
        orderBy: { createdAt: 'asc' },
        skip: (paging.page - 1) * paging.pageSize,
        take: paging.pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return { items: rows.map(toStoredUser), total };
  }

  /**
   * Prevents privilege escalation: only a Super Admin may grant SUPER_ADMIN, and nobody may
   * change their own roles.
   */
  private async assertCanAssignRoles(roles: string[], context: ActorContext, targetUserId?: string): Promise<void> {
    const unique = Array.from(new Set(roles));
    const existing = await prisma.role.findMany({ where: { code: { in: unique } }, select: { code: true } });
    const missing = unique.filter((r) => !existing.some((e) => e.code === r));
    if (missing.length) {
      throw new ValidationError(`Unknown role(s): ${missing.join(', ')}`);
    }
    if (unique.includes(SYSTEM_ROLES.SUPER_ADMIN) && !isSuperAdmin(context.actor)) {
      throw new ForbiddenError('Only a Super Admin can assign the SUPER_ADMIN role');
    }
    if (targetUserId && targetUserId === context.actorId) {
      throw new ForbiddenError('You cannot change your own roles');
    }
  }

  private async assertCanManageUser(targetUserId: string, context: ActorContext): Promise<void> {
    const target = await prisma.user.findUnique({ where: { id: targetUserId }, include: userInclude });
    if (!target) throw new NotFoundError(`User '${targetUserId}' not found`);
    const targetRoles = target.userRoles.map((ur) => ur.role.code);
    if (targetRoles.includes(SYSTEM_ROLES.SUPER_ADMIN) && !isSuperAdmin(context.actor)) {
      throw new ForbiddenError('Only a Super Admin can modify a Super Admin account');
    }
  }

  async createUser(
    input: {
      username: string;
      email: string;
      password: string;
      fullName: string;
      roles: string[];
      department?: string;
      phone?: string;
      designation?: string;
      patientId?: string;
      status?: UserStatus;
    },
    context: ActorContext
  ): Promise<StoredUser> {
    await this.assertCanAssignRoles(input.roles, context);

    const clash = await prisma.user.findFirst({
      where: {
        OR: [
          { username: { equals: input.username, mode: 'insensitive' } },
          { email: { equals: input.email, mode: 'insensitive' } },
        ],
      },
      select: { username: true },
    });
    if (clash) {
      throw new ConflictError(
        clash.username.toLowerCase() === input.username.toLowerCase()
          ? `Username '${input.username}' is already in use`
          : `Email '${input.email}' is already registered`
      );
    }

    const roles = await prisma.role.findMany({ where: { code: { in: input.roles } } });
    // Staff belong to the hospital they were created in; more can be added in Admin > Hospitals.
    const hospitalId = currentHospitalId() ?? getDefaultHospitalId();
    const isPatientOnly = input.roles.length > 0 && input.roles.every((r) => r === SYSTEM_ROLES.PATIENT);
    const created = await prisma.user.create({
      data: {
        organizationId: hospitalId,
        ...(isPatientOnly ? {} : { hospitals: { create: [{ hospitalId, isDefault: true }] } }),
        username: input.username,
        email: input.email.toLowerCase(),
        fullName: input.fullName,
        passwordHash: await hashPassword(input.password),
        status: (input.status || 'ACTIVE') as any,
        department: input.department || null,
        phone: input.phone || null,
        designation: input.designation || null,
        patientId: input.patientId || null,
        userRoles: { create: roles.map((r) => ({ roleId: r.id })) },
      },
      include: userInclude,
    });
    const newUser = toStoredUser(created);

    const actor = { id: context.actorId, type: 'USER' as const, ipAddress: context.ipAddress, userAgent: context.userAgent };
    await auditService.logEvent({
      actor,
      action: 'USER_CREATED',
      resource: 'users',
      resourceId: newUser.id,
      requestId: context.requestId || 'req_unknown',
      metadata: { username: newUser.username, roles: newUser.roles },
    });
    await auditService.logEvent({
      actor,
      action: 'ROLE_ASSIGNED',
      resource: 'users',
      resourceId: newUser.id,
      requestId: context.requestId || 'req_unknown',
      metadata: { assignedRoles: newUser.roles },
    });

    return newUser;
  }

  async updateUser(
    id: string,
    input: {
      fullName?: string;
      email?: string;
      department?: string;
      phone?: string;
      designation?: string;
      roles?: string[];
      status?: UserStatus;
      patientId?: string | null;
    },
    context: ActorContext
  ): Promise<StoredUser> {
    await this.assertCanManageUser(id, context);
    if (input.roles !== undefined) {
      await this.assertCanAssignRoles(input.roles, context, id);
    }

    const before = await this.getUser(id);
    if (!before) throw new NotFoundError(`User '${id}' not found`);

    await prisma.user.update({
      where: { id },
      data: {
        fullName: input.fullName,
        email: input.email?.toLowerCase(),
        department: input.department,
        phone: input.phone,
        designation: input.designation,
        patientId: input.patientId,
      },
    });

    if (input.status !== undefined && input.status !== before.status) {
      await this.updateUserStatus(id, input.status, 'Admin updated status', context);
    }

    if (input.roles !== undefined) {
      const roles = await prisma.role.findMany({ where: { code: { in: input.roles } } });
      await prisma.$transaction([
        prisma.userRole.deleteMany({ where: { userId: id } }),
        prisma.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) }),
      ]);
      await auditService.logEvent({
        actor: { id: context.actorId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
        action: 'ROLE_ASSIGNED',
        resource: 'users',
        resourceId: id,
        requestId: context.requestId || 'req_unknown',
        metadata: { oldRoles: before.roles, newRoles: input.roles },
      });
    }

    await auditService.logEvent({
      actor: { id: context.actorId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
      action: 'USER_UPDATED',
      resource: 'users',
      resourceId: id,
      requestId: context.requestId || 'req_unknown',
      metadata: { updatedFields: Object.keys(input) },
    });

    return (await this.getUser(id)) as StoredUser;
  }

  async updateUserStatus(id: string, status: UserStatus, reason = '', context: ActorContext): Promise<StoredUser> {
    await this.assertCanManageUser(id, context);
    if (id === context.actorId && status !== 'ACTIVE') {
      throw new ForbiddenError('You cannot suspend or disable your own account');
    }
    const before = await prisma.user.findUnique({ where: { id } });
    if (!before) throw new NotFoundError(`User '${id}' not found`);

    await prisma.user.update({ where: { id }, data: { status: status as any } });

    if (status !== 'ACTIVE') {
      await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }

    await auditService.logEvent({
      actor: { id: context.actorId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
      action: status === 'DISABLED' ? 'USER_DISABLED' : 'USER_UPDATED',
      resource: 'users',
      resourceId: id,
      requestId: context.requestId || 'req_unknown',
      metadata: { previousStatus: before.status, newStatus: status, reason },
    });

    return (await this.getUser(id)) as StoredUser;
  }

  // --------------------------------------------------------------------------
  // Roles & Permissions
  // --------------------------------------------------------------------------
  private mapRole(r: Prisma.RoleGetPayload<{ include: { permissions: { include: { permission: true } } } }>): StoredRole {
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      isSystem: r.isSystem,
      permissions: r.permissions.map((p) => p.permission.code),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  async listRoles(): Promise<StoredRole[]> {
    const roles = await prisma.role.findMany({
      include: { permissions: { include: { permission: true } } },
      orderBy: { code: 'asc' },
    });
    return roles.map((r) => this.mapRole(r));
  }

  async getRoleByCode(code: string): Promise<StoredRole | undefined> {
    const r = await prisma.role.findUnique({ where: { code }, include: { permissions: { include: { permission: true } } } });
    return r ? this.mapRole(r) : undefined;
  }

  async updateRolePermissions(roleCode: string, permissions: string[], context: ActorContext): Promise<StoredRole> {
    const role = await prisma.role.findUnique({ where: { code: roleCode }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw new NotFoundError(`Role '${roleCode}' not found`);

    const actorIsSuper = isSuperAdmin(context.actor);
    if (roleCode === SYSTEM_ROLES.SUPER_ADMIN) {
      throw new ForbiddenError('The SUPER_ADMIN role cannot be edited');
    }
    if (!actorIsSuper) {
      if (permissions.includes('*') || permissions.some((p) => p.endsWith('.*'))) {
        throw new ForbiddenError('Only a Super Admin can grant wildcard permissions');
      }
      // You cannot hand out permissions you do not hold yourself.
      const notHeld = permissions.filter((p) => !hasPermission(context.actor, p));
      if (notHeld.length) {
        throw new ForbiddenError(`You cannot grant permissions you do not hold: ${notHeld.join(', ')}`);
      }
      // ...and you cannot widen a role you belong to.
      if (context.actor?.roles.includes(roleCode)) {
        throw new ForbiddenError('You cannot change the permissions of a role you hold');
      }
    }

    const unique = Array.from(new Set(permissions));
    const perms = await prisma.permission.findMany({ where: { code: { in: unique } } });
    const unknown = unique.filter((p) => !perms.some((x) => x.code === p));
    if (unknown.length) throw new ValidationError(`Unknown permission(s): ${unknown.join(', ')}`);

    const prevPermissions = role.permissions.map((p) => p.permission.code);
    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) }),
      prisma.role.update({ where: { id: role.id }, data: { updatedAt: new Date() } }),
    ]);

    await auditService.logEvent({
      actor: { id: context.actorId, type: 'USER', ipAddress: context.ipAddress, userAgent: context.userAgent },
      action: 'PERMISSION_CHANGED',
      resource: 'roles',
      resourceId: roleCode,
      requestId: context.requestId || 'req_unknown',
      metadata: { previousPermissions: prevPermissions, newPermissions: unique },
    });

    return (await this.getRoleByCode(roleCode)) as StoredRole;
  }

  listPermissions(): { code: string; module: string; description: string }[] {
    return Object.values(SYSTEM_PERMISSIONS).map((code) => {
      const [module, action] = code.split('.');
      return {
        code,
        module: module || 'SYSTEM',
        description: `Allows ${action?.toLowerCase() || 'operation'} on ${module?.toLowerCase() || 'resource'}`,
      };
    });
  }

  // --------------------------------------------------------------------------
  // Test support (refuses to run outside NODE_ENV=test)
  // --------------------------------------------------------------------------
  async createTestToken(role: string, customPayload: Partial<StoredUser> = {}): Promise<string> {
    if (env.NODE_ENV !== 'test') {
      throw new Error('createTestToken is only available when NODE_ENV=test');
    }
    const roles = customPayload.roles || [role];
    const byUsername = customPayload.username
      ? await prisma.user.findUnique({ where: { username: customPayload.username }, select: { id: true } })
      : null;
    const id =
      customPayload.id ||
      byUsername?.id ||
      `test_${(customPayload.username || role).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const username = customPayload.username || `test.${id}`;

    const roleRows = await prisma.role.findMany({ where: { code: { in: roles } } });
    await prisma.user.upsert({
      where: { id },
      update: {
        status: (customPayload.status || 'ACTIVE') as any,
        patientId: customPayload.patientId ?? null,
      },
      create: {
        id,
        organizationId: env.HOSPITAL_CODE,
        username,
        email: customPayload.email || `${id}@test.chikitsaalye.local`,
        fullName: customPayload.fullName || `Test ${role}`,
        passwordHash: DUMMY_PASSWORD_HASH,
        status: (customPayload.status || 'ACTIVE') as any,
        department: customPayload.department ?? null,
        patientId: customPayload.patientId ?? null,
      },
    });
    await prisma.userRole.deleteMany({ where: { userId: id } });
    await prisma.userRole.createMany({ data: roleRows.map((r) => ({ userId: id, roleId: r.id })) });

    const { tokens } = await this.openSession(id, { ipAddress: '127.0.0.1', userAgent: 'vitest' });
    return tokens.accessToken;
  }
}

export const authService = new AuthService();
