import { z } from 'zod';

const id = z.string().trim().min(1).max(100);
const text = (max: number) => z.string().trim().max(max);
const instant = z.string().datetime({ offset: true });
const optInt = (min: number, max: number) => z.number().int().min(min).max(max).optional().nullable();

export const OXYGEN_DEVICES = ['ROOM_AIR', 'NASAL_CANNULA', 'FACE_MASK', 'NRBM', 'HFNC', 'NIV', 'VENTILATOR'] as const;
export const ACVPU = ['A', 'C', 'V', 'P', 'U'] as const;
export const FLUID_IN_ROUTES = ['IV', 'ORAL', 'FEED', 'BLOOD'] as const;
export const FLUID_OUT_ROUTES = ['URINE', 'DRAIN', 'NG_ASPIRATE', 'STOOL', 'VOMIT', 'BLOOD_LOSS', 'OTHER'] as const;
export const DEVICE_TYPES = [
  'CENTRAL_LINE',
  'ARTERIAL_LINE',
  'PERIPHERAL_IV',
  'URINARY_CATHETER',
  'ENDOTRACHEAL_TUBE',
  'TRACHEOSTOMY',
  'NASOGASTRIC_TUBE',
  'CHEST_DRAIN',
  'SURGICAL_DRAIN',
] as const;
export const AIRWAY_DEVICES = ['ENDOTRACHEAL_TUBE', 'TRACHEOSTOMY'] as const;

export const icuObservationSchema = z
  .object({
    recordedAt: instant.optional().nullable(),
    heartRate: optInt(0, 300),
    systolic: optInt(0, 300),
    diastolic: optInt(0, 200),
    respiratoryRate: optInt(0, 80),
    spo2: optInt(0, 100),
    temperature: z.number().min(25).max(45).optional().nullable(), // °C
    cvp: optInt(-10, 40),
    gcsEye: optInt(1, 4),
    gcsVerbal: optInt(1, 5),
    gcsMotor: optInt(1, 6),
    intubated: z.boolean().default(false), // verbal scored as "T"
    consciousness: z.enum(ACVPU).optional().nullable(),
    pupils: text(60).optional().nullable(),
    rass: optInt(-5, 4),
    painScore: optInt(0, 10),
    bloodSugar: optInt(10, 1500),
    oxygenDevice: z.enum(OXYGEN_DEVICES).optional().nullable(),
    oxygenFlow: z.number().min(0).max(80).optional().nullable(),
    fio2: optInt(21, 100),
    ventMode: text(30).optional().nullable(),
    peep: optInt(0, 30),
    tidalVolume: optInt(0, 2000),
    setRate: optInt(0, 60),
    peakPressure: optInt(0, 80),
    notes: text(1000).optional().nullable(),
  })
  .refine((v) => v.systolic == null || v.diastolic == null || v.systolic > v.diastolic, { message: 'Systolic must be above diastolic', path: ['systolic'] })
  .refine((v) => v.oxygenDevice !== 'VENTILATOR' || (Boolean(v.ventMode) && v.fio2 != null && v.peep != null), {
    message: 'Ventilator: record mode, FiO₂ and PEEP',
    path: ['ventMode'],
  })
  .refine(
    (v) =>
      [v.heartRate, v.systolic, v.respiratoryRate, v.spo2, v.temperature, v.gcsEye, v.consciousness, v.rass, v.bloodSugar, v.cvp, v.painScore].some(
        (x) => x !== null && x !== undefined
      ),
    { message: 'Record at least one observation', path: ['heartRate'] }
  );
export type IcuObservationInput = z.infer<typeof icuObservationSchema>;

export const fluidEntrySchema = z
  .object({
    at: instant.optional().nullable(),
    direction: z.enum(['IN', 'OUT']),
    route: z.enum([...FLUID_IN_ROUTES, ...FLUID_OUT_ROUTES]),
    volumeMl: z.number().int().min(1).max(20000),
    notes: text(300).optional().nullable(),
  })
  .refine((v) => (v.direction === 'IN' ? (FLUID_IN_ROUTES as readonly string[]).includes(v.route) : (FLUID_OUT_ROUTES as readonly string[]).includes(v.route)), {
    message: 'This route does not match intake / output',
    path: ['route'],
  });
export type FluidEntryInput = z.infer<typeof fluidEntrySchema>;

export const deviceInsertSchema = z.object({
  type: z.enum(DEVICE_TYPES),
  site: text(100).optional().nullable(),
  details: text(300).optional().nullable(),
  insertedAt: instant.optional().nullable(),
});
export type DeviceInsertInput = z.infer<typeof deviceInsertSchema>;
export const deviceRemoveSchema = z.object({ removedAt: instant.optional().nullable(), reason: text(300).min(3) });
export const voidEntrySchema = z.object({ reason: text(300).min(3) });
export const icuIdSchema = id;

// --------------------------------------------------------------- Scores

export interface Obs {
  heartRate?: number | null;
  systolic?: number | null;
  diastolic?: number | null;
  respiratoryRate?: number | null;
  spo2?: number | null;
  temperature?: number | null;
  consciousness?: string | null;
  gcsEye?: number | null;
  gcsVerbal?: number | null;
  gcsMotor?: number | null;
  intubated?: boolean | null;
  oxygenDevice?: string | null;
}

