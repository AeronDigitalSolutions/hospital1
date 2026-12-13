import { Router, Request, Response, NextFunction } from 'express';
import { hasPermission } from '@chikitsaalye/auth';
import {
  admitSchema,
  transferSchema,
  bedStatusSchema,
  depositSchema,
  ipdNoteSchema,
  administerSchema,
  ipdDischargeSummarySchema,
  initiateDischargeSchema,
  cancelAdmissionSchema,
  creditApprovalSchema,
} from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { ForbiddenError } from '../../middleware/errors.js';
import { localDate } from '../../lib/facility-time.js';
import { ipdService } from './ipd.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

/** Passes when the user has at least one of the permissions. */
const requireAny =
  (...perms: string[]) =>
  (req: Request, _res: Response, next: NextFunction) =>
    perms.some((p) => hasPermission(req.auth, p)) ? next() : next(new ForbiddenError(`Requires one of: ${perms.join(', ')}`));

const dateParam = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : localDate());

export const ipdRouter = Router();
ipdRouter.use(authenticate());

// Beds and admission desk
ipdRouter.get('/beds', requireAny('IPD.ACCESS', 'IPD.ADMIT'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.bedBoard())));
ipdRouter.post('/beds/:bedId/status', requirePermission('BED.STATUS_UPDATE'), validateBody(bedStatusSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.setBedStatus(req.params.bedId, req.body.status, req.auth));
}));
ipdRouter.get('/doctors', requireAny('IPD.ACCESS', 'IPD.ADMIT'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.doctors())));
ipdRouter.get('/admissions', requireAny('IPD.ACCESS', 'IPD.ADMIT', 'BILLING.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.list({
    status: req.query.status as string | undefined,
    wardId: req.query.wardId as string | undefined,
    search: req.query.search as string | undefined,
    patientId: req.query.patientId as string | undefined,
  }));
}));
ipdRouter.post('/admissions', requirePermission('IPD.ADMIT'), idempotencyMiddleware(), validateBody(admitSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.admit(req.body, req.auth), 201);
}));
ipdRouter.get('/admissions/:id', requireAny('IPD.ACCESS', 'IPD.ADMIT', 'BILLING.READ'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.get(req.params.id))));
ipdRouter.post('/admissions/:id/transfer', requirePermission('IPD.ACCESS', 'ENCOUNTER.UPDATE'), validateBody(transferSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.transfer(req.params.id, req.body, req.auth));
}));
ipdRouter.post('/admissions/:id/cancel', requirePermission('IPD.ADMIT'), validateBody(cancelAdmissionSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.cancel(req.params.id, req.body.reason, req.auth));
}));

// Money
ipdRouter.post('/admissions/:id/deposits', requirePermission('BILLING.COLLECT'), idempotencyMiddleware(), validateBody(depositSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.collectDeposit(req.params.id, req.body, req.auth), 201);
}));
ipdRouter.get('/admissions/:id/bill', requireAny('IPD.ACCESS', 'BILLING.READ'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.runningBill(req.params.id))));
ipdRouter.post('/admissions/:id/final-bill', requirePermission('BILLING.CREATE'), idempotencyMiddleware(), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.finalBill(req.params.id, req.auth), 201);
}));
ipdRouter.post('/admissions/:id/credit-approval', requirePermission('BILLING.APPROVE'), validateBody(creditApprovalSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.approveCredit(req.params.id, req.body.reason, req.auth));
}));

// Clinical chart (vitals, diagnoses, orders and investigations use the /opd/encounters endpoints)
ipdRouter.get('/admissions/:id/notes', requirePermission('IPD.ACCESS'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.notes(req.params.id))));
ipdRouter.post('/admissions/:id/notes', requirePermission('IPD.ACCESS'), validateBody(ipdNoteSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.addNote(req.params.id, req.body, req.auth), 201);
}));
ipdRouter.get('/admissions/:id/mar', requirePermission('IPD.ACCESS'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.mar(req.params.id, dateParam(req.query.date)))));
ipdRouter.post('/admissions/:id/mar', requirePermission('IPD.ACCESS', 'NURSING.ACCESS'), validateBody(administerSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.administer(req.params.id, req.body, req.auth), 201);
}));
ipdRouter.post('/admissions/:id/orders/:itemId/stop', requirePermission('IPD.ACCESS', 'ENCOUNTER.CREATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.stopOrder(req.params.id, req.params.itemId, req.auth));
}));

// Discharge
ipdRouter.get('/admissions/:id/discharge-summary', requireAny('IPD.ACCESS', 'BILLING.READ'), wrap(async (req, res) => sendSuccess(req, res, await ipdService.getSummary(req.params.id))));
ipdRouter.put('/admissions/:id/discharge-summary', requirePermission('IPD.ACCESS', 'ENCOUNTER.CREATE'), validateBody(ipdDischargeSummarySchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.saveSummary(req.params.id, req.body, req.auth));
}));
ipdRouter.post('/admissions/:id/discharge/initiate', requirePermission('IPD.ACCESS', 'ENCOUNTER.CREATE'), validateBody(initiateDischargeSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.initiateDischarge(req.params.id, req.body.dischargeType, req.auth));
}));
ipdRouter.post('/admissions/:id/discharge/revoke', requirePermission('IPD.ACCESS', 'ENCOUNTER.CREATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.revokeDischarge(req.params.id, req.auth));
}));
ipdRouter.post('/admissions/:id/discharge/complete', requirePermission('IPD.ACCESS', 'ENCOUNTER.UPDATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.completeDischarge(req.params.id, req.auth));
}));
