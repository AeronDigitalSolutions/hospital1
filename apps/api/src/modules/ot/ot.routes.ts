import { Router, Request, Response, NextFunction } from 'express';
import {
  otScheduleSchema,
  otRescheduleSchema,
  otCancelSchema,
  otPacSchema,
  otPreOpSchema,
  otTimeSchema,
  otAnaesthesiaEntrySchema,
  otOperativeNoteSchema,
  otRecoveryDischargeSchema,
  OT_CHECKLIST_SCHEMAS,
} from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { NotFoundError, ValidationError } from '../../middleware/errors.js';
import { DATE_RE } from '../../lib/facility-time.js';
import { otService } from './ot.service.js';
import { ipdService } from '../ipd/ipd.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const date = (v: unknown) => {
  const s = str(v);
  if (s && !DATE_RE.test(s)) throw new ValidationError('Dates are YYYY-MM-DD');
  return s;
};

export const otRouter = Router();
otRouter.use(authenticate(), requirePermission('OT.ACCESS'));

otRouter.get('/theatres', wrap(async (req, res) => sendSuccess(req, res, await otService.theatres())));
otRouter.get('/procedures', wrap(async (req, res) => sendSuccess(req, res, await otService.procedures())));
otRouter.get('/doctors', wrap(async (req, res) => sendSuccess(req, res, await ipdService.doctors())));
otRouter.get('/schedule', wrap(async (req, res) => sendSuccess(req, res, await otService.schedule(date(req.query.date)))));
otRouter.get('/surgeries', wrap(async (req, res) =>
  sendSuccess(req, res, await otService.list({
    admissionId: str(req.query.admissionId),
    patientId: str(req.query.patientId),
    status: str(req.query.status),
    from: date(req.query.from),
    to: date(req.query.to),
  }))
));
otRouter.post('/surgeries', idempotencyMiddleware(), validateBody(otScheduleSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await otService.scheduleSurgery(req.body, req.auth), 201);
}));
otRouter.get('/surgeries/:id', wrap(async (req, res) => sendSuccess(req, res, await otService.get(req.params.id))));
otRouter.post('/surgeries/:id/reschedule', validateBody(otRescheduleSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.reschedule(req.params.id, req.body, req.auth))));
otRouter.post('/surgeries/:id/cancel', validateBody(otCancelSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.cancel(req.params.id, req.body.reason, req.auth))));
otRouter.post('/surgeries/:id/pac', validateBody(otPacSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.pac(req.params.id, req.body, req.auth))));
otRouter.post('/surgeries/:id/pre-op', validateBody(otPreOpSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.preOp(req.params.id, req.body, req.auth))));
otRouter.post('/surgeries/:id/checklist/:phase', wrap(async (req, res, ) => {
  const phase = req.params.phase as keyof typeof OT_CHECKLIST_SCHEMAS;
  const schema = OT_CHECKLIST_SCHEMAS[phase];
  if (!schema) throw new NotFoundError('Checklist phase is sign-in, time-out or sign-out');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '), parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  }
  sendSuccess(req, res, await otService.checklist(req.params.id, phase, parsed.data as Record<string, unknown>, req.auth));
}));
otRouter.post('/surgeries/:id/times', validateBody(otTimeSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.recordTime(req.params.id, req.body, req.auth))));
otRouter.post('/surgeries/:id/anaesthesia', validateBody(otAnaesthesiaEntrySchema), wrap(async (req, res) => sendSuccess(req, res, await otService.anaesthesiaEntry(req.params.id, req.body, req.auth))));
otRouter.post('/surgeries/:id/operative-note', validateBody(otOperativeNoteSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.operativeNote(req.params.id, req.body, req.auth))));
otRouter.post('/surgeries/:id/recovery-discharge', validateBody(otRecoveryDischargeSchema), wrap(async (req, res) => sendSuccess(req, res, await otService.recoveryDischarge(req.params.id, req.body, req.auth))));