export const meanArterialPressure = (sbp?: number | null, dbp?: number | null) =>
  sbp != null && dbp != null ? Math.round((sbp + 2 * dbp) / 3) : null;

/** GCS as "E3 VT M5 (8T)" when intubated; total is E+V+M, or E+M with the T suffix. */
export function gcs(o: Obs): { total: number | null; label: string | null } {
  if (o.gcsEye == null || o.gcsMotor == null) return { total: null, label: null };
  if (o.intubated || o.gcsVerbal == null) {
    const t = o.gcsEye + o.gcsMotor;
    return { total: t, label: `E${o.gcsEye} VT M${o.gcsMotor} (${t}T)` };
  }
  const t = o.gcsEye + o.gcsVerbal + o.gcsMotor;
  return { total: t, label: `E${o.gcsEye} V${o.gcsVerbal} M${o.gcsMotor} (${t})` };
}

/** ACVPU from the chart, or from a full GCS when only GCS was recorded (15 = Alert). */
function acvpu(o: Obs): string | null {
  if (o.consciousness) return o.consciousness;
  const g = gcs(o);
  if (g.total == null || o.intubated || o.gcsVerbal == null) return null;
  return g.total === 15 ? 'A' : 'C';
}

export type News2Risk = 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';
/**
 * NEWS2 (Royal College of Physicians, 2017), SpO₂ scale 1. Missing parameters score 0 and the
 * result is marked incomplete. Response: 0–4 low (3 in one parameter = low-medium), 5–6 medium, ≥7 high.
 */
export function news2(o: Obs): { score: number; risk: News2Risk; complete: boolean; parts: Record<string, number> } {
  const parts: Record<string, number> = {};
  const rr = o.respiratoryRate;
  if (rr != null) parts.respiration = rr <= 8 ? 3 : rr <= 11 ? 1 : rr <= 20 ? 0 : rr <= 24 ? 2 : 3;
  const s = o.spo2;
  if (s != null) parts.spo2 = s <= 91 ? 3 : s <= 93 ? 2 : s <= 95 ? 1 : 0;
  if (o.oxygenDevice != null) parts.oxygen = o.oxygenDevice === 'ROOM_AIR' ? 0 : 2;
  const b = o.systolic;
  if (b != null) parts.systolic = b <= 90 ? 3 : b <= 100 ? 2 : b <= 110 ? 1 : b <= 219 ? 0 : 3;
  const h = o.heartRate;
  if (h != null) parts.pulse = h <= 40 ? 3 : h <= 50 ? 1 : h <= 90 ? 0 : h <= 110 ? 1 : h <= 130 ? 2 : 3;
  const c = acvpu(o);
  if (c != null) parts.consciousness = c === 'A' ? 0 : 3;
  const t = o.temperature;
  if (t != null) parts.temperature = t <= 35 ? 3 : t <= 36 ? 1 : t <= 38 ? 0 : t <= 39 ? 1 : 2;
  const score = Object.values(parts).reduce((a, x) => a + x, 0);
  const complete = Object.keys(parts).length === 7;
  const anyThree = Object.values(parts).some((x) => x === 3);
  const risk: News2Risk = score >= 7 ? 'HIGH' : score >= 5 ? 'MEDIUM' : anyThree ? 'LOW_MEDIUM' : 'LOW';
  return { score, risk, complete, parts };
}

export interface IcuAlert {
  level: 'RED' | 'YELLOW';
  label: string;
}
/** Bedside alerts for an ICU observation (adult limits). */
export function icuAlerts(o: Obs & { meanPressure?: number | null; bloodSugar?: number | null; cvp?: number | null }): IcuAlert[] {
  const a: IcuAlert[] = [];
  const add = (level: 'RED' | 'YELLOW', label: string) => a.push({ level, label });
  const map = o.meanPressure ?? meanArterialPressure(o.systolic, o.diastolic);
  if (o.spo2 != null) { if (o.spo2 < 88) add('RED', `SpO₂ ${o.spo2}%`); else if (o.spo2 < 92) add('YELLOW', `SpO₂ ${o.spo2}%`); }
  if (map != null) { if (map < 60) add('RED', `MAP ${map}`); else if (map < 65) add('YELLOW', `MAP ${map}`); }
  if (o.systolic != null && o.systolic >= 200) add('YELLOW', `SBP ${o.systolic}`);
  if (o.heartRate != null) { if (o.heartRate < 40 || o.heartRate > 140) add('RED', `Pulse ${o.heartRate}`); else if (o.heartRate < 50 || o.heartRate > 120) add('YELLOW', `Pulse ${o.heartRate}`); }
  if (o.respiratoryRate != null) { if (o.respiratoryRate < 8 || o.respiratoryRate > 35) add('RED', `RR ${o.respiratoryRate}`); else if (o.respiratoryRate > 25) add('YELLOW', `RR ${o.respiratoryRate}`); }
  if (o.temperature != null) { if (o.temperature >= 39.5 || o.temperature < 35) add('YELLOW', `Temp ${o.temperature}°C`); }
  if (o.bloodSugar != null) { if (o.bloodSugar < 70) add('RED', `Sugar ${o.bloodSugar}`); else if (o.bloodSugar > 300) add('YELLOW', `Sugar ${o.bloodSugar}`); }
  const g = gcs(o);
  if (g.total != null && !o.intubated && o.gcsVerbal != null && g.total <= 8) add('RED', `GCS ${g.total}`);
  return a;
}
