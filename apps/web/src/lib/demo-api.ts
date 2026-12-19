/**
 * Client-side presentation / demo API router.
 * Used only when signed in via the 1-Click Presentation Mode (when no backend is connected).
 */

const now = new Date();
const iso = (offsetMin = 0) => new Date(now.getTime() + offsetMin * 60000).toISOString();
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayOffsetStr = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------------- Seeded Patients ----------------
const PATIENTS = [
  {
    id: 'patient_ramesh_id',
    uhid: 'UPUMS-2026-000101',
    firstName: 'Ramesh',
    lastName: 'Verma',
    fullName: 'Ramesh Verma',
    gender: 'MALE',
    dateOfBirth: '1975-04-12',
    ageYears: 51,
    bloodGroup: 'B_POSITIVE',
    maritalStatus: 'MARRIED',
    status: 'ACTIVE',
    primaryPhone: '+91 98765 43210',
    email: 'ramesh.verma@example.com',
    abhaNumber: '91-4521-8890-1122',
    abhaAddress: 'ramesh.verma@abdm',
    patientCategory: 'PMJAY',
    city: 'Saifai',
    state: 'Uttar Pradesh',
    district: 'Etawah',
    pincode: '206130',
    createdAt: iso(-14400),
  },
  {
    id: 'patient_priya_id',
    uhid: 'UPUMS-2026-000102',
    firstName: 'Priya',
    lastName: 'Singh',
    fullName: 'Priya Singh',
    gender: 'FEMALE',
    dateOfBirth: '1990-09-23',
    ageYears: 36,
    bloodGroup: 'O_POSITIVE',
    maritalStatus: 'MARRIED',
    status: 'ACTIVE',
    primaryPhone: '+91 98112 34567',
    email: 'priya.singh@example.com',
    abhaNumber: '91-7812-3344-5566',
    abhaAddress: 'priya.singh@abdm',
    patientCategory: 'GENERAL',
    city: 'Etawah',
    state: 'Uttar Pradesh',
    district: 'Etawah',
    pincode: '206001',
    createdAt: iso(-12000),
  },
  {
    id: 'patient_arjun_id',
    uhid: 'UPUMS-2026-000103',
    firstName: 'Arjun',
    lastName: 'Yadav',
    fullName: 'Arjun Yadav',
    gender: 'MALE',
    dateOfBirth: '1963-02-15',
    ageYears: 63,
    bloodGroup: 'A_POSITIVE',
    maritalStatus: 'MARRIED',
    status: 'ACTIVE',
    primaryPhone: '+91 94123 88990',
    email: 'arjun.yadav@example.com',
    abhaNumber: '91-2233-4455-6677',
    abhaAddress: null,
    patientCategory: 'CGHS',
    city: 'Mainpuri',
    state: 'Uttar Pradesh',
    district: 'Mainpuri',
    pincode: '205001',
    createdAt: iso(-9800),
  },
  {
    id: 'patient_sunita_id',
    uhid: 'UPUMS-2026-000104',
    firstName: 'Sunita',
    lastName: 'Devi',
    fullName: 'Sunita Devi',
    gender: 'FEMALE',
    dateOfBirth: '1982-07-08',
    ageYears: 44,
    bloodGroup: 'AB_POSITIVE',
    maritalStatus: 'MARRIED',
    status: 'ACTIVE',
    primaryPhone: '+91 99100 55443',
    email: null,
    abhaNumber: null,
    abhaAddress: null,
    patientCategory: 'PMJAY',
    city: 'Kannauj',
    state: 'Uttar Pradesh',
    district: 'Kannauj',
    pincode: '209725',
    createdAt: iso(-7200),
  },
  {
    id: 'patient_vikas_id',
    uhid: 'UPUMS-2026-000105',
    firstName: 'Vikas',
    lastName: 'Tiwari',
    fullName: 'Vikas Tiwari',
    gender: 'MALE',
    dateOfBirth: '1997-11-30',
    ageYears: 29,
    bloodGroup: 'O_NEGATIVE',
    maritalStatus: 'SINGLE',
    status: 'ACTIVE',
    primaryPhone: '+91 97654 22110',
    email: 'vikas.tiwari@example.com',
    abhaNumber: '91-9988-7766-5544',
    abhaAddress: 'vikas.t@abdm',
    patientCategory: 'GENERAL',
    city: 'Etawah',
    state: 'Uttar Pradesh',
    district: 'Etawah',
    pincode: '206001',
    createdAt: iso(-4300),
  },
  {
    id: 'patient_meera_id',
    uhid: 'UPUMS-2026-000106',
    firstName: 'Meera',
    lastName: 'Mishra',
    fullName: 'Meera Mishra',
    gender: 'FEMALE',
    dateOfBirth: '1958-05-19',
    ageYears: 68,
    bloodGroup: 'B_NEGATIVE',
    maritalStatus: 'WIDOWED',
    status: 'ACTIVE',
    primaryPhone: '+91 94555 11223',
    email: null,
    abhaNumber: null,
    abhaAddress: null,
    patientCategory: 'SENIOR_CITIZEN',
    city: 'Firozabad',
    state: 'Uttar Pradesh',
    district: 'Firozabad',
    pincode: '283203',
    createdAt: iso(-2100),
  },
];

// ---------------- Doctors & Departments ----------------
const DEPARTMENTS = [
  { id: 'dept-med', code: 'MED', name: 'General Medicine', head: 'Dr. S. K. Sharma', active: true },
  { id: 'dept-surg', code: 'SURG', name: 'General Surgery', head: 'Dr. R. K. Gupta', active: true },
  { id: 'dept-card', code: 'CARD', name: 'Cardiology', head: 'Dr. A. K. Verma', active: true },
  { id: 'dept-ortho', code: 'ORTHO', name: 'Orthopaedics', head: 'Dr. P. S. Chauhan', active: true },
  { id: 'dept-paed', code: 'PAED', name: 'Paediatrics', head: 'Dr. S. Mishra', active: true },
  { id: 'dept-obg', code: 'OBG', name: 'Obstetrics & Gynaecology', head: 'Dr. N. Saxena', active: true },
];

const DOCTORS = [
  { id: 'doc-sharma', name: 'Dr. S. K. Sharma', specialization: 'General Medicine', room: 'OPD-101', departmentName: 'General Medicine' },
  { id: 'doc-gupta', name: 'Dr. R. K. Gupta', specialization: 'General Surgery', room: 'OPD-204', departmentName: 'General Surgery' },
  { id: 'doc-verma', name: 'Dr. A. K. Verma', specialization: 'Cardiology', room: 'OPD-112', departmentName: 'Cardiology' },
  { id: 'doc-chauhan', name: 'Dr. P. S. Chauhan', specialization: 'Orthopaedics', room: 'OPD-118', departmentName: 'Orthopaedics' },
];

