import { Router, Request, Response, NextFunction } from 'express';
import {
  otpRequestSchema,
  otpVerifySchema,
  patientSelfRegisterSchema,
  patientLinkSchema,
  patientBookAppointmentSchema,
  cancelAppointmentSchema,
  rescheduleAppointmentSchema,
  availabilityQuerySchema,
  deleteAccountSchema,
  pushTokenSchema,
} from '@chikitsaalye/validation';
import { labService, toLabOrderDto } from '../lab/lab.service.js';
import { radiologyService, toRadiologyDto } from '../radiology/radiology.service.js';
import { listNotifications, markRead, registerPushToken, unregisterPushToken } from '../notifications/notifications.service.js';
import { ValidationError } from '../../middleware/errors.js';
import { paymentsService } from '../payments/payments.service.js';
import { billingService, toInvoiceDto } from '../billing/billing.service.js';
import { ipdService } from '../ipd/ipd.service.js';
import { prisma } from '@chikitsaalye/database';
import { authenticate } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { idempotencyMiddleware } from '../../middleware/idempotency.js';
import { ForbiddenError, NotFoundError } from '../../middleware/errors.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { patientAuthService } from './patient-auth.service.js';
import { appointmentsService } from '../appointments/appointments.service.js';
import { opdService } from '../opd/opd.service.js';
import { patientsService } from '../patients/patients.service.js';
import { localDate, dateOnly } from '../../lib/facility-time.js';
import { phrRouter } from '../integrations/abdm/phr.routes.js';
import { currentHospitalSettings } from '../../services/hospital-settings.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

const ctx = (req: Request) => ({ ipAddress: req.ip, userAgent: req.get('user-agent'), requestId: req.requestId });

// ============================================================================
// /api/v1/auth/patient  (public: OTP sign-in for the patient app)
// ============================================================================
export const patientAuthRouter = Router();

// Strict per phone number; generous per IP because many patients share carrier/hospital IPs.
// (The OTP service also enforces 5 codes per number per hour and 5 attempts per code.)
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, maxPerIp: 300, keyPrefix: 'otp', keyFromBody: 'phone' });

patientAuthRouter.post('/otp/request', validateBody(otpRequestSchema), otpLimiter, wrap(async (req, res) => {
  sendSuccess(req, res, await patientAuthService.requestOtp(req.body.phone, ctx(req)));
}));
patientAuthRouter.post('/otp/verify', validateBody(otpVerifySchema), otpLimiter, wrap(async (req, res) => {
  sendSuccess(req, res, await patientAuthService.verifyOtp(req.body.phone, req.body.code, ctx(req)));
}));
patientAuthRouter.post('/register', validateBody(patientSelfRegisterSchema), wrap(async (req, res) => {
  const { registrationToken, ...input } = req.body;
  sendSuccess(req, res, await patientAuthService.register(registrationToken, input, ctx(req)), 201);
}));
patientAuthRouter.post('/link', validateBody(patientLinkSchema), otpLimiter, wrap(async (req, res) => {
  sendSuccess(req, res, await patientAuthService.linkExisting(req.body.registrationToken, req.body.patientId, req.body.dateOfBirth, ctx(req)));
}));

// ============================================================================
// /api/v1/me  (signed-in patient: everything is scoped to their own record)
// ============================================================================
export const meRouter = Router();

meRouter.use(authenticate(), (req, _res, next) => {
  if (!req.auth?.roles.includes('PATIENT') || !req.auth.patientId) {
    return next(new ForbiddenError('This section is for patient accounts'));
  }
  return next();
});

const pid = (req: Request) => req.auth!.patientId as string;

// "My hospitals": the person's registrations across hospitals; the app picks one with X-Hospital-Id.
meRouter.get('/hospitals', wrap(async (req, res) => {
  sendSuccess(req, res, await patientAuthService.myHospitals(req.auth!));
}));
meRouter.post('/hospitals/:hospitalId/register', idempotencyMiddleware(), wrap(async (req, res) => {
  const out = await patientAuthService.registerAtHospital(req.auth!, req.params.hospitalId, ctx(req));
  sendSuccess(req, res, out, out.created ? 201 : 200);
}));

// ABDM PHR (P1-P4): ABHA address sign-in, linking, consents, subscriptions, lockers
meRouter.use('/abha', phrRouter);

