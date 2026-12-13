import { z } from 'zod';

const id = z.string().trim().min(1).max(100);
const phone = z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Enter a valid phone number');
const optInt = (min: number, max: number) => z.number().int().min(min).max(max).optional().nullable();
const optNum = (min: number, max: number) => z.number().min(min).max(max).optional().nullable();

export const ER_ARRIVAL_MODES = ['WALK_IN', 'AMBULANCE_108', 'AMBULANCE_PRIVATE', 'POLICE', 'REFERRED_IN'] as const;
export const ER_ACUITIES = ['RED', 'YELLOW', 'GREEN'] as const;
/** Danger signs the triage nurse ticks; the first group makes a patient RED, the second YELLOW. */
export const ER_RED_SIGNS = ['AIRWAY_COMPROMISE', 'SEVERE_RESPIRATORY_DISTRESS', 'SHOCK', 'UNRESPONSIVE', 'ACTIVE_SEIZURE', 'MAJOR_TRAUMA', 'CARDIAC_ARREST'] as const;
export const ER_YELLOW_SIGNS = ['CHEST_PAIN', 'SEVERE_PAIN', 'ACTIVE_BLEEDING', 'POISONING', 'PREGNANCY_COMPLICATION', 'ALTERED_SENSORIUM', 'STROKE_SYMPTOMS'] as const;
export const ER_DISPOSITIONS = ['ADMITTED', 'DISCHARGED', 'REFERRED', 'LAMA', 'ABSCONDED', 'DECEASED'] as const;

export const erRegisterSchema = z
  .object({
    patientId: id.optional().nullable(),
    /** Unknown patient (unconscious, no attendant): registered now, identified later. */
    unidentified: z
      .object({
        gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
        estimatedAgeYears: z.number().int().min(0).max(120),
        description: z.string().trim().max(200).optional().nullable(),
      })
      .optional()
      .nullable(),
    arrivalMode: z.enum(ER_ARRIVAL_MODES).default('WALK_IN'),
    broughtBy: z.string().trim().max(100).optional().nullable(),
    broughtByPhone: phone.optional().nullable(),
    referredFrom: z.string().trim().max(200).optional().nullable(),
    chiefComplaint: z.string().trim().min(2).max(500),
    isMlc: z.boolean().default(false),
    policeStation: z.string().trim().max(150).optional().nullable(),
  })
  .refine((v) => Boolean(v.patientId) !== Boolean(v.unidentified), { message: 'Choose a registered patient or register an unknown patient', path: ['patientId'] });
export type ErRegisterInput = z.infer<typeof erRegisterSchema>;

export const erTriageSchema = z.object({
  acuity: z.enum(ER_ACUITIES),
  dangerSigns: z.array(z.enum([...ER_RED_SIGNS, ...ER_YELLOW_SIGNS])).max(20).default([]),
  vitals: z
    .object({
      heartRate: optInt(0, 300),
      bloodPressureSystolic: optInt(0, 300),
      bloodPressureDiastolic: optInt(0, 200),
      respiratoryRate: optInt(0, 80),
      temperature: optNum(25, 45),
      spo2: optInt(0, 100),
      painScore: optInt(0, 10),
    })
    .default({}),
  gcsScore: optInt(3, 15),
  notes: z.string().trim().max(1000).optional().nullable(),
  /** Needed when the acuity chosen is lower than the one the vitals and danger signs suggest. */
  overrideReason: z.string().trim().max(300).optional().nullable(),
});
export type ErTriageInput = z.infer<typeof erTriageSchema>;

export const erAssignSchema = z
  .object({ doctorId: id.optional().nullable(), bedId: id.optional().nullable() })
  .refine((v) => v.doctorId !== undefined || v.bedId !== undefined, { message: 'Choose a doctor or a trolley' });

export const erResuscitationSchema = z.object({
  action: z.enum(['START', 'STOP']),
  outcome: z.string().trim().max(300).optional().nullable(),
});

export const erMlcSchema = z.object({
  policeStation: z.string().trim().min(2).max(150),
  policeInformedAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const erIdentifySchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use date format YYYY-MM-DD').optional().nullable(),
  phone: phone.optional().nullable(),
});

