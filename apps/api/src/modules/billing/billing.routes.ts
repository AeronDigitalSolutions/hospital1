import { Router, Request, Response, NextFunction } from 'express';
import { billInvoiceSchema, collectPaymentSchema, refundSchema, cancelInvoiceSchema } from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { billingService, toInvoiceDto } from './billing.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const billingRouter = Router();
billingRouter.use(authenticate());

billingRouter.get('/patients/:patientId/unbilled', requirePermission('BILLING.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await billingService.unbilledCharges(req.params.patientId));
}));
billingRouter.get('/invoices', requirePermission('BILLING.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await billingService.list({
    patientId: req.query.patientId as string | undefined,
    status: req.query.status as string | undefined,
    date: req.query.date as string | undefined,
    refundDue: req.query.refundDue === 'true',
  }));
}));
billingRouter.post('/invoices', requirePermission('BILLING.CREATE'), idempotencyMiddleware(), validateBody(billInvoiceSchema), wrap(async (req, res) => {
  const { patientId, ...input } = req.body;
  const id = await billingService.createInvoice(patientId, input, req.auth);
  sendSuccess(req, res, toInvoiceDto(await billingService.get(id)), 201);
}));
billingRouter.get('/invoices/:id', requirePermission('BILLING.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, toInvoiceDto(await billingService.get(req.params.id)));
}));
billingRouter.post('/invoices/:id/payments', requirePermission('BILLING.COLLECT'), idempotencyMiddleware(), validateBody(collectPaymentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await billingService.collect(req.params.id, req.body, req.auth), 201);
}));
billingRouter.post('/invoices/:id/refunds', requirePermission('BILLING.APPROVE'), idempotencyMiddleware(), validateBody(refundSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await billingService.refund(req.params.id, req.body, req.auth), 201);
}));
billingRouter.post('/invoices/:id/cancel', requirePermission('BILLING.UPDATE'), validateBody(cancelInvoiceSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await billingService.cancel(req.params.id, req.body.reason, req.auth));
}));
billingRouter.get('/reports/daily', requirePermission('BILLING.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await billingService.dailyCollection(req.query.date as string | undefined));
}));
