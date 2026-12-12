import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendPaginated } from '../../middleware/response-envelope.js';
import { NotFoundError } from '../../middleware/errors.js';
import { authService, StoredUser } from '../auth/auth.service.js';

function sanitizeUser(user: StoredUser) {
  const { passwordHash, mfaSecret, failedLoginAttempts, lockoutUntil, ...safe } = user;
  return safe;
}

function actorContext(req: Request) {
  return {
    actorId: req.auth?.userId || 'system',
    actor: req.auth,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
    requestId: req.requestId,
  };
}

export async function listUsers(req: Request, res: Response, next: NextFunction) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const search = req.query.search as string | undefined;
    const status = req.query.status as string | undefined;
    const role = req.query.role as string | undefined;

    const { items, total } = await authService.listUsers({ search, status, role }, { page, pageSize });
    const paginated = items.map(sanitizeUser);

    return sendPaginated(req, res, {
      items: paginated,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize) || 1,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getUserById(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const user = await authService.getUser(id);
    if (!user) {
      throw new NotFoundError(`User '${id}' not found`);
    }

    return sendSuccess(req, res, sanitizeUser(user));
  } catch (err) {
    return next(err);
  }
}

export async function createUser(req: Request, res: Response, next: NextFunction) {
  try {
    const newUser = await authService.createUser(req.body, actorContext(req));

    return sendSuccess(req, res, sanitizeUser(newUser), 201);
  } catch (err) {
    return next(err);
  }
}

export async function updateUser(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;

    const updated = await authService.updateUser(id, req.body, actorContext(req));

    return sendSuccess(req, res, sanitizeUser(updated));
  } catch (err) {
    return next(err);
  }
}

export async function updateUserStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { status, reason } = req.body;

    const updated = await authService.updateUserStatus(id, status, reason, actorContext(req));

    return sendSuccess(req, res, sanitizeUser(updated));
  } catch (err) {
    return next(err);
  }
}

export async function assignRoles(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { roles } = req.body;

    const updated = await authService.updateUser(id, { roles }, actorContext(req));

    return sendSuccess(req, res, sanitizeUser(updated));
  } catch (err) {
    return next(err);
  }
}