// ---------------- Appointments & OPD ----------------
const APPOINTMENTS = [
  {
    id: 'appt-1',
    appointmentNumber: 'APT-2026-1001',
    tokenNumber: 1,
    status: 'COMPLETED',
    date: todayStr(),
    time: '09:15',
    slotStart: '09:15',
    reason: 'Follow-up for Type 2 Diabetes & Hypertension',
    source: 'DESK',
    encounterId: 'enc-101',
    checkedInAt: iso(-120),
    payment: { status: 'PAID', invoiceNumber: 'INV-2026-0901', amount: 150 },
    patient: { id: 'patient_ramesh_id', uhid: 'UPUMS-2026-000101', name: 'Ramesh Verma', gender: 'MALE' },
    doctor: DOCTORS[0],
  },
  {
    id: 'appt-2',
    appointmentNumber: 'APT-2026-1002',
    tokenNumber: 2,
    status: 'IN_CONSULTATION',
    date: todayStr(),
    time: '09:30',
    slotStart: '09:30',
    reason: 'Persistent fever with body ache (3 days)',
    source: 'MOBILE_APP',
    encounterId: 'enc-102',
    checkedInAt: iso(-45),
    payment: { status: 'PAID', invoiceNumber: 'INV-2026-0902', amount: 150 },
    patient: { id: 'patient_priya_id', uhid: 'UPUMS-2026-000102', name: 'Priya Singh', gender: 'FEMALE' },
    doctor: DOCTORS[0],
  },
  {
    id: 'appt-3',
    appointmentNumber: 'APT-2026-1003',
    tokenNumber: 3,
    status: 'CHECKED_IN',
    date: todayStr(),
    time: '09:45',
    slotStart: '09:45',
    reason: 'Chest discomfort on exertion & ECG review',
    source: 'DESK',
    encounterId: null,
    checkedInAt: iso(-20),
    payment: { status: 'PAID', invoiceNumber: 'INV-2026-0903', amount: 300 },
    patient: { id: 'patient_arjun_id', uhid: 'UPUMS-2026-000103', name: 'Arjun Yadav', gender: 'MALE' },
    doctor: DOCTORS[0],
  },
  {
    id: 'appt-4',
    appointmentNumber: 'APT-2026-1004',
    tokenNumber: 4,
    status: 'SCHEDULED',
    date: todayStr(),
    time: '10:15',
    slotStart: '10:15',
    reason: 'Right knee pain & swelling',
    source: 'MOBILE_APP',
    encounterId: null,
    checkedInAt: null,
    payment: null,
    patient: { id: 'patient_sunita_id', uhid: 'UPUMS-2026-000104', name: 'Sunita Devi', gender: 'FEMALE' },
    doctor: DOCTORS[0],
  },
];

// ---------------- Emergency ----------------
const ER_CASES = [
  {
    id: 'er-1',
    caseNumber: 'ER-2026-0412',
    encounterId: 'enc-201',
    status: 'IN_TREATMENT',
    patient: { id: 'patient_arjun_id', uhid: 'UPUMS-2026-000103', name: 'Arjun Yadav', gender: 'MALE', age: 63, ageEstimated: false },
    isUnidentified: false,
    arrivalAt: iso(-42),
    arrivalMode: 'AMBULANCE_108',
    broughtBy: 'Suresh Yadav (Son)',
    broughtByPhone: '9412388991',
    referredFrom: 'CHC Saifai',
    chiefComplaint: 'Acute central chest pain with diaphoresis',
    acuity: 'RED',
    suggestedAcuity: 'RED',
    acuityOverrideReason: null,
    dangerSigns: ['Chest pain', 'Diaphoresis'],
    gcsScore: 15,
    triageNotes: '12-lead ECG shows ST elevation in V2-V4. Cardiology alerted.',
    triagedAt: iso(-39),
    triagedBy: 'Sister Anita Verma',
    bed: { id: 'er-bed-1', code: 'ER-RESUS-1', name: 'Resuscitation Bay 1' },
    doctor: { id: 'doc-sharma', name: 'Dr. S. K. Sharma' },
    seenAt: iso(-35),
    waitingMinutes: 42,
    targetMinutes: 5,
    overdue: false,
    resuscitation: { startedAt: iso(-35), endedAt: null, active: true },
    isMlc: false,
    mlcNumber: null,
    policeStation: null,
    policeInformedAt: null,
    disposition: null,
    dispositionAt: null,
    dispositionBy: null,
    dispositionNotes: null,
    referredTo: null,
    timeOfDeath: null,
    admissionId: null,
    latestVitals: { heartRate: 112, bloodPressureSystolic: 154, bloodPressureDiastolic: 94, respiratoryRate: 24, temperature: 37.1, spo2: 93, painScore: 8, recordedAt: iso(-10) },
    alerts: [{ level: 'RED', label: 'STEMI Protocol Active' }],
  },
  {
    id: 'er-2',
    caseNumber: 'ER-2026-0413',
    encounterId: 'enc-202',
    status: 'TRIAGED',
    patient: { id: 'patient_vikas_id', uhid: 'UPUMS-2026-000105', name: 'Vikas Tiwari', gender: 'MALE', age: 29, ageEstimated: false },
    isUnidentified: false,
    arrivalAt: iso(-28),
    arrivalMode: 'POLICE',
    broughtBy: 'UP-112 PCR Unit',
    broughtByPhone: null,
    referredFrom: null,
    chiefComplaint: 'Road traffic accident — right forearm deformity & laceration',
    acuity: 'YELLOW',
    suggestedAcuity: 'YELLOW',
    acuityOverrideReason: null,
    dangerSigns: ['Suspected fracture'],
    gcsScore: 15,
    triageNotes: 'Splint applied, tetanus prophylaxis ordered.',
    triagedAt: iso(-22),
    triagedBy: 'Sister Anita Verma',
    bed: { id: 'er-bed-2', code: 'ER-OBS-3', name: 'Observation Bay 3' },
    doctor: { id: 'doc-gupta', name: 'Dr. R. K. Gupta' },
    seenAt: iso(-15),
    waitingMinutes: 28,
    targetMinutes: 30,
    overdue: false,
    resuscitation: null,
    isMlc: true,
    mlcNumber: 'MLC-UPUMS-2026-89',
    policeStation: 'PS Saifai',
    policeInformedAt: iso(-20),
    disposition: null,
    dispositionAt: null,
    dispositionBy: null,
    dispositionNotes: null,
    referredTo: null,
    timeOfDeath: null,
    admissionId: null,
    latestVitals: { heartRate: 96, bloodPressureSystolic: 124, bloodPressureDiastolic: 80, respiratoryRate: 18, temperature: 36.8, spo2: 98, painScore: 6, recordedAt: iso(-12) },
    alerts: [{ level: 'YELLOW', label: 'MLC Registered' }],
  },
  {
    id: 'er-3',
    caseNumber: 'ER-2026-0414',
    encounterId: 'enc-203',
    status: 'WAITING',
    patient: { id: 'patient_sunita_id', uhid: 'UPUMS-2026-000104', name: 'Sunita Devi', gender: 'FEMALE', age: 44, ageEstimated: false },
    isUnidentified: false,
    arrivalAt: iso(-14),
    arrivalMode: 'WALK_IN',
    broughtBy: null,
    broughtByPhone: null,
    referredFrom: null,
    chiefComplaint: 'Acute gastroenteritis with moderate dehydration',
    acuity: 'GREEN',
    suggestedAcuity: 'GREEN',
    acuityOverrideReason: null,
    dangerSigns: [],
    gcsScore: 15,
    triageNotes: null,
    triagedAt: null,
    triagedBy: null,
    bed: null,
    doctor: null,
    seenAt: null,
    waitingMinutes: 14,
    targetMinutes: 60,
    overdue: false,
    resuscitation: null,
    isMlc: false,
    mlcNumber: null,
    policeStation: null,
    policeInformedAt: null,
    disposition: null,
    dispositionAt: null,
    dispositionBy: null,
    dispositionNotes: null,
    referredTo: null,
    timeOfDeath: null,
    admissionId: null,
    latestVitals: { heartRate: 92, bloodPressureSystolic: 104, bloodPressureDiastolic: 68, respiratoryRate: 18, temperature: 37.6, spo2: 98, painScore: 3, recordedAt: iso(-10) },
    alerts: [],
  },
];