meRouter.get('/profile', wrap(async (req, res) => {
  const p = await patientsService.getPatientById(pid(req), req.auth);
  const h = await currentHospitalSettings();
  sendSuccess(req, res, {
    id: p.id,
    uhid: p.uhid,
    fullName: p.fullName,
    firstName: p.firstName,
    lastName: p.lastName,
    gender: p.gender,
    dateOfBirth: p.dateOfBirth.slice(0, 10),
    ageYears: p.ageYears,
    bloodGroup: p.bloodGroup,
    phone: p.primaryPhone,
    abhaNumber: (p.identifiers || []).find((i) => i.type === 'ABHA_NUMBER')?.value ?? null,
    allergies: (p.allergies || []).filter((a) => a.status === 'ACTIVE').map((a) => ({ allergen: a.allergen, severity: a.severity })),
    // The hospital this registration (UHID) belongs to.
    hospital: { id: h.id, code: h.code, name: h.name, shortName: h.shortName, city: h.city, phone: h.phone, logoUrl: h.logoUrl },
  });
}));

// Directory for booking
meRouter.get('/departments', wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.listDepartmentsWithDoctors());
}));
meRouter.get('/doctors', wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.listBookableDoctors(req.query.departmentId as string | undefined));
}));
meRouter.get('/availability', validateQuery(availabilityQuerySchema), wrap(async (req, res) => {
  const q = req.query as unknown as { doctorId: string; date: string };
  sendSuccess(req, res, await appointmentsService.getAvailability(q.doctorId, q.date));
}));

// Appointments
meRouter.get('/appointments', wrap(async (req, res) => {
  const scope = req.query.scope === 'past' ? 'past' : 'upcoming';
  const today = dateOnly(localDate());
  const rows = await prisma.appointment.findMany({
    where: {
      patientId: pid(req),
      ...(scope === 'upcoming'
        ? { appointmentDate: { gte: today }, status: { in: ['SCHEDULED', 'CHECKED_IN', 'IN_CONSULTATION'] } }
        : { OR: [{ appointmentDate: { lt: today } }, { status: { in: ['COMPLETED', 'CANCELLED', 'NO_SHOW'] } }] }),
    },
    orderBy: scope === 'upcoming' ? [{ slotStart: 'asc' }] : [{ slotStart: 'desc' }],
    take: 50,
    select: { id: true },
  });
  const items = await Promise.all(rows.map((r) => appointmentsService.get(r.id)));
  sendSuccess(req, res, items);
}));
meRouter.post('/appointments', idempotencyMiddleware(), validateBody(patientBookAppointmentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.book({ ...req.body, patientId: pid(req) }, { source: 'APP', auth: req.auth }), 201);
}));
meRouter.get('/appointments/:id', wrap(async (req, res) => {
  const a = await appointmentsService.get(req.params.id);
  if (a.patient.id !== pid(req)) throw new NotFoundError('Appointment not found');
  sendSuccess(req, res, a);
}));
meRouter.get('/appointments/:id/queue', wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.queuePosition(req.params.id, pid(req)));
}));
meRouter.post('/appointments/:id/cancel', validateBody(cancelAppointmentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.cancel(req.params.id, req.body.reason, req.auth, { patientId: pid(req) }));
}));
meRouter.post('/appointments/:id/reschedule', validateBody(rescheduleAppointmentSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await appointmentsService.reschedule(req.params.id, req.body.date, req.body.time, req.auth, { patientId: pid(req) }));
}));

// Online payment of the consultation fee
meRouter.get('/appointments/:id/payment', wrap(async (req, res) => {
  sendSuccess(req, res, { ...(await paymentsService.status(req.params.id, pid(req))), onlinePaymentEnabled: await paymentsService.isEnabled() });
}));
meRouter.post('/appointments/:id/payment', wrap(async (req, res) => {
  sendSuccess(req, res, await paymentsService.startPayment(req.params.id, pid(req), req.auth), 201);
}));

// Bills and receipts
meRouter.get('/bills', wrap(async (req, res) => {
  const bills = await billingService.list({ patientId: pid(req) });
  sendSuccess(req, res, bills.map((b) => ({ ...b, discountReason: undefined, payments: b.payments.map((p) => ({ ...p, reference: undefined })) })));
}));
meRouter.get('/bills/:id', wrap(async (req, res) => {
  sendSuccess(req, res, { ...toInvoiceDto(await billingService.get(req.params.id, { patientId: pid(req) }), { patientView: true }), onlinePaymentEnabled: await paymentsService.isEnabled() });
}));
meRouter.post('/bills/:id/payment', wrap(async (req, res) => {
  sendSuccess(req, res, await paymentsService.startInvoicePayment(req.params.id, pid(req), req.auth), 201);
}));

// Hospital stays
meRouter.get('/admissions', wrap(async (req, res) => {
  const rows = await ipdService.list({ patientId: pid(req), status: undefined });
  const past = await ipdService.list({ patientId: pid(req), status: 'DISCHARGED' });
  sendSuccess(req, res, [...rows, ...past].map((a) => ({ ...a, attendant: undefined, isMlc: undefined })));
}));
meRouter.get('/admissions/:id', wrap(async (req, res) => {
  const a = await ipdService.get(req.params.id, { patientId: pid(req) });
  const bill = await ipdService.runningBill(a.id);
  sendSuccess(req, res, {
    ...a,
    attendant: undefined,
    isMlc: undefined,
    estimate: { final: bill.final, total: bill.total, deposits: bill.deposits, invoiceId: bill.invoice?.id ?? null },
  });
}));
meRouter.get('/admissions/:id/discharge-summary', wrap(async (req, res) => {
  sendSuccess(req, res, await ipdService.getSummary(req.params.id, { patientId: pid(req), finalOnly: true }));
}));

