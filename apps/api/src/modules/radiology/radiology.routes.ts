import { Router, Request, Response, NextFunction } from 'express';
import { radiologyScheduleSchema, radiologyReportSchema2, labCancelSchema } from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { radiologyService, toRadiologyDto } from './radiology.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const radiologyRouter = Router();
radiologyRouter.use(authenticate());

radiologyRouter.get('/worklist', requirePermission('RADIOLOGY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.worklist({
    status: req.query.status as string | undefined,
    modality: req.query.modality as string | undefined,
    search: req.query.search as string | undefined,
  }));
}));
radiologyRouter.get('/orders/:id', requirePermission('RADIOLOGY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, toRadiologyDto(await radiologyService.get(req.params.id)));
}));
radiologyRouter.post('/orders/:id/schedule', requirePermission('RADIOLOGY.WRITE'), validateBody(radiologyScheduleSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.schedule(req.params.id, req.body.scheduledAt, req.auth));
}));
radiologyRouter.post('/orders/:id/start', requirePermission('RADIOLOGY.WRITE'), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.start(req.params.id, req.auth));
}));
radiologyRouter.post('/orders/:id/report', requirePermission('RADIOLOGY.WRITE'), validateBody(radiologyReportSchema2), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.report(req.params.id, req.body, req.auth));
}));
radiologyRouter.post('/orders/:id/images/lookup', requirePermission('RADIOLOGY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.findImages(req.params.id, req.auth));
}));
radiologyRouter.post('/orders/:id/cancel', requirePermission('RADIOLOGY.WRITE'), validateBody(labCancelSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.cancel(req.params.id, req.body.reason, req.auth));
}));