// ---------------- IPD Wards & Admissions ----------------
const ADMISSIONS = [
  {
    id: 'adm-1',
    admissionNumber: 'IPD-2026-0301',
    status: 'ADMITTED',
    encounterId: 'enc-301',
    patient: { id: 'patient_meera_id', uhid: 'UPUMS-2026-000106', name: 'Meera Mishra', gender: 'FEMALE', age: 68 },
    ward: { id: 'ward-med-f', name: 'Female Medicine Ward', type: 'GENERAL' },
    bed: { id: 'bed-med-1', code: 'FM-01', name: 'Bed FM-01' },
    admittingDoctor: { id: 'doc-sharma', name: 'Dr. S. K. Sharma' },
    attendingDoctor: { id: 'doc-sharma', name: 'Dr. S. K. Sharma' },
    admissionDate: iso(-4320),
    dischargeDate: null,
    lengthOfStayDays: 3,
    reason: 'Community-acquired pneumonia with hypoxaemia',
    provisionalDiagnosis: 'Right lower lobe pneumonia',
    source: 'EMERGENCY',
    schemeCode: 'PMJAY',
    isMlc: false,
    attendant: { name: 'Rohan Mishra', phone: '9455511224' },
    dischargeType: null,
    dischargeInitiatedAt: null,
    finalInvoiceId: null,
    creditApproved: true,
    stays: [{ bed: 'FM-01', startAt: iso(-4320), endAt: null, dailyRate: 1200, reason: 'Initial admission' }],
    deposits: [{ receiptNumber: 'RCP-2026-0112', amount: 5000, method: 'UPI', collectedAt: iso(-4300), applied: false }],
    depositTotal: 5000,
  },
  {
    id: 'adm-2',
    admissionNumber: 'IPD-2026-0302',
    status: 'DISCHARGE_INITIATED',
    encounterId: 'enc-302',
    patient: { id: 'patient_ramesh_id', uhid: 'UPUMS-2026-000101', name: 'Ramesh Verma', gender: 'MALE', age: 51 },
    ward: { id: 'ward-surg-m', name: 'Male Surgery Ward', type: 'SURGICAL' },
    bed: { id: 'bed-surg-2', code: 'MS-02', name: 'Bed MS-02' },
    admittingDoctor: { id: 'doc-gupta', name: 'Dr. R. K. Gupta' },
    attendingDoctor: { id: 'doc-gupta', name: 'Dr. R. K. Gupta' },
    admissionDate: iso(-5760),
    dischargeDate: null,
    lengthOfStayDays: 4,
    reason: 'Laparoscopic cholecystectomy post-op recovery',
    provisionalDiagnosis: 'Symptomatic cholelithiasis',
    source: 'OPD',
    schemeCode: 'PMJAY',
    isMlc: false,
    attendant: { name: 'Kavita Verma', phone: '9876543211' },
    dischargeType: 'NORMAL',
    dischargeInitiatedAt: iso(-120),
    finalInvoiceId: null,
    creditApproved: true,
    stays: [{ bed: 'MS-02', startAt: iso(-5760), endAt: null, dailyRate: 1500, reason: 'Post-op care' }],
    deposits: [{ receiptNumber: 'RCP-2026-0105', amount: 10000, method: 'CARD', collectedAt: iso(-5700), applied: false }],
    depositTotal: 10000,
  },
];

const WARD_BOARD = [
  {
    id: 'ward-med-f',
    name: 'Female Medicine Ward',
    wardType: 'GENERAL',
    floor: '2nd Floor',
    genderAllowed: 'FEMALE',
    counts: { total: 4, available: 2, occupied: 1, cleaning: 1, other: 0 },
    beds: [
      { id: 'bed-med-1', code: 'FM-01', name: 'Bed FM-01', bedType: 'GENERAL', status: 'OCCUPIED', dailyRate: 1200, admission: { id: 'adm-1', admissionNumber: 'IPD-2026-0301', status: 'ADMITTED', patient: { name: 'Meera Mishra', uhid: 'UPUMS-2026-000106', gender: 'FEMALE' }, admissionDate: iso(-4320) } },
      { id: 'bed-med-2', code: 'FM-02', name: 'Bed FM-02', bedType: 'GENERAL', status: 'AVAILABLE', dailyRate: 1200, admission: null },
      { id: 'bed-med-3', code: 'FM-03', name: 'Bed FM-03', bedType: 'GENERAL', status: 'CLEANING', dailyRate: 1200, admission: null },
      { id: 'bed-med-4', code: 'FM-04', name: 'Bed FM-04', bedType: 'OXYGEN', status: 'AVAILABLE', dailyRate: 1800, admission: null },
    ],
  },
  {
    id: 'ward-surg-m',
    name: 'Male Surgery Ward',
    wardType: 'SURGICAL',
    floor: '3rd Floor',
    genderAllowed: 'MALE',
    counts: { total: 4, available: 2, occupied: 1, cleaning: 0, other: 1 },
    beds: [
      { id: 'bed-surg-1', code: 'MS-01', name: 'Bed MS-01', bedType: 'GENERAL', status: 'AVAILABLE', dailyRate: 1500, admission: null },
      { id: 'bed-surg-2', code: 'MS-02', name: 'Bed MS-02', bedType: 'GENERAL', status: 'OCCUPIED', dailyRate: 1500, admission: { id: 'adm-2', admissionNumber: 'IPD-2026-0302', status: 'DISCHARGE_INITIATED', patient: { name: 'Ramesh Verma', uhid: 'UPUMS-2026-000101', gender: 'MALE' }, admissionDate: iso(-5760) } },
      { id: 'bed-surg-3', code: 'MS-03', name: 'Bed MS-03', bedType: 'GENERAL', status: 'AVAILABLE', dailyRate: 1500, admission: null },
      { id: 'bed-surg-4', code: 'MS-04', name: 'Bed MS-04', bedType: 'ISOLATION', status: 'RESERVED', dailyRate: 2500, admission: null },
    ],
  },
];

// ---------------- ICU ----------------
const ICU_BOARD = {
  wards: [
    {
      id: 'ward-icu-1',
      name: 'Central Medical ICU',
      beds: [
        {
          id: 'icu-bed-1',
          code: 'MICU-01',
          name: 'MICU Bed 1',
          bedType: 'VENTILATOR',
          status: 'OCCUPIED',
          patient: {
            admissionId: 'adm-1',
            admissionNumber: 'IPD-2026-0301',
            bedId: 'icu-bed-1',
            patient: { id: 'patient_meera_id', uhid: 'UPUMS-2026-000106', name: 'Meera Mishra', gender: 'FEMALE' },
            doctor: 'Dr. S. K. Sharma',
            diagnosis: 'Severe CAP with Type 1 Respiratory Failure',
            inIcuSince: iso(-2880),
            minutesSinceObservation: 35,
            observationOverdue: false,
            ventilated: true,
            devices: [{ id: 'dev-1', type: 'ENDOTRACHEAL_TUBE', site: 'Oral', details: '7.5mm cuffed', insertedAt: iso(-2800), insertedBy: 'Dr. S. K. Sharma', removedAt: null, removalReason: null, days: 2 }],
            fluid24h: { intake: 1850, output: 1420, balance: 430 },
            latest: {
              id: 'obs-1',
              recordedAt: iso(-35),
              recordedBy: 'Sister Anita Verma',
              heartRate: 104,
              systolic: 110,
              diastolic: 70,
              meanPressure: 83,
              respiratoryRate: 22,
              spo2: 95,
              temperature: 37.8,
              consciousness: 'V',
              gcs: 'E3VTM5',
              cvp: 8,
              pupils: '3mm PERL',
              rass: -2,
              painScore: 2,
              bloodSugar: 148,
              oxygenDevice: 'VENTILATOR',
              oxygenFlow: null,
              fio2: 45,
              ventilator: { mode: 'SIMV', fio2: 45, peep: 6, tidalVolume: 440, setRate: 16, peakPressure: 22 },
              news2: 7,
              news2Risk: 'HIGH',
              news2Complete: true,
              alerts: [{ level: 'RED', label: 'NEWS2 Score 7 (High Clinical Risk)' }],
              notes: 'Tolerating weaning trial.',
              voided: null,
            },
          },
        },
        { id: 'icu-bed-2', code: 'MICU-02', name: 'MICU Bed 2', bedType: 'VENTILATOR', status: 'AVAILABLE', patient: null },
        { id: 'icu-bed-3', code: 'MICU-03', name: 'MICU Bed 3', bedType: 'MONITORED', status: 'AVAILABLE', patient: null },
      ],
    },
  ],
  patients: [] as any[],
  counts: { beds: 3, occupied: 1, free: 2, ventilated: 1, highRisk: 1, overdue: 0 },
};
ICU_BOARD.patients = [ICU_BOARD.wards[0].beds[0].patient!];

