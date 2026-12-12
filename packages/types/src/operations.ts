export interface DispenseItem {
  id: string;
  dispenseId: string;
  medicineId?: string | null;
  medicineName: string;
  batchNumber: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface PharmacyDispense {
  id: string;
  dispenseNumber: string;
  prescriptionId: string;
  patientId: string;
  patientName?: string;
  pharmacistId: string;
  pharmacistName?: string;
  status: 'PENDING' | 'COMPLETED';
  totalAmount: number;
  dispensedAt: string;
  items: DispenseItem[];
}

export interface Admission {
  id: string;
  admissionNumber: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  encounterId: string;
  departmentId: string;
  departmentName?: string;
  admittingDoctorId: string;
  admittingDoctorName?: string;
  wardId: string;
  wardName?: string;
  roomId?: string | null;
  roomNumber?: string | null;
  bedId: string;
  bedNumber?: string | null;
  admissionDate: string;
  dischargeDate?: string | null;
  reason: string;
  status: 'ADMITTED' | 'TRANSFERRED' | 'DISCHARGED';
  createdAt: string;
}

export interface InvoiceItem {
  id: string;
  invoiceId: string;
  serviceName: string;
  tariffCode?: string | null;
  unitPrice: number;
  quantity: number;
  totalPrice: number;
}

export type PaymentMethod =
  | 'CASH'
  | 'CARD'
  | 'UPI'
  | 'SCHEME_PMJAY'
  | 'TPA_INSURANCE';

export interface PaymentTransaction {
  id: string;
  receiptNumber: string;
  invoiceId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  transactionReference?: string | null;
  collectedById: string;
  collectedByName?: string;
  paidAt: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  patientId: string;
  patientName?: string;
  patientUhid?: string;
  encounterId?: string | null;
  totalAmount: number;
  discountAmount: number;
  payableAmount: number;
  paidAmount: number;
  status: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
  schemeCode?: string | null;
  items: InvoiceItem[];
  payments: PaymentTransaction[];
  createdAt: string;
  updatedAt?: string;
}

export interface BedGridItem {
  id: string;
  wardName: string;
  wardCode: string;
  roomNumber: string;
  bedNumber: string;
  type: string;
  status: 'AVAILABLE' | 'OCCUPIED' | 'CLEANING' | 'RESERVED' | 'MAINTENANCE';
  currentPatientId?: string | null;
  currentPatientName?: string | null;
  currentPatientUhid?: string | null;
  admittedAt?: string | null;
  doctorName?: string | null;
}

export interface HospitalCommandCentreKpis {
  opdCountToday: number;
  ipdAdmissions: number;
  bedOccupancyRate: number; // percentage, e.g. 87%
  emergencyWaitTimeMinutes: number;
  labOrdersPending: number;
  surgeriesToday: number;
  pharmacyStockHealth: number; // percentage, e.g. 91%
  totalDailyRevenue: number;
  bedGridSummary: {
    totalBeds: number;
    occupied: number;
    available: number;
    cleaning: number;
    reserved: number;
  };
  departmentLoads: Array<{
    department: string;
    opdCount: number;
    ipdCount: number;
  }>;
}
