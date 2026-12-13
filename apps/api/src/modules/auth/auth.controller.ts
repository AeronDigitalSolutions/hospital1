import { Request, Response, NextFunction } from 'express';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { UnauthorizedError, ValidationError } from '../../middleware/errors.js';
import { authService } from './auth.service.js';

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const { usernameOrEmail, password, hospitalId } = req.body;
    const result = await authService.login(usernameOrEmail, password, {
      hospitalId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      requestId: req.requestId,
    });

    return sendSuccess(req, res, result);
  } catch (err) {
    return next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    await authService.logout(req.auth?.sessionId, {
      userId: req.auth?.userId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      requestId: req.requestId,
    });

    return sendSuccess(req, res, { message: 'Logged out successfully. Session invalidated.' });
  } catch (err) {
    return next(err);
  }
}

export async function getCurrentUser(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    const user = await authService.getUser(req.auth.userId);

    return sendSuccess(req, res, {
      user: {
        id: req.auth.userId,
        username: req.auth.username,
        email: req.auth.email,
        fullName: user?.fullName || req.auth.username,
        roles: req.auth.roles,
        permissions: req.auth.permissions,
        status: req.auth.status,
        department: req.auth.department,
        patientId: req.auth.patientId,
        organizationId: req.auth.organizationId,
        hospitalId: req.auth.hospitalId,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function refreshToken(req: Request, res: Response, next: NextFunction) {
  try {
    const { refreshToken: tokenStr } = req.body;
    const tokens = await authService.refreshToken(tokenStr, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      requestId: req.requestId,
    });

    return sendSuccess(req, res, tokens);
  } catch (err) {
    return next(err);
  }
}

export async function changePassword(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    const { currentPassword, newPassword } = req.body;
    await authService.changePassword(req.auth.userId, currentPassword, newPassword, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      requestId: req.requestId,
    });

    return sendSuccess(req, res, { message: 'Password changed successfully. Please log in again.' });
  } catch (err) {
    return next(err);
  }
}

export async function listHospitals(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.auth) throw new UnauthorizedError('Authentication required');
    return sendSuccess(req, res, await authService.listHospitals(req.auth));
  } catch (err) {
    return next(err);
  }
}

export async function switchHospital(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.auth) throw new UnauthorizedError('Authentication required');
    const hospitalId = String(req.body?.hospitalId ?? '').trim();
    if (!hospitalId) throw new ValidationError('hospitalId is required');
    const result = await authService.switchHospital(req.auth, hospitalId, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      requestId: req.requestId,
    });
    return sendSuccess(req, res, result);
  } catch (err) {
    return next(err);
  }
}