// ---------------- OT Schedule ----------------
const OT_SURGERIES = [
  {
    id: 'surg-1',
    surgeryNumber: 'OT-2026-0218',
    status: 'IN_THEATRE',
    priority: 'ELECTIVE',
    side: 'RIGHT',
    diagnosis: 'Right inguinal hernia',
    patient: { id: 'patient_vikas_id', uhid: 'UPUMS-2026-000105', name: 'Vikas Tiwari', gender: 'MALE', age: 29, allergies: [] },
    admissionId: 'adm-2',
    encounterId: 'enc-302',
    admission: { admissionNumber: 'IPD-2026-0302', bed: 'MS-02', ward: 'Male Surgery Ward', status: 'ADMITTED' },
    theatre: { id: 'ot-1', code: 'OT-01', name: 'Modular OT 1 (General Surgery)', isEmergency: false },
    procedure: { id: 'proc-1', code: 'PROC-HERNIA', name: 'Lichtenstein Mesh Hernioplasty' },
    scheduledStart: iso(-60),
    scheduledEnd: iso(60),
    durationMinutes: 120,
    surgeon: { id: 'doc-gupta', name: 'Dr. R. K. Gupta' },
    anaesthetist: { id: 'doc-anaesth', name: 'Dr. K. P. Singh' },
    assistants: 'Dr. P. Verma (JR-2)',
    plannedAnaesthesia: 'SPINAL',
    anaesthesiaType: 'SPINAL',
    bloodUnitsRequired: 0,
    pac: { asaGrade: 1, fitness: 'FIT', at: iso(-1440), by: { id: 'doc-anaesth', name: 'Dr. K. P. Singh' } },
    preOp: { complete: true, missing: [], at: iso(-180), by: { id: 'usr_nurse_anita', name: 'Sister Anita Verma' } },
    checklist: { signIn: { at: iso(-50), by: { id: 'doc-anaesth', name: 'Dr. K. P. Singh' } }, timeOut: { at: iso(-40), by: { id: 'doc-gupta', name: 'Dr. R. K. Gupta' } }, signOut: null },
    times: { inRoomAt: iso(-55), anaesthesiaStartAt: iso(-45), incisionAt: iso(-35), closureAt: null, anaesthesiaEndAt: null, outOfRoomAt: null, recoveryOutAt: null },
    operativeNote: null,
    recovery: null,
    cancellation: null,
    rescheduleCount: 0,
    readiness: { canWheelIn: true, blockers: [] },
  },
  {
    id: 'surg-2',
    surgeryNumber: 'OT-2026-0219',
    status: 'SCHEDULED',
    priority: 'URGENT',
    side: 'RIGHT',
    diagnosis: 'Right distal radius fracture',
    patient: { id: 'patient_arjun_id', uhid: 'UPUMS-2026-000103', name: 'Arjun Yadav', gender: 'MALE', age: 63, allergies: [{ allergen: 'Penicillin', severity: 'MODERATE', reaction: 'Rash' }] },
    admissionId: 'adm-1',
    encounterId: 'enc-301',
    admission: { admissionNumber: 'IPD-2026-0301', bed: 'FM-01', ward: 'Female Medicine Ward', status: 'ADMITTED' },
    theatre: { id: 'ot-2', code: 'OT-02', name: 'Emergency Trauma OT', isEmergency: true },
    procedure: { id: 'proc-2', code: 'PROC-ORIF', name: 'ORIF with Volar Locking Plate' },
    scheduledStart: iso(120),
    scheduledEnd: iso(210),
    durationMinutes: 90,
    surgeon: { id: 'doc-chauhan', name: 'Dr. P. S. Chauhan' },
    anaesthetist: { id: 'doc-anaesth', name: 'Dr. K. P. Singh' },
    assistants: null,
    plannedAnaesthesia: 'REGIONAL_BLOCK',
    anaesthesiaType: null,
    bloodUnitsRequired: 1,
    pac: { asaGrade: 2, fitness: 'FIT', at: iso(-240), by: { id: 'doc-anaesth', name: 'Dr. K. P. Singh' } },
    preOp: { complete: true, missing: [], at: iso(-90), by: { id: 'usr_nurse_anita', name: 'Sister Anita Verma' } },
    checklist: { signIn: null, timeOut: null, signOut: null },
    times: { inRoomAt: null, anaesthesiaStartAt: null, incisionAt: null, closureAt: null, anaesthesiaEndAt: null, outOfRoomAt: null, recoveryOutAt: null },
    operativeNote: null,
    recovery: null,
    cancellation: null,
    rescheduleCount: 0,
    readiness: { canWheelIn: true, blockers: [] },
  },
];

// ---------------- Lab & Radiology ----------------
const LAB_CATALOGUE = [
  {
    id: 'inv-cbc',
    code: 'CBC',
    name: 'Complete Blood Count (CBC)',
    category: 'Haematology',
    sampleType: 'EDTA Whole Blood',
    parameters: [
      { name: 'Haemoglobin', unit: 'g/dL', referenceRange: '12 - 17' },
      { name: 'Total leucocyte count', unit: '/µL', referenceRange: '4000 - 11000' },
      { name: 'Platelet count', unit: '/µL', referenceRange: '150000 - 450000' },
    ],
  },
  {
    id: 'inv-kft',
    code: 'KFT',
    name: 'Kidney Function Test (KFT)',
    category: 'Biochemistry',
    sampleType: 'Serum',
    parameters: [
      { name: 'Urea', unit: 'mg/dL', referenceRange: '15 - 40' },
      { name: 'Creatinine', unit: 'mg/dL', referenceRange: '0.6 - 1.2' },
      { name: 'Sodium', unit: 'mmol/L', referenceRange: '135 - 145' },
      { name: 'Potassium', unit: 'mmol/L', referenceRange: '3.5 - 5.1' },
    ],
  },
];

const LAB_ORDERS = [
  {
    id: 'lab-ord-1',
    orderNumber: 'LAB-2026-4410',
    encounterId: 'enc-101',
    urgency: 'STAT',
    status: 'VERIFIED',
    notes: 'Pre-op & fever workup',
    createdAt: iso(-180),
    patient: { id: 'patient_ramesh_id', uhid: 'UPUMS-2026-000101', name: 'Ramesh Verma', gender: 'MALE', dateOfBirth: '1975-04-12' },
    hasCritical: false,
    items: [
      {
        id: 'lab-item-1',
        testName: 'Complete Blood Count (CBC)',
        investigationId: 'inv-cbc',
        specimenType: 'EDTA Whole Blood',
        sampleBarcode: 'BC-4410-1',
        status: 'VERIFIED',
        comment: 'Verified by Dr. Neha Rastogi',
        results: [
          { parameter: 'Haemoglobin', value: '13.4', unit: 'g/dL', referenceRange: '12 - 17', flag: 'NORMAL' },
          { parameter: 'Total leucocyte count', value: '12800', unit: '/µL', referenceRange: '4000 - 11000', flag: 'HIGH' },
          { parameter: 'Platelet count', value: '245000', unit: '/µL', referenceRange: '150000 - 450000', flag: 'NORMAL' },
        ],
      },
    ],
  },
  {
    id: 'lab-ord-2',
    orderNumber: 'LAB-2026-4411',
    encounterId: 'enc-102',
    urgency: 'ROUTINE',
    status: 'COLLECTED',
    notes: 'Fever profile',
    createdAt: iso(-45),
    patient: { id: 'patient_priya_id', uhid: 'UPUMS-2026-000102', name: 'Priya Singh', gender: 'FEMALE', dateOfBirth: '1990-09-23' },
    hasCritical: false,
    items: [
      {
        id: 'lab-item-2',
        testName: 'Kidney Function Test (KFT)',
        investigationId: 'inv-kft',
        specimenType: 'Serum',
        sampleBarcode: 'BC-4411-1',
        status: 'COLLECTED',
        comment: null,
        results: [],
      },
    ],
  },
];

