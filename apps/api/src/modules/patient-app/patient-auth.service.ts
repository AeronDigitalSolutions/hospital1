import crypto from 'crypto';
import { prisma, runWithHospital, runAsSystem, getDefaultHospitalId } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { hashPasswordSync, signPhoneVerifiedToken, verifyPhoneVerifiedToken, SYSTEM_ROLES } from '@chikitsaalye/auth';
import type { LoginResult, AuthContext, HospitalSummary } from '@chikitsaalye/types';
import { ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError, UnauthorizedError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { smsProvider } from '../../services/sms/sms.service.js';
import { authService } from '../auth/auth.service.js';
import { patientsService } from '../patients/patients.service.js';
import { createPatientSchema } from '@chikitsaalye/validation';

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTPS_PER_HOUR = 5;
const MAX_VERIFY_ATTEMPTS = 5;

type Ctx = { ipAddress?: string; userAgent?: string; requestId?: string };

/** "+91 98765-43210" / "09876543210" / "919876543210" -> "+919876543210" */
export function normalisePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  const ten = digits.slice(-10);
  if (!/^[6-9]\d{9}$/.test(ten)) throw new ValidationError('Enter a valid 10-digit Indian mobile number');
  return `+91${ten}`;
}

function hashCode(phone: string, code: string): string {
  return crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update(`${phone}:${code}`).digest('hex');
}

function maskPhone(phone: string) {
  return `${phone.slice(0, 3)}******${phone.slice(-4)}`;
}

/** Contacts are stored as typed ("+91 94150 11111", "09415011111"...); compare on the last 10 digits. */
async function patientsWithPhone(phone: string) {
  const ten = phone.slice(-10);
  const matches = await prisma.$queryRaw<{ patientId: string }[]>`
    SELECT DISTINCT "patientId" FROM "patient_contacts"
    WHERE "type" = 'PHONE' AND right(regexp_replace("value", '[^0-9]', '', 'g'), 10) = ${ten}`;
  if (matches.length === 0) return [];
  return prisma.patient.findMany({
    where: { id: { in: matches.map((m) => m.patientId) }, deletedAt: null, status: 'ACTIVE' },
    select: { id: true, uhid: true, firstName: true, lastName: true, dateOfBirth: true, gender: true },
    take: 10,
  });
}

export type OtpVerifyResult =
  | { status: 'SIGNED_IN'; session: LoginResult }
  | {
      status: 'REGISTRATION_REQUIRED';
      registrationToken: string;
      selfRegistrationAllowed: boolean;
      /** Existing hospital records with this phone; the user proves one is theirs with the date of birth. */
      existingRecords: Array<{ patientId: string; name: string; uhidLast4: string; gender: string }>;
    };

