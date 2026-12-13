export interface SessionUser {
  id: string;
  fullName: string;
  patientId?: string | null;
  roles: string[];
}

export interface LoginResult {
  user: SessionUser;
  tokens: { accessToken: string; refreshToken: string; expiresIn: number };
}

export type OtpVerifyResult =
  | { status: 'SIGNED_IN'; session: LoginResult }
  | {
      status: 'REGISTRATION_REQUIRED';
      registrationToken: string;
      selfRegistrationAllowed: boolean;
      existingRecords: Array<{ patientId: string; name: string; uhidLast4: string; gender: string }>;
    };

export interface Profile {
  id: string;
  uhid: string;
  fullName: string;
  gender: string;
  dateOfBirth: string;
  ageYears: number;
  bloodGroup: string;
  phone?: string;
  abhaNumber: string | null;
  allergies: Array<{ allergen: string; severity: string }>;
  /** The hospital this registration belongs to (older servers leave it out). */
  hospital?: HospitalRef;
}

export interface HospitalRef {
  id: string;
  code: string;
  name: string;
  shortName?: string | null;
  city?: string | null;
  phone?: string | null;
  logoUrl?: string | null;
}

/** "My hospitals": every hospital, with this person's registration where they have one. */
export interface MyHospitals {
  current: string;
  hospitals: Array<HospitalRef & { isDefault?: boolean; registered: boolean; patientId: string | null; uhid: string | null; selfRegistrationAllowed: boolean }>;
}

export interface Department {
  id: string;
  name: string;
  description?: string | null;
}

export interface Doctor {
  id: string;
  name: string;
  specialization: string;
  qualifications: string;
  room: string | null;
  consultationFee: number;
  departmentId: string;
  departmentName: string;
}

export interface Slot {
  time: string;
  slotStart: string;
  available: boolean;
}

export interface Appointment {
  id: string;
  appointmentNumber: string;
  tokenNumber: number;
  status: 'SCHEDULED' | 'CHECKED_IN' | 'IN_CONSULTATION' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  date: string;
  time: string;
  slotStart: string;
  reason: string;
  encounterId: string | null;
  cancelReason: string | null;
  doctor: { id: string; name: string; specialization: string; room: string | null; departmentName: string };
}

export interface QueueStatus {
  status: Appointment['status'];
  yourToken: number;
  nowServing: number | null;
  patientsAhead: number;
}

export interface Visit {
  id: string;
  encounterNumber: string;
  type: string;
  status: string;
  department: string;
  reasonForVisit: string;
  date: string;
  doctorName: string | null;
}

export interface PrescriptionItem {
  medicineName: string;
  dosage: string;
  frequency: string;
  durationDays: number;
  route: string;
  instructions: string | null;
}

export interface Prescription {
  id: string;
  prescriptionNumber: string;
  encounterId: string;
  createdAt: string;
  notes: string | null;
  items: PrescriptionItem[];
}

export interface VisitDetail {
  encounter: { id: string; encounterNumber: string; status: string; department: string; startTime: string; doctor: { name: string } | null };
  vitals: Array<{
    recordedAt: string;
    heartRate: number | null;
    bloodPressureSystolic: number | null;
    bloodPressureDiastolic: number | null;
    temperature: number | null;
    spo2: number | null;
    weightKg: number | null;
    bmi: number | null;
  }>;
  chiefComplaint: string | null;
  diagnoses: Array<{ id: string; icd10Code: string; name: string; type: string }>;
  prescriptions: Prescription[];
  advice: string | null;
  followUpDate: string | null;
}

export interface LabReport {
  id: string;
  orderNumber: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  hasCritical: boolean;
  items: Array<{
    id: string;
    testName: string;
    status: string;
    verifiedAt: string | null;
    comment: string | null;
    results: Array<{ parameter: string; value: string; unit: string | null; referenceRange: string | null; flag: string }>;
  }>;
}

export interface ImagingReport {
  id: string;
  orderNumber: string;
  modality: string;
  procedureName: string;
  status: string;
  scheduledAt: string | null;
  findings: string | null;
  impression: string | null;
  reportedAt: string | null;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  read: boolean;
  createdAt: string;
}

export interface PaymentStatus {
  appointmentId: string;
  required: boolean;
  amount: number;
  currency: 'INR';
  status: 'NOT_REQUIRED' | 'UNPAID' | 'PAID';
  invoiceNumber: string | null;
  receiptNumber: string | null;
  paidAt: string | null;
  onlinePaymentEnabled: boolean;
}

export interface Bill {
  id: string;
  invoiceNumber: string;
  status: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
  createdAt: string;
  items: Array<{ id: string; description: string; source: string; quantity: number; unitPrice: number; total: number }>;
  totalAmount: number;
  discountAmount: number;
  schemeCode: string | null;
  schemeCoveredAmount: number;
  payableAmount: number;
  paidAmount: number;
  refundedAmount: number;
  balanceDue: number;
  refundDue: number;
  payments: Array<{ receiptNumber: string; type: 'PAYMENT' | 'REFUND'; amount: number; method: string; paidAt: string }>;
  onlinePaymentEnabled?: boolean;
}

export interface Admission {
  id: string;
  admissionNumber: string;
  status: 'ADMITTED' | 'DISCHARGE_INITIATED' | 'DISCHARGED' | 'CANCELLED';
  ward: { id: string; name: string; type: string };
  bed: { id: string; code: string; name: string };
  admittingDoctor: { id: string; name: string | null };
  attendingDoctor: { id: string; name: string | null } | null;
  admissionDate: string;
  dischargeDate: string | null;
  lengthOfStayDays: number;
  reason: string;
  schemeCode: string | null;
  finalInvoiceId: string | null;
  deposits: Array<{ receiptNumber: string; amount: number; method: string; collectedAt: string; applied: boolean }>;
  depositTotal: number;
  estimate?: { final: boolean; total: number; deposits: number; invoiceId: string | null };
}

export interface DischargeSummary {
  summaryNumber: string;
  admissionNumber: string;
  ward: string;
  admissionDate: string;
  dischargeDate: string | null;
  finalDiagnosis: string;
  diagnoses: Array<{ icd10Code: string | null; name: string; type: string }>;
  clinicalCourse: string;
  investigationsSummary: string | null;
  proceduresDone: string | null;
  dischargeMedications: Array<{ medicineName: string; dosage: string; frequency: string; durationDays: number; instructions?: string | null }>;
  conditionAtDischarge: string;
  followUpDate: string | null;
  followUpAdvice: string | null;
  doctor: string | null;
}