const RADIOLOGY_ORDERS = [
  {
    id: 'rad-1',
    orderNumber: 'RAD-2026-1120',
    modality: 'XRAY',
    procedureName: 'Chest X-Ray PA View',
    clinicalNotes: 'Rule out lower lobe consolidation',
    urgency: 'STAT',
    status: 'REPORTED',
    scheduledAt: iso(-240),
    accessionNumber: 'ACC-99012',
    findings: 'Patchy airspace opacity noted in the right lower zone. Heart size normal. Costophrenic angles clear.',
    impression: 'Right lower lobe pneumonitis.',
    reportedAt: iso(-120),
    createdAt: iso(-260),
    images: { studyUid: '1.2.840.113619.2.55.3', availableAt: iso(-180), seriesCount: 1, instanceCount: 2, viewerUrl: null, pacsConnected: false },
    patient: { id: 'patient_meera_id', uhid: 'UPUMS-2026-000106', name: 'Meera Mishra', gender: 'FEMALE', dateOfBirth: '1958-05-19' },
  },
  {
    id: 'rad-2',
    orderNumber: 'RAD-2026-1121',
    modality: 'CT',
    procedureName: 'NCCT Head',
    clinicalNotes: 'Post-RTA screening',
    urgency: 'STAT',
    status: 'SCHEDULED',
    scheduledAt: iso(20),
    accessionNumber: 'ACC-99013',
    findings: null,
    impression: null,
    reportedAt: null,
    createdAt: iso(-25),
    patient: { id: 'patient_vikas_id', uhid: 'UPUMS-2026-000105', name: 'Vikas Tiwari', gender: 'MALE', dateOfBirth: '1997-11-30' },
  },
];

// ---------------- Pharmacy ----------------
const PHARMACY_QUEUE = [
  {
    prescriptionId: 'rx-1',
    prescriptionNumber: 'RX-2026-8801',
    createdAt: iso(-90),
    patient: { id: 'patient_ramesh_id', uhid: 'UPUMS-2026-000101', name: 'Ramesh Verma', allergies: ['Sulfa drugs'] },
    items: [
      { prescriptionItemId: 'rxi-1', medicineName: 'Tab. Metformin 500mg', dosage: '500mg', frequency: 'BD', durationDays: 30, instructions: 'After meals', dispenseStatus: 'PENDING', matchedMedicineId: 'med-1', matchedName: 'Metformin HCl 500mg', available: 450, suggestedQuantity: 60 },
      { prescriptionItemId: 'rxi-2', medicineName: 'Tab. Amlodipine 5mg', dosage: '5mg', frequency: 'OD', durationDays: 30, instructions: 'Morning', dispenseStatus: 'PENDING', matchedMedicineId: 'med-2', matchedName: 'Amlodipine 5mg', available: 320, suggestedQuantity: 30 },
    ],
  },
];

const PHARMACY_STOCK = [
  {
    medicineId: 'med-1',
    code: 'MED-MET500',
    name: 'Metformin HCl 500mg',
    dosageForm: 'TABLET',
    isNarcotic: false,
    reorderLevel: 100,
    quantityAvailable: 450,
    quantityExpired: 0,
    quantityExpiringSoon: 0,
    lowStock: false,
    batches: [{ id: 'batch-1', batchNumber: 'B26-091', expiryDate: dayOffsetStr(320), quantityOnHand: 450, mrp: 2.5, expired: false, expiringSoon: false }],
  },
  {
    medicineId: 'med-2',
    code: 'MED-AML5',
    name: 'Amlodipine 5mg',
    dosageForm: 'TABLET',
    isNarcotic: false,
    reorderLevel: 100,
    quantityAvailable: 320,
    quantityExpired: 0,
    quantityExpiringSoon: 0,
    lowStock: false,
    batches: [{ id: 'batch-2', batchNumber: 'B26-104', expiryDate: dayOffsetStr(240), quantityOnHand: 320, mrp: 3.0, expired: false, expiringSoon: false }],
  },
  {
    medicineId: 'med-3',
    code: 'MED-AMX625',
    name: 'Amoxicillin + Clavulanate 625mg',
    dosageForm: 'TABLET',
    isNarcotic: false,
    reorderLevel: 80,
    quantityAvailable: 45,
    quantityExpiringSoon: 20,
    quantityExpired: 0,
    lowStock: true,
    batches: [{ id: 'batch-3', batchNumber: 'B25-882', expiryDate: dayOffsetStr(25), quantityOnHand: 45, mrp: 18.0, expired: false, expiringSoon: true }],
  },
];

// ---------------- Billing ----------------
const INVOICES = [
  {
    id: 'inv-1',
    invoiceNumber: 'INV-2026-0901',
    status: 'PAID',
    createdAt: iso(-120),
    patient: { id: 'patient_ramesh_id', uhid: 'UPUMS-2026-000101', name: 'Ramesh Verma' },
    items: [
      { id: 'ii-1', description: 'OPD Consultation — General Medicine', source: 'OPD', quantity: 1, unitPrice: 150, total: 150 },
      { id: 'ii-2', description: 'Complete Blood Count (CBC)', source: 'LAB', quantity: 1, unitPrice: 350, total: 350 },
    ],
    totalAmount: 500,
    discountAmount: 0,
    discountReason: null,
    schemeCode: null,
    schemeCoveredAmount: 0,
    payableAmount: 500,
    paidAmount: 500,
    refundedAmount: 0,
    balanceDue: 0,
    refundDue: 0,
    payments: [{ receiptNumber: 'RCP-2026-0901', type: 'PAYMENT', amount: 500, method: 'UPI', reference: 'UPI-882910', paidAt: iso(-115) }],
    cancelledAt: null,
    cancelReason: null,
  },
  {
    id: 'inv-2',
    invoiceNumber: 'INV-2026-0904',
    status: 'PENDING',
    createdAt: iso(-30),
    patient: { id: 'patient_priya_id', uhid: 'UPUMS-2026-000102', name: 'Priya Singh' },
    items: [
      { id: 'ii-3', description: 'Kidney Function Test (KFT)', source: 'LAB', quantity: 1, unitPrice: 650, total: 650 },
    ],
    totalAmount: 650,
    discountAmount: 0,
    discountReason: null,
    schemeCode: null,
    schemeCoveredAmount: 0,
    payableAmount: 650,
    paidAmount: 0,
    refundedAmount: 0,
    balanceDue: 650,
    refundDue: 0,
    payments: [],
    cancelledAt: null,
    cancelReason: null,
  },
];

