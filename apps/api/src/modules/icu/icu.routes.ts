import { Router, Request, Response, NextFunction } from 'express';
import { icuObservationSchema, fluidEntrySchema, deviceInsertSchema, deviceRemoveSchema, voidEntrySchema } from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { icuService } from './icu.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const icuRouter = Router();
icuRouter.use(authenticate(), requirePermission('ICU.ACCESS'));

icuRouter.get('/board', wrap(async (req, res) => sendSuccess(req, res, await icuService.board())));
icuRouter.get('/admissions/:id/chart', wrap(async (req, res) => {
  const hours = Number(req.query.hours) || 24;
  sendSuccess(req, res, await icuService.chart(req.params.id, hours));
}));
icuRouter.post('/admissions/:id/observations', validateBody(icuObservationSchema), wrap(async (req, res) => sendSuccess(req, res, await icuService.recordObservation(req.params.id, req.body, req.auth), 201)));
icuRouter.post('/observations/:id/void', validateBody(voidEntrySchema), wrap(async (req, res) => sendSuccess(req, res, await icuService.voidObservation(req.params.id, req.body.reason, req.auth))));
icuRouter.post('/admissions/:id/fluids', validateBody(fluidEntrySchema), wrap(async (req, res) => sendSuccess(req, res, await icuService.addFluid(req.params.id, req.body, req.auth), 201)));
icuRouter.post('/fluids/:id/void', validateBody(voidEntrySchema), wrap(async (req, res) => sendSuccess(req, res, await icuService.voidFluid(req.params.id, req.body.reason, req.auth))));
icuRouter.post('/admissions/:id/devices', validateBody(deviceInsertSchema), wrap(async (req, res) => sendSuccess(req, res, await icuService.insertDevice(req.params.id, req.body, req.auth), 201)));
icuRouter.post('/devices/:id/remove', validateBody(deviceRemoveSchema), wrap(async (req, res) => sendSuccess(req, res, await icuService.removeDevice(req.params.id, req.body, req.auth))));
