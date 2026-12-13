import { z } from 'zod';

const id = z.string().trim().min(1).max(100);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use date format YYYY-MM-DD');
const phone = z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Enter a valid phone number');

export const admitSchema = z.object({
  patientId: id,
  bedId: id,
  admittingDoctorId: id,
  reason: z.string().trim().min(3).max(500),
  provisionalDiagnosis: z.string().trim().max(300).optional().nullable(),
  source: z.enum(['OPD', 'EMERGENCY', 'DIRECT', 'REFERRAL']).default('DIRECT'),
  sourceEncounterId: id.optional().nullable(),
  schemeCode: z.string().trim().max(40).optional().nullable(),
  isMlc: z.boolean().default(false),
  attendantName: z.string().trim().max(100).optional().nullable(),
  attendantPhone: phone.optional().nullable(),
});
export type AdmitInput = z.infer<typeof admitSchema>;

export const transferSchema = z.object({ bedId: id, reason: z.string().trim().min(3).max(300) });
export const bedStatusSchema = z.object({ status: z.enum(['AVAILABLE', 'CLEANING', 'MAINTENANCE', 'RESERVED']) });

export const depositSchema = z.object({
  amount: z.number().positive().max(10_000_000),
  method: z.enum(['CASH', 'CARD', 'UPI']),
  reference: z.string().trim().max(100).optional().nullable(),
});

export const ipdNoteSchema = z.object({
  type: z.enum(['PROGRESS_NOTE', 'NURSING_NOTE']),
  text: z.string().trim().min(3).max(5000),
});

export const administerSchema = z.object({
  prescriptionItemId: id,
  scheduledAt: z.string().datetime({ offset: true }),
  status: z.enum(['GIVEN', 'HELD', 'REFUSED']),
  doseGiven: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const ipdDischargeSummarySchema = z.object({
  finalDiagnosis: z.string().trim().min(3).max(1000),
  clinicalCourse: z.string().trim().min(3).max(10000),
  investigationsSummary: z.string().trim().max(5000).optional().nullable(),
  proceduresDone: z.string().trim().max(2000).optional().nullable(),
  dischargeMedications: z
    .array(
      z.object({
        medicineName: z.string().trim().min(1).max(200),
        dosage: z.string().trim().min(1).max(100),
        frequency: z.string().trim().min(1).max(100),
        durationDays: z.number().int().min(1).max(365),
        instructions: z.string().trim().max(300).optional().nullable(),
      })
    )
    .max(30)
    .default([]),
  conditionAtDischarge: z.enum(['STABLE', 'IMPROVED', 'UNCHANGED', 'CRITICAL', 'EXPIRED']).default('STABLE'),
  followUpDate: date.optional().nullable(),
  followUpAdvice: z.string().trim().max(2000).optional().nullable(),
});
export type IpdDischargeSummaryInput = z.infer<typeof ipdDischargeSummarySchema>;

export const initiateDischargeSchema = z.object({
  dischargeType: z.enum(['NORMAL', 'LAMA', 'REFERRED', 'DEATH', 'ABSCONDED']).default('NORMAL'),
});
export const cancelAdmissionSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export const creditApprovalSchema = z.object({ reason: z.string().trim().min(3).max(300) });
