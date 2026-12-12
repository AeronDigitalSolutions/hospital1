import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { listNotifications, markRead } from './notifications.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

/** Staff in-app notifications (e.g. critical lab results for the ordering doctor). */
export const notificationsRouter = Router();
notificationsRouter.use(authenticate());
notificationsRouter.get('/', wrap(async (req, res) => {
  sendSuccess(req, res, await listNotifications({ userId: req.auth!.userId }));
}));
notificationsRouter.post('/:id/read', wrap(async (req, res) => {
  await markRead({ userId: req.auth!.userId }, req.params.id === 'all' ? 'all' : req.params.id);
  sendSuccess(req, res, { ok: true });
}));
