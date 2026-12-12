/**
 * Chikitsaalye Enterprise Digital Health OS - Central Interconnected Hospital Data Store
 * Implements the Unified Patient Master, Encounter Architecture, and Cross-Module Workflows
 * as specified in the Technical Product Blueprint (UPUMS Saifai).
 */

import {
  Appointment,
  VitalSign,
  ClinicalNote,
  ClinicalDiagnosis,
  ClinicalPrescription,
  LabOrder,
  RadiologyOrder,
  EmergencyTriage,
  MedicationAdministration,
  OperationBooking,
  DischargeSummary,
  PharmacyDispense,
  Admission,
  Invoice,
  BedGridItem,
  HospitalCommandCentreKpis,
} from '@chikitsaalye/types';

export interface CanonicalPatientSummary {
  id: string;
  uhid: string;
  abhaId?: string;
  name: string;
  age: number;
  gender: string;
  bloodGroup: string;
  phone: string;
  address: string;
  allergies: string[];
  conditions: string[];
  currentEncounterId?: string;
  currentWardBed?: string;
}

// ------------------------------------------------------------------------------
// Initial Canonical Patient Master Seed
// ------------------------------------------------------------------------------
export const INITIAL_PATIENTS: CanonicalPatientSummary[] = [
  {
    id: 'p-101',
    uhid: 'UPUMS-2024-001001',
    abhaId: '91-8823-1092-3412',
    name: 'Ramesh Verma',
    age: 48,
    gender: 'Male',
    bloodGroup: 'B+',
    phone: '+91 98765 43210',
    address: 'Civil Lines, Saifai, Etawah, UP - 206130',
    allergies: ['Penicillin', 'Sulfa Drugs'],
    conditions: ['Type 2 Diabetes Mellitus', 'Essential Hypertension'],
    currentEncounterId: 'enc-201',
  },
  {
    id: 'p-102',
    uhid: 'UPUMS-2024-001002',
    abhaId: '91-4412-8821-9923',
    name: 'Sunita Devi',
    age: 52,
    gender: 'Female',
    bloodGroup: 'O+',
    phone: '+91 94123 78901',
    address: 'Near Old Bus Stand, Mainpuri, UP - 205001',
    allergies: ['NSAIDs (Aspirin)'],
    conditions: ['Bronchial Asthma', 'Osteoarthritis'],
    currentEncounterId: 'enc-203',
    currentWardBed: 'Ward 3B - Bed 102',
  },
  {
    id: 'p-103',
    uhid: 'UPUMS-2024-001003',
    abhaId: '91-7723-5512-1102',
    name: 'Amit Kumar',
    age: 29,
    gender: 'Male',
    bloodGroup: 'A+',
    phone: '+91 91234 56789',
    address: 'Village Jaswantnagar, Etawah, UP - 206245',
    allergies: [],
    conditions: ['Acute Road Traffic Trauma'],
    currentEncounterId: 'enc-202',
    currentWardBed: 'Emergency Observation - Bed 04',
  },
  {
    id: 'p-104',
    uhid: 'UPUMS-2024-001004',
    abhaId: '91-3312-7744-8890',
    name: 'Pooja Sharma',
    age: 34,
    gender: 'Female',
    bloodGroup: 'AB+',
    phone: '+91 98321 65490',
    address: 'Medical College Campus, Saifai, UP - 206130',
    allergies: ['Dust / Pollen'],
    conditions: ['Hypothyroidism'],
    currentEncounterId: 'enc-204',
  },
];

