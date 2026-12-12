export type AppointmentStatus =
  | 'SCHEDULED'
  | 'CHECKED_IN'
  | 'IN_CONSULTATION'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export interface Appointment {
  id: string;
  appointmentNumber: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  doctorId: string;
  doctorName?: string;
  departmentId: string;
  departmentName?: string;
  appointmentDate: string;
  timeSlot: string;
  tokenNumber: number;
  status: AppointmentStatus;
  reason: string;
  encounterId?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface VitalSign {
  id: string;
  patientId: string;
  encounterId: string;
  heartRate?: number | null;
  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;
  respiratoryRate?: number | null;
  temperature?: number | null;
  spo2?: number | null;
  painScore?: number | null;
  heightCm?: number | null;
  weightKg?: number | null;
  bmi?: number | null;
  recordedById: string;
  recordedByName?: string;
  recordedAt: string;
  notes?: string | null;
}

export type ClinicalNoteType =
  | 'CHIEF_COMPLAINT'
  | 'HISTORY'
  | 'EXAMINATION'
  | 'PROGRESS_NOTE'
  | 'NURSING_NOTE';

export interface ClinicalNote {
  id: string;
  patientId: string;
  encounterId: string;
  noteType: ClinicalNoteType;
  title: string;
  subjective?: string | null;
  objective?: string | null;
  assessment?: string | null;
  plan?: string | null;
  authorId: string;
  authorName?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ClinicalDiagnosis {
  id: string;
  patientId: string;
  encounterId: string;
  icd10Code: string;
  name: string;
  type: 'PROVISIONAL' | 'FINAL' | 'DIFFERENTIAL';
  clinicalStatus: 'ACTIVE' | 'RESOLVED';
  recordedById: string;
  recordedByName?: string;
  createdAt: string;
}

export interface PrescriptionItem {
  id: string;
  prescriptionId: string;
  medicineId?: string | null;
  medicineName: string;
  dosage: string;
  frequency: string;
  durationDays: number;
  route: string;
  instructions?: string | null;
  dispenseStatus: 'PENDING' | 'PARTIALLY_DISPENSED' | 'DISPENSED';
  dispensedAt?: string | null;
}

export interface ClinicalPrescription {
  id: string;
  prescriptionNumber: string;
  patientId: string;
  patientName?: string;
  encounterId: string;
  doctorId: string;
  doctorName?: string;
  status: 'ACTIVE' | 'DISPENSED' | 'CANCELLED';
  notes?: string | null;
  items: PrescriptionItem[];
  createdAt: string;
  updatedAt?: string;
}

export interface LabResult {
  id: string;
  labOrderItemId: string;
  parameter: string;
  value: string;
  unit?: string | null;
  referenceRange?: string | null;
  flag: 'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL';
  performedById?: string | null;
  verifiedById?: string | null;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  createdAt: string;
}

export interface LabOrderItem {
  id: string;
  labOrderId: string;
  investigationId?: string | null;
  testName: string;
  sampleBarcode?: string | null;
  status: 'PENDING' | 'SAMPLE_COLLECTED' | 'PROCESSING' | 'COMPLETED';
  results: LabResult[];
}

export interface LabOrder {
  id: string;
  orderNumber: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  encounterId: string;
  doctorId: string;
  doctorName?: string;
  urgency: 'ROUTINE' | 'URGENT' | 'STAT';
  status: 'ORDERED' | 'SAMPLE_COLLECTED' | 'PROCESSING' | 'COMPLETED';
  notes?: string | null;
  items: LabOrderItem[];
  createdAt: string;
}

export interface RadiologyOrder {
  id: string;
  orderNumber: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  encounterId: string;
  doctorId: string;
  doctorName?: string;
  modality: 'XRAY' | 'CT' | 'MRI' | 'ULTRASOUND';
  procedureName: string;
  urgency: 'ROUTINE' | 'URGENT' | 'STAT';
  status: 'ORDERED' | 'SCHEDULED' | 'IN_PROGRESS' | 'REPORTED';
  accessionNumber?: string | null;
  dicomStudyUid?: string | null;
  findings?: string | null;
  impression?: string | null;
  reportedById?: string | null;
  reportedByName?: string | null;
  reportedAt?: string | null;
  createdAt: string;
}

export interface EmergencyTriage {
  id: string;
  encounterId: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  acuity: 'RED_RESUSCITATION' | 'AMBER_URGENT' | 'GREEN_ROUTINE';
  arrivalMode: 'AMBULANCE' | 'WALK_IN' | 'POLICE';
  chiefComplaint: string;
  gcsScore?: number | null;
  vitals?: VitalSign | null;
  triageNurseId: string;
  triageNurseName?: string;
  disposition?: 'ADMIT_IPD' | 'ADMIT_ICU' | 'OT_SURGERY' | 'DISCHARGED' | 'REFERRED' | null;
  triagedAt: string;
}

export interface MedicationAdministration {
  id: string;
  prescriptionItemId: string;
  patientId: string;
  patientName?: string;
  nurseId: string;
  nurseName?: string;
  scheduledAt: string;
  administeredAt?: string | null;
  doseGiven: string;
  status: 'GIVEN' | 'HELD' | 'REFUSED';
  notes?: string | null;
  createdAt: string;
}

export interface OperationBooking {
  id: string;
  bookingNumber: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  encounterId: string;
  surgeonId: string;
  surgeonName?: string;
  procedureName: string;
  scheduledDate: string;
  otRoom: string;
  preOpChecklistJson?: Record<string, boolean> | null;
  anaesthesiaType: 'GENERAL' | 'SPINAL' | 'LOCAL' | 'SEDATION';
  operativeNotes?: string | null;
  status: 'SCHEDULED' | 'IN_OT' | 'RECOVERY' | 'COMPLETED';
  createdAt: string;
}

export interface DischargeSummary {
  id: string;
  summaryNumber: string;
  encounterId: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  attendingDoctorId: string;
  attendingDoctorName?: string;
  admissionDate: string;
  dischargeDate: string;
  finalDiagnosis: string;
  clinicalCourse: string;
  dischargeMedicationsJson: PrescriptionItem[];
  followUpDate?: string | null;
  followUpAdvice?: string | null;
  conditionAtDischarge: 'STABLE' | 'IMPROVED' | 'CRITICAL';
  authorizedById: string;
  authorizedByName?: string;
  authorizedAt: string;
}
