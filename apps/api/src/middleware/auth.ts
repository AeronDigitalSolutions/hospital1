import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, hasPermission, hasAnyRole } from '@chikitsaalye/auth';
import type { AuthContext } from '@chikitsaalye/types';
import { UnauthorizedError, ForbiddenError } from './errors.js';
import { authService } from '../modules/auth/auth.service.js';
import { auditService } from '../services/audit.service.js';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/**
 * Authentication Middleware
 *
 * Every request must carry a valid Bearer access token bound to a live database
 * session. There are NO development shortcuts, demo tokens or anonymous
 * fallbacks: those existed before and allowed anyone to act as Super Admin.
 *
 * Roles, permissions and account status are read from the database on every
 * request, so revocations take effect immediately.
 */
export function authenticate(optional = false) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      if (optional) return next();
      return next(new UnauthorizedError('Missing or malformed Authorization header'));
    }

    const token = authHeader.substring(7).trim();
    if (!token) {
      if (optional) return next();
      return next(new UnauthorizedError('Missing token'));
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      if (optional) return next();
      return next(new UnauthorizedError('Invalid or expired authentication token'));
    }

    try {
      const resolved = await authService.resolveSession(decoded.sub, decoded.sessionId);
      if (!resolved) {
        return next(new UnauthorizedError('Session has expired or been terminated'));
      }

      const { user, permissions } = resolved;
      if (user.status !== 'ACTIVE') {
        await auditService.logEvent({
          actor: { id: user.id, type: 'USER', ipAddress: req.ip, userAgent: req.get('user-agent') },
          action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          resource: req.baseUrl + req.path,
          requestId: req.requestId || 'req_unknown',
          metadata: { reason: `Account status is ${user.status}` },
        });
        return next(new ForbiddenError(`Forbidden: User account is ${user.status.toLowerCase()}`));
      }

      req.auth = {
        userId: user.id,
        username: user.username,
        email: user.email,
        roles: user.roles,
        permissions,
        status: user.status,
        department: user.department || null,
        organizationId: user.organizationId,
        patientId: user.patientId || null,
        sessionId: resolved.sessionId,
        requestId: req.requestId || 'req_unknown',
      };
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Server-Side Permission Authorization Middleware
 * Enforces fine-grained RESOURCE.ACTION permissions
 */
export function requirePermission(...permissions: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return next(new UnauthorizedError('Authentication required to verify permissions'));
    }

    const missing = permissions.filter((p) => !hasPermission(req.auth, p));
    if (missing.length > 0) {
      auditService
        .logEvent({
          actor: {
            id: req.auth.userId,
            type: req.auth.roles.includes('PATIENT') ? 'PATIENT' : 'USER',
            department: req.auth.department || undefined,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          },
          action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          resource: req.baseUrl + req.path,
          requestId: req.requestId || 'req_unknown',
          metadata: {
            reason: 'Insufficient permissions',
            requiredPermissions: permissions,
            missingPermissions: missing,
            userRoles: req.auth.roles,
          },
        })
        .catch(() => {});

      return next(
        new ForbiddenError(
          `Forbidden: Role lacks required permission '${missing[0]}'`
        )
      );
    }

    return next();
  };
}

/**
 * Server-Side Role Authorization Middleware
 */
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return next(new UnauthorizedError('Authentication required to verify role'));
    }

    if (!hasAnyRole(req.auth, roles)) {
      auditService
        .logEvent({
          actor: {
            id: req.auth.userId,
            type: 'USER',
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          },
          action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          resource: req.baseUrl + req.path,
          requestId: req.requestId || 'req_unknown',
          metadata: {
            reason: 'Role requirement not met',
            allowedRoles: roles,
            userRoles: req.auth.roles,
          },
        })
        .catch(() => {});

      return next(
        new ForbiddenError(
          `Forbidden: User does not possess an authorized role (${roles.join(', ')})`
        )
      );
    }

    return next();
  };
}

/**
 * Patient Ownership / Context Authorization Middleware
 * Enforces that PATIENT users can ONLY access their own records
 * Staff with PATIENT.READ permission can access records across the facility
 */
export function requirePatientAccess(
  getPatientId: (req: Request) => string | undefined = (req) => req.params.id
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return next(new UnauthorizedError('Authentication required'));
    }

    const targetPatientId = getPatientId(req);

    // If Super Admin, allow
    if (req.auth.roles.includes('SUPER_ADMIN')) {
      return next();
    }

    // If staff with PATIENT.READ permission, allow
    const isStaff = req.auth.roles.some((r) => r !== 'PATIENT');
    if (isStaff && hasPermission(req.auth, 'PATIENT.READ')) {
      return next();
    }

    // If user is a PATIENT: verify record ownership
    if (req.auth.roles.includes('PATIENT')) {
      if (
        req.auth.patientId &&
        targetPatientId &&
        req.auth.patientId === targetPatientId
      ) {
        return next();
      }

      auditService
        .logEvent({
          actor: {
            id: req.auth.userId,
            type: 'PATIENT',
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          },
          action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          resource: 'patients',
          resourceId: targetPatientId,
          requestId: req.requestId || 'req_unknown',
          metadata: {
            reason: 'Patient attempted to access another patient record',
            authPatientId: req.auth.patientId,
            targetPatientId,
          },
        })
        .catch(() => {});

      return next(
        new ForbiddenError('Forbidden: Patients are only permitted to access their own clinical records')
      );
    }

    return next(new ForbiddenError('Forbidden: Insufficient privileges to access patient record'));
  };
}
