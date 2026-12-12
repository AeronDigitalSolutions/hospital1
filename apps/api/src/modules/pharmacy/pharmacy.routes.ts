import { Router, Request, Response, NextFunction } from 'express';
import { stockReceiptSchema, stockAdjustSchema, dispenseSchema, dispenseReturnSchema } from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { pharmacyService } from './pharmacy.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const pharmacyRouter = Router();
pharmacyRouter.use(authenticate());

pharmacyRouter.get('/stock', requirePermission('PHARMACY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.stock({ search: req.query.search as string | undefined, onlyAlerts: req.query.alerts === 'true' }));
}));
pharmacyRouter.post('/stock/receipts', requirePermission('PHARMACY.INVENTORY'), idempotencyMiddleware(), validateBody(stockReceiptSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.receive(req.body, req.auth), 201);
}));
pharmacyRouter.post('/stock/batches/:batchId/adjust', requirePermission('PHARMACY.INVENTORY'), validateBody(stockAdjustSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.adjust(req.params.batchId, req.body, req.auth));
}));
pharmacyRouter.get('/stock/batches/:batchId/ledger', requirePermission('PHARMACY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.ledger(req.params.batchId));
}));
pharmacyRouter.get('/queue', requirePermission('PHARMACY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.queue({ search: req.query.search as string | undefined }));
}));
pharmacyRouter.post('/prescriptions/:prescriptionId/dispense', requirePermission('PHARMACY.DISPENSE'), idempotencyMiddleware(), validateBody(dispenseSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.dispense(req.params.prescriptionId, req.body.lines, req.auth), 201);
}));
pharmacyRouter.get('/dispenses/:id', requirePermission('PHARMACY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.getDispense(req.params.id));
}));
pharmacyRouter.post('/dispenses/:id/return', requirePermission('PHARMACY.DISPENSE'), validateBody(dispenseReturnSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await pharmacyService.returnItems(req.params.id, req.body.lines, req.body.reason, req.auth));
}));
