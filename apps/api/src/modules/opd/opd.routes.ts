import { Router, Request, Response, NextFunction } from 'express';
import {
  recordVitalsSchema,
  consultationNoteSchema,
  addDiagnosisSchema,
  opdPrescriptionSchema,
  completeConsultationSchema,
  labOrderSchema,
  radiologyOrderSchema,
} from '@chikitsaalye/validation';
import { labService } from '../lab/lab.service.js';
import { radiologyService } from '../radiology/radiology.service.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { opdService } from './opd.service.js';

export const opdRouter = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

opdRouter.use(authenticate(), requirePermission('OPD.ACCESS'));

// Doctor calls a checked-in patient
opdRouter.post('/appointments/:appointmentId/start', requirePermission('ENCOUNTER.UPDATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.start(req.params.appointmentId, req.auth));
}));

opdRouter.get('/encounters/:encounterId', requirePermission('ENCOUNTER.READ'), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.getConsultation(req.params.encounterId, req.auth));
}));

// Nurses and doctors (both hold ENCOUNTER.UPDATE)
opdRouter.post('/encounters/:encounterId/vitals', requirePermission('ENCOUNTER.UPDATE'), validateBody(recordVitalsSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.recordVitals(req.params.encounterId, req.body, req.auth), 201);
}));

// Doctor-only actions: writing notes, diagnoses and prescriptions requires ENCOUNTER.CREATE
// (held by doctors, not by nurses or the desk).
opdRouter.put('/encounters/:encounterId/note', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), validateBody(consultationNoteSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.saveNote(req.params.encounterId, req.body, req.auth));
}));
opdRouter.post('/encounters/:encounterId/diagnoses', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), validateBody(addDiagnosisSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.addDiagnosis(req.params.encounterId, req.body, req.auth), 201);
}));
opdRouter.delete('/encounters/:encounterId/diagnoses/:diagnosisId', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.removeDiagnosis(req.params.encounterId, req.params.diagnosisId, req.auth));
}));
opdRouter.post('/encounters/:encounterId/prescriptions', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), idempotencyMiddleware(), validateBody(opdPrescriptionSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.prescribe(req.params.encounterId, req.body, req.auth), 201);
}));
opdRouter.post('/encounters/:encounterId/prescriptions/:prescriptionId/cancel', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.cancelPrescription(req.params.encounterId, req.params.prescriptionId, req.auth));
}));
opdRouter.post('/encounters/:encounterId/complete', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), validateBody(completeConsultationSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await opdService.complete(req.params.encounterId, req.body, req.auth));
}));

// Investigations ordered by the doctor during the visit
opdRouter.get('/encounters/:encounterId/orders', requirePermission('ENCOUNTER.READ'), wrap(async (req, res) => {
  const [lab, imaging] = await Promise.all([
    labService.forEncounter(req.params.encounterId),
    radiologyService.forEncounter(req.params.encounterId),
  ]);
  sendSuccess(req, res, { lab, imaging });
}));
opdRouter.get('/catalogue', requirePermission('ENCOUNTER.READ'), wrap(async (req, res) => {
  const [lab, imaging] = await Promise.all([labService.catalogue('LAB'), labService.catalogue('IMAGING')]);
  sendSuccess(req, res, { lab, imaging });
}));
opdRouter.post('/encounters/:encounterId/lab-orders', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), idempotencyMiddleware(), validateBody(labOrderSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await labService.order(req.params.encounterId, req.body, req.auth), 201);
}));
opdRouter.post('/encounters/:encounterId/radiology-orders', requirePermission('ENCOUNTER.CREATE', 'ENCOUNTER.UPDATE'), idempotencyMiddleware(), validateBody(radiologyOrderSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await radiologyService.order(req.params.encounterId, req.body, req.auth), 201);
}));
