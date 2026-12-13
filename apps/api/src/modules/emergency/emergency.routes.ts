import { Router, Request, Response, NextFunction } from 'express';
import { hasPermission } from '@chikitsaalye/auth';
import {
  erRegisterSchema,
  erTriageSchema,
  erAssignSchema,
  erResuscitationSchema,
  erMlcSchema,
  erIdentifySchema,
  erDispositionSchema,
} from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { ForbiddenError } from '../../middleware/errors.js';
import { emergencyService } from './emergency.service.js';
import { ipdService } from '../ipd/ipd.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

/** Passes when the user has at least one of the permissions. */
const requireAny =
  (...perms: string[]) =>
  (req: Request, _res: Response, next: NextFunction) =>
    perms.some((p) => hasPermission(req.auth, p)) ? next() : next(new ForbiddenError(`Requires one of: ${perms.join(', ')}`));

/** Doctors write and update clinical records (the desk can only open encounters). */
const isDoctor = (req: Request) => hasPermission(req.auth, 'ENCOUNTER.CREATE') && hasPermission(req.auth, 'ENCOUNTER.UPDATE');
/** Clinical staff in the department: nurses or doctors. */
const clinical = (req: Request, _res: Response, next: NextFunction) =>
  hasPermission(req.auth, 'NURSING.ACCESS') || isDoctor(req) ? next() : next(new ForbiddenError('Only nursing staff or doctors can do this'));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export const emergencyRouter = Router();
emergencyRouter.use(authenticate(), requirePermission('EMERGENCY.ACCESS'));

emergencyRouter.get('/board', wrap(async (req, res) => sendSuccess(req, res, await emergencyService.board())));
emergencyRouter.get('/trolleys', wrap(async (req, res) => sendSuccess(req, res, await emergencyService.trolleys())));
emergencyRouter.get('/doctors', wrap(async (req, res) => sendSuccess(req, res, await ipdService.doctors())));
emergencyRouter.get('/cases', wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.list({
    status: str(req.query.status),
    patientId: str(req.query.patientId),
    from: str(req.query.from),
    to: str(req.query.to),
    mlcOnly: req.query.mlc === 'true',
  }));
}));
emergencyRouter.post('/cases', idempotencyMiddleware(), validateBody(erRegisterSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.register(req.body, req.auth), 201);
}));
emergencyRouter.get('/cases/:id', wrap(async (req, res) => sendSuccess(req, res, await emergencyService.get(req.params.id))));
emergencyRouter.post('/cases/:id/triage', clinical, validateBody(erTriageSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.triage(req.params.id, req.body, req.auth));
}));
emergencyRouter.post('/cases/:id/assign', clinical, validateBody(erAssignSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.assign(req.params.id, req.body, req.auth));
}));
emergencyRouter.post('/cases/:id/seen', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.markSeen(req.params.id, req.auth));
}));
emergencyRouter.post('/cases/:id/resuscitation', clinical, validateBody(erResuscitationSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.resuscitation(req.params.id, req.body, req.auth));
}));
emergencyRouter.post('/cases/:id/mlc', validateBody(erMlcSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.markMlc(req.params.id, req.body, req.auth));
}));
emergencyRouter.post('/cases/:id/identify', requireAny('PATIENT.UPDATE', 'NURSING.ACCESS'), validateBody(erIdentifySchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.identify(req.params.id, req.body, req.auth));
}));
emergencyRouter.post('/cases/:id/disposition', requirePermission('ENCOUNTER.UPDATE'), validateBody(erDispositionSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await emergencyService.dispose(req.params.id, req.body, req.auth));
}));
