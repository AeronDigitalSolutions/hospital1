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
  payment: { status: string; invoiceNumber: string; amount: number } | null;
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

export interface LabResultRow {
  parameter: string;
  value: string;
  unit: string | null;
  referenceRange: string | null;
  flag: string;
}

export interface LabItemRow {
  id: string;
  testName: string;
  investigationId: string | null;
  specimenType: string | null;
  sampleBarcode?: string | null;
  status: 'PENDING' | 'COLLECTED' | 'RESULTED' | 'VERIFIED' | 'CANCELLED';
  comment: string | null;
  results: LabResultRow[];
}

export interface LabOrderRow {
  id: string;
  orderNumber: string;
  encounterId: string;
  urgency: string;
  status: string;
  notes: string | null;
  createdAt: string;
  patient: { id: string; uhid: string; name: string; gender: string; dateOfBirth: string };
  items: LabItemRow[];
  hasCritical: boolean;
}

export interface RadiologyRow {
  id: string;
  orderNumber: string;
  modality: string;
  procedureName: string;
  clinicalNotes?: string | null;
  urgency: string;
  status: string;
  scheduledAt: string | null;
  accessionNumber?: string | null;
  findings: string | null;
  impression: string | null;
  reportedAt: string | null;
  createdAt: string;
  patient: { id: string; uhid: string; name: string; gender: string; dateOfBirth: string };
}

export interface CatalogueTest {
  id: string;
  code: string;
  name: string;
  category: string;
  sampleType: string;
  parameters: Array<{ name: string; unit: string | null; referenceRange: string | null }>;
}

export const FLAG_STYLE: Record<string, string> = {
  NORMAL: 'text-slate-700',
  LOW: 'text-amber-700 font-semibold',
  HIGH: 'text-amber-700 font-semibold',
  ABNORMAL: 'text-amber-700 font-semibold',
  CRITICAL_LOW: 'text-rose-700 font-bold',
  CRITICAL_HIGH: 'text-rose-700 font-bold',
};

export const FLAG_LABEL: Record<string, string> = {
  NORMAL: '',
  LOW: 'L',
  HIGH: 'H',
  ABNORMAL: 'A',
  CRITICAL_LOW: 'LL critical',
  CRITICAL_HIGH: 'HH critical',
};

export interface InvoiceView {
  id: string;
  invoiceNumber: string;
  status: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
  createdAt: string;
  patient: { id: string; uhid: string; name: string };
  items: Array<{ id: string; description: string; source: string; quantity: number; unitPrice: number; total: number }>;
  totalAmount: number;
  discountAmount: number;
  discountReason?: string | null;
  schemeCode: string | null;
  schemeCoveredAmount: number;
  payableAmount: number;
  paidAmount: number;
  refundedAmount: number;
  balanceDue: number;
  refundDue: number;
  payments: Array<{ receiptNumber: string; type: 'PAYMENT' | 'REFUND'; amount: number; method: string; reference?: string | null; paidAt: string }>;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface AdmissionView {
  id: string;
  admissionNumber: string;
  status: 'ADMITTED' | 'DISCHARGE_INITIATED' | 'DISCHARGED' | 'CANCELLED';
  encounterId: string;
  patient: { id: string; uhid: string; name: string; gender: string; age: number | null };
  ward: { id: string; name: string; type: string };
  bed: { id: string; code: string; name: string };
  admittingDoctor: { id: string; name: string | null };
  attendingDoctor: { id: string; name: string | null } | null;
  admissionDate: string;
  dischargeDate: string | null;
  lengthOfStayDays: number;
  reason: string;
  provisionalDiagnosis: string | null;
  source: string;
  schemeCode: string | null;
  isMlc: boolean;
  attendant: { name: string | null; phone: string | null } | null;
  dischargeType: string | null;
  dischargeInitiatedAt: string | null;
  finalInvoiceId: string | null;
  creditApproved: boolean;
  stays: Array<{ bed: string; startAt: string; endAt: string | null; dailyRate: number; reason: string | null }>;
  deposits: Array<{ receiptNumber: string; amount: number; method: string; collectedAt: string; applied: boolean }>;
  depositTotal: number;
}

export interface WardBoard {
  id: string;
  name: string;
  wardType: string;
  floor: string | null;
  genderAllowed: string;
  counts: { total: number; available: number; occupied: number; cleaning: number; other: number };
  beds: Array<{
    id: string;
    code: string;
    name: string;
    bedType: string;
    status: 'AVAILABLE' | 'OCCUPIED' | 'CLEANING' | 'RESERVED' | 'MAINTENANCE';
    dailyRate: number;
    admission: { id: string; admissionNumber: string; status: string; patient: { name: string; uhid: string; gender: string }; admissionDate: string } | null;
  }>;
}

export const ADMISSION_STATUS_LABEL: Record<AdmissionView['status'], string> = {
  ADMITTED: 'Admitted',
  DISCHARGE_INITIATED: 'Discharge in progress',
  DISCHARGED: 'Discharged',
  CANCELLED: 'Cancelled',
};