export const erDispositionSchema = z
  .object({
    disposition: z.enum(ER_DISPOSITIONS),
    notes: z.string().trim().max(2000).optional().nullable(),
    referredTo: z.string().trim().max(200).optional().nullable(),
    timeOfDeath: z.string().datetime({ offset: true }).optional().nullable(),
    admit: z
      .object({
        bedId: id,
        admittingDoctorId: id,
        reason: z.string().trim().min(3).max(500),
        provisionalDiagnosis: z.string().trim().max(300).optional().nullable(),
        schemeCode: z.string().trim().max(40).optional().nullable(),
        attendantName: z.string().trim().max(100).optional().nullable(),
        attendantPhone: phone.optional().nullable(),
      })
      .optional()
      .nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.disposition === 'ADMITTED' && !v.admit) ctx.addIssue({ code: 'custom', path: ['admit'], message: 'Choose the bed and admitting doctor' });
    if (v.disposition === 'REFERRED' && !v.referredTo?.trim()) ctx.addIssue({ code: 'custom', path: ['referredTo'], message: 'Enter where the patient is referred to' });
    if (v.disposition === 'DECEASED' && !v.timeOfDeath) ctx.addIssue({ code: 'custom', path: ['timeOfDeath'], message: 'Enter the time of death' });
    if (['LAMA', 'ABSCONDED'].includes(v.disposition) && !v.notes?.trim()) ctx.addIssue({ code: 'custom', path: ['notes'], message: 'Record the circumstances' });
  });
export type ErDispositionInput = z.infer<typeof erDispositionSchema>;

export type Acuity = (typeof ER_ACUITIES)[number];

export interface Vitals {
  heartRate?: number | null;
  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;
  respiratoryRate?: number | null;
  temperature?: number | null;
  spo2?: number | null;
  painScore?: number | null;
}
export interface VitalAlert {
  level: 'RED' | 'YELLOW';
  label: string;
}

/**
 * Warning signs in a set of vitals (adult thresholds). RED: needs immediate attention;
 * YELLOW: abnormal, needs a doctor soon. Temperatures above 45 are taken as °F.
 */
export function vitalAlerts(v: Vitals, gcs?: number | null): VitalAlert[] {
  const out: VitalAlert[] = [];
  const add = (level: 'RED' | 'YELLOW', label: string) => out.push({ level, label });
  const { heartRate: hr, bloodPressureSystolic: sbp, bloodPressureDiastolic: dbp, respiratoryRate: rr, spo2, painScore: pain } = v;
  const temp = v.temperature == null ? null : v.temperature > 45 ? ((v.temperature - 32) * 5) / 9 : v.temperature;
  if (spo2 != null) {
    if (spo2 < 90) add('RED', `SpO₂ ${spo2}%`);
    else if (spo2 < 94) add('YELLOW', `SpO₂ ${spo2}%`);
  }
  if (sbp != null) {
    if (sbp < 90) add('RED', `BP ${sbp}/${dbp ?? '?'}`);
    else if (sbp < 100 || sbp >= 200 || (dbp ?? 0) >= 120) add('YELLOW', `BP ${sbp}/${dbp ?? '?'}`);
  }
  if (hr != null) {
    if (hr < 40 || hr > 140) add('RED', `Pulse ${hr}`);
    else if (hr < 50 || hr > 120) add('YELLOW', `Pulse ${hr}`);
  }
  if (rr != null) {
    if (rr < 8 || rr > 30) add('RED', `Resp ${rr}/min`);
    else if (rr > 24) add('YELLOW', `Resp ${rr}/min`);
  }
  if (temp != null && (temp >= 39.5 || temp < 35)) add('YELLOW', `Temp ${Math.round(temp * 10) / 10}°C`);
  if (gcs != null) {
    if (gcs <= 8) add('RED', `GCS ${gcs}`);
    else if (gcs <= 13) add('YELLOW', `GCS ${gcs}`);
  }
  if (pain != null && pain >= 8) add('YELLOW', `Pain ${pain}/10`);
  return out;
}

/** Acuity the vitals and danger signs point to. The nurse may go higher; going lower needs a reason. */
export function suggestAcuity(v: Vitals, gcs: number | null | undefined, signs: readonly string[]): Acuity {
  const alerts = vitalAlerts(v, gcs);
  if (alerts.some((a) => a.level === 'RED') || signs.some((s) => (ER_RED_SIGNS as readonly string[]).includes(s))) return 'RED';
  if (alerts.length || signs.some((s) => (ER_YELLOW_SIGNS as readonly string[]).includes(s))) return 'YELLOW';
  return 'GREEN';
}