// ------------------------------------------------------------------------------
// Initial Appointments
// ------------------------------------------------------------------------------
export const INITIAL_APPOINTMENTS: Appointment[] = [
  {
    id: 'apt-01',
    appointmentNumber: 'APT-2024-00101',
    patientId: 'p-101',
    patientName: 'Ramesh Verma',
    patientUhid: 'UPUMS-2024-001001',
    doctorId: 'usr_doctor_sharma',
    doctorName: 'Dr. S. K. Sharma',
    departmentId: 'DEP-GEN-MED',
    departmentName: 'General Medicine',
    appointmentDate: new Date().toISOString().split('T')[0],
    timeSlot: '09:30 AM',
    tokenNumber: 1,
    status: 'IN_CONSULTATION',
    reason: 'Follow-up on persistent cough, fever & diabetic review',
    encounterId: 'enc-201',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'apt-02',
    appointmentNumber: 'APT-2024-00102',
    patientId: 'p-104',
    patientName: 'Pooja Sharma',
    patientUhid: 'UPUMS-2024-001004',
    doctorId: 'usr_doctor_sharma',
    doctorName: 'Dr. S. K. Sharma',
    departmentId: 'DEP-CARDIOLOGY',
    departmentName: 'Cardiology Clinic',
    appointmentDate: new Date().toISOString().split('T')[0],
    timeSlot: '10:15 AM',
    tokenNumber: 2,
    status: 'CHECKED_IN',
    reason: 'Palpitations and occasional chest tightness upon exertion',
    encounterId: 'enc-204',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'apt-03',
    appointmentNumber: 'APT-2024-00103',
    patientId: 'p-102',
    patientName: 'Sunita Devi',
    patientUhid: 'UPUMS-2024-001002',
    doctorId: 'usr_doctor_sharma',
    doctorName: 'Dr. S. K. Sharma',
    departmentId: 'DEP-PULMONOLOGY',
    departmentName: 'Chest & Respiratory',
    appointmentDate: new Date().toISOString().split('T')[0],
    timeSlot: '11:00 AM',
    tokenNumber: 3,
    status: 'SCHEDULED',
    reason: 'Routine nebulizer regimen review and spirometry check',
    createdAt: new Date().toISOString(),
  },
];

// ------------------------------------------------------------------------------
// Initial Vital Signs
// ------------------------------------------------------------------------------
export const INITIAL_VITALS: VitalSign[] = [
  {
    id: 'vit-01',
    patientId: 'p-101',
    encounterId: 'enc-201',
    heartRate: 88,
    bloodPressureSystolic: 130,
    bloodPressureDiastolic: 84,
    respiratoryRate: 20,
    temperature: 101.2,
    spo2: 96,
    painScore: 2,
    heightCm: 172,
    weightKg: 74.5,
    bmi: 25.2,
    recordedById: 'usr_nurse_anita',
    recordedByName: 'Sister Anita Verma',
    recordedAt: 'Today, 09:15 AM',
    notes: 'Mild pyrexia noted; patient reports rigors during night.',
  },
  {
    id: 'vit-02',
    patientId: 'p-102',
    encounterId: 'enc-203',
    heartRate: 76,
    bloodPressureSystolic: 122,
    bloodPressureDiastolic: 78,
    respiratoryRate: 18,
    temperature: 98.6,
    spo2: 98,
    painScore: 4,
    heightCm: 158,
    weightKg: 62.0,
    bmi: 24.8,
    recordedById: 'usr_nurse_anita',
    recordedByName: 'Sister Anita Verma',
    recordedAt: 'Today, 08:30 AM',
    notes: 'Morning ward round vitals stable; knee joint pain present.',
  },
  {
    id: 'vit-03',
    patientId: 'p-103',
    encounterId: 'enc-202',
    heartRate: 114,
    bloodPressureSystolic: 96,
    bloodPressureDiastolic: 62,
    respiratoryRate: 26,
    temperature: 99.1,
    spo2: 93,
    painScore: 8,
    heightCm: 175,
    weightKg: 70.0,
    bmi: 22.9,
    recordedById: 'usr_nurse_anita',
    recordedByName: 'Sister Anita Verma',
    recordedAt: 'Today, 07:45 AM',
    notes: 'Triage vitals post-trauma; tachycardia, supplemental oxygen started.',
  },
];

