import { Router, Request, Response, NextFunction } from 'express';
import {
  bookAppointmentSchema,
  rescheduleAppointmentSchema,
  cancelAppointmentSchema,
  appointmentListQuerySchema,
  availabilityQuerySchema,
  queueQuerySchema,
  setDoctorScheduleSchema,
  doctorLeaveSchema,
} from '@chikitsaalye/validation';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { sendSuccess, sendPaginated } from '../../middleware/response-envelope.js';
import { appointmentsService } from './appointments.service.js';

export const appointmentsRouter = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

const READ = 'APPOINTMENT.READ';
const CREATE = 'APPOINTMENT.CREATE';
const UPDATE = 'APPOINTMENT.UPDATE';

appointmentsRouter.use(authenticate());

// Directory & availability
appointmentsRouter.get('/departments', requirePermission(READ), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.listDepartmentsWithDoctors());
}));
appointmentsRouter.get('/doctors', requirePermission(READ), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.listBookableDoctors(req.query.departmentId as string | undefined));
}));
appointmentsRouter.get('/availability', requirePermission(READ), validateQuery(availabilityQuerySchema), wrap(async (req, res) => {
  const q = req.query as unknown as { doctorId: string; date: string };
  sendSuccess(req, res, await appointmentsService.getAvailability(q.doctorId, q.date));
}));

// The doctor profile linked to the signed-in user (null for non-doctors)
appointmentsRouter.get('/my-doctor-profile', wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.doctorProfileForUser(req.auth!.userId));
}));

// Doctor timetables (master data administrators)
appointmentsRouter.get('/schedules/:doctorId', requirePermission(READ), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.getSchedule(req.params.doctorId));
}));
appointmentsRouter.put('/schedules/:doctorId', requirePermission('MASTER_DATA.UPDATE'), validateBody(setDoctorScheduleSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.setSchedule(req.params.doctorId, req.body.sessions, req.auth));
}));
appointmentsRouter.post('/schedules/:doctorId/leave', requirePermission('MASTER_DATA.UPDATE'), validateBody(doctorLeaveSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.addLeave(req.params.doctorId, req.body.date, req.body.reason, req.auth), 201);
}));

// Live queue for a doctor (desk, nurses, doctors)
appointmentsRouter.get('/queue', requirePermission(READ), validateQuery(queueQuerySchema), wrap(async (req, res) => {
  const q = req.query as unknown as { doctorId: string; date?: string };
  sendSuccess(req, res, await appointmentsService.queue(q.doctorId, q.date));
}));

// Appointments
appointmentsRouter.get('/', requirePermission(READ), validateQuery(appointmentListQuerySchema), wrap(async (req, res) => {
  sendPaginated(req, res, await appointmentsService.list(req.query as any));
}));
appointmentsRouter.post('/', requirePermission(CREATE), idempotencyMiddleware(), validateBody(bookAppointmentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.book(req.body, { source: 'DESK', auth: req.auth }), 201);
}));
appointmentsRouter.get('/:id', requirePermission(READ), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.get(req.params.id));
}));
appointmentsRouter.post('/:id/cancel', requirePermission(UPDATE), validateBody(cancelAppointmentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.cancel(req.params.id, req.body.reason, req.auth));
}));
appointmentsRouter.post('/:id/reschedule', requirePermission(UPDATE), validateBody(rescheduleAppointmentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.reschedule(req.params.id, req.body.date, req.body.time, req.auth));
}));
appointmentsRouter.post('/:id/check-in', requirePermission(UPDATE), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.checkIn(req.params.id, req.auth));
}));
appointmentsRouter.post('/:id/no-show', requirePermission(UPDATE), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.markNoShow(req.params.id, req.auth));
}));