export class PatientAuthService {
  async requestOtp(rawPhone: string, ctx: Ctx): Promise<{ sentTo: string; expiresInSeconds: number; resendAfterSeconds: number }> {
    const phone = normalisePhone(rawPhone);
    const now = Date.now();

    const recent = await prisma.otpChallenge.findMany({
      where: { phone, createdAt: { gte: new Date(now - 60 * 60 * 1000) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent[0] && now - recent[0].createdAt.getTime() < RESEND_COOLDOWN_MS) {
      throw new TooManyRequestsError('Please wait 30 seconds before requesting another code');
    }
    if (recent.length >= MAX_OTPS_PER_HOUR) {
      throw new TooManyRequestsError('Too many codes requested for this number. Try again in an hour.');
    }

    const isReviewNumber = Boolean(env.APP_REVIEW_PHONE && env.APP_REVIEW_OTP && normalisePhone(env.APP_REVIEW_PHONE) === phone);
    const code = isReviewNumber ? (env.APP_REVIEW_OTP as string) : String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

    // Only one live code per number.
    await prisma.otpChallenge.updateMany({ where: { phone, consumedAt: null }, data: { consumedAt: new Date() } });
    await prisma.otpChallenge.create({
      data: { phone, codeHash: hashCode(phone, code), expiresAt: new Date(now + OTP_TTL_MS), ipAddress: ctx.ipAddress },
    });

    if (!isReviewNumber) {
      try {
        await smsProvider.sendOtp(phone, code);
      } catch (err) {
        console.error('[OTP] SMS delivery failed:', err instanceof Error ? err.message : err);
        throw new ValidationError('We could not send the SMS right now. Please try again in a minute.');
      }
    }

    await auditService.logEvent({
      actor: { id: 'anonymous', type: 'SYSTEM', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
      action: 'OTP_SENT',
      resource: 'auth',
      requestId: ctx.requestId || 'req_unknown',
      metadata: { phone: maskPhone(phone) },
    });
    return { sentTo: maskPhone(phone), expiresInSeconds: OTP_TTL_MS / 1000, resendAfterSeconds: RESEND_COOLDOWN_MS / 1000 };
  }

  async verifyOtp(rawPhone: string, code: string, ctx: Ctx): Promise<OtpVerifyResult> {
    const phone = normalisePhone(rawPhone);
    const challenge = await prisma.otpChallenge.findFirst({
      where: { phone, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) throw new UnauthorizedError('The code has expired. Please request a new one.');
    if (challenge.attempts >= MAX_VERIFY_ATTEMPTS) {
      throw new TooManyRequestsError('Too many wrong attempts. Please request a new code.');
    }

    const expected = Buffer.from(challenge.codeHash, 'hex');
    const actual = Buffer.from(hashCode(phone, code), 'hex');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
      await auditService.logEvent({
        actor: { id: 'anonymous', type: 'SYSTEM', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
        action: 'LOGIN_FAILURE',
        resource: 'auth',
        requestId: ctx.requestId || 'req_unknown',
        metadata: { reason: 'Wrong OTP', phone: maskPhone(phone) },
      });
      throw new UnauthorizedError('Incorrect code');
    }
    const consumed = await prisma.otpChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count === 0) throw new UnauthorizedError('This code was already used. Please request a new one.');

    const account = await prisma.user.findFirst({
      where: { phone, userRoles: { some: { role: { code: SYSTEM_ROLES.PATIENT } } } },
    });
    if (account) {
      if (account.status !== 'ACTIVE') throw new ForbiddenError('This account is disabled. Please contact the hospital.');
      return { status: 'SIGNED_IN', session: await authService.issueSession(account.id, ctx) };
    }

    const records = await patientsWithPhone(phone);
    return {
      status: 'REGISTRATION_REQUIRED',
      registrationToken: signPhoneVerifiedToken(phone),
      selfRegistrationAllowed: env.PATIENT_SELF_REGISTRATION,
      existingRecords: records.map((r) => ({
        patientId: r.id,
        name: `${r.firstName} ${r.lastName.charAt(0)}.`,
        uhidLast4: r.uhid.slice(-4),
        gender: r.gender,
      })),
    };
  }

  private phoneFromToken(token: string): string {
    try {
      return verifyPhoneVerifiedToken(token).phone;
    } catch {
      throw new UnauthorizedError('Your verification has expired. Please sign in again.');
    }
  }

  private async createPatientAccount(phone: string, patientId: string, fullName: string, email: string | null | undefined) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: SYSTEM_ROLES.PATIENT } });
    const record = await runAsSystem(() => prisma.patient.findUniqueOrThrow({ where: { id: patientId }, select: { hospitalId: true, personId: true } }));
    const existing = await prisma.user.findFirst({
      where: { OR: [{ patientId }, ...(record.personId ? [{ personId: record.personId }] : [])] },
    });
    if (existing) throw new ConflictError('This health record is already linked to an app account. Please contact the hospital.');
    const digits = phone.replace(/\D/g, '');
    return prisma.user.create({
      data: {
        // The account belongs to the Person; its home hospital is where the first registration is.
        organizationId: record.hospitalId,
        personId: record.personId,
        username: `pt_${digits}`,
        // Patients sign in by OTP only; a random unusable password hash blocks password login.
        email: (email || `${digits}@patients.chikitsaalye.invalid`).toLowerCase(),
        fullName,
        phone,
        patientId,
        passwordHash: hashPasswordSync(crypto.randomBytes(32).toString('hex')),
        status: 'ACTIVE',
        userRoles: { create: [{ roleId: role.id }] },
      },
    });
  }

  /** Proves ownership of an existing hospital record (same phone + matching date of birth). */
  async linkExisting(token: string, patientId: string, dateOfBirth: string, ctx: Ctx): Promise<LoginResult> {
    const phone = this.phoneFromToken(token);
    const records = await patientsWithPhone(phone);
    const record = records.find((r) => r.id === patientId);
    if (!record || record.dateOfBirth.toISOString().slice(0, 10) !== dateOfBirth) {
      await auditService.logEvent({
        actor: { id: 'anonymous', type: 'SYSTEM', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
        action: 'PATIENT_LINK_FAILED',
        resource: 'auth',
        requestId: ctx.requestId || 'req_unknown',
        metadata: { phone: maskPhone(phone) },
      });
      throw new UnauthorizedError('The details do not match our records. Please check the date of birth or visit the registration desk.');
    }
    const user = await this.createPatientAccount(phone, record.id, `${record.firstName} ${record.lastName}`, null);
    await auditService.logEvent({
      actor: { id: user.id, type: 'PATIENT', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
      action: 'PATIENT_APP_ACCOUNT_LINKED',
      resource: 'Patient',
      resourceId: record.id,
      requestId: ctx.requestId || 'req_unknown',
    });
    return authService.issueSession(user.id, ctx);
  }

  /** Creates a new hospital health record (UHID) and an app account for it. */
  async register(
    token: string,
    input: { firstName: string; lastName: string; gender: 'MALE' | 'FEMALE' | 'OTHER'; dateOfBirth: string; email?: string | null; hospitalId?: string },
    ctx: Ctx
  ): Promise<LoginResult> {
    if (!env.PATIENT_SELF_REGISTRATION) {
      throw new ForbiddenError('New registrations are done at the hospital registration desk.');
    }
    const phone = this.phoneFromToken(token);
    const taken = await prisma.user.findFirst({ where: { phone } });
    if (taken) throw new ConflictError('An account already exists for this number. Please sign in.');
    if (input.dateOfBirth > new Date().toISOString().slice(0, 10)) throw new ValidationError('Date of birth cannot be in the future');

    // Validate through the same schema the registration desk uses, so defaults and rules match.
    const record = createPatientSchema.parse({
        firstName: input.firstName,
        lastName: input.lastName,
        gender: input.gender,
        dateOfBirth: input.dateOfBirth,
        isEstimatedDob: false,
        bloodGroup: 'UNKNOWN',
        nationality: 'Indian',
        identifiers: [],
        contacts: [
          { type: 'PHONE', value: phone, isPrimary: true },
          ...(input.email ? [{ type: 'EMAIL', value: input.email, isPrimary: false }] : []),
        ],
        addresses: [],
        emergencyContacts: [],
        insurances: [],
        allergies: [],
        conditions: [],
        medications: [],
        consents: [
          {
            consentType: 'GENERAL_TREATMENT',
            status: 'GRANTED',
            notes: 'Consent to create and process a health record, given in the patient app at registration',
          },
        ],
    });
    const hospitalId = await this.activeHospitalId(input.hospitalId ?? getDefaultHospitalId());
    const patient = await runWithHospital(hospitalId, () => patientsService.createPatient(record, undefined));
    const user = await this.createPatientAccount(phone, patient.id, `${input.firstName} ${input.lastName}`, input.email);
    await auditService.logEvent({
      actor: { id: user.id, type: 'PATIENT', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
      action: 'PATIENT_SELF_REGISTERED',
      resource: 'Patient',
      resourceId: patient.id,
      requestId: ctx.requestId || 'req_unknown',
      metadata: { uhid: patient.uhid },
    });
    return authService.issueSession(user.id, ctx);
  }

  private async activeHospitalId(idOrCode: string): Promise<string> {
    const h = await prisma.hospitalOrganization.findFirst({ where: { OR: [{ id: idOrCode }, { code: idOrCode }], isActive: true }, select: { id: true } });
    if (!h) throw new NotFoundError('Hospital not found');
    return h.id;
  }

  /**
   * "My hospitals": every hospital on the platform, with this person's registration (UHID) where
   * they have one. The app sends X-Hospital-Id to work in any hospital they are registered at.
   * Reads across hospitals on purpose (runAsSystem), but only the caller's own registrations.
   */
  async myHospitals(auth: AuthContext): Promise<{
    current: string;
    hospitals: Array<HospitalSummary & { registered: boolean; patientId: string | null; uhid: string | null; selfRegistrationAllowed: boolean }>;
  }> {
    const regs = await runAsSystem(() =>
      prisma.patient.findMany({
        where: auth.personId ? { personId: auth.personId, deletedAt: null } : { id: auth.patientId ?? '__none__' },
        select: { id: true, uhid: true, hospitalId: true },
      })
    );
    const hospitals = await prisma.hospitalOrganization.findMany({
      where: { OR: [{ isActive: true }, { id: { in: regs.map((r) => r.hospitalId) } }] },
      select: { id: true, code: true, name: true, shortName: true, city: true, logoUrl: true },
      orderBy: { name: 'asc' },
    });
    const home = (await prisma.user.findUnique({ where: { id: auth.userId }, select: { organizationId: true } }))?.organizationId;
    return {
      current: auth.hospitalId,
      hospitals: hospitals
        .map((h) => {
          const reg = regs.find((r) => r.hospitalId === h.id);
          return { ...h, isDefault: h.id === home, registered: Boolean(reg), patientId: reg?.id ?? null, uhid: reg?.uhid ?? null, selfRegistrationAllowed: env.PATIENT_SELF_REGISTRATION };
        })
        .sort((a, b) => Number(b.registered) - Number(a.registered) || a.name.localeCompare(b.name)),
    };
  }

  /**
   * Registers the signed-in person at another hospital, from the details already on their Person
   * record. Returns the existing registration when there is one.
   */
  async registerAtHospital(auth: AuthContext, hospitalIdOrCode: string, ctx: Ctx): Promise<{ hospitalId: string; patientId: string; uhid: string; created: boolean }> {
    if (!auth.personId) throw new ForbiddenError('This account is not linked to a person record. Please contact the hospital.');
    const hospitalId = await this.activeHospitalId(hospitalIdOrCode);
    const existing = await runAsSystem(() => prisma.patient.findFirst({ where: { personId: auth.personId!, hospitalId, deletedAt: null }, select: { id: true, uhid: true } }));
    if (existing) return { hospitalId, patientId: existing.id, uhid: existing.uhid, created: false };
    if (!env.PATIENT_SELF_REGISTRATION) throw new ForbiddenError('New registrations are done at the hospital registration desk.');

    const person = await prisma.person.findUniqueOrThrow({ where: { id: auth.personId } });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { phone: true } });
    const phone = user.phone ?? (person.mobile ? `+91${person.mobile}` : null);
    const record = createPatientSchema.parse({
      firstName: person.firstName,
      middleName: person.middleName ?? undefined,
      lastName: person.lastName,
      gender: person.gender,
      dateOfBirth: person.dateOfBirth.toISOString().slice(0, 10),
      isEstimatedDob: false,
      bloodGroup: 'UNKNOWN',
      nationality: 'Indian',
      identifiers: person.abhaNumber ? [{ type: 'ABHA_NUMBER', value: person.abhaNumber, isPrimary: false }] : [],
      contacts: phone ? [{ type: 'PHONE', value: phone, isPrimary: true }] : [],
      addresses: [],
      emergencyContacts: [],
      insurances: [],
      allergies: [],
      conditions: [],
      medications: [],
      consents: [
        { consentType: 'GENERAL_TREATMENT', status: 'GRANTED', notes: 'Consent to create and process a health record, given in the patient app' },
      ],
    });
    const patient = await runWithHospital(hospitalId, async () => {
      const p = await patientsService.createPatient(record, undefined);
      // Always this person's registration, whatever the matching rules would have picked.
      await prisma.patient.update({ where: { id: p.id }, data: { personId: auth.personId } });
      return p;
    });
    await runWithHospital(hospitalId, () =>
      auditService.logEvent({
        actor: { id: auth.userId, type: 'PATIENT', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
        action: 'PATIENT_REGISTERED_AT_HOSPITAL',
        resource: 'Patient',
        resourceId: patient.id,
        requestId: ctx.requestId || 'req_unknown',
        metadata: { uhid: patient.uhid, hospitalId },
      })
    );
    return { hospitalId, patientId: patient.id, uhid: patient.uhid, created: true };
  }

  /**
   * Store-required account deletion. Removes the app account and every session. The hospital's
   * medical record (UHID, visits, prescriptions) is retained as required by medical-records law,
   * and the patient is told so in the app.
   */
  async deleteAccount(userId: string, ctx: Ctx): Promise<{ deleted: true; medicalRecordRetained: true }> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedError('Account not found');
    await prisma.$transaction([
      prisma.session.deleteMany({ where: { userId } }),
      prisma.user.delete({ where: { id: userId } }),
      prisma.otpChallenge.deleteMany({ where: { phone: user.phone || '__none__' } }),
    ]);
    await auditService.logEvent({
      actor: { id: userId, type: 'PATIENT', ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
      action: 'PATIENT_APP_ACCOUNT_DELETED',
      resource: 'users',
      resourceId: userId,
      requestId: ctx.requestId || 'req_unknown',
      metadata: { patientId: user.patientId },
    });
    return { deleted: true, medicalRecordRetained: true };
  }
}

export const patientAuthService = new PatientAuthService();
