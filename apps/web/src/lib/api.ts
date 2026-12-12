/** JSON helper around AuthContext.apiFetch: returns `data` or throws an Error with the server message. */
export type ApiFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function apiJson<T>(apiFetch: ApiFetch, path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await apiFetch(`/api/v1${path}`, {
    ...rest,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(rest.headers as Record<string, string>) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) {
    const details = body?.error?.details?.map((d: { message: string }) => d.message).join('; ');
    throw new Error(details || body?.error?.message || `Request failed (${res.status})`);
  }
  return body.data as T;
}

/** Today in the browser's local time zone as YYYY-MM-DD. */
export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface DoctorOption {
  id: string;
  name: string;
  specialization: string;
  room: string | null;
  departmentName: string;
}

export interface AppointmentRow {
  id: string;
  appointmentNumber: string;
  tokenNumber: number;
  status: 'SCHEDULED' | 'CHECKED_IN' | 'IN_CONSULTATION' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  date: string;
  time: string;
  slotStart: string;
  reason: string;
  source: string;
  encounterId: string | null;
  checkedInAt: string | null;
  patient: { id: string; uhid: string; name: string; gender: string };
  doctor: { id: string; name: string; departmentName: string; room: string | null };
}

export const STATUS_STYLE: Record<AppointmentRow['status'], string> = {
  SCHEDULED: 'bg-blue-50 text-blue-700 border-blue-200',
  CHECKED_IN: 'bg-amber-50 text-amber-800 border-amber-200',
  IN_CONSULTATION: 'bg-purple-50 text-purple-700 border-purple-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
  NO_SHOW: 'bg-rose-50 text-rose-700 border-rose-200',
};

export const STATUS_LABEL: Record<AppointmentRow['status'], string> = {
  SCHEDULED: 'Booked',
  CHECKED_IN: 'Arrived',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No-show',
};