// ---------------- Analytics & Reports ----------------
function buildAnalyticsOverview(from: string, to: string, departmentId: string | null) {
  return {
    range: { from, to },
    departmentId,
    generatedAt: iso(),
    computeMs: 12,
    freshness: 'Live Presentation Snapshot',
    sections: [
      {
        key: 'flow',
        title: 'Patient Flow & Outpatient Throughput',
        kpis: [
          { code: 'OPD_VISITS', label: 'OPD consultations', unit: 'count', value: 482, status: 'good', definition: 'Total outpatient consultations completed in range', snapshot: false, departmentFilter: true, drillDown: true },
          { code: 'OPD_WAIT', label: 'Median OPD wait', unit: 'minutes', value: 18, status: 'good', definition: 'Check-in to consultation start', snapshot: false, departmentFilter: true, drillDown: false },
          { code: 'ER_ARRIVALS', label: 'Emergency arrivals', unit: 'count', value: 64, status: 'warn', definition: 'Total casualty & trauma presentations', snapshot: false, departmentFilter: false, drillDown: true },
          { code: 'ER_TRIAGE_SLA', label: 'ER triage <10 min', unit: 'percent', value: 92, status: 'good', definition: 'Patients triaged within 10 minutes of arrival', snapshot: false, departmentFilter: false, drillDown: false },
        ],
      },
      {
        key: 'capacity',
        title: 'Inpatient Capacity & Bed Turnover',
        kpis: [
          { code: 'BED_OCCUPANCY', label: 'Bed occupancy', unit: 'percent', value: 81, status: 'good', definition: 'Occupied beds / total operational beds', snapshot: true, departmentFilter: true, drillDown: true },
          { code: 'ADMISSIONS', label: 'Admissions', unit: 'count', value: 38, status: 'good', definition: 'New IPD admissions in range', snapshot: false, departmentFilter: true, drillDown: true },
          { code: 'DISCHARGES', label: 'Discharges', unit: 'count', value: 31, status: 'good', definition: 'Completed inpatient discharges', snapshot: false, departmentFilter: true, drillDown: true },
          { code: 'ALOS', label: 'Average length of stay', unit: 'days', value: 3.8, status: 'good', definition: 'Mean inpatient stay duration', snapshot: false, departmentFilter: true, drillDown: false },
        ],
      },
      {
        key: 'revenue',
        title: 'Revenue Cycle & Diagnostics',
        kpis: [
          { code: 'NET_COLLECTION', label: 'Net collection', unit: 'inr', value: 486500, status: 'good', definition: 'Payments minus refunds in selected range', snapshot: false, departmentFilter: false, drillDown: true },
          { code: 'LAB_TAT', label: 'Lab STAT TAT', unit: 'minutes', value: 42, status: 'good', definition: 'Median sample collection to verification', snapshot: false, departmentFilter: false, drillDown: false },
        ],
      },
    ],
    breakdowns: {
      erByAcuity: { RED: 8, YELLOW: 22, GREEN: 34 },
      erByDisposition: { ADMITTED: 18, DISCHARGED: 39, REFERRED: 4, LAMA: 3 },
      dischargeTypes: { NORMAL: 27, LAMA: 2, REFERRED: 2 },
      wards: [
        { id: 'ward-med-f', name: 'Female Medicine Ward', type: 'GENERAL', beds: 30, occupied: 25, available: 4, cleaning: 1, occupancy: 83 },
        { id: 'ward-surg-m', name: 'Male Surgery Ward', type: 'SURGICAL', beds: 30, occupied: 23, available: 6, cleaning: 1, occupancy: 77 },
        { id: 'ward-icu-1', name: 'Central Medical ICU', type: 'ICU', beds: 16, occupied: 14, available: 2, cleaning: 0, occupancy: 88 },
      ],
      finance: {
        byMethod: [
          { method: 'UPI', amount: 215000 },
          { method: 'CARD', amount: 124500 },
          { method: 'CASH', amount: 98000 },
          { method: 'PMJAY_CREDIT', amount: 49000 },
        ],
        byService: [
          { source: 'IPD_BED', amount: 192000 },
          { source: 'OT_SURGERY', amount: 118000 },
          { source: 'LAB', amount: 78500 },
          { source: 'PHARMACY', amount: 64000 },
          { source: 'OPD', amount: 34000 },
        ],
      },
    },
  };
}

function buildAnalyticsTrends() {
  const days = [];
  for (let i = -6; i <= 0; i++) {
    days.push({
      date: dayOffsetStr(i),
      opdSeen: 62 + ((i + 7) * 7) % 25,
      admissions: 4 + ((i + 7) * 3) % 6,
      discharges: 3 + ((i + 7) * 2) % 5,
      erArrivals: 7 + ((i + 7) * 5) % 8,
      netCollection: 58000 + ((i + 7) * 11000) % 35000,
    });
  }
  return { days };
}

const REPORT_CATALOGUE = [
  { code: 'OPD_REGISTER', title: 'OPD Consultation Register', group: 'Clinical', description: 'Daily outpatient register with UHID, department, doctor and diagnosis.', snapshot: false, departmentFilter: true, variants: [{ value: 'ALL', label: 'All visits' }], access: 'REPORTS.VIEW', allowed: true },
  { code: 'IPD_CENSUS', title: 'Inpatient Census & Bed Register', group: 'Inpatient', description: 'Active admissions by ward, bed and scheme.', snapshot: true, departmentFilter: true, variants: [{ value: 'ACTIVE', label: 'Active inpatients' }], access: 'REPORTS.VIEW', allowed: true },
  { code: 'DAILY_COLLECTION', title: 'Daily Cash & Digital Collection', group: 'Finance', description: 'Receipts, payment modes and refunds by cashier.', snapshot: false, departmentFilter: false, variants: [{ value: 'SUMMARY', label: 'Summary' }], access: 'REPORTS.VIEW', allowed: true },
];

