import { z } from 'zod';

export const createAppointmentSchema = z.object({
  patientId: z.string().uuid('Valid patient ID is required'),
  doctorId: z.string().min(1, 'Doctor is required'),
  departmentId: z.string().min(1, 'Department is required'),
  appointmentDate: z.string().min(1, 'Appointment date is required'),
  timeSlot: z.string().min(1, 'Time slot is required'),
  reason: z.string().min(2, 'Reason for visit is required'),
});

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

export const vitalSignsSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  heartRate: z.number().int().min(30).max(250).optional().nullable(),
  bloodPressureSystolic: z.number().int().min(50).max(300).optional().nullable(),
  bloodPressureDiastolic: z.number().int().min(30).max(200).optional().nullable(),
  respiratoryRate: z.number().int().min(5).max(60).optional().nullable(),
  temperature: z.number().min(90).max(110).optional().nullable(),
  spo2: z.number().int().min(50).max(100).optional().nullable(),
  painScore: z.number().int().min(0).max(10).optional().nullable(),
  heightCm: z.number().min(30).max(250).optional().nullable(),
  weightKg: z.number().min(1).max(350).optional().nullable(),
  notes: z.string().optional().nullable(),
});

export type VitalSignsInput = z.infer<typeof vitalSignsSchema>;

export const clinicalNoteSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  noteType: z.enum([
    'CHIEF_COMPLAINT',
    'HISTORY',
    'EXAMINATION',
    'PROGRESS_NOTE',
    'NURSING_NOTE',
  ]),
  title: z.string().min(2, 'Note title is required'),
  subjective: z.string().optional().nullable(),
  objective: z.string().optional().nullable(),
  assessment: z.string().optional().nullable(),
  plan: z.string().optional().nullable(),
});

export type ClinicalNoteInput = z.infer<typeof clinicalNoteSchema>;

export const clinicalDiagnosisSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  icd10Code: z.string().min(1, 'ICD-10 code is required'),
  name: z.string().min(2, 'Diagnosis name is required'),
  type: z.enum(['PROVISIONAL', 'FINAL', 'DIFFERENTIAL']).default('PROVISIONAL'),
  clinicalStatus: z.enum(['ACTIVE', 'RESOLVED']).default('ACTIVE'),
});

export type ClinicalDiagnosisInput = z.infer<typeof clinicalDiagnosisSchema>;

export const prescriptionItemSchema = z.object({
  medicineId: z.string().optional().nullable(),
  medicineName: z.string().min(1, 'Medicine name is required'),
  dosage: z.string().min(1, 'Dosage is required (e.g. 500 mg)'),
  frequency: z.string().min(1, 'Frequency is required (e.g. TDS)'),
  durationDays: z.number().int().min(1, 'Duration must be at least 1 day'),
  route: z.string().default('ORAL'),
  instructions: z.string().optional().nullable(),
});

export const createPrescriptionSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  doctorId: z.string().min(1),
  notes: z.string().optional().nullable(),
  items: z.array(prescriptionItemSchema).min(1, 'At least one medicine is required'),
});

export type CreatePrescriptionInput = z.infer<typeof createPrescriptionSchema>;

export const createLabOrderSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  doctorId: z.string().min(1),
  urgency: z.enum(['ROUTINE', 'URGENT', 'STAT']).default('ROUTINE'),
  notes: z.string().optional().nullable(),
  tests: z.array(z.string().min(1)).min(1, 'Select at least one laboratory investigation'),
});

export type CreateLabOrderInput = z.infer<typeof createLabOrderSchema>;

export const labResultEntrySchema = z.object({
  labOrderItemId: z.string().uuid(),
  parameter: z.string().min(1),
  value: z.string().min(1, 'Result value is required'),
  unit: z.string().optional().nullable(),
  referenceRange: z.string().optional().nullable(),
  flag: z.enum(['NORMAL', 'LOW', 'HIGH', 'CRITICAL']).default('NORMAL'),
});

export type LabResultEntryInput = z.infer<typeof labResultEntrySchema>;

export const createRadiologyOrderSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  doctorId: z.string().min(1),
  modality: z.enum(['XRAY', 'CT', 'MRI', 'ULTRASOUND']),
  procedureName: z.string().min(2, 'Procedure name is required'),
  urgency: z.enum(['ROUTINE', 'URGENT', 'STAT']).default('ROUTINE'),
  clinicalNotes: z.string().optional().nullable(),
});

export type CreateRadiologyOrderInput = z.infer<typeof createRadiologyOrderSchema>;

export const radiologyReportSchema = z.object({
  orderId: z.string().uuid(),
  findings: z.string().min(2, 'Radiological findings are required'),
  impression: z.string().min(2, 'Impression is required'),
});

export type RadiologyReportInput = z.infer<typeof radiologyReportSchema>;

export const emergencyTriageSchema = z.object({
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  acuity: z.enum(['RED_RESUSCITATION', 'AMBER_URGENT', 'GREEN_ROUTINE']),
  arrivalMode: z.enum(['AMBULANCE', 'WALK_IN', 'POLICE']).default('WALK_IN'),
  chiefComplaint: z.string().min(2, 'Chief complaint is required'),
  gcsScore: z.number().int().min(3).max(15).optional().nullable(),
  heartRate: z.number().optional().nullable(),
  systolicBp: z.number().optional().nullable(),
  spo2: z.number().optional().nullable(),
  disposition: z.enum(['ADMIT_IPD', 'ADMIT_ICU', 'OT_SURGERY', 'DISCHARGED', 'REFERRED']).optional().nullable(),
});

export type EmergencyTriageInput = z.infer<typeof emergencyTriageSchema>;

export const medicationAdministrationSchema = z.object({
  prescriptionItemId: z.string().uuid(),
  patientId: z.string().uuid(),
  nurseId: z.string().min(1),
  doseGiven: z.string().min(1),
  status: z.enum(['GIVEN', 'HELD', 'REFUSED']).default('GIVEN'),
  notes: z.string().optional().nullable(),
});

export type MedicationAdministrationInput = z.infer<typeof medicationAdministrationSchema>;

export const operationBookingSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid(),
  surgeonId: z.string().min(1),
  procedureName: z.string().min(2),
  scheduledDate: z.string().min(1),
  otRoom: z.string().min(1),
  anaesthesiaType: z.enum(['GENERAL', 'SPINAL', 'LOCAL', 'SEDATION']).default('GENERAL'),
});

export type OperationBookingInput = z.infer<typeof operationBookingSchema>;

export const dischargeSummarySchema = z.object({
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  attendingDoctorId: z.string().min(1),
  admissionDate: z.string().min(1),
  dischargeDate: z.string().min(1),
  finalDiagnosis: z.string().min(2, 'Final diagnosis is required'),
  clinicalCourse: z.string().min(5, 'Clinical course summary is required'),
  dischargeMedications: z.array(prescriptionItemSchema),
  followUpDate: z.string().optional().nullable(),
  followUpAdvice: z.string().optional().nullable(),
  conditionAtDischarge: z.enum(['STABLE', 'IMPROVED', 'CRITICAL']).default('STABLE'),
});

export type DischargeSummaryInput = z.infer<typeof dischargeSummarySchema>;
