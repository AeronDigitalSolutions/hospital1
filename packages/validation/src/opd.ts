import { z } from 'zod';

/** Request schemas for appointments, OPD consultation and the patient app (phase 1). */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use date format YYYY-MM-DD');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use time format HH:MM (24h)');
const id = z.string().trim().min(1).max(100);

// ---------------------------------------------------------------- Scheduling
export const doctorScheduleSlotSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: time,
    endTime: time,
    slotMinutes: z.number().int().min(5).max(120).default(15),
    patientsPerSlot: z.number().int().min(1).max(20).default(1),
  })
  .refine((s) => s.startTime < s.endTime, { message: 'startTime must be before endTime', path: ['endTime'] });

export const setDoctorScheduleSchema = z.object({
  sessions: z.array(doctorScheduleSlotSchema).max(28),
});

export const doctorLeaveSchema = z.object({
  date,
  reason: z.string().trim().max(200).optional(),
});

export const availabilityQuerySchema = z.object({
  doctorId: id,
  date,
});

// --------------------------------------------------------------- Appointments
export const bookAppointmentSchema = z.object({
  patientId: id,
  doctorId: id,
  date,
  time,
  reason: z.string().trim().min(2, 'Reason for visit is required').max(500),
});

export const patientBookAppointmentSchema = bookAppointmentSchema.omit({ patientId: true });

export const rescheduleAppointmentSchema = z.object({ date, time });

export const cancelAppointmentSchema = z.object({
  reason: z.string().trim().min(2, 'Please give a reason').max(300),
});

