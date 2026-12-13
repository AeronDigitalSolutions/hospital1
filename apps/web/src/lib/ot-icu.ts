/** Shapes and labels for the operation theatre and ICU screens (match the API DTOs). */

export type SurgeryStatus = 'SCHEDULED' | 'IN_THEATRE' | 'IN_RECOVERY' | 'COMPLETED' | 'CANCELLED';
type Who = { id: string; name: string } | null;

export interface Surgery {
  id: string;
  surgeryNumber: string;
  status: SurgeryStatus;
  priority: 'ELECTIVE' | 'URGENT' | 'EMERGENCY';
  side: 'LEFT' | 'RIGHT' | 'BILATERAL' | 'NA';
  diagnosis: string;
  patient: { id: string; uhid: string; name: string; gender: string; age: number | null; allergies: Array<{ allergen: string; severity: string; reaction: string | null }> };
  admissionId: string;
  encounterId: string;
  admission: { admissionNumber: string; bed: string; ward: string; status: string } | null;
  theatre: { id: string; code: string; name: string; isEmergency: boolean };
  procedure: { id: string; code: string; name: string };
  scheduledStart: string;
  scheduledEnd: string;
  durationMinutes: number;
  surgeon: { id: string; name: string };
  anaesthetist: Who;
  assistants: string | null;
  plannedAnaesthesia: string;
  anaesthesiaType: string | null;
  bloodUnitsRequired: number;
  pac: (Record<string, any> & { asaGrade: number; fitness: string; at: string; by: Who }) | null;
  preOp: Record<string, any> & { complete: boolean; missing: string[]; at: string | null; by: Who };
  checklist: { signIn: (Record<string, any> & { at: string; by: Who }) | null; timeOut: (Record<string, any> & { at: string; by: Who }) | null; signOut: (Record<string, any> & { at: string; by: Who }) | null };
  times: Record<'inRoomAt' | 'anaesthesiaStartAt' | 'incisionAt' | 'closureAt' | 'anaesthesiaEndAt' | 'outOfRoomAt' | 'recoveryOutAt', string | null>;
  operativeNote: (Record<string, any> & { at: string; by: Who }) | null;
  recovery: { aldreteScore: number; notes: string | null; destination: string } | null;
  cancellation: { reason: string; at: string; by: Who } | null;
  rescheduleCount: number;
  readiness: { canWheelIn: boolean; blockers: string[] };
  events?: Array<{ id: string; type: string; at: string; by: string | null; details: any }>;
}

export interface OtSchedule {
  date: string;
  theatres: Array<{ id: string; code: string; name: string; isEmergency: boolean; inUse: string | null; surgeries: Surgery[] }>;
  recovery: Surgery[];
  counts: { scheduled: number; ready: number; inTheatre: number; inRecovery: number; completed: number; cancelled: number };
}

export const SURGERY_STATUS: Record<SurgeryStatus, { label: string; chip: string }> = {
  SCHEDULED: { label: 'Scheduled', chip: 'bg-slate-100 text-slate-800' },
  IN_THEATRE: { label: 'In theatre', chip: 'bg-violet-600 text-white' },
  IN_RECOVERY: { label: 'In recovery', chip: 'bg-sky-100 text-sky-900' },
  COMPLETED: { label: 'Completed', chip: 'bg-emerald-100 text-emerald-800' },
  CANCELLED: { label: 'Cancelled', chip: 'bg-rose-100 text-rose-800' },
};
export const PRIORITY_CHIP: Record<string, string> = {
  ELECTIVE: 'bg-slate-100 text-slate-700',
  URGENT: 'bg-amber-100 text-amber-900',
  EMERGENCY: 'bg-rose-600 text-white',
};
export const ANAESTHESIA_LABEL: Record<string, string> = {
  GA: 'General',
  SPINAL: 'Spinal',
  EPIDURAL: 'Epidural',
  REGIONAL_BLOCK: 'Regional block',
  LOCAL: 'Local',
  SEDATION: 'Sedation',
};
export const SIDE_LABEL: Record<string, string> = { LEFT: 'Left', RIGHT: 'Right', BILATERAL: 'Bilateral', NA: 'Not applicable' };

