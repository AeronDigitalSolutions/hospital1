import { Router, Request, Response, NextFunction } from 'express';
import { labCollectSchema, labResultsSchema, labCancelSchema } from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { labService, toLabOrderDto } from './lab.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const labRouter = Router();
labRouter.use(authenticate());

labRouter.get('/catalogue', requirePermission('LAB.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.catalogue('LAB'));
}));
labRouter.get('/imaging-catalogue', requirePermission('RADIOLOGY.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.catalogue('IMAGING'));
}));
labRouter.get('/worklist', requirePermission('LAB.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.worklist({ status: req.query.status as string | undefined, search: req.query.search as string | undefined }));
}));
labRouter.get('/orders/:id', requirePermission('LAB.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, toLabOrderDto(await labService.get(req.params.id)));
}));
labRouter.post('/orders/:id/collect', requirePermission('LAB.WRITE'), validateBody(labCollectSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.collect(req.params.id, req.body.itemIds, req.auth));
}));
labRouter.put('/items/:itemId/results', requirePermission('LAB.WRITE'), validateBody(labResultsSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.enterResults(req.params.itemId, req.body, req.auth));
}));
labRouter.post('/items/:itemId/verify', requirePermission('LAB.VERIFY'), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.verify(req.params.itemId, req.auth));
}));
labRouter.post('/items/:itemId/cancel', requirePermission('LAB.WRITE'), validateBody(labCancelSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.cancelItem(req.params.itemId, req.body.reason, req.auth));
}));