export const appointmentListQuerySchema = z.object({
  date: date.optional(),
  doctorId: id.optional(),
  patientId: id.optional(),
  status: z.enum(['SCHEDULED', 'CHECKED_IN', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export const queueQuerySchema = z.object({
  doctorId: id,
  date: date.optional(),
});

// -------------------------------------------------------------- Consultation
const optInt = (min: number, max: number) => z.number().int().min(min).max(max).optional().nullable();
const optNum = (min: number, max: number) => z.number().min(min).max(max).optional().nullable();

export const recordVitalsSchema = z
  .object({
    heartRate: optInt(20, 250),
    bloodPressureSystolic: optInt(50, 300),
    bloodPressureDiastolic: optInt(20, 200),
    respiratoryRate: optInt(4, 80),
    temperature: optNum(30, 110), // °C (30-45) or °F (86-110)
    spo2: optInt(40, 100),
    painScore: optInt(0, 10),
    heightCm: optNum(30, 250),
    weightKg: optNum(0.5, 350),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .refine((v) => Object.entries(v).some(([k, val]) => k !== 'notes' && val !== null && val !== undefined), {
    message: 'Enter at least one vital sign',
  });

export const consultationNoteSchema = z.object({
  chiefComplaint: z.string().trim().max(2000).optional().nullable(),
  history: z.string().trim().max(5000).optional().nullable(),
  examination: z.string().trim().max(5000).optional().nullable(),
  plan: z.string().trim().max(5000).optional().nullable(),
});

export const addDiagnosisSchema = z.object({
  icd10Code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(300),
  type: z.enum(['PROVISIONAL', 'FINAL', 'DIFFERENTIAL']).default('PROVISIONAL'),
});

export const opdPrescriptionItemSchema = z.object({
  medicineId: z.string().trim().max(100).optional().nullable(),
  medicineName: z.string().trim().min(1, 'Medicine name is required').max(200),
  dosage: z.string().trim().min(1, 'Dosage is required (e.g. 500 mg)').max(100),
  frequency: z.string().trim().min(1, 'Frequency is required (e.g. 1-0-1)').max(100),
  durationDays: z.number().int().min(1).max(365),
  route: z.string().trim().max(30).default('ORAL'),
  instructions: z.string().trim().max(300).optional().nullable(),
});

export const opdPrescriptionSchema = z.object({
  items: z.array(opdPrescriptionItemSchema).min(1, 'Add at least one medicine').max(30),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const completeConsultationSchema = z.object({
  advice: z.string().trim().max(3000).optional().nullable(),
  followUpDate: date.optional().nullable(),
});

// ---------------------------------------------------------- Patient sign-in
/** Indian mobile numbers; normalised server-side to +91XXXXXXXXXX. */
export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .refine((v) => /^(\+91|91|0)?[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit Indian mobile number');

export const otpRequestSchema = z.object({ phone: phoneSchema });

export const otpVerifySchema = z.object({
  phone: phoneSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const patientSelfRegisterSchema = z.object({
  registrationToken: z.string().min(20),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
  dateOfBirth: date,
  email: z.string().trim().email().max(200).optional().nullable(),
  /** Optional: the hospital to register at (id or code). Defaults to the platform's home hospital. */
  hospitalId: z.string().trim().min(1).max(64).optional(),
  consentToDataProcessing: z.literal(true, {
    errorMap: () => ({ message: 'Consent is required to create a health record' }),
  }),
});

export const patientLinkSchema = z.object({
  registrationToken: z.string().min(20),
  patientId: id,
  dateOfBirth: date,
});

export const deleteAccountSchema = z.object({
  confirm: z.literal('DELETE', { errorMap: () => ({ message: "Type DELETE to confirm" }) }),
});

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;
export type RecordVitalsInput = z.infer<typeof recordVitalsSchema>;
export type ConsultationNoteInput = z.infer<typeof consultationNoteSchema>;
export type OpdPrescriptionInput = z.infer<typeof opdPrescriptionSchema>;

// ------------------------------------------------------------- Lab / imaging
export const labOrderSchema = z.object({
  investigationIds: z.array(id).min(1, 'Select at least one test').max(30),
  urgency: z.enum(['ROUTINE', 'URGENT', 'STAT']).default('ROUTINE'),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const labCollectSchema = z.object({
  itemIds: z.array(id).min(1).max(30).optional(),
});

export const labResultsSchema = z.object({
  results: z
    .array(
      z.object({
        parameter: z.string().trim().min(1).max(120),
        value: z.string().trim().min(1, 'Enter a value').max(200),
        unit: z.string().trim().max(40).optional().nullable(),
        referenceRange: z.string().trim().max(80).optional().nullable(),
      })
    )
    .min(1, 'Enter at least one result')
    .max(60),
  comment: z.string().trim().max(1000).optional().nullable(),
});

export const labCancelSchema = z.object({ reason: z.string().trim().min(2).max(300) });

export const radiologyOrderSchema = z.object({
  investigationId: id,
  urgency: z.enum(['ROUTINE', 'URGENT', 'STAT']).default('ROUTINE'),
  clinicalNotes: z.string().trim().max(1000).optional().nullable(),
});

export const radiologyScheduleSchema = z.object({ scheduledAt: z.string().datetime({ offset: true }) });

export const radiologyReportSchema2 = z.object({
  findings: z.string().trim().min(5, 'Enter the findings').max(10000),
  impression: z.string().trim().min(2, 'Enter the impression').max(3000),
});

export const pushTokenSchema = z.object({
  token: z.string().trim().max(200),
  platform: z.enum(['ios', 'android']),
});

// ------------------------------------------------------------- Pharmacy
export const stockReceiptSchema = z.object({
  supplier: z.string().trim().min(2).max(200),
  supplierInvoice: z.string().trim().max(100).optional().nullable(),
  lines: z
    .array(
      z.object({
        medicineId: id,
        batchNumber: z.string().trim().min(1).max(40),
        expiryDate: date,
        quantity: z.number().int().min(1).max(1_000_000),
        mrp: z.number().min(0).max(1_000_000),
        purchasePrice: z.number().min(0).max(1_000_000),
      })
    )
    .min(1)
    .max(200),
});

export const stockAdjustSchema = z.object({
  quantity: z.number().int().min(-1_000_000).max(1_000_000),
  type: z.enum(['ADJUSTMENT', 'EXPIRY_WRITE_OFF']),
  reason: z.string().trim().min(3).max(300),
});

export const dispenseSchema = z.object({
  lines: z
    .array(z.object({ prescriptionItemId: id, medicineId: id, quantity: z.number().int().min(0).max(10_000) }))
    .min(1)
    .max(50),
});

export const dispenseReturnSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  lines: z.array(z.object({ dispenseItemId: id, quantity: z.number().int().min(0).max(10_000) })).min(1).max(50),
});

// -------------------------------------------------------------- Billing
const chargeSource = z.enum(['CONSULTATION', 'LAB', 'RADIOLOGY', 'PHARMACY', 'SERVICE']);

export const billInvoiceSchema = z.object({
  patientId: id,
  charges: z.array(z.object({ source: chargeSource, sourceRefId: id })).min(1).max(100),
  schemeCode: z.string().trim().max(40).optional().nullable(),
  discount: z.object({ amount: z.number().min(0), reason: z.string().trim().max(300) }).optional().nullable(),
});

export const collectPaymentSchema = z.object({
  amount: z.number().positive().max(10_000_000),
  method: z.enum(['CASH', 'CARD', 'UPI']),
  reference: z.string().trim().max(100).optional().nullable(),
});

export const refundSchema = z.object({
  amount: z.number().positive().max(10_000_000),
  method: z.enum(['CASH', 'CARD', 'UPI', 'ONLINE', 'BANK_TRANSFER']),
  reason: z.string().trim().min(3).max(300),
  reference: z.string().trim().max(100).optional().nullable(),
});

export const cancelInvoiceSchema = z.object({ reason: z.string().trim().min(3).max(300) });