function jsonResponse(data: unknown, status = 200, meta?: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      success: status >= 200 && status < 300,
      data,
      ...(meta ? { meta } : {}),
    }),
    {
      status,
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

export async function handleDemoApiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input, 'http://localhost');
  const path = url.pathname.replace(/^\/api\/v1/, '') || '/';
  const method = (init.method || 'GET').toUpperCase();
  const body = typeof init.body === 'string' ? (() => { try { return JSON.parse(init.body); } catch { return {}; } })() : {};

  // --- Auth ---
  if (path === '/auth/hospitals') {
    return jsonResponse([{ id: 'UPUMS-MAIN', code: 'UPUMS-MAIN', name: 'Uttar Pradesh University of Medical Sciences (UPUMS) Hospital', city: 'Saifai', logoUrl: null, isDefault: true }]);
  }
  if (path === '/auth/switch-hospital') {
    return jsonResponse({ hospital: { id: 'UPUMS-MAIN', code: 'UPUMS-MAIN', name: 'Uttar Pradesh University of Medical Sciences (UPUMS) Hospital' } });
  }

  // --- Patients ---
  if (path === '/patients' && method === 'GET') {
    const q = (url.searchParams.get('search') || '').trim().toLowerCase();
    const gender = url.searchParams.get('gender') || '';
    const status = url.searchParams.get('status') || '';
    const filtered = PATIENTS.filter((p) => {
      if (gender && p.gender !== gender) return false;
      if (status && p.status !== status) return false;
      if (q) {
        return (
          p.fullName.toLowerCase().includes(q) ||
          p.uhid.toLowerCase().includes(q) ||
          (p.primaryPhone || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    return jsonResponse(filtered, 200, { total: filtered.length, page: 1, pageSize: 20 });
  }

  if (path === '/patients/check-duplicates' && method === 'POST') {
    return jsonResponse({ matches: [], hasPossibleDuplicates: false });
  }

  if (path === '/patients' && method === 'POST') {
    const created = {
      id: `patient_demo_${Date.now()}`,
      uhid: `UPUMS-2026-000${107 + PATIENTS.length}`,
      firstName: body.firstName || 'New',
      lastName: body.lastName || 'Patient',
      fullName: `${body.firstName || 'New'} ${body.lastName || 'Patient'}`.trim(),
      gender: body.gender || 'OTHER',
      dateOfBirth: body.dateOfBirth || '1990-01-01',
      ageYears: 35,
      bloodGroup: body.bloodGroup || 'UNKNOWN',
      maritalStatus: body.maritalStatus || 'SINGLE',
      status: 'ACTIVE',
      primaryPhone: body.phone || body.primaryPhone || '+91 90000 00000',
      email: body.email || null,
      abhaNumber: null,
      abhaAddress: null,
      patientCategory: body.patientCategory || 'GENERAL',
      city: body.city || 'Saifai',
      state: body.state || 'Uttar Pradesh',
      district: body.district || 'Etawah',
      pincode: body.pincode || '206130',
      createdAt: iso(),
    };
    PATIENTS.unshift(created);
    return jsonResponse(created, 201);
  }

  const p360 = path.match(/^\/patients\/([^/]+)\/360$/);
  if (p360 && method === 'GET') {
    const p = PATIENTS.find((x) => x.id === decodeURIComponent(p360[1])) || PATIENTS[0];
    return jsonResponse({
      patient: p,
      identifiers: [{ type: 'UHID', value: p.uhid, isPrimary: true }, ...(p.abhaNumber ? [{ type: 'ABHA_NUMBER', value: p.abhaNumber, isPrimary: false }] : [])],
      contacts: [{ type: 'PHONE', value: p.primaryPhone || '+91 98765 43210', isPrimary: true }],
      addresses: [{ type: 'CURRENT', line1: 'Main Campus Road', city: p.city, district: p.district, state: p.state, pincode: p.pincode }],
      emergencyContacts: [{ name: 'Kavita Devi', relationship: 'Spouse', phone: '+91 98765 43211' }],
      allergies: [{ id: 'alg-1', allergen: 'Sulfa drugs', allergenType: 'DRUG', severity: 'MODERATE', status: 'ACTIVE', reaction: 'Skin rash' }],
      conditions: [{ id: 'cond-1', code: 'E11.9', display: 'Type 2 diabetes mellitus', clinicalStatus: 'ACTIVE', verificationStatus: 'CONFIRMED' }],
      encounters: [
        { id: 'enc-101', encounterNumber: 'ENC-2026-1001', type: 'OPD', status: 'COMPLETED', startedAt: iso(-120), department: 'General Medicine', doctor: 'Dr. S. K. Sharma', chiefComplaint: 'Routine diabetes & BP review' },
        { id: 'enc-301', encounterNumber: 'ENC-2026-0988', type: 'IPD', status: 'IN_PROGRESS', startedAt: iso(-4320), department: 'General Medicine', doctor: 'Dr. S. K. Sharma', chiefComplaint: 'Observation & respiratory support' },
      ],
      medications: PHARMACY_QUEUE[0].items.map((m, idx) => ({ id: `med-${idx}`, name: m.medicineName, dosage: m.dosage, frequency: m.frequency, status: 'ACTIVE' })),
      labOrders: LAB_ORDERS,
      radiologyOrders: RADIOLOGY_ORDERS,
      invoices: INVOICES,
      consents: [{ id: 'con-1', type: 'GENERAL_TREATMENT', status: 'GRANTED', grantedAt: iso(-14000) }],
    });
  }

  if (path === '/encounters' && method === 'POST') {
    return jsonResponse({ id: `enc-${Date.now()}`, encounterNumber: `ENC-2026-${Math.floor(1000 + Math.random() * 9000)}`, status: 'IN_PROGRESS', ...body }, 201);
  }

  // --- Appointments & OPD ---
  if (path === '/appointments/doctors') return jsonResponse(DOCTORS);
  if (path === '/appointments/my-doctor-profile') return jsonResponse(DOCTORS[0]);
  if (path === '/appointments/queue') return jsonResponse({ items: APPOINTMENTS });
  if (path === '/appointments' && method === 'POST') {
    const p = PATIENTS.find((x) => x.id === body.patientId) || PATIENTS[0];
    const doc = DOCTORS.find((d) => d.id === body.doctorProfileId) || DOCTORS[0];
    const created = {
      id: `appt-${Date.now()}`,
      appointmentNumber: `APT-2026-${1005 + APPOINTMENTS.length}`,
      tokenNumber: APPOINTMENTS.length + 1,
      status: 'SCHEDULED' as const,
      date: body.date || todayStr(),
      time: body.slotStart || '10:30',
      slotStart: body.slotStart || '10:30',
      reason: body.reason || 'OPD Consultation',
      source: 'DESK',
      encounterId: null,
      checkedInAt: null,
      payment: null,
      patient: { id: p.id, uhid: p.uhid, name: p.fullName, gender: p.gender },
      doctor: doc,
    };
    APPOINTMENTS.push(created as any);
    return jsonResponse(created, 201);
  }
  if (path.match(/^\/appointments\/[^/]+\//) && method === 'POST') {
    return jsonResponse({ ok: true });
  }

  if (path === '/opd/catalogue') return jsonResponse({ lab: LAB_CATALOGUE, imaging: [{ id: 'rad-cxr', code: 'CXR', name: 'Chest X-Ray PA', category: 'XRAY', sampleType: 'NA', parameters: [] }] });
  if (path.match(/^\/opd\/appointments\/[^/]+\/start$/) && method === 'POST') {
    return jsonResponse({ encounterId: 'enc-101' });
  }
  if (path.match(/^\/opd\/encounters\/[^/]+$/)) {
    return jsonResponse({
      id: 'enc-101',
      encounterNumber: 'ENC-2026-1001',
      status: 'IN_PROGRESS',
      patient: PATIENTS[0],
      doctor: DOCTORS[0],
      chiefComplaint: 'Fever with dry cough x 3 days',
      vitals: [{ id: 'v-1', recordedAt: iso(-30), heartRate: 88, bloodPressureSystolic: 126, bloodPressureDiastolic: 82, temperature: 37.8, spo2: 98, respiratoryRate: 18 }],
      notes: [{ id: 'n-1', type: 'SOAP', subjective: 'Fever & cough', objective: 'Chest clear', assessment: 'Acute URI', plan: 'Symptomatic care', createdAt: iso(-20) }],
      diagnoses: [{ id: 'd-1', code: 'J06.9', description: 'Acute upper respiratory infection', type: 'PRIMARY' }],
      prescriptions: PHARMACY_QUEUE,
      orders: { lab: LAB_ORDERS, radiology: RADIOLOGY_ORDERS },
    });
  }

  // --- Emergency ---
  if (path === '/emergency/board') {
    return jsonResponse({
      cases: ER_CASES,
      counts: { open: ER_CASES.length, awaitingTriage: 1, red: 1, yellow: 1, green: 1, overdue: 0 },
      last24h: { ADMITTED: 9, DISCHARGED: 18, REFERRED: 2 },
    });
  }
  if (path === '/emergency/cases' && method === 'GET') return jsonResponse(ER_CASES);
  if (path === '/emergency/trolleys') return jsonResponse([{ id: 'er-bed-1', code: 'ER-RESUS-1', name: 'Resuscitation Bay 1', status: 'OCCUPIED' }, { id: 'er-bed-4', code: 'ER-OBS-4', name: 'Observation Bay 4', status: 'AVAILABLE' }]);
  if (path === '/emergency/doctors') return jsonResponse(DOCTORS);
  if (path.match(/^\/emergency\/cases\/[^/]+$/)) return jsonResponse(ER_CASES[0]);

  // --- IPD ---
  if (path === '/ipd/beds') return jsonResponse(WARD_BOARD);
  if (path === '/ipd/admissions' && method === 'GET') return jsonResponse(ADMISSIONS);
  if (path === '/ipd/doctors') return jsonResponse(DOCTORS);
  if (path.match(/^\/ipd\/admissions\/[^/]+$/)) return jsonResponse(ADMISSIONS[0]);
  if (path.match(/^\/ipd\/admissions\/[^/]+\/mar$/)) return jsonResponse({ date: todayStr(), items: [] });
  if (path.match(/^\/ipd\/admissions\/[^/]+\/notes$/)) return jsonResponse([]);
  if (path.match(/^\/ipd\/admissions\/[^/]+\/bill$/)) {
    return jsonResponse({ admissionId: 'adm-1', bedCharges: 3600, pharmacyCharges: 1250, labCharges: 850, totalCharges: 5700, deposits: 5000, balanceDue: 700 });
  }
  if (path.match(/^\/ipd\/admissions\/[^/]+\/discharge-summary$/)) return jsonResponse(null);

  // --- ICU ---
  if (path === '/icu/board') return jsonResponse(ICU_BOARD);
  if (path.match(/^\/icu\/admissions\/[^/]+$/)) {
    const p = ICU_BOARD.patients[0];
    return jsonResponse({
      admission: { id: p.admissionId, admissionNumber: p.admissionNumber, status: 'ADMITTED', patient: p.patient, bed: 'MICU-01', ward: 'Central Medical ICU', inIcu: true },
      hours: 24,
      latest: p.latest,
      observations: p.latest ? [p.latest] : [],
      fluids: [{ id: 'fl-1', at: iso(-120), direction: 'IN', route: 'IV NS', volumeMl: 500, notes: null, recordedBy: 'Sister Anita Verma', voided: null }],
      fluidTotals: p.fluid24h,
      devices: p.devices,
    });
  }

  // --- OT ---
  if (path === '/ot/schedule') {
    return jsonResponse({
      date: url.searchParams.get('date') || todayStr(),
      theatres: [
        { id: 'ot-1', code: 'OT-01', name: 'Modular OT 1 (General Surgery)', isEmergency: false, inUse: 'OT-2026-0218', surgeries: [OT_SURGERIES[0]] },
        { id: 'ot-2', code: 'OT-02', name: 'Emergency Trauma OT', isEmergency: true, inUse: null, surgeries: [OT_SURGERIES[1]] },
      ],
      recovery: [],
      counts: { scheduled: 1, ready: 1, inTheatre: 1, inRecovery: 0, completed: 3, cancelled: 0 },
    });
  }
  if (path === '/ot/surgeries') return jsonResponse(OT_SURGERIES);
  if (path.match(/^\/ot\/surgeries\/[^/]+$/)) return jsonResponse(OT_SURGERIES[0]);

  // --- Lab & Radiology ---
  if (path === '/lab/worklist') return jsonResponse(LAB_ORDERS);
  if (path === '/lab/catalogue') return jsonResponse(LAB_CATALOGUE);
  if (path === '/radiology/worklist') return jsonResponse(RADIOLOGY_ORDERS);

  // --- Pharmacy ---
  if (path === '/pharmacy/queue') return jsonResponse(PHARMACY_QUEUE);
  if (path === '/pharmacy/stock') return jsonResponse(PHARMACY_STOCK);

  // --- Billing ---
  if (path === '/billing/invoices') return jsonResponse(INVOICES);
  if (path.match(/^\/billing\/patients\/[^/]+\/unbilled$/)) {
    return jsonResponse([{ source: 'LAB', sourceRefId: 'lab-item-2', description: 'Kidney Function Test (KFT)', date: todayStr(), unitPrice: 650, schemePrice: null, quantity: 1, priced: true }]);
  }
  if (path === '/billing/reports/daily') {
    return jsonResponse({
      date: url.searchParams.get('date') || todayStr(),
      invoicesRaised: 18,
      totalCollected: 48650,
      totalRefunded: 1200,
      net: 47450,
      byMethod: { UPI: { payments: 24500, refunds: 0, count: 10 }, CARD: { payments: 14150, refunds: 0, count: 4 }, CASH: { payments: 10000, refunds: 1200, count: 4 } },
      byCollector: [{ userId: 'usr_billing_op', name: 'Rajesh Gupta', payments: 48650, refunds: 1200 }],
    });
  }

  // --- Analytics & Reports ---
  if (path === '/analytics/overview') {
    return jsonResponse(buildAnalyticsOverview(url.searchParams.get('from') || todayStr(), url.searchParams.get('to') || todayStr(), url.searchParams.get('departmentId')));
  }
  if (path === '/analytics/trends') return jsonResponse(buildAnalyticsTrends());
  if (path === '/analytics/departments') return jsonResponse(DEPARTMENTS.map((d) => ({ id: d.id, name: d.name })));
  if (path.startsWith('/analytics/drilldown/')) {
    return jsonResponse({
      code: path.split('/').pop(),
      title: 'KPI Breakdown',
      variant: null,
      variantLabel: null,
      range: { from: todayStr(), to: todayStr() },
      departmentId: null,
      snapshot: false,
      generatedAt: iso(),
      columns: [
        { key: 'uhid', label: 'UHID', type: 'text' },
        { key: 'patient', label: 'Patient', type: 'text' },
        { key: 'department', label: 'Department', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: PATIENTS.map((p, i) => ({ uhid: p.uhid, patient: p.fullName, department: DEPARTMENTS[i % DEPARTMENTS.length].name, status: 'Completed' })),
      truncated: false,
      total: PATIENTS.length,
    });
  }
  if (path === '/reports') return jsonResponse(REPORT_CATALOGUE);
  if (path.startsWith('/reports/')) {
    const code = path.split('/').pop() || 'OPD_REGISTER';
    return jsonResponse({
      code,
      title: REPORT_CATALOGUE.find((r) => r.code === code)?.title || 'Hospital Register',
      variant: 'ALL',
      variantLabel: 'All records',
      range: { from: todayStr(), to: todayStr() },
      departmentId: null,
      snapshot: false,
      generatedAt: iso(),
      columns: [
        { key: 'uhid', label: 'UHID', type: 'text' },
        { key: 'name', label: 'Patient Name', type: 'text' },
        { key: 'category', label: 'Category', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
      ],
      rows: PATIENTS.map((p) => ({ uhid: p.uhid, name: p.fullName, category: p.patientCategory, city: p.city })),
      truncated: false,
      total: PATIENTS.length,
    });
  }

  // --- Integrations & ABDM ---
  if (path === '/abdm/status') return jsonResponse({ enabled: false, mode: 'demo' });
  if (path === '/integrations') {
    return jsonResponse({ abdm: { enabled: false, status: 'SANDBOX_READY' }, pacs: { enabled: false, status: 'STANDBY' }, queuePending: 0, lastRunAt: iso(-15) });
  }

  // --- Administration & Master Data ---
  if (path === '/users') {
    return jsonResponse([
      { id: 'usr_super_admin', username: 'superadmin', email: 'superadmin@chikitsaalye.org', fullName: 'Super Administrator', status: 'ACTIVE', department: 'Administration', roles: ['SUPER_ADMIN'] },
      { id: 'usr_doctor_sharma', username: 'dr.sharma', email: 'dr.sharma@chikitsaalye.org', fullName: 'Dr. S. K. Sharma', status: 'ACTIVE', department: 'General Medicine', roles: ['DOCTOR'] },
      { id: 'usr_nurse_anita', username: 'nurse.anita', email: 'nurse.anita@chikitsaalye.org', fullName: 'Sister Anita Verma', status: 'ACTIVE', department: 'Emergency & Triage', roles: ['NURSE'] },
      { id: 'usr_reg_desk', username: 'reg.desk', email: 'reception@chikitsaalye.org', fullName: 'Vikas Kumar', status: 'ACTIVE', department: 'Central Registration Desk', roles: ['REGISTRATION_DESK'] },
      { id: 'usr_billing_op', username: 'billing.user', email: 'billing@chikitsaalye.org', fullName: 'Rajesh Gupta', status: 'ACTIVE', department: 'Central Cashier & Billing', roles: ['BILLING_OPERATOR'] },
    ]);
  }
  if (path === '/roles') {
    return jsonResponse([
      { code: 'SUPER_ADMIN', name: 'Super Admin', description: 'Full system access', isSystem: true, permissions: ['*'] },
      { code: 'DOCTOR', name: 'Doctor', description: 'Clinical consultations & orders', isSystem: true, permissions: ['PATIENT.READ', 'OPD.ACCESS', 'IPD.ACCESS', 'EMERGENCY.ACCESS'] },
      { code: 'NURSE', name: 'Nurse', description: 'Ward & triage care', isSystem: true, permissions: ['PATIENT.READ', 'IPD.ACCESS', 'EMERGENCY.ACCESS'] },
      { code: 'BILLING_OPERATOR', name: 'Billing Operator', description: 'Cashier & billing', isSystem: true, permissions: ['PATIENT.READ', 'BILLING.ACCESS'] },
    ]);
  }
  if (path === '/hospitals') {
    return jsonResponse([{ id: 'UPUMS-MAIN', code: 'UPUMS-MAIN', name: 'Uttar Pradesh University of Medical Sciences (UPUMS) Hospital', city: 'Saifai', state: 'Uttar Pradesh', isActive: true }]);
  }
  if (path === '/master-data/schemes') {
    return jsonResponse([
      { code: 'PMJAY', name: 'Ayushman Bharat (PM-JAY)' },
      { code: 'CGHS', name: 'Central Government Health Scheme (CGHS)' },
      { code: 'GENERAL', name: 'General / Self-Pay' },
    ]);
  }
  if (path === '/master-data/departments') return jsonResponse(DEPARTMENTS);
  if (path === '/master-data/wards') return jsonResponse(WARD_BOARD);
  if (path === '/master-data/beds') return jsonResponse(WARD_BOARD.flatMap((w) => w.beds));
  if (path === '/master-data/investigations') return jsonResponse(LAB_CATALOGUE);
  if (path === '/master-data/medicines') return jsonResponse(PHARMACY_STOCK);
  if (path.startsWith('/master-data/')) return jsonResponse([]);

  // Generic safe fallback for any other GET/POST in presentation mode
  return jsonResponse(method === 'GET' ? [] : { ok: true });
}