export interface IcuObservation {
  id: string;
  recordedAt: string;
  recordedBy: string;
  heartRate: number | null;
  systolic: number | null;
  diastolic: number | null;
  meanPressure: number | null;
  respiratoryRate: number | null;
  spo2: number | null;
  temperature: number | null;
  consciousness: string | null;
  gcs: string | null;
  cvp: number | null;
  pupils: string | null;
  rass: number | null;
  painScore: number | null;
  bloodSugar: number | null;
  oxygenDevice: string | null;
  oxygenFlow: number | null;
  fio2: number | null;
  ventilator: { mode: string | null; fio2: number | null; peep: number | null; tidalVolume: number | null; setRate: number | null; peakPressure: number | null } | null;
  news2: number | null;
  news2Risk: 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';
  news2Complete: boolean;
  alerts: Array<{ level: 'RED' | 'YELLOW'; label: string }>;
  notes: string | null;
  voided: { at: string; by: string | null; reason: string | null } | null;
}

export interface Device {
  id: string;
  type: string;
  site: string | null;
  details: string | null;
  insertedAt: string;
  insertedBy: string;
  removedAt: string | null;
  removalReason: string | null;
  days: number;
}

export interface IcuBoard {
  wards: Array<{
    id: string;
    name: string;
    beds: Array<{ id: string; code: string; name: string; bedType: string; status: string; patient: IcuPatient | null }>;
  }>;
  patients: IcuPatient[];
  counts: { beds: number; occupied: number; free: number; ventilated: number; highRisk: number; overdue: number };
}
export interface IcuPatient {
  admissionId: string;
  admissionNumber: string;
  bedId: string;
  patient: { id: string; uhid: string; name: string; gender: string };
  doctor: string | null;
  diagnosis: string;
  inIcuSince: string;
  latest: IcuObservation | null;
  minutesSinceObservation: number;
  observationOverdue: boolean;
  ventilated: boolean;
  devices: Device[];
  fluid24h: { intake: number; output: number; balance: number };
}

export interface IcuChart {
  admission: { id: string; admissionNumber: string; status: string; patient: { id: string; uhid: string; name: string; gender: string }; bed: string; ward: string; inIcu: boolean };
  hours: number;
  latest: IcuObservation | null;
  observations: IcuObservation[];
  fluids: Array<{ id: string; at: string; direction: 'IN' | 'OUT'; route: string; volumeMl: number; notes: string | null; recordedBy: string; voided: { at: string; reason: string | null } | null }>;
  fluidTotals: { intake: number; output: number; balance: number };
  devices: Device[];
}

export const NEWS2_STYLE: Record<string, { label: string; chip: string; bar: string }> = {
  HIGH: { label: 'High', chip: 'bg-rose-600 text-white', bar: 'border-l-rose-600' },
  MEDIUM: { label: 'Medium', chip: 'bg-amber-400 text-amber-950', bar: 'border-l-amber-400' },
  LOW_MEDIUM: { label: 'Low–medium', chip: 'bg-yellow-200 text-yellow-900', bar: 'border-l-yellow-300' },
  LOW: { label: 'Low', chip: 'bg-emerald-600 text-white', bar: 'border-l-emerald-600' },
};
export const OXYGEN_LABEL: Record<string, string> = {
  ROOM_AIR: 'Room air',
  NASAL_CANNULA: 'Nasal cannula',
  FACE_MASK: 'Face mask',
  NRBM: 'Non-rebreather',
  HFNC: 'High-flow nasal',
  NIV: 'NIV (BiPAP/CPAP)',
  VENTILATOR: 'Ventilator',
};
export const DEVICE_LABEL: Record<string, string> = {
  CENTRAL_LINE: 'Central line',
  ARTERIAL_LINE: 'Arterial line',
  PERIPHERAL_IV: 'Peripheral IV',
  URINARY_CATHETER: 'Urinary catheter',
  ENDOTRACHEAL_TUBE: 'Endotracheal tube',
  TRACHEOSTOMY: 'Tracheostomy',
  NASOGASTRIC_TUBE: 'Nasogastric tube',
  CHEST_DRAIN: 'Chest drain',
  SURGICAL_DRAIN: 'Surgical drain',
};
export const FLUID_ROUTE_LABEL: Record<string, string> = {
  IV: 'IV fluids',
  ORAL: 'Oral',
  FEED: 'Feed (RT/PEG)',
  BLOOD: 'Blood products',
  URINE: 'Urine',
  DRAIN: 'Drain',
  NG_ASPIRATE: 'NG aspirate',
  STOOL: 'Stool',
  VOMIT: 'Vomit',
  BLOOD_LOSS: 'Blood loss',
  OTHER: 'Other',
};

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
export const dayTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
/** Value for a datetime-local input, in the browser's time zone. */
export const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export const fieldInput = 'block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm';