// Visits & prescriptions (read-only)
meRouter.get('/visits', wrap(async (req, res) => {
  const rows = await prisma.encounter.findMany({
    where: { patientId: pid(req), deletedAt: null, status: { not: 'CANCELLED' } },
    orderBy: { startTime: 'desc' },
    take: 100,
    include: { attendingDoctor: { select: { fullName: true } } },
  });
  sendSuccess(
    req,
    res,
    rows.map((e) => ({
      id: e.id,
      encounterNumber: e.encounterNumber,
      type: e.type,
      status: e.status,
      department: e.department,
      reasonForVisit: e.reasonForVisit,
      date: e.startTime.toISOString(),
      doctorName: e.attendingDoctor?.fullName ?? null,
    }))
  );
}));
meRouter.get('/visits/:encounterId', wrap(async (req, res) => {
  const enc = await prisma.encounter.findFirst({ where: { id: req.params.encounterId, patientId: pid(req), deletedAt: null } });
  if (!enc) throw new NotFoundError('Visit not found');
  const c = await opdService.getConsultation(enc.id, req.auth);
  // Patients see the outcome of the visit; internal working notes (history/examination) stay clinical-only.
  sendSuccess(req, res, {
    encounter: c.encounter,
    vitals: c.vitals,
    chiefComplaint: c.note?.chiefComplaint ?? null,
    diagnoses: c.diagnoses,
    prescriptions: c.prescriptions,
    advice: c.encounter.advice,
    followUpDate: c.encounter.followUpDate,
  });
}));
meRouter.get('/prescriptions', wrap(async (req, res) => {
  const rows = await prisma.clinicalPrescription.findMany({
    where: { patientId: pid(req), status: { not: 'CANCELLED' } },
    include: { items: true },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  sendSuccess(
    req,
    res,
    rows.map((rx) => ({
      id: rx.id,
      prescriptionNumber: rx.prescriptionNumber,
      encounterId: rx.encounterId,
      status: rx.status,
      notes: rx.notes,
      createdAt: rx.createdAt.toISOString(),
      items: rx.items.map((i) => ({
        medicineName: i.medicineName,
        dosage: i.dosage,
        frequency: i.frequency,
        durationDays: i.durationDays,
        route: i.route,
        instructions: i.instructions,
      })),
    }))
  );
}));

// Lab and imaging reports (only verified / reported results are shown)
meRouter.get('/reports', wrap(async (req, res) => {
  const [lab, imaging] = await Promise.all([labService.forPatient(pid(req)), radiologyService.forPatient(pid(req))]);
  sendSuccess(req, res, { lab, imaging });
}));
meRouter.get('/reports/lab/:id', wrap(async (req, res) => {
  sendSuccess(req, res, toLabOrderDto(await labService.get(req.params.id, { patientId: pid(req) }), { patientView: true }));
}));
meRouter.get('/reports/imaging/:id', wrap(async (req, res) => {
  sendSuccess(req, res, toRadiologyDto(await radiologyService.get(req.params.id, { patientId: pid(req) }), { patientView: true }));
}));

// Notifications and push registration
meRouter.get('/notifications', wrap(async (req, res) => {
  sendSuccess(req, res, await listNotifications({ userId: req.auth!.userId, patientId: pid(req) }));
}));
meRouter.post('/notifications/:id/read', wrap(async (req, res) => {
  await markRead({ userId: req.auth!.userId, patientId: pid(req) }, req.params.id === 'all' ? 'all' : req.params.id);
  sendSuccess(req, res, { ok: true });
}));
meRouter.post('/push-tokens', validateBody(pushTokenSchema), wrap(async (req, res) => {
  try {
    await registerPushToken(req.auth!.userId, req.body.token, req.body.platform);
  } catch (e) {
    throw new ValidationError(e instanceof Error ? e.message : 'Invalid push token');
  }
  sendSuccess(req, res, { ok: true }, 201);
}));
meRouter.delete('/push-tokens', validateBody(pushTokenSchema), wrap(async (req, res) => {
  await unregisterPushToken(req.auth!.userId, req.body.token);
  sendSuccess(req, res, { ok: true });
}));

// Store-required in-app account deletion
meRouter.delete('/account', validateBody(deleteAccountSchema), wrap(async (req, res) => {
  sendSuccess(req, res, await patientAuthService.deleteAccount(req.auth!.userId, ctx(req)));
}));