// ------------------------------------------------------------------------------
// Initial Clinical Notes
// ------------------------------------------------------------------------------
export const INITIAL_CLINICAL_NOTES: ClinicalNote[] = [
  {
    id: 'note-01',
    patientId: 'p-101',
    encounterId: 'enc-201',
    noteType: 'CHIEF_COMPLAINT',
    title: 'OPD Presentation — Fever & Cough',
    subjective: 'Patient reports high fever with chills since 4 days. Productive cough with yellowish phlegm. Mild retrosternal discomfort on deep inspiration. Known diabetic on Metformin.',
    objective: 'Febrile (101.2°F). Chest: Bilateral rhonchi with focal crackles in right lower zone. CVS: S1, S2 audible, no murmurs. Abdomen: Soft, non-tender.',
    assessment: 'Right Lower Lobe Community-Acquired Pneumonia (CAP) in a diabetic patient.',
    plan: '1. Oral Co-amoxiclav 625mg TDS x 5 days\n2. Paracetamol 650mg SOS\n3. Urgent CBC, CRP, and S. Creatinine\n4. PA view Chest X-Ray\n5. Review in OPD after 3 days or SOS if breathlessness worsens',
    authorId: 'usr_doctor_sharma',
    authorName: 'Dr. S. K. Sharma (General Medicine)',
    createdAt: 'Today, 09:40 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Clinical Diagnoses
// ------------------------------------------------------------------------------
export const INITIAL_DIAGNOSES: ClinicalDiagnosis[] = [
  {
    id: 'diag-01',
    patientId: 'p-101',
    encounterId: 'enc-201',
    icd10Code: 'J18.9',
    name: 'Pneumonia, unspecified organism (CAP)',
    type: 'PROVISIONAL',
    clinicalStatus: 'ACTIVE',
    recordedById: 'usr_doctor_sharma',
    recordedByName: 'Dr. S. K. Sharma',
    createdAt: 'Today, 09:42 AM',
  },
  {
    id: 'diag-02',
    patientId: 'p-101',
    encounterId: 'enc-201',
    icd10Code: 'E11.9',
    name: 'Type 2 Diabetes Mellitus without complications',
    type: 'FINAL',
    clinicalStatus: 'ACTIVE',
    recordedById: 'usr_doctor_sharma',
    recordedByName: 'Dr. S. K. Sharma',
    createdAt: 'Today, 09:43 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Prescriptions (Connecting OPD to Pharmacy)
// ------------------------------------------------------------------------------
export const INITIAL_PRESCRIPTIONS: ClinicalPrescription[] = [
  {
    id: 'rx-01',
    prescriptionNumber: 'RX-2024-00812',
    patientId: 'p-101',
    patientName: 'Ramesh Verma',
    encounterId: 'enc-201',
    doctorId: 'usr_doctor_sharma',
    doctorName: 'Dr. S. K. Sharma',
    status: 'ACTIVE',
    notes: 'Complete full course of antibiotics. Avoid dairy within 2 hours of dose.',
    items: [
      {
        id: 'rxi-01',
        prescriptionId: 'rx-01',
        medicineName: 'Amoxicillin + Potassium Clavulanate (Augmentin)',
        dosage: '625 mg',
        frequency: 'TDS (Thrice Daily)',
        durationDays: 5,
        route: 'ORAL',
        instructions: 'After meals with full glass of water',
        dispenseStatus: 'PENDING',
      },
      {
        id: 'rxi-02',
        prescriptionId: 'rx-01',
        medicineName: 'Paracetamol (Dolo)',
        dosage: '650 mg',
        frequency: 'SOS (When Needed)',
        durationDays: 3,
        route: 'ORAL',
        instructions: 'For fever above 100°F (Max 3 tabs/day)',
        dispenseStatus: 'PENDING',
      },
      {
        id: 'rxi-03',
        prescriptionId: 'rx-01',
        medicineName: 'Metformin Hydrochloride (Glyciphage)',
        dosage: '500 mg',
        frequency: 'BD (Twice Daily)',
        durationDays: 30,
        route: 'ORAL',
        instructions: 'With morning and evening meals',
        dispenseStatus: 'PENDING',
      },
    ],
    createdAt: 'Today, 09:45 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Laboratory Orders & Telemetry
// ------------------------------------------------------------------------------
export const INITIAL_LAB_ORDERS: LabOrder[] = [
  {
    id: 'lab-01',
    orderNumber: 'LAB-2024-00431',
    patientId: 'p-101',
    patientName: 'Ramesh Verma',
    patientUhid: 'UPUMS-2024-001001',
    encounterId: 'enc-201',
    doctorId: 'usr_doctor_sharma',
    doctorName: 'Dr. S. K. Sharma',
    urgency: 'URGENT',
    status: 'PROCESSING',
    notes: 'Rule out severe sepsis; evaluate acute inflammatory response.',
    createdAt: 'Today, 09:45 AM',
    items: [
      {
        id: 'loi-01',
        labOrderId: 'lab-01',
        testName: 'Complete Blood Count (CBC) with Automated Differential',
        sampleBarcode: 'UPUMS-BC-78901',
        status: 'PROCESSING',
        results: [
          {
            id: 'res-01',
            labOrderItemId: 'loi-01',
            parameter: 'Hemoglobin (Hb)',
            value: '13.2',
            unit: 'g/dL',
            referenceRange: '13.0 - 17.0',
            flag: 'NORMAL',
            createdAt: 'Today, 10:15 AM',
          },
          {
            id: 'res-02',
            labOrderItemId: 'loi-01',
            parameter: 'Total Leukocyte Count (TLC)',
            value: '14,800',
            unit: '/μL',
            referenceRange: '4,000 - 11,000',
            flag: 'HIGH',
            createdAt: 'Today, 10:15 AM',
          },
          {
            id: 'res-03',
            labOrderItemId: 'loi-01',
            parameter: 'Platelet Count',
            value: '2.4',
            unit: 'Lakh/μL',
            referenceRange: '1.5 - 4.5',
            flag: 'NORMAL',
            createdAt: 'Today, 10:15 AM',
          },
        ],
      },
      {
        id: 'loi-02',
        labOrderId: 'lab-01',
        testName: 'C-Reactive Protein (Quantitative CRP)',
        sampleBarcode: 'UPUMS-BC-78902',
        status: 'COMPLETED',
        results: [
          {
            id: 'res-04',
            labOrderItemId: 'loi-02',
            parameter: 'C-Reactive Protein (CRP)',
            value: '42.5',
            unit: 'mg/L',
            referenceRange: '< 6.0',
            flag: 'HIGH',
            verifiedByName: 'Dr. V. K. Gupta (Pathologist)',
            verifiedAt: 'Today, 10:30 AM',
            createdAt: 'Today, 10:30 AM',
          },
        ],
      },
    ],
  },
];

// ------------------------------------------------------------------------------
// Initial Radiology / Imaging Orders
// ------------------------------------------------------------------------------
export const INITIAL_RADIOLOGY_ORDERS: RadiologyOrder[] = [
  {
    id: 'rad-01',
    orderNumber: 'RAD-2024-00189',
    patientId: 'p-101',
    patientName: 'Ramesh Verma',
    patientUhid: 'UPUMS-2024-001001',
    encounterId: 'enc-201',
    doctorId: 'usr_doctor_sharma',
    doctorName: 'Dr. S. K. Sharma',
    modality: 'XRAY',
    procedureName: 'Chest X-Ray PA View (Digital Radiography)',
    urgency: 'ROUTINE',
    status: 'REPORTED',
    accessionNumber: 'ACC-XR-2024-902',
    dicomStudyUid: '1.2.840.10008.5.1.4.1.1.7.994821',
    findings: 'Prominent bronchovascular markings with dense alveolar consolidation in the right lower zone. Costophrenic and cardiophrenic angles are clear. Cardiac size within normal limits.',
    impression: 'Consolidation in right lower lobe, highly suggestive of acute lobar bronchopneumonia.',
    reportedByName: 'Dr. R. K. Singhal (Radiologist)',
    reportedAt: 'Today, 10:45 AM',
    createdAt: 'Today, 09:46 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Emergency & Triage Workstation
// ------------------------------------------------------------------------------
export const INITIAL_EMERGENCY_TRIAGES: EmergencyTriage[] = [
  {
    id: 'trg-01',
    encounterId: 'enc-202',
    patientId: 'p-103',
    patientName: 'Amit Kumar',
    patientUhid: 'UPUMS-2024-001003',
    acuity: 'RED_RESUSCITATION',
    arrivalMode: 'AMBULANCE',
    chiefComplaint: 'Two-wheeler RTA on NH-2; blunt chest trauma, open fracture right tibia-fibula, drowsy.',
    gcsScore: 11,
    triageNurseId: 'usr_nurse_anita',
    triageNurseName: 'Sister Anita Verma',
    disposition: 'OT_SURGERY',
    triagedAt: 'Today, 07:40 AM',
  },
  {
    id: 'trg-02',
    encounterId: 'enc-205',
    patientId: 'p-101',
    patientName: 'Kailash Chand',
    acuity: 'AMBER_URGENT',
    arrivalMode: 'WALK_IN',
    chiefComplaint: 'Sudden onset severe epigastric pain radiating to back with vomiting x 3 hours.',
    gcsScore: 15,
    triageNurseId: 'usr_nurse_anita',
    triageNurseName: 'Sister Anita Verma',
    disposition: 'ADMIT_IPD',
    triagedAt: 'Today, 08:50 AM',
  },
  {
    id: 'trg-03',
    encounterId: 'enc-206',
    patientId: 'p-104',
    patientName: 'Gita Rani',
    acuity: 'GREEN_ROUTINE',
    arrivalMode: 'WALK_IN',
    chiefComplaint: 'Superficial 3 cm laceration over left forearm caused by kitchen tool. Bleeding controlled.',
    gcsScore: 15,
    triageNurseId: 'usr_nurse_anita',
    triageNurseName: 'Sister Anita Verma',
    disposition: 'DISCHARGED',
    triagedAt: 'Today, 09:10 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Inpatient Bed Board (Visual Ward Bed Grid)
// ------------------------------------------------------------------------------
export const INITIAL_BED_GRID: BedGridItem[] = [
  {
    id: 'bed-101',
    wardName: 'Male General Medical Ward (3A)',
    wardCode: 'WARD-3A',
    roomNumber: 'Room 301',
    bedNumber: 'Bed 101',
    type: 'GENERAL',
    status: 'AVAILABLE',
  },
  {
    id: 'bed-102',
    wardName: 'Female General Medical Ward (3B)',
    wardCode: 'WARD-3B',
    roomNumber: 'Room 302',
    bedNumber: 'Bed 102',
    type: 'GENERAL',
    status: 'OCCUPIED',
    currentPatientId: 'p-102',
    currentPatientName: 'Sunita Devi',
    currentPatientUhid: 'UPUMS-2024-001002',
    admittedAt: '2 days ago',
    doctorName: 'Dr. S. K. Sharma',
  },
  {
    id: 'bed-103',
    wardName: 'Female General Medical Ward (3B)',
    wardCode: 'WARD-3B',
    roomNumber: 'Room 302',
    bedNumber: 'Bed 103',
    type: 'GENERAL',
    status: 'CLEANING',
  },
  {
    id: 'bed-104',
    wardName: 'Emergency Trauma Observation',
    wardCode: 'WARD-ER',
    roomNumber: 'Trauma Bay',
    bedNumber: 'Bed 04',
    type: 'EMERGENCY',
    status: 'OCCUPIED',
    currentPatientId: 'p-103',
    currentPatientName: 'Amit Kumar',
    currentPatientUhid: 'UPUMS-2024-001003',
    admittedAt: 'Today, 07:45 AM',
    doctorName: 'Emergency Duty Officer',
  },
  {
    id: 'bed-105',
    wardName: 'Intensive Care Unit (ICU 1)',
    wardCode: 'WARD-ICU',
    roomNumber: 'ICU Cubicle 2',
    bedNumber: 'ICU Bed 02',
    type: 'ICU',
    status: 'RESERVED',
  },
  {
    id: 'bed-106',
    wardName: 'Intensive Care Unit (ICU 1)',
    wardCode: 'WARD-ICU',
    roomNumber: 'ICU Cubicle 3',
    bedNumber: 'ICU Bed 03',
    type: 'ICU',
    status: 'AVAILABLE',
  },
];

// ------------------------------------------------------------------------------
// Initial Nursing Station eMAR (Medication Administration Records)
// ------------------------------------------------------------------------------
export const INITIAL_MED_ADMINISTRATIONS: MedicationAdministration[] = [
  {
    id: 'mar-01',
    prescriptionItemId: 'rxi-10',
    patientId: 'p-102',
    patientName: 'Sunita Devi (Bed 102)',
    nurseId: 'usr_nurse_anita',
    nurseName: 'Sister Anita Verma',
    scheduledAt: 'Today, 08:00 AM',
    administeredAt: 'Today, 08:05 AM',
    doseGiven: 'IV Ceftriaxone 1g in 100ml NS',
    status: 'GIVEN',
    notes: 'Infused over 30 mins; no allergic reaction observed.',
    createdAt: 'Today, 08:10 AM',
  },
  {
    id: 'mar-02',
    prescriptionItemId: 'rxi-11',
    patientId: 'p-102',
    patientName: 'Sunita Devi (Bed 102)',
    nurseId: 'usr_nurse_anita',
    nurseName: 'Sister Anita Verma',
    scheduledAt: 'Today, 12:00 PM',
    doseGiven: 'Duolin Nebulization 2.5ml',
    status: 'GIVEN',
    administeredAt: 'Today, 12:02 PM',
    notes: 'Post-neb chest auscultation showed reduced wheezing.',
    createdAt: 'Today, 12:05 PM',
  },
  {
    id: 'mar-03',
    prescriptionItemId: 'rxi-12',
    patientId: 'p-103',
    patientName: 'Amit Kumar (ER Bed 04)',
    nurseId: 'usr_nurse_anita',
    nurseName: 'Sister Anita Verma',
    scheduledAt: 'Today, 08:00 AM',
    administeredAt: 'Today, 08:02 AM',
    doseGiven: 'Inj. Tramadol 50mg IV stat',
    status: 'GIVEN',
    notes: 'Given slow IV for severe fracture pain.',
    createdAt: 'Today, 08:05 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Operation Theatres (OT) Schedule
// ------------------------------------------------------------------------------
export const INITIAL_OT_BOOKINGS: OperationBooking[] = [
  {
    id: 'ot-01',
    bookingNumber: 'OT-2024-00109',
    patientId: 'p-103',
    patientName: 'Amit Kumar',
    patientUhid: 'UPUMS-2024-001003',
    encounterId: 'enc-202',
    surgeonId: 'usr_doctor_sharma',
    surgeonName: 'Dr. S. K. Sharma / Orthopedic Team',
    procedureName: 'Emergency ORIF with Interlocking Nailing (Right Tibia)',
    scheduledDate: 'Today, 02:00 PM',
    otRoom: 'OT 2 — Orthopedic Trauma Theatre',
    anaesthesiaType: 'SPINAL',
    status: 'SCHEDULED',
    preOpChecklistJson: {
      patientIdentified: true,
      siteMarked: true,
      consentVerified: true,
      anaesthesiaMachineChecked: true,
      pulseOximeterFunctioning: true,
      bloodArranged: true,
    },
    operativeNotes: 'Pre-op antibiotics given. Blood group A+ 2 units cross-matched and reserved.',
    createdAt: 'Today, 08:15 AM',
  },
];

// ------------------------------------------------------------------------------
// Initial Hospital Invoices & Payments (Billing & Revenue)
// ------------------------------------------------------------------------------
export const INITIAL_INVOICES: Invoice[] = [
  {
    id: 'inv-01',
    invoiceNumber: 'INV-2024-00291',
    patientId: 'p-101',
    patientName: 'Ramesh Verma',
    patientUhid: 'UPUMS-2024-001001',
    encounterId: 'enc-201',
    totalAmount: 1850,
    discountAmount: 250,
    payableAmount: 1600,
    paidAmount: 1600,
    status: 'PAID',
    schemeCode: 'SCH-PMJAY',
    createdAt: 'Today, 09:50 AM',
    items: [
      {
        id: 'ii-01',
        invoiceId: 'inv-01',
        serviceName: 'Consultant OPD Examination Fee (General Medicine)',
        tariffCode: 'SRV-OPD-CON',
        unitPrice: 200,
        quantity: 1,
        totalPrice: 200,
      },
      {
        id: 'ii-02',
        invoiceId: 'inv-01',
        serviceName: 'Complete Blood Count (CBC) with Automated Differential',
        tariffCode: 'INV-PATH-CBC',
        unitPrice: 350,
        quantity: 1,
        totalPrice: 350,
      },
      {
        id: 'ii-03',
        invoiceId: 'inv-01',
        serviceName: 'C-Reactive Protein (Quantitative CRP)',
        tariffCode: 'INV-PATH-CRP',
        unitPrice: 500,
        quantity: 1,
        totalPrice: 500,
      },
      {
        id: 'ii-04',
        invoiceId: 'inv-01',
        serviceName: 'Chest X-Ray PA View Digital',
        tariffCode: 'INV-RAD-XRAY',
        unitPrice: 800,
        quantity: 1,
        totalPrice: 800,
      },
    ],
    payments: [
      {
        id: 'pay-01',
        receiptNumber: 'REC-2024-00310',
        invoiceId: 'inv-01',
        amount: 1600,
        paymentMethod: 'UPI',
        transactionReference: 'UPI/20261018/998241',
        collectedById: 'usr_billing_op',
        collectedByName: 'Rajesh Gupta (Cashier)',
        paidAt: 'Today, 09:52 AM',
      },
    ],
  },
];

// ------------------------------------------------------------------------------
// Initial Hospital Command Centre KPIs
// ------------------------------------------------------------------------------
export const INITIAL_COMMAND_CENTRE_KPIS: HospitalCommandCentreKpis = {
  opdCountToday: 4821,
  ipdAdmissions: 1127,
  bedOccupancyRate: 87.4,
  emergencyWaitTimeMinutes: 18,
  labOrdersPending: 342,
  surgeriesToday: 28,
  pharmacyStockHealth: 91.2,
  totalDailyRevenue: 1482500,
  bedGridSummary: {
    totalBeds: 1200,
    occupied: 1048,
    available: 112,
    cleaning: 24,
    reserved: 16,
  },
  departmentLoads: [
    { department: 'General Medicine', opdCount: 942, ipdCount: 310 },
    { department: 'General Surgery', opdCount: 680, ipdCount: 245 },
    { department: 'Orthopedics', opdCount: 540, ipdCount: 180 },
    { department: 'Pediatrics', opdCount: 490, ipdCount: 120 },
    { department: 'Emergency & Trauma', opdCount: 310, ipdCount: 95 },
    { department: 'Cardiology', opdCount: 285, ipdCount: 65 },
  ],
};

// ------------------------------------------------------------------------------
// Active Runtime Store Helper (Persists to localStorage in browser)
// ------------------------------------------------------------------------------
const STORE_KEY = 'chikitsaalye_enterprise_state_v1';

export interface HospitalStoreState {
  patients: CanonicalPatientSummary[];
  appointments: Appointment[];
  vitals: VitalSign[];
  clinicalNotes: ClinicalNote[];
  diagnoses: ClinicalDiagnosis[];
  prescriptions: ClinicalPrescription[];
  labOrders: LabOrder[];
  radiologyOrders: RadiologyOrder[];
  emergencyTriages: EmergencyTriage[];
  bedGrid: BedGridItem[];
  medAdministrations: MedicationAdministration[];
  otBookings: OperationBooking[];
  invoices: Invoice[];
  kpis: HospitalCommandCentreKpis;
}

export function loadHospitalStore(): HospitalStoreState {
  if (typeof window === 'undefined') {
    return {
      patients: INITIAL_PATIENTS,
      appointments: INITIAL_APPOINTMENTS,
      vitals: INITIAL_VITALS,
      clinicalNotes: INITIAL_CLINICAL_NOTES,
      diagnoses: INITIAL_DIAGNOSES,
      prescriptions: INITIAL_PRESCRIPTIONS,
      labOrders: INITIAL_LAB_ORDERS,
      radiologyOrders: INITIAL_RADIOLOGY_ORDERS,
      emergencyTriages: INITIAL_EMERGENCY_TRIAGES,
      bedGrid: INITIAL_BED_GRID,
      medAdministrations: INITIAL_MED_ADMINISTRATIONS,
      otBookings: INITIAL_OT_BOOKINGS,
      invoices: INITIAL_INVOICES,
      kpis: INITIAL_COMMAND_CENTRE_KPIS,
    };
  }

  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (e) {
    console.error('Error loading hospital store from localStorage', e);
  }

  const initial: HospitalStoreState = {
    patients: INITIAL_PATIENTS,
    appointments: INITIAL_APPOINTMENTS,
    vitals: INITIAL_VITALS,
    clinicalNotes: INITIAL_CLINICAL_NOTES,
    diagnoses: INITIAL_DIAGNOSES,
    prescriptions: INITIAL_PRESCRIPTIONS,
    labOrders: INITIAL_LAB_ORDERS,
    radiologyOrders: INITIAL_RADIOLOGY_ORDERS,
    emergencyTriages: INITIAL_EMERGENCY_TRIAGES,
    bedGrid: INITIAL_BED_GRID,
    medAdministrations: INITIAL_MED_ADMINISTRATIONS,
    otBookings: INITIAL_OT_BOOKINGS,
    invoices: INITIAL_INVOICES,
    kpis: INITIAL_COMMAND_CENTRE_KPIS,
  };

  saveHospitalStore(initial);
  return initial;
}

export function saveHospitalStore(state: HospitalStoreState): void {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Error saving hospital store to localStorage', e);
    }
  }
}
