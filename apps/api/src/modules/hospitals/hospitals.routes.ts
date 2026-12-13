import { Router, Request, Response, NextFunction } from 'express';
import { createHospitalSchema, updateHospitalSchema, hospitalMemberSchema } from '@chikitsaalye/validation';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { hospitalsService } from './hospitals.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

/** /api/v1/admin/hospitals: add and edit hospitals, and who works in each. */
export const hospitalsRouter = Router();
hospitalsRouter.use(authenticate(), requireRole('SUPER_ADMIN', 'HOSPITAL_ADMIN'));

hospitalsRouter.get('/', wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.list(req.auth!))));
hospitalsRouter.post('/', validateBody(createHospitalSchema), wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.create(req.auth!, req.body), 201)));
hospitalsRouter.get('/:id', wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.get(req.auth!, req.params.id))));
hospitalsRouter.patch('/:id', validateBody(updateHospitalSchema), wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.update(req.auth!, req.params.id, req.body))));
hospitalsRouter.get('/:id/members', wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.members(req.auth!, req.params.id))));
hospitalsRouter.post('/:id/members', validateBody(hospitalMemberSchema), wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.addMember(req.auth!, req.params.id, req.body))));
hospitalsRouter.delete('/:id/members/:userId', wrap(async (req, res) => sendSuccess(req, res, await hospitalsService.removeMember(req.auth!, req.params.id, req.params.userId))));
