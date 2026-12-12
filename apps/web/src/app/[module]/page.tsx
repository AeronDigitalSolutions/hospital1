'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  PageContainer,
  AlertBanner,
  Badge,
  Button,
  Input,
  Select,
} from '@chikitsaalye/ui';
import {
  Stethoscope,
  Syringe,
  Bed,
  HeartPulse,
  Scissors,
  FileCheck2,
  FlaskConical,
  Scan,
  Pill,
  CreditCard,
  FileText,
  BarChart3,
  Calendar,
  Activity,
  Share2,
  Hospital,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Plus,
  Search,
  User,
  Phone,
  AlertCircle,
  Printer,
  ChevronRight,
  Shield,
  Layers,
  ArrowRight,
  RefreshCw,
  X,
  FileCheck,
  ShieldAlert,
} from 'lucide-react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { SYSTEM_ROLES } from '@chikitsaalye/auth/permissions';
import {
  loadHospitalStore,
  saveHospitalStore,
  HospitalStoreState,
  CanonicalPatientSummary,
} from '../../lib/hospital-data-store';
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
  Invoice,
  BedGridItem,
} from '@chikitsaalye/types';

/**
 * Clinical modules (OPD, IPD, lab, pharmacy, billing...) do not have server-side
 * implementations yet. Their screens below are an interactive design preview that keeps
 * sample data in the browser only.
 *
 * - Disabled by default. Enable for demos with NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS=true.
 * - When enabled, every screen shows a banner making clear nothing is saved.
 * - Never enable it on a deployment used with real patients.
 */
const PREVIEWS_ENABLED = process.env.NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS === 'true';

export default function ModuleWorkstationPage() {
  const params = useParams();
  const moduleSlug = (params?.module as string)?.toLowerCase() || 'opd';

  if (moduleSlug === 'favicon.ico') return null;

  if (!PREVIEWS_ENABLED) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white rounded-xl border border-slate-200 p-6 text-center space-y-3">
          <h1 className="text-lg font-bold text-slate-900">This module is not available yet</h1>
          <p className="text-sm text-slate-600">
            The <span className="font-mono">{moduleSlug}</span> workflow has not been built on the server, so it is
            switched off to make sure no clinical data is entered into a screen that cannot save it.
          </p>
          <a href="/patients" className="inline-block text-sm font-semibold text-blue-700 hover:underline">
            Go to Patient Registry
          </a>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div role="alert" className="sticky top-0 z-40 bg-amber-100 border-b border-amber-300 text-amber-900 text-xs font-semibold px-4 py-2">
        PREVIEW ONLY: sample data stored in this browser. Nothing on this screen is saved to the hospital record.
      </div>
      <ModuleWorkstationPreview moduleSlug={moduleSlug} />
    </div>
  );
}

function ModuleWorkstationPreview({ moduleSlug }: { moduleSlug: string }) {
  const router = useRouter();
  const { user } = useAuth();

  const isPatient = Boolean(user?.roles.includes(SYSTEM_ROLES.PATIENT));

  // Master Interconnected Hospital Store State
  const [store, setStore] = useState<HospitalStoreState | null>(null);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('p-101');
  const [activeTab, setActiveTab] = useState<string>('consultation');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Form states for Patient Appointment Booking
  const [patientApptDept, setPatientApptDept] = useState('General Medicine');
  const [patientApptDoctor, setPatientApptDoctor] = useState('Dr. S. K. Sharma (MD, General Medicine)');
  const [patientApptDate, setPatientApptDate] = useState('2024-10-25');
  const [patientApptSlot, setPatientApptSlot] = useState('Morning (09:00 - 13:00)');
  const [patientApptReason, setPatientApptReason] = useState('Follow-up consultation for respiratory symptoms & vitals review');

  // Form states for OPD
  const [chiefComplaint, setChiefComplaint] = useState(
    'High-grade fever with chills x 4 days, productive cough with yellowish phlegm, mild dyspnea on exertion.'
  );
  const [examinationNotes, setExaminationNotes] = useState(
    'Chest: Bilateral rhonchi with focal crackles in right lower zone. CVS: Normal heart sounds, no murmurs. Abdomen: Soft, non-tender.'
  );
  const [diagName, setDiagName] = useState('Pneumonia, unspecified organism (CAP)');
  const [diagCode, setDiagCode] = useState('J18.9');

  // Vitals form
  const [vitalsHr, setVitalsHr] = useState(88);
  const [vitalsSys, setVitalsSys] = useState(130);
  const [vitalsDia, setVitalsDia] = useState(84);
  const [vitalsTemp, setVitalsTemp] = useState(101.2);
  const [vitalsSpo2, setVitalsSpo2] = useState(96);
  const [vitalsRr, setVitalsRr] = useState(20);

  // Prescription Form
  const [rxDrug, setRxDrug] = useState('Amoxicillin + Clavulanate (Augmentin) 625mg');
  const [rxDose, setRxDose] = useState('1 Tablet');
  const [rxFreq, setRxFreq] = useState('TDS (Thrice Daily)');
  const [rxDays, setRxDays] = useState(5);
  const [rxInstructions, setRxInstructions] = useState('After meals with water');

  // Order Diagnostics Form
  const [labTestToOrder, setLabTestToOrder] = useState('Complete Blood Count (CBC)');
  const [radioToOrder, setRadioToOrder] = useState('Chest X-Ray PA View');

  // Appointment Form
  const [newAptPatient, setNewAptPatient] = useState('p-104');
  const [newAptDoctor, setNewAptDoctor] = useState('Dr. S. K. Sharma (General Medicine)');
  const [newAptTime, setNewAptTime] = useState('11:30 AM');
  const [newAptReason, setNewAptReason] = useState('Follow-up evaluation & lab review');

  // Emergency Triage Form
  const [triageAcuity, setTriageAcuity] = useState<'RED_RESUSCITATION' | 'AMBER_URGENT' | 'GREEN_ROUTINE'>('RED_RESUSCITATION');
  const [triageComplaint, setTriageComplaint] = useState('');
  const [triageArrival, setTriageArrival] = useState<'AMBULANCE' | 'WALK_IN' | 'POLICE'>('AMBULANCE');

  // IPD Admission Modal
  const [admitBedId, setAdmitBedId] = useState<string | null>(null);
  const [admitPatientId, setAdmitPatientId] = useState<string>('p-101');
  const [admitReason, setAdmitReason] = useState('Severe pneumonia requiring parenteral antibiotics & continuous monitoring');

  // Billing Modal
  const [paymentAmount, setPaymentAmount] = useState<number>(1600);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CARD' | 'UPI' | 'SCHEME_PMJAY'>('UPI');
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);

  // Load store on mount
  useEffect(() => {
    const s = loadHospitalStore();
    setStore(s);
  }, []);

  const notify = (msg: string) => {
    setSuccessMessage(msg);
    setTimeout(() => setSuccessMessage(null), 4000);
  };

  const updateStore = (updater: (prev: HospitalStoreState) => HospitalStoreState) => {
    if (!store) return;
    const next = updater(store);
    setStore(next);
    saveHospitalStore(next);
  };

  if (!store) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="flex items-center space-x-3 text-slate-500 font-mono text-sm">
          <RefreshCw className="w-5 h-5 animate-spin text-blue-600" />
          <span>Connecting to Chikitsaalye Enterprise Data Hub...</span>
        </div>
      </div>
    );
  }

  const selectedPatient =
    store.patients.find((p) => p.id === selectedPatientId) || store.patients[0];

  // ============================================================================
  // WORKSTATION 1: OPD & DOCTOR CLINICAL WORKSPACE (Section 7)
  // ============================================================================
  const renderOpdWorkstation = () => {
    const handleSaveConsultation = () => {
      const newNote: ClinicalNote = {
        id: `note-${Date.now()}`,
        patientId: selectedPatient.id,
        encounterId: selectedPatient.currentEncounterId || 'enc-201',
        noteType: 'CHIEF_COMPLAINT',
        title: `OPD Consultation Note — ${new Date().toLocaleDateString()}`,
        subjective: chiefComplaint,
        objective: examinationNotes,
        assessment: diagName,
        plan: `Continue treatment plan. Patient instructed on danger signs.`,
        authorId: user?.id || 'usr_doctor_sharma',
        authorName: user?.fullName || 'Dr. S. K. Sharma',
        createdAt: 'Just now',
      };

      const newDiag: ClinicalDiagnosis = {
        id: `diag-${Date.now()}`,
        patientId: selectedPatient.id,
        encounterId: selectedPatient.currentEncounterId || 'enc-201',
        icd10Code: diagCode,
        name: diagName,
        type: 'FINAL',
        clinicalStatus: 'ACTIVE',
        recordedById: user?.id || 'usr_doctor_sharma',
        recordedByName: user?.fullName || 'Dr. S. K. Sharma',
        createdAt: 'Just now',
      };

      updateStore((prev) => ({
        ...prev,
        clinicalNotes: [newNote, ...prev.clinicalNotes],
        diagnoses: [newDiag, ...prev.diagnoses],
      }));

      notify(`Consultation record and ICD-10 diagnosis (${diagCode}) logged for ${selectedPatient.name}.`);
    };

    const handleSaveVitals = () => {
      const newVit: VitalSign = {
        id: `vit-${Date.now()}`,
        patientId: selectedPatient.id,
        encounterId: selectedPatient.currentEncounterId || 'enc-201',
        heartRate: vitalsHr,
        bloodPressureSystolic: vitalsSys,
        bloodPressureDiastolic: vitalsDia,
        respiratoryRate: vitalsRr,
        temperature: vitalsTemp,
        spo2: vitalsSpo2,
        recordedById: user?.id || 'usr_doctor_sharma',
        recordedByName: user?.fullName || 'Dr. S. K. Sharma',
        recordedAt: 'Just now',
      };

      updateStore((prev) => ({
        ...prev,
        vitals: [newVit, ...prev.vitals],
      }));

      notify(`Vital signs recorded for ${selectedPatient.name} (BP: ${vitalsSys}/${vitalsDia}, SpO2: ${vitalsSpo2}%).`);
    };

    const handleAddPrescription = () => {
      const newRx: ClinicalPrescription = {
        id: `rx-${Date.now()}`,
        prescriptionNumber: `RX-2024-${Math.floor(10000 + Math.random() * 90000)}`,
        patientId: selectedPatient.id,
        patientName: selectedPatient.name,
        encounterId: selectedPatient.currentEncounterId || 'enc-201',
        doctorId: user?.id || 'usr_doctor_sharma',
        doctorName: user?.fullName || 'Dr. S. K. Sharma',
        status: 'ACTIVE',
        notes: rxInstructions,
        items: [
          {
            id: `rxi-${Date.now()}`,
            prescriptionId: `rx-${Date.now()}`,
            medicineName: rxDrug,
            dosage: rxDose,
            frequency: rxFreq,
            durationDays: rxDays,
            route: 'ORAL',
            instructions: rxInstructions,
            dispenseStatus: 'PENDING',
          },
        ],
        createdAt: 'Just now',
      };

      updateStore((prev) => ({
        ...prev,
        prescriptions: [newRx, ...prev.prescriptions],
      }));

      notify(`Prescription transmitted to Central Pharmacy queue for dispensing!`);
    };

    const handleOrderDiagnostics = () => {
      const newLab: LabOrder = {
        id: `lab-${Date.now()}`,
        orderNumber: `LAB-2024-${Math.floor(10000 + Math.random() * 90000)}`,
        patientId: selectedPatient.id,
        patientName: selectedPatient.name,
        patientUhid: selectedPatient.uhid,
        encounterId: selectedPatient.currentEncounterId || 'enc-201',
        doctorId: user?.id || 'usr_doctor_sharma',
        doctorName: user?.fullName || 'Dr. S. K. Sharma',
        urgency: 'URGENT',
        status: 'ORDERED',
        createdAt: 'Just now',
        items: [
          {
            id: `loi-${Date.now()}`,
            labOrderId: `lab-${Date.now()}`,
            testName: labTestToOrder,
            sampleBarcode: `UPUMS-BC-${Math.floor(10000 + Math.random() * 90000)}`,
            status: 'PENDING',
            results: [],
          },
        ],
      };

      const newRadio: RadiologyOrder = {
        id: `rad-${Date.now()}`,
        orderNumber: `RAD-2024-${Math.floor(10000 + Math.random() * 90000)}`,
        patientId: selectedPatient.id,
        patientName: selectedPatient.name,
        patientUhid: selectedPatient.uhid,
        encounterId: selectedPatient.currentEncounterId || 'enc-201',
        doctorId: user?.id || 'usr_doctor_sharma',
        doctorName: user?.fullName || 'Dr. S. K. Sharma',
        modality: 'XRAY',
        procedureName: radioToOrder,
        urgency: 'ROUTINE',
        status: 'ORDERED',
        createdAt: 'Just now',
      };

      updateStore((prev) => ({
        ...prev,
        labOrders: [newLab, ...prev.labOrders],
        radiologyOrders: [newRadio, ...prev.radiologyOrders],
      }));

      notify(`Diagnostic orders (${labTestToOrder} & ${radioToOrder}) transmitted to Lab and Radiology worklists!`);
    };

    return (
      <div className="space-y-4">
        {/* Patient Selection Queue Strip */}
        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              OPD Clinic Queue:
            </span>
            <div className="flex items-center space-x-2">
              {store.patients.map((pat) => (
                <button
                  key={pat.id}
                  onClick={() => setSelectedPatientId(pat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center space-x-1.5 ${
                    selectedPatient.id === pat.id
                      ? 'bg-blue-600 text-white shadow-sm ring-2 ring-blue-400/50'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>{pat.name}</span>
                  <span className="text-[10px] opacity-75 font-mono">({pat.uhid.slice(-4)})</span>
                </button>
              ))}
            </div>
          </div>
          <Badge variant="emerald" size="sm">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5 animate-pulse" />
            Doctor Online: Dr. S. K. Sharma (Room 12)
          </Badge>
        </div>

        {/* Blueprint Patient Banner */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-4 rounded-2xl shadow-md border border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center space-x-4">
              <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-lg shadow-inner">
                {selectedPatient.name[0]}
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <h2 className="text-base font-bold tracking-tight">{selectedPatient.name}</h2>
                  <span className="text-xs font-mono bg-blue-900/60 text-blue-200 px-2 py-0.5 rounded border border-blue-700/50">
                    {selectedPatient.uhid}
                  </span>
                  <span className="text-xs font-semibold bg-emerald-950/60 text-emerald-300 px-2 py-0.5 rounded border border-emerald-800/40">
                    ABHA: {selectedPatient.abhaId || 'Linked'}
                  </span>
                </div>
                <div className="text-xs text-slate-300 flex items-center space-x-3 mt-1 font-medium">
                  <span>Age: {selectedPatient.age} Yrs</span>
                  <span>•</span>
                  <span>Gender: {selectedPatient.gender}</span>
                  <span>•</span>
                  <span className="text-rose-300 font-bold">Blood Group: {selectedPatient.bloodGroup}</span>
                  <span>•</span>
                  <span>Phone: {selectedPatient.phone}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center space-x-2">
              <div className="text-right">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block">
                  Allergies
                </span>
                <span className="text-xs font-semibold text-rose-300">
                  {selectedPatient.allergies.length > 0 ? selectedPatient.allergies.join(', ') : 'No known drug allergies (NKDA)'}
                </span>
              </div>
            </div>
          </div>

          {/* Clinical Workstation Navigation Tabs */}
          <div className="flex items-center space-x-1 border-t border-slate-800/80 pt-3 mt-4 overflow-x-auto text-xs">
            {[
              { id: 'consultation', label: '1. Chief Complaint & Notes' },
              { id: 'vitals', label: '2. Clinical Vitals' },
              { id: 'diagnosis', label: '3. ICD-10 Diagnoses' },
              { id: 'prescription', label: '4. e-Prescription (Pharmacy)' },
              { id: 'diagnostics', label: '5. Lab & Radiology CPOE' },
              { id: 'history', label: '6. Patient Longitudinal History' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-blue-600 text-white font-bold shadow-xs'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Tab 1: Chief Complaint & Notes */}
        {activeTab === 'consultation' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                  <Stethoscope className="w-4 h-4 text-blue-600" />
                  <span>Subjective: Chief Complaints & Clinical History</span>
                </h3>
                <span className="text-[10px] font-mono text-slate-400">Structured SOAP</span>
              </div>
              <textarea
                rows={4}
                value={chiefComplaint}
                onChange={(e) => setChiefComplaint(e.target.value)}
                className="w-full text-xs p-3 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 font-sans"
                placeholder="Enter patient symptoms, duration, exacerbating factors..."
              />

              <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2 pt-2">
                <Layers className="w-4 h-4 text-indigo-600" />
                <span>Objective: Physical & Systemic Examination</span>
              </h3>
              <textarea
                rows={3}
                value={examinationNotes}
                onChange={(e) => setExaminationNotes(e.target.value)}
                className="w-full text-xs p-3 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 font-sans"
                placeholder="Auscultation, palpation, neurological exam findings..."
              />

              <div className="pt-2">
                <Button size="sm" onClick={handleSaveConsultation}>
                  <CheckCircle2 className="w-4 h-4 mr-1.5" />
                  Save Clinical Consultation Notes
                </Button>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                <Clock className="w-4 h-4 text-amber-600" />
                <span>Recorded Clinical Notes & Encounters for this Patient</span>
              </h3>
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {store.clinicalNotes
                  .filter((n) => n.patientId === selectedPatient.id)
                  .map((note) => (
                    <div key={note.id} className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{note.title}</span>
                        <span className="text-[10px] text-slate-500">{note.createdAt}</span>
                      </div>
                      <p className="text-slate-700 italic">"{note.subjective}"</p>
                      <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-200 mt-1">
                        <span className="font-semibold text-blue-700">Exam: </span>
                        {note.objective}
                      </div>
                      <span className="text-[10px] text-slate-400 block">By: {note.authorName}</span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Vitals */}
        {activeTab === 'vitals' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3 md:col-span-1">
              <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                <HeartPulse className="w-4 h-4 text-rose-600" />
                <span>Record New Vital Signs</span>
              </h3>
              <div className="space-y-2 text-xs">
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Blood Pressure (Systolic / Diastolic)</label>
                  <div className="flex items-center space-x-2">
                    <input
                      type="number"
                      value={vitalsSys}
                      onChange={(e) => setVitalsSys(Number(e.target.value))}
                      className="w-1/2 p-2 border rounded-lg"
                      placeholder="120"
                    />
                    <span className="text-slate-400 font-bold">/</span>
                    <input
                      type="number"
                      value={vitalsDia}
                      onChange={(e) => setVitalsDia(Number(e.target.value))}
                      className="w-1/2 p-2 border rounded-lg"
                      placeholder="80"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Heart Rate (bpm)</label>
                  <input
                    type="number"
                    value={vitalsHr}
                    onChange={(e) => setVitalsHr(Number(e.target.value))}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Temperature (°F)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={vitalsTemp}
                    onChange={(e) => setVitalsTemp(Number(e.target.value))}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Oxygen Saturation (SpO2 %)</label>
                  <input
                    type="number"
                    value={vitalsSpo2}
                    onChange={(e) => setVitalsSpo2(Number(e.target.value))}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Respiratory Rate (breaths/min)</label>
                  <input
                    type="number"
                    value={vitalsRr}
                    onChange={(e) => setVitalsRr(Number(e.target.value))}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <Button size="sm" onClick={handleSaveVitals} className="w-full mt-2">
                  <HeartPulse className="w-4 h-4 mr-1.5" />
                  Save Vital Signs
                </Button>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs md:col-span-2 space-y-3">
              <h3 className="text-sm font-bold text-slate-800">Longitudinal Vitals Flowsheet</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="p-2.5">Time</th>
                      <th className="p-2.5">BP (mmHg)</th>
                      <th className="p-2.5">HR (bpm)</th>
                      <th className="p-2.5">Temp (°F)</th>
                      <th className="p-2.5">SpO2</th>
                      <th className="p-2.5">Recorded By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {store.vitals
                      .filter((v) => v.patientId === selectedPatient.id)
                      .map((vit) => (
                        <tr key={vit.id} className="hover:bg-slate-50">
                          <td className="p-2.5 font-medium">{vit.recordedAt}</td>
                          <td className="p-2.5 font-bold text-blue-600">{vit.bloodPressureSystolic}/{vit.bloodPressureDiastolic}</td>
                          <td className="p-2.5">{vit.heartRate}</td>
                          <td className="p-2.5 font-semibold text-rose-600">{vit.temperature}°F</td>
                          <td className="p-2.5 font-bold text-emerald-600">{vit.spo2}%</td>
                          <td className="p-2.5 text-slate-500">{vit.recordedByName || 'Staff'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Diagnoses */}
        {activeTab === 'diagnosis' && (
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-slate-800">ICD-10 Clinical Diagnoses & Problem List</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                placeholder="ICD-10 Code (e.g. J18.9, E11.9)"
                value={diagCode}
                onChange={(e) => setDiagCode(e.target.value)}
                className="p-2 border rounded-lg text-xs"
              />
              <input
                type="text"
                placeholder="Diagnosis Description"
                value={diagName}
                onChange={(e) => setDiagName(e.target.value)}
                className="p-2 border rounded-lg text-xs md:col-span-2"
              />
            </div>
            <Button size="sm" onClick={handleSaveConsultation}>
              <Plus className="w-4 h-4 mr-1" />
              Add to Active Problem List
            </Button>

            <div className="pt-3 border-t">
              <h4 className="text-xs font-bold text-slate-600 mb-2">Active Diagnoses for {selectedPatient.name}:</h4>
              <div className="space-y-2">
                {store.diagnoses
                  .filter((d) => d.patientId === selectedPatient.id)
                  .map((d) => (
                    <div key={d.id} className="flex items-center justify-between p-2.5 bg-slate-50 rounded-lg text-xs border">
                      <div className="flex items-center space-x-2">
                        <span className="px-2 py-0.5 bg-blue-100 text-blue-800 font-mono font-bold rounded">
                          {d.icd10Code}
                        </span>
                        <span className="font-semibold text-slate-800">{d.name}</span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Badge variant="slate" size="sm">{d.type}</Badge>
                        <Badge variant="emerald" size="sm">{d.clinicalStatus}</Badge>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: e-Prescription */}
        {activeTab === 'prescription' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                <Pill className="w-4 h-4 text-emerald-600" />
                <span>e-Prescription Authoring (Direct to Pharmacy)</span>
              </h3>
              <div className="space-y-2 text-xs">
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Drug / Brand Name</label>
                  <input
                    type="text"
                    value={rxDrug}
                    onChange={(e) => setRxDrug(e.target.value)}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-slate-600 font-semibold block mb-0.5">Dosage</label>
                    <input
                      type="text"
                      value={rxDose}
                      onChange={(e) => setRxDose(e.target.value)}
                      className="w-full p-2 border rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="text-slate-600 font-semibold block mb-0.5">Frequency</label>
                    <select
                      value={rxFreq}
                      onChange={(e) => setRxFreq(e.target.value)}
                      className="w-full p-2 border rounded-lg bg-white"
                    >
                      <option>TDS (Thrice Daily)</option>
                      <option>BD (Twice Daily)</option>
                      <option>OD (Once Daily)</option>
                      <option>SOS (When Needed)</option>
                      <option>QID (Four times daily)</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Duration (Days)</label>
                  <input
                    type="number"
                    value={rxDays}
                    onChange={(e) => setRxDays(Number(e.target.value))}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-0.5">Instructions</label>
                  <input
                    type="text"
                    value={rxInstructions}
                    onChange={(e) => setRxInstructions(e.target.value)}
                    className="w-full p-2 border rounded-lg"
                  />
                </div>
                <Button size="sm" onClick={handleAddPrescription} className="w-full mt-2">
                  <Pill className="w-4 h-4 mr-1.5" />
                  Transmit e-Prescription to Pharmacy Desk
                </Button>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-800">Current Active Prescriptions</h3>
              <div className="space-y-3 max-h-[360px] overflow-y-auto">
                {store.prescriptions
                  .filter((p) => p.patientId === selectedPatient.id)
                  .map((rx) => (
                    <div key={rx.id} className="p-3 bg-slate-50 rounded-lg border text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 font-mono">{rx.prescriptionNumber}</span>
                        <Badge variant="amber" size="sm">Dispense Queue</Badge>
                      </div>
                      <div className="space-y-1">
                        {rx.items.map((item) => (
                          <div key={item.id} className="flex items-center justify-between py-1 border-t border-slate-200">
                            <div>
                              <span className="font-semibold text-slate-800">{item.medicineName}</span>
                              <span className="text-[10px] text-slate-500 block">{item.dosage} • {item.frequency} for {item.durationDays} days</span>
                            </div>
                            <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-medium">
                              {item.dispenseStatus}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 5: Lab & Radiology CPOE */}
        {activeTab === 'diagnostics' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                <FlaskConical className="w-4 h-4 text-purple-600" />
                <span>Order Laboratory & Imaging Tests (CPOE)</span>
              </h3>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Laboratory Investigation</label>
                  <select
                    value={labTestToOrder}
                    onChange={(e) => setLabTestToOrder(e.target.value)}
                    className="w-full p-2 border rounded-lg bg-white"
                  >
                    <option>Complete Blood Count (CBC)</option>
                    <option>C-Reactive Protein (Quantitative CRP)</option>
                    <option>Fasting Blood Sugar (FBS)</option>
                    <option>Renal Function Test (KFT / RFT)</option>
                    <option>Lipid Profile Panel</option>
                    <option>HbA1c Glycated Hemoglobin</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Radiology / Imaging Modality</label>
                  <select
                    value={radioToOrder}
                    onChange={(e) => setRadioToOrder(e.target.value)}
                    className="w-full p-2 border rounded-lg bg-white"
                  >
                    <option>Chest X-Ray PA View Digital</option>
                    <option>CT Scan Head (Non-Contrast)</option>
                    <option>USG Whole Abdomen & Pelvis</option>
                    <option>MRI Spine Lumbar Sagittal</option>
                  </select>
                </div>
                <Button size="sm" onClick={handleOrderDiagnostics} className="w-full mt-2">
                  <CheckCircle2 className="w-4 h-4 mr-1.5" />
                  Dispatch Diagnostic Orders (Lab & PACS)
                </Button>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-800">Diagnostic Reports for {selectedPatient.name}</h3>
              <div className="space-y-2 max-h-[360px] overflow-y-auto">
                {store.labOrders
                  .filter((lo) => lo.patientId === selectedPatient.id)
                  .map((lo) => (
                    <div key={lo.id} className="p-3 bg-purple-50/50 rounded-lg border border-purple-100 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-purple-950">{lo.items[0]?.testName}</span>
                        <Badge variant="purple" size="sm">{lo.status}</Badge>
                      </div>
                      <div className="mt-2 space-y-1">
                        {lo.items[0]?.results.map((res) => (
                          <div key={res.id} className="flex items-center justify-between text-[11px] bg-white p-1.5 rounded border border-purple-100">
                            <span className="text-slate-700">{res.parameter}</span>
                            <div className="flex items-center space-x-2 font-mono">
                              <span className={`font-bold ${res.flag === 'HIGH' ? 'text-rose-600' : 'text-slate-900'}`}>
                                {res.value} {res.unit}
                              </span>
                              <span className="text-slate-400 text-[10px]">({res.referenceRange})</span>
                              {res.flag === 'HIGH' && (
                                <span className="text-[9px] bg-rose-100 text-rose-700 px-1 rounded font-bold">HIGH</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 6: Patient History */}
        {activeTab === 'history' && (
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-800">Longitudinal Clinical History</h3>
            <div className="p-3 bg-slate-50 rounded-lg text-xs space-y-2">
              <div>
                <span className="font-bold text-slate-700">Chronic Conditions: </span>
                <span>{selectedPatient.conditions.join(', ')}</span>
              </div>
              <div>
                <span className="font-bold text-slate-700">Allergies: </span>
                <span className="text-rose-600 font-semibold">{selectedPatient.allergies.join(', ') || 'None'}</span>
              </div>
              <div>
                <span className="font-bold text-slate-700">Registered Address: </span>
                <span>{selectedPatient.address}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 2: APPOINTMENTS WORKSTATION (Section 4 & 6)
  // ============================================================================
  const renderAppointmentsWorkstation = () => {
    const handleBookAppointment = () => {
      const patient = store.patients.find((p) => p.id === newAptPatient) || store.patients[0];
      const newApt: Appointment = {
        id: `apt-${Date.now()}`,
        appointmentNumber: `APT-2024-${Math.floor(10000 + Math.random() * 90000)}`,
        patientId: patient.id,
        patientName: patient.name,
        patientUhid: patient.uhid,
        doctorId: 'usr_doctor_sharma',
        doctorName: newAptDoctor,
        departmentId: 'DEP-GEN-MED',
        departmentName: 'General Medicine',
        appointmentDate: new Date().toISOString().split('T')[0],
        timeSlot: newAptTime,
        tokenNumber: store.appointments.length + 1,
        status: 'SCHEDULED',
        reason: newAptReason,
        createdAt: 'Just now',
      };

      updateStore((prev) => ({
        ...prev,
        appointments: [...prev.appointments, newApt],
      }));

      notify(`Appointment scheduled for ${patient.name} (Token #${newApt.tokenNumber}) at ${newAptTime}.`);
    };

    const handleCheckIn = (aptId: string) => {
      updateStore((prev) => ({
        ...prev,
        appointments: prev.appointments.map((a) =>
          a.id === aptId ? { ...a, status: 'CHECKED_IN' } : a
        ),
      }));
      notify(`Patient checked in! Moved to doctor's active consultation queue.`);
    };

    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Booking Form */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3 md:col-span-1">
          <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
            <Calendar className="w-4 h-4 text-blue-600" />
            <span>Book New Outpatient Slot</span>
          </h3>
          <div className="space-y-2.5 text-xs">
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Select Patient (Master UHID)</label>
              <select
                value={newAptPatient}
                onChange={(e) => setNewAptPatient(e.target.value)}
                className="w-full p-2 border rounded-lg bg-white"
              >
                {store.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Clinician & Department</label>
              <select
                value={newAptDoctor}
                onChange={(e) => setNewAptDoctor(e.target.value)}
                className="w-full p-2 border rounded-lg bg-white"
              >
                <option>Dr. S. K. Sharma (General Medicine)</option>
                <option>Dr. Ananya Ray (Cardiology)</option>
                <option>Dr. Rajiv Mehra (Orthopedics)</option>
                <option>Dr. Sunita Patel (Pediatrics)</option>
              </select>
            </div>
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Time Slot</label>
              <select
                value={newAptTime}
                onChange={(e) => setNewAptTime(e.target.value)}
                className="w-full p-2 border rounded-lg bg-white"
              >
                <option>09:30 AM</option>
                <option>10:15 AM</option>
                <option>11:00 AM</option>
                <option>11:30 AM</option>
                <option>12:15 PM</option>
              </select>
            </div>
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Reason for Visit</label>
              <input
                type="text"
                value={newAptReason}
                onChange={(e) => setNewAptReason(e.target.value)}
                className="w-full p-2 border rounded-lg"
              />
            </div>
            <Button size="sm" onClick={handleBookAppointment} className="w-full mt-2">
              <Calendar className="w-4 h-4 mr-1.5" />
              Generate Token & Book Appointment
            </Button>
          </div>
        </div>

        {/* Appointment Roster */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs md:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800">Today's Appointment & Token Roster</h3>
            <span className="text-xs font-mono text-slate-500">Live Clinic Queue</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold">
                <tr>
                  <th className="p-2.5">Token #</th>
                  <th className="p-2.5">Patient Details</th>
                  <th className="p-2.5">Clinician</th>
                  <th className="p-2.5">Slot</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {store.appointments.map((apt) => (
                  <tr key={apt.id} className="hover:bg-slate-50">
                    <td className="p-2.5 font-bold font-mono text-blue-600">#{apt.tokenNumber}</td>
                    <td className="p-2.5">
                      <div className="font-semibold text-slate-900">{apt.patientName}</div>
                      <div className="text-[10px] text-slate-500 font-mono">{apt.patientUhid}</div>
                    </td>
                    <td className="p-2.5 text-slate-700">{apt.doctorName}</td>
                    <td className="p-2.5 font-mono">{apt.timeSlot}</td>
                    <td className="p-2.5">
                      <Badge
                        variant={
                          apt.status === 'IN_CONSULTATION'
                            ? 'amber'
                            : apt.status === 'CHECKED_IN'
                            ? 'emerald'
                            : 'slate'
                        }
                        size="sm"
                      >
                        {apt.status}
                      </Badge>
                    </td>
                    <td className="p-2.5 text-right">
                      {apt.status === 'SCHEDULED' && (
                        <Button size="xs" variant="outline" onClick={() => handleCheckIn(apt.id)}>
                          Check-In
                        </Button>
                      )}
                      {apt.status === 'CHECKED_IN' && (
                        <span className="text-[11px] text-emerald-600 font-bold">Ready in Queue</span>
                      )}
                      {apt.status === 'IN_CONSULTATION' && (
                        <span className="text-[11px] text-amber-600 font-bold animate-pulse">With Doctor</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 3: EMERGENCY & TRAUMA TRIAGE (Section 13)
  // ============================================================================
  const renderEmergencyWorkstation = () => {
    const handleCreateTriage = () => {
      const pat = store.patients.find((p) => p.id === selectedPatientId) || store.patients[0];
      const newTrg: EmergencyTriage = {
        id: `trg-${Date.now()}`,
        encounterId: `enc-${Date.now()}`,
        patientId: pat.id,
        patientName: pat.name,
        patientUhid: pat.uhid,
        acuity: triageAcuity,
        arrivalMode: triageArrival,
        chiefComplaint: triageComplaint || 'Acute severe distress requiring immediate evaluation',
        triageNurseId: user?.id || 'usr_nurse_anita',
        triageNurseName: user?.fullName || 'Sister Anita Verma',
        triagedAt: 'Just now',
      };

      updateStore((prev) => ({
        ...prev,
        emergencyTriages: [newTrg, ...prev.emergencyTriages],
      }));

      notify(`Emergency triage record created for ${pat.name} with Acuity ${triageAcuity}!`);
      setTriageComplaint('');
    };

    return (
      <div className="space-y-4">
        {/* Acuity Summary Counters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-rose-800 uppercase tracking-wider block">RED — Resuscitation</span>
              <span className="text-2xl font-black text-rose-950">
                {store.emergencyTriages.filter((t) => t.acuity === 'RED_RESUSCITATION').length} Cases
              </span>
              <p className="text-[11px] text-rose-700 mt-0.5">Immediate intervention required (0 min wait)</p>
            </div>
            <HeartPulse className="w-8 h-8 text-rose-600 animate-pulse" />
          </div>

          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-amber-800 uppercase tracking-wider block">AMBER — Urgent</span>
              <span className="text-2xl font-black text-amber-950">
                {store.emergencyTriages.filter((t) => t.acuity === 'AMBER_URGENT').length} Cases
              </span>
              <p className="text-[11px] text-amber-700 mt-0.5">Assessment within 15 minutes</p>
            </div>
            <AlertTriangle className="w-8 h-8 text-amber-600" />
          </div>

          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider block">GREEN — Routine</span>
              <span className="text-2xl font-black text-emerald-950">
                {store.emergencyTriages.filter((t) => t.acuity === 'GREEN_ROUTINE').length} Cases
              </span>
              <p className="text-[11px] text-emerald-700 mt-0.5">Subacute treatment area</p>
            </div>
            <CheckCircle2 className="w-8 h-8 text-emerald-600" />
          </div>
        </div>

        {/* Rapid Triage Intake Form */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
            <HeartPulse className="w-4 h-4 text-rose-600" />
            <span>Emergency Rapid Triage & Resuscitation Intake</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Patient</label>
              <select
                value={selectedPatientId}
                onChange={(e) => setSelectedPatientId(e.target.value)}
                className="w-full p-2 border rounded-lg bg-white"
              >
                {store.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Acuity Category</label>
              <select
                value={triageAcuity}
                onChange={(e) => setTriageAcuity(e.target.value as any)}
                className="w-full p-2 border rounded-lg bg-white font-bold text-rose-700"
              >
                <option value="RED_RESUSCITATION">RED — Immediate Resuscitation</option>
                <option value="AMBER_URGENT">AMBER — High Acuity (Urgent)</option>
                <option value="GREEN_ROUTINE">GREEN — Subacute / Routine</option>
              </select>
            </div>
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Arrival Mode</label>
              <select
                value={triageArrival}
                onChange={(e) => setTriageArrival(e.target.value as any)}
                className="w-full p-2 border rounded-lg bg-white"
              >
                <option value="AMBULANCE">108 ALS Ambulance</option>
                <option value="WALK_IN">Walk-in / Private Vehicle</option>
                <option value="POLICE">Police / Medico-legal Escort</option>
              </select>
            </div>
            <div>
              <label className="text-slate-600 font-semibold block mb-0.5">Chief Complaint / Trauma Mechanism</label>
              <input
                type="text"
                value={triageComplaint}
                onChange={(e) => setTriageComplaint(e.target.value)}
                placeholder="e.g. Blunt chest trauma, dyspnea"
                className="w-full p-2 border rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={handleCreateTriage} className="bg-rose-600 hover:bg-rose-700 text-white">
              <Plus className="w-4 h-4 mr-1" />
              Register Emergency Triage
            </Button>
          </div>
        </div>

        {/* Live Emergency Board */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-slate-800">Active Emergency Department Board</h3>
          <div className="space-y-2">
            {store.emergencyTriages.map((t) => (
              <div
                key={t.id}
                className={`p-3 rounded-xl border flex items-center justify-between text-xs ${
                  t.acuity === 'RED_RESUSCITATION'
                    ? 'bg-rose-50/60 border-rose-200'
                    : t.acuity === 'AMBER_URGENT'
                    ? 'bg-amber-50/60 border-amber-200'
                    : 'bg-emerald-50/60 border-emerald-200'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center space-x-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                        t.acuity === 'RED_RESUSCITATION'
                          ? 'bg-rose-600 text-white'
                          : t.acuity === 'AMBER_URGENT'
                          ? 'bg-amber-500 text-white'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {t.acuity.replace('_', ' ')}
                    </span>
                    <span className="font-bold text-slate-900 text-sm">{t.patientName}</span>
                    <span className="text-[10px] font-mono text-slate-500">Arrival: {t.arrivalMode}</span>
                  </div>
                  <p className="text-slate-700 font-medium">"{t.chiefComplaint}"</p>
                  <span className="text-[10px] text-slate-400 block">Triaged By: {t.triageNurseName} • {t.triagedAt}</span>
                </div>
                <div className="flex items-center space-x-2">
                  <Button size="xs" variant="outline" onClick={() => router.push('/ot')}>
                    OT Surgery
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => router.push('/ipd')}>
                    Admit IPD
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 4: INPATIENT BED BOARD (Section 11)
  // ============================================================================
  const renderIpdWorkstation = () => {
    const handleAdmitToBed = () => {
      if (!admitBedId) return;
      const patient = store.patients.find((p) => p.id === admitPatientId) || store.patients[0];

      updateStore((prev) => ({
        ...prev,
        bedGrid: prev.bedGrid.map((b) =>
          b.id === admitBedId
            ? {
                ...b,
                status: 'OCCUPIED',
                currentPatientId: patient.id,
                currentPatientName: patient.name,
                currentPatientUhid: patient.uhid,
                admittedAt: 'Just now',
                doctorName: 'Dr. S. K. Sharma',
              }
            : b
        ),
      }));

      notify(`Patient ${patient.name} admitted to ${admitBedId}! Bed status is now OCCUPIED.`);
      setAdmitBedId(null);
    };

    const handleReleaseBed = (bedId: string) => {
      updateStore((prev) => ({
        ...prev,
        bedGrid: prev.bedGrid.map((b) =>
          b.id === bedId
            ? {
                ...b,
                status: 'CLEANING',
                currentPatientId: null,
                currentPatientName: null,
                currentPatientUhid: null,
                admittedAt: null,
                doctorName: null,
              }
            : b
        ),
      }));
      notify(`Bed marked for housekeeping & sanitization.`);
    };

    const handleMarkAvailable = (bedId: string) => {
      updateStore((prev) => ({
        ...prev,
        bedGrid: prev.bedGrid.map((b) =>
          b.id === bedId ? { ...b, status: 'AVAILABLE' } : b
        ),
      }));
      notify(`Bed sanitized and marked AVAILABLE for admission.`);
    };

    return (
      <div className="space-y-4">
        {/* Ward Bed Status Legend */}
        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div className="flex items-center space-x-4 text-xs font-semibold">
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded-full bg-emerald-500" />
              <span>Available</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded-full bg-indigo-600" />
              <span>Occupied</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded-full bg-amber-500" />
              <span>Cleaning</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded-full bg-purple-500" />
              <span>Reserved</span>
            </span>
          </div>
          <span className="text-xs font-mono text-slate-500">Live Hospital Bed Matrix</span>
        </div>

        {/* Visual Bed Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {store.bedGrid.map((bed) => (
            <div
              key={bed.id}
              className={`p-4 rounded-xl border transition-all ${
                bed.status === 'AVAILABLE'
                  ? 'bg-emerald-50/40 border-emerald-200 hover:shadow-md'
                  : bed.status === 'OCCUPIED'
                  ? 'bg-indigo-50/40 border-indigo-200 shadow-xs'
                  : bed.status === 'CLEANING'
                  ? 'bg-amber-50/40 border-amber-200'
                  : 'bg-purple-50/40 border-purple-200'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="font-bold text-sm text-slate-900 flex items-center space-x-1.5">
                  <Bed className="w-4 h-4 text-slate-700" />
                  <span>{bed.bedNumber}</span>
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                    bed.status === 'AVAILABLE'
                      ? 'bg-emerald-600 text-white'
                      : bed.status === 'OCCUPIED'
                      ? 'bg-indigo-600 text-white'
                      : bed.status === 'CLEANING'
                      ? 'bg-amber-500 text-white'
                      : 'bg-purple-600 text-white'
                  }`}
                >
                  {bed.status}
                </span>
              </div>

              <div className="text-xs text-slate-600 space-y-1">
                <div>{bed.wardName}</div>
                <div className="text-[11px] text-slate-400">{bed.roomNumber} • Type: {bed.type}</div>

                {bed.status === 'OCCUPIED' && (
                  <div className="mt-3 p-2 bg-white rounded-lg border border-indigo-100 text-xs space-y-1">
                    <div className="font-bold text-indigo-950">{bed.currentPatientName}</div>
                    <div className="text-[10px] font-mono text-slate-500">{bed.currentPatientUhid}</div>
                    <div className="text-[10px] text-slate-600">Admitted: {bed.admittedAt}</div>
                    <div className="pt-2 flex items-center space-x-2">
                      <Button size="xs" variant="outline" onClick={() => handleReleaseBed(bed.id)}>
                        Discharge Bed
                      </Button>
                    </div>
                  </div>
                )}

                {bed.status === 'AVAILABLE' && (
                  <div className="pt-3">
                    <Button size="xs" className="w-full" onClick={() => setAdmitBedId(bed.id)}>
                      Admit Patient Here
                    </Button>
                  </div>
                )}

                {bed.status === 'CLEANING' && (
                  <div className="pt-3">
                    <Button size="xs" variant="outline" className="w-full" onClick={() => handleMarkAvailable(bed.id)}>
                      Mark Sanitized & Ready
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Quick Admission Modal / Form */}
        {admitBedId && (
          <div className="p-4 bg-white rounded-xl border border-blue-200 shadow-lg space-y-3">
            <h4 className="text-sm font-bold text-blue-900 flex items-center space-x-2">
              <Bed className="w-4 h-4 text-blue-600" />
              <span>Admit Patient to {admitBedId}</span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-600 font-semibold block mb-0.5">Select Patient</label>
                <select
                  value={admitPatientId}
                  onChange={(e) => setAdmitPatientId(e.target.value)}
                  className="w-full p-2 border rounded-lg bg-white"
                >
                  {store.patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.uhid})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-slate-600 font-semibold block mb-0.5">Reason for Inpatient Admission</label>
                <input
                  type="text"
                  value={admitReason}
                  onChange={(e) => setAdmitReason(e.target.value)}
                  className="w-full p-2 border rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end space-x-2">
              <Button size="xs" variant="outline" onClick={() => setAdmitBedId(null)}>
                Cancel
              </Button>
              <Button size="xs" onClick={handleAdmitToBed}>
                Confirm Inpatient Admission
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 5: NURSING STATION & WARD CARE (Section 12)
  // ============================================================================
  const renderNursingWorkstation = () => {
    const handleAdministerMed = (medId: string) => {
      updateStore((prev) => ({
        ...prev,
        medAdministrations: prev.medAdministrations.map((m) =>
          m.id === medId
            ? {
                ...m,
                status: 'GIVEN',
                administeredAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                nurseName: user?.fullName || 'Sister Anita Verma',
              }
            : m
        ),
      }));
      notify(`Medication marked as GIVEN with eMAR digital nurse sign-off.`);
    };

    return (
      <div className="space-y-4">
        {/* eMAR: Scheduled Medication Administration */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
              <Syringe className="w-4 h-4 text-blue-600" />
              <span>Electronic Medication Administration Record (eMAR)</span>
            </h3>
            <span className="text-xs font-mono text-slate-500">Nurse Station Shift Checklist</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold">
                <tr>
                  <th className="p-2.5">Patient & Bed</th>
                  <th className="p-2.5">Prescribed Dose & Route</th>
                  <th className="p-2.5">Scheduled Time</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Nurse Sign-off</th>
                  <th className="p-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {store.medAdministrations.map((med) => (
                  <tr key={med.id} className="hover:bg-slate-50">
                    <td className="p-2.5 font-semibold text-slate-900">{med.patientName}</td>
                    <td className="p-2.5 font-bold text-blue-700">{med.doseGiven}</td>
                    <td className="p-2.5 font-mono text-slate-600">{med.scheduledAt}</td>
                    <td className="p-2.5">
                      <Badge variant={med.status === 'GIVEN' ? 'emerald' : 'amber'} size="sm">
                        {med.status}
                      </Badge>
                    </td>
                    <td className="p-2.5 text-slate-500">
                      {med.administeredAt ? `${med.nurseName} (${med.administeredAt})` : 'Pending'}
                    </td>
                    <td className="p-2.5 text-right">
                      {med.status !== 'GIVEN' ? (
                        <Button size="xs" onClick={() => handleAdministerMed(med.id)}>
                          Administer Dose
                        </Button>
                      ) : (
                        <span className="text-[11px] text-emerald-600 font-bold">Completed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 6: LABORATORY & PATHOLOGY (Section 8)
  // ============================================================================
  const renderLabWorkstation = () => {
    const handleVerifyResult = (orderId: string) => {
      updateStore((prev) => ({
        ...prev,
        labOrders: prev.labOrders.map((lo) =>
          lo.id === orderId
            ? {
                ...lo,
                status: 'COMPLETED',
                items: lo.items.map((it) => ({ ...it, status: 'COMPLETED' })),
              }
            : lo
        ),
      }));
      notify(`Laboratory report approved and released to Patient EHR!`);
    };

    return (
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
            <FlaskConical className="w-4 h-4 text-purple-600" />
            <span>Pathology Laboratory Specimen Accessioning & Verification</span>
          </h3>
          <span className="text-xs font-mono text-slate-500">Analyzer Telemetry Ready</span>
        </div>

        <div className="space-y-3">
          {store.labOrders.map((order) => (
            <div key={order.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-blue-700">{order.orderNumber}</span>
                  <span className="font-bold text-slate-900 ml-2">{order.patientName}</span>
                  <span className="text-slate-400 font-mono ml-1">({order.patientUhid})</span>
                </div>
                <Badge variant={order.status === 'COMPLETED' ? 'emerald' : 'amber'} size="sm">
                  {order.status}
                </Badge>
              </div>

              <div className="bg-white p-3 rounded-lg border border-slate-200 space-y-2">
                <div className="font-bold text-slate-800 flex items-center justify-between">
                  <span>{order.items[0]?.testName}</span>
                  <span className="font-mono text-xs text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                    Barcode: {order.items[0]?.sampleBarcode}
                  </span>
                </div>

                <div className="space-y-1">
                  {order.items[0]?.results.map((res) => (
                    <div key={res.id} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                      <span className="text-slate-700">{res.parameter}</span>
                      <div className="flex items-center space-x-3 font-mono">
                        <span className={`font-bold ${res.flag === 'HIGH' ? 'text-rose-600' : 'text-slate-900'}`}>
                          {res.value} {res.unit}
                        </span>
                        <span className="text-slate-400 text-[10px]">Reference: {res.referenceRange}</span>
                        {res.flag === 'HIGH' && (
                          <span className="text-[9px] bg-rose-100 text-rose-700 px-1 rounded font-bold">HIGH</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end space-x-2">
                {order.status !== 'COMPLETED' ? (
                  <Button size="xs" onClick={() => handleVerifyResult(order.id)}>
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                    Pathologist Approval & Release Report
                  </Button>
                ) : (
                  <Button size="xs" variant="outline" onClick={() => window.print()}>
                    <Printer className="w-3.5 h-3.5 mr-1" />
                    Print Verified Report
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 7: RADIOLOGY / PACS (Section 9)
  // ============================================================================
  const renderRadiologyWorkstation = () => (
    <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
          <Scan className="w-4 h-4 text-cyan-600" />
          <span>Radiology & PACS Imaging Worklist</span>
        </h3>
        <span className="text-xs font-mono text-slate-500">DICOM Gateway Connected</span>
      </div>

      <div className="space-y-3">
        {store.radiologyOrders.map((rad) => (
          <div key={rad.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <span className="font-mono font-bold text-blue-700">{rad.orderNumber}</span>
                <span className="font-bold text-slate-900 ml-2">{rad.patientName}</span>
                <span className="text-slate-400 font-mono ml-1">({rad.patientUhid})</span>
              </div>
              <Badge variant="emerald" size="sm">{rad.status}</Badge>
            </div>

            <div className="bg-white p-3 rounded-lg border space-y-1">
              <div className="font-bold text-slate-800">{rad.procedureName}</div>
              <div className="text-[11px] font-mono text-cyan-700">Accession: {rad.accessionNumber}</div>
              <p className="text-slate-700 mt-2 font-medium">Findings: {rad.findings}</p>
              <div className="p-2 bg-blue-50 text-blue-900 rounded font-bold mt-1">
                Impression: {rad.impression}
              </div>
              <span className="text-[10px] text-slate-400 block pt-1">
                Reported by: {rad.reportedByName} • {rad.reportedAt}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  // ============================================================================
  // WORKSTATION 8: PHARMACY & FORMULARY (Section 10)
  // ============================================================================
  const renderPharmacyWorkstation = () => {
    const handleDispense = (rxId: string) => {
      updateStore((prev) => ({
        ...prev,
        prescriptions: prev.prescriptions.map((rx) =>
          rx.id === rxId
            ? {
                ...rx,
                status: 'DISPENSED',
                items: rx.items.map((it) => ({ ...it, dispenseStatus: 'DISPENSED' })),
              }
            : rx
        ),
      }));
      notify(`Prescription verified, inventory stock decremented, and medicines dispensed to patient!`);
    };

    return (
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
            <Pill className="w-4 h-4 text-emerald-600" />
            <span>Pharmacy Electronic Prescription Dispensing Queue</span>
          </h3>
          <span className="text-xs font-mono text-slate-500">Live Dispensing Desk</span>
        </div>

        <div className="space-y-3">
          {store.prescriptions.map((rx) => (
            <div key={rx.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-emerald-700">{rx.prescriptionNumber}</span>
                  <span className="font-bold text-slate-900 ml-2">{rx.patientName}</span>
                </div>
                <Badge variant={rx.status === 'DISPENSED' ? 'emerald' : 'amber'} size="sm">
                  {rx.status}
                </Badge>
              </div>

              <div className="bg-white p-3 rounded-lg border space-y-2">
                {rx.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                    <div>
                      <span className="font-semibold text-slate-800">{item.medicineName}</span>
                      <span className="text-[10px] text-slate-500 block">
                        Dosage: {item.dosage} • Frequency: {item.frequency} for {item.durationDays} days
                      </span>
                    </div>
                    <span className="text-[10px] font-mono bg-slate-100 px-2 py-0.5 rounded">
                      Batch: BATCH-UPUMS-26
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
                {rx.status !== 'DISPENSED' ? (
                  <Button size="xs" onClick={() => handleDispense(rx.id)} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                    Verify & Dispense Medication
                  </Button>
                ) : (
                  <span className="text-xs text-emerald-600 font-bold">Dispensed & Billed</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 9: BILLING & FINANCIALS (Section 16)
  // ============================================================================
  const renderBillingWorkstation = () => {
    const handlePayInvoice = (invId: string) => {
      updateStore((prev) => ({
        ...prev,
        invoices: prev.invoices.map((inv) =>
          inv.id === invId
            ? {
                ...inv,
                status: 'PAID',
                paidAmount: inv.payableAmount,
                payments: [
                  ...inv.payments,
                  {
                    id: `pay-${Date.now()}`,
                    receiptNumber: `REC-2024-${Math.floor(10000 + Math.random() * 90000)}`,
                    invoiceId: inv.id,
                    amount: inv.payableAmount,
                    paymentMethod,
                    collectedById: user?.id || 'usr_billing_op',
                    collectedByName: user?.fullName || 'Rajesh Gupta',
                    paidAt: 'Just now',
                  },
                ],
              }
            : inv
        ),
      }));
      notify(`Payment of ₹${paymentAmount} collected! Hospital receipt generated.`);
      setSelectedInvoice(null);
    };

    return (
      <div className="space-y-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
              <CreditCard className="w-4 h-4 text-emerald-600" />
              <span>Unified Patient Billing & Payment Counters</span>
            </h3>
            <span className="text-xs font-mono text-slate-500">Ayushman Bharat PM-JAY Integrated</span>
          </div>

          <div className="space-y-3">
            {store.invoices.map((inv) => (
              <div key={inv.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-emerald-700">{inv.invoiceNumber}</span>
                    <span className="font-bold text-slate-900 ml-2">{inv.patientName}</span>
                    <span className="text-slate-400 font-mono ml-1">({inv.patientUhid})</span>
                  </div>
                  <Badge variant={inv.status === 'PAID' ? 'emerald' : 'amber'} size="sm">
                    {inv.status}
                  </Badge>
                </div>

                <div className="bg-white p-3 rounded-lg border space-y-1.5">
                  {inv.items.map((it) => (
                    <div key={it.id} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                      <span className="text-slate-800">{it.serviceName}</span>
                      <span className="font-mono font-bold text-slate-900">₹{it.totalPrice}</span>
                    </div>
                  ))}
                  <div className="pt-2 flex items-center justify-between font-bold text-sm border-t border-slate-200">
                    <span>Total Payable Amount</span>
                    <span className="text-emerald-700 font-mono">₹{inv.payableAmount}</span>
                  </div>
                </div>

                <div className="flex justify-end space-x-2">
                  {inv.status !== 'PAID' ? (
                    <Button size="xs" onClick={() => setSelectedInvoice(inv)}>
                      Collect Payment (Cash / UPI / PM-JAY)
                    </Button>
                  ) : (
                    <Button size="xs" variant="outline" onClick={() => window.print()}>
                      <Printer className="w-3.5 h-3.5 mr-1" />
                      Print Official Receipt
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Payment Modal */}
        {selectedInvoice && (
          <div className="p-4 bg-white rounded-xl border border-emerald-300 shadow-xl space-y-3">
            <h4 className="text-sm font-bold text-emerald-950 flex items-center space-x-2">
              <CreditCard className="w-4 h-4 text-emerald-600" />
              <span>Collect Payment for Invoice {selectedInvoice.invoiceNumber}</span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-600 font-semibold block mb-0.5">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as any)}
                  className="w-full p-2 border rounded-lg bg-white"
                >
                  <option value="UPI">UPI / QR Code</option>
                  <option value="CASH">Cash Counter</option>
                  <option value="CARD">Credit / Debit Card</option>
                  <option value="SCHEME_PMJAY">Ayushman Bharat (PM-JAY) 100% Waiver</option>
                </select>
              </div>
              <div>
                <label className="text-slate-600 font-semibold block mb-0.5">Amount (₹)</label>
                <input
                  type="number"
                  value={selectedInvoice.payableAmount}
                  readOnly
                  className="w-full p-2 border rounded-lg bg-slate-100 font-mono font-bold"
                />
              </div>
            </div>
            <div className="flex justify-end space-x-2">
              <Button size="xs" variant="outline" onClick={() => setSelectedInvoice(null)}>
                Cancel
              </Button>
              <Button size="xs" onClick={() => handlePayInvoice(selectedInvoice.id)}>
                Confirm Payment & Issue Receipt
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  };

  // ============================================================================
  // WORKSTATION 10: HOSPITAL COMMAND CENTRE / ANALYTICS (Section 21)
  // ============================================================================
  const renderAnalyticsWorkstation = () => (
    <div className="space-y-4">
      {/* Top Level KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">OPD Patients Today</span>
          <span className="text-2xl font-black text-blue-600">{store.kpis.opdCountToday.toLocaleString()}</span>
          <span className="text-[10px] text-emerald-600 block mt-1">↑ +8.4% vs last week</span>
        </div>
        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Bed Occupancy</span>
          <span className="text-2xl font-black text-indigo-600">{store.kpis.bedOccupancyRate}%</span>
          <span className="text-[10px] text-slate-500 block mt-1">1,048 of 1,200 Beds Active</span>
        </div>
        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">ER Average Wait Time</span>
          <span className="text-2xl font-black text-amber-600">{store.kpis.emergencyWaitTimeMinutes} min</span>
          <span className="text-[10px] text-emerald-600 block mt-1">Within standard threshold</span>
        </div>
        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Total Daily Collection</span>
          <span className="text-2xl font-black text-emerald-600">₹{(store.kpis.totalDailyRevenue / 100000).toFixed(2)} Lakh</span>
          <span className="text-[10px] text-slate-500 block mt-1">Cash, UPI & Insurance Claims</span>
        </div>
      </div>

      {/* Departmental Workloads */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-800">Departmental Patient Workloads</h3>
        <div className="space-y-2">
          {store.kpis.departmentLoads.map((d) => (
            <div key={d.department} className="flex items-center justify-between p-2.5 bg-slate-50 rounded-lg text-xs">
              <span className="font-semibold text-slate-800 w-1/3">{d.department}</span>
              <div className="flex items-center space-x-6 text-slate-600 font-mono">
                <span>OPD: <b className="text-blue-600">{d.opdCount}</b></span>
                <span>IPD Census: <b className="text-indigo-600">{d.ipdCount}</b></span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  // ============================================================================
  // PATIENT-FACING WORKSTATIONS (Sections 3, 17, 18)
  // ============================================================================

  // 1. Patient Appointments & OPD Token Portal
  const renderPatientAppointments = () => {
    const patRecord =
      store.patients.find((p) => p.id === (user?.patientId || 'p-101')) || store.patients[0];

    const myAppointments = store.appointments.filter(
      (a) => a.patientId === patRecord.id || a.patientUhid === patRecord.uhid
    );

    const handlePatientBookAppointment = (e: React.FormEvent) => {
      e.preventDefault();
      const tokenNumber = Math.floor(10 + Math.random() * 80);
      const newAppt: Appointment = {
        id: `appt-${Date.now()}`,
        appointmentNumber: `APT-2024-${Math.floor(1000 + Math.random() * 9000)}`,
        patientId: patRecord.id,
        patientName: patRecord.name,
        patientUhid: patRecord.uhid,
        departmentId: 'dept-gen-med',
        departmentName: patientApptDept,
        doctorId: 'usr_doctor_sharma',
        doctorName: patientApptDoctor,
        appointmentDate: patientApptDate,
        timeSlot: patientApptSlot.includes('Morning') ? '10:30 AM - 10:45 AM' : '02:30 PM - 02:45 PM',
        status: 'SCHEDULED',
        reason: patientApptReason,
        tokenNumber,
        createdAt: new Date().toISOString(),
      };

      updateStore((prev) => ({
        ...prev,
        appointments: [newAppt, ...prev.appointments],
      }));

      notify(
        `Appointment successfully confirmed with ${patientApptDoctor} for ${patientApptDate}. Your OPD Token is #${tokenNumber}!`
      );
    };

    return (
      <div className="space-y-6">
        {/* Patient Header Banner */}
        <div className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white rounded-xl p-4 shadow-sm border border-blue-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-full bg-blue-600/50 border border-blue-400 flex items-center justify-center font-bold font-mono">
              {patRecord.bloodGroup}
            </div>
            <div>
              <div className="font-bold text-sm tracking-tight">{patRecord.name}</div>
              <div className="text-[11px] text-blue-200 font-mono">
                UHID: {patRecord.uhid} • ABHA: {patRecord.abhaId}
              </div>
            </div>
          </div>
          <div className="text-right text-xs text-blue-200">
            <div>Active OPD Token: <b className="text-white bg-blue-600 px-2 py-0.5 rounded ml-1 font-mono">TOKEN #12</b></div>
            <div className="text-[10px] text-blue-300 mt-1">Room 104 • General Medicine</div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column: Book New Appointment */}
          <div className="lg:col-span-1 bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center space-x-2 border-b border-slate-100 pb-3">
              <Calendar className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-800">Book Outpatient Consultation</h3>
            </div>

            <form onSubmit={handlePatientBookAppointment} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Clinical Department</label>
                <Select
                  value={patientApptDept}
                  onChange={(e) => setPatientApptDept(e.target.value)}
                  options={[
                    { value: 'General Medicine', label: 'General Medicine' },
                    { value: 'Cardiology', label: 'Cardiology' },
                    { value: 'Orthopedics', label: 'Orthopedics' },
                    { value: 'Pediatrics', label: 'Pediatrics' },
                    { value: 'Pulmonary Medicine', label: 'Pulmonary Medicine (Chest Clinic)' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Select Doctor</label>
                <Select
                  value={patientApptDoctor}
                  onChange={(e) => setPatientApptDoctor(e.target.value)}
                  options={[
                    { value: 'Dr. S. K. Sharma (MD, General Medicine)', label: 'Dr. S. K. Sharma (MD, General Medicine)' },
                    { value: 'Dr. Priya Patel (MD, Cardiology)', label: 'Dr. Priya Patel (MD, Cardiology)' },
                    { value: 'Dr. Rajesh Verma (MS, Orthopedics)', label: 'Dr. Rajesh Verma (MS, Orthopedics)' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Preferred Date</label>
                <Input
                  type="date"
                  value={patientApptDate}
                  onChange={(e) => setPatientApptDate(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Clinic Session / Slot</label>
                <Select
                  value={patientApptSlot}
                  onChange={(e) => setPatientApptSlot(e.target.value)}
                  options={[
                    { value: 'Morning (09:00 - 13:00)', label: 'Morning Slot (09:00 AM – 01:00 PM)' },
                    { value: 'Afternoon (14:00 - 17:00)', label: 'Afternoon Slot (02:00 PM – 05:00 PM)' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Symptoms / Purpose of Visit</label>
                <input
                  type="text"
                  value={patientApptReason}
                  onChange={(e) => setPatientApptReason(e.target.value)}
                  placeholder="e.g. Follow-up for fever, sugar check, chest pain"
                  className="w-full px-3 py-2 border rounded-lg text-xs"
                  required
                />
              </div>

              <div className="pt-2">
                <Button type="submit" variant="primary" className="w-full">
                  <CheckCircle2 className="w-4 h-4 mr-1.5" />
                  Confirm & Generate OPD Token
                </Button>
              </div>
            </form>
          </div>

          {/* Right Column: Scheduled Tokens & History */}
          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                  <Clock className="w-4 h-4 text-indigo-600" />
                  <span>My Scheduled Appointments & Queue Status</span>
                </h3>
                <span className="text-xs text-slate-500 font-medium">UPUMS Central OPD</span>
              </div>

              <div className="space-y-3">
                {myAppointments.length === 0 ? (
                  <div className="p-6 text-center text-slate-500 text-xs">
                    No upcoming appointments found. Use the booking form on the left to schedule a visit.
                  </div>
                ) : (
                  myAppointments.map((apt) => (
                    <div
                      key={apt.id}
                      className="p-4 rounded-xl border border-blue-100 bg-blue-50/50 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center space-x-2">
                          <span className="font-bold text-slate-900 text-sm">{apt.doctorName}</span>
                          <Badge variant="blue">{apt.departmentName}</Badge>
                          <Badge variant={apt.status === 'SCHEDULED' ? 'amber' : 'emerald'}>
                            {apt.status}
                          </Badge>
                        </div>
                        <div className="text-slate-600">
                          Date: <b className="text-slate-900">{apt.appointmentDate}</b> • Slot: {apt.timeSlot}
                        </div>
                        <div className="text-slate-500 text-[11px]">Reason: {apt.reason}</div>
                      </div>

                      <div className="text-right flex md:flex-col items-center md:items-end justify-between w-full md:w-auto">
                        <span className="text-[10px] text-slate-500 font-medium">OPD Token</span>
                        <span className="text-lg font-bold font-mono text-blue-700 bg-white px-3 py-1 rounded border border-blue-200 shadow-2xs">
                          #{apt.tokenNumber || '12'}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* General Instructions Card */}
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 space-y-1.5">
              <div className="font-bold flex items-center space-x-1.5">
                <AlertCircle className="w-4 h-4 text-amber-600" />
                <span>Patient Guidance for Outpatient Consultations:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-800 ml-1">
                <li>Please arrive at the OPD Counter 15 minutes prior to your allocated slot.</li>
                <li>Carry your canonical UHID card or digital ABHA barcode for rapid biometric check-in.</li>
                <li>Emergency consultations do not require prior slot booking; proceed directly to the Emergency & Triage Desk.</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // 2. Patient Diagnostic Pathology & Lab Reports Portal
  const renderPatientLab = () => {
    const patRecord =
      store.patients.find((p) => p.id === (user?.patientId || 'p-101')) || store.patients[0];

    return (
      <div className="space-y-5">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <FlaskConical className="w-4 h-4 text-emerald-600" />
              <span>Verified Pathology & Diagnostic Reports</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Accredited Clinical Pathology & Biochemistry Laboratory • UPUMS Saifai
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5 mr-1.5" />
            Print All Verified Reports
          </Button>
        </div>

        {/* Report 1: Complete Blood Count */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-xs text-slate-900">Complete Blood Count (CBC) with Automated Differential</div>
              <div className="text-[11px] text-slate-500 font-mono">Sample ID: UPUMS-LAB-2024-88910 • Collected: 18 Oct 2024, 08:30 AM</div>
            </div>
            <div className="flex items-center space-x-2">
              <Badge variant="emerald">VERIFIED & APPROVED</Badge>
              <Button size="xs" variant="outline" onClick={() => window.print()}>
                <Printer className="w-3 h-3 mr-1" />
                Download PDF
              </Button>
            </div>
          </div>

          <div className="p-4">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-slate-500 text-[11px] uppercase tracking-wider text-left">
                  <th className="pb-2">Test Investigation</th>
                  <th className="pb-2">Observed Result</th>
                  <th className="pb-2">Biological Reference Range</th>
                  <th className="pb-2">Clinical Interpretation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Hemoglobin (Hb)</td>
                  <td className="py-2.5 font-bold font-mono text-slate-900">13.8 g/dL</td>
                  <td className="py-2.5 text-slate-500">13.0 – 17.0 g/dL</td>
                  <td className="py-2.5"><Badge variant="emerald">NORMAL</Badge></td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Total Leukocyte Count (TLC / WBC)</td>
                  <td className="py-2.5 font-bold font-mono text-amber-700">12,400 /uL</td>
                  <td className="py-2.5 text-slate-500">4,000 – 11,000 /uL</td>
                  <td className="py-2.5"><Badge variant="amber">MILD LEUKOCYTOSIS</Badge></td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Platelet Count</td>
                  <td className="py-2.5 font-bold font-mono text-slate-900">2.40 Lakhs/uL</td>
                  <td className="py-2.5 text-slate-500">1.50 – 4.50 Lakhs/uL</td>
                  <td className="py-2.5"><Badge variant="emerald">NORMAL</Badge></td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Packed Cell Volume (PCV)</td>
                  <td className="py-2.5 font-bold font-mono text-slate-900">42.1 %</td>
                  <td className="py-2.5 text-slate-500">40.0 – 50.0 %</td>
                  <td className="py-2.5"><Badge variant="emerald">NORMAL</Badge></td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Absolute Neutrophil Count (ANC)</td>
                  <td className="py-2.5 font-bold font-mono text-amber-700">8,400 /uL</td>
                  <td className="py-2.5 text-slate-500">2,000 – 7,000 /uL</td>
                  <td className="py-2.5"><Badge variant="amber">ELEVATED</Badge></td>
                </tr>
              </tbody>
            </table>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <div>Consultant Pathologist: <b>Dr. Praveen Yadav (MD, Pathology)</b></div>
              <div className="text-emerald-700 font-semibold flex items-center">
                <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                Digitally signed and released to EHR
              </div>
            </div>
          </div>
        </div>

        {/* Report 2: Diabetes & Kidney Function */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="font-bold text-xs text-slate-900">Blood Glucose & Glycemic Index</span>
              <Badge variant="amber">FAIR CONTROL</Badge>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-50">
                <span className="text-slate-600">Fasting Plasma Glucose (FPG)</span>
                <span className="font-bold font-mono text-amber-700">142 mg/dL (70 - 100)</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-600">HbA1c (Glycated Hemoglobin)</span>
                <span className="font-bold font-mono text-amber-700">7.2 % (Target: &lt; 7.0%)</span>
              </div>
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="font-bold text-xs text-slate-900">Renal Function Test (KFT)</span>
              <Badge variant="emerald">NORMAL</Badge>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-50">
                <span className="text-slate-600">Serum Creatinine</span>
                <span className="font-bold font-mono text-slate-900">1.0 mg/dL (0.7 - 1.2)</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-600">Blood Urea</span>
                <span className="font-bold font-mono text-slate-900">28 mg/dL (15 - 45)</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // 3. Patient Radiology Reports Portal
  const renderPatientRadiology = () => {
    return (
      <div className="space-y-5">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <Scan className="w-4 h-4 text-indigo-600" />
              <span>Diagnostic Imaging & Radiological Reports</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Radio-diagnosis & PACS Imaging Service • UPUMS Saifai
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5 mr-1.5" />
            Print Official Report
          </Button>
        </div>

        {/* Study 1: Chest X-Ray PA View */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 bg-indigo-50/50 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-xs text-slate-900">Digital Chest Radiography (X-Ray PA View)</div>
              <div className="text-[11px] text-slate-500 font-mono">Accession No: RAD-2024-00912 • Modality: CR/DX • Date: 18 Oct 2024</div>
            </div>
            <Badge variant="emerald">FINAL REPORT SIGNED</Badge>
          </div>

          <div className="p-5 text-xs space-y-4">
            <div>
              <div className="font-bold text-slate-700 text-[11px] uppercase tracking-wider mb-1">Clinical Indication:</div>
              <div className="text-slate-800 bg-slate-50 p-2.5 rounded border border-slate-200">
                Patient presented with persistent fever x 4 days, productive cough with purulent sputum, and right lower zone crackles.
              </div>
            </div>

            <div>
              <div className="font-bold text-slate-700 text-[11px] uppercase tracking-wider mb-1">Radiological Findings:</div>
              <div className="text-slate-800 space-y-1.5 leading-relaxed">
                <p>• Patchy alveolar parenchymal opacification/consolidation is demonstrated in the right lower lung zone.</p>
                <p>• Trachea is midline. Both hila appear normal in size and density.</p>
                <p>• Both costophrenic and cardiophrenic angles are sharp and clear. No evidence of pleural effusion.</p>
                <p>• Cardiothoracic ratio (CTR) is within normal limits (&lt; 0.50).</p>
                <p>• Visualized bony cage (ribs, clavicles) and soft tissue planes appear unremarkable.</p>
              </div>
            </div>

            <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
              <div className="font-bold text-amber-900 mb-0.5">Radiological Impression:</div>
              <div className="text-amber-800 font-medium">
                Findings are consistent with acute right lower lobe community-acquired pneumonia (CAP). Clinical correlation and therapeutic antibiotic coverage recommended.
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <div>Reporting Radiologist: <b>Dr. Neha Agarwal (MD Radio-diagnosis)</b></div>
              <div className="text-emerald-700 font-semibold flex items-center">
                <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                Verified & Electronically Authenticated
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // 4. Patient Prescriptions & Medication Schedule Portal
  const renderPatientPharmacy = () => {
    return (
      <div className="space-y-5">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <Pill className="w-4 h-4 text-amber-600" />
              <span>My Active Prescriptions & Medication Schedule</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Dispensed by UPUMS Central Hospital Pharmacy • Dr. S. K. Sharma (MD, General Medicine)
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5 mr-1.5" />
            Print Prescriptions
          </Button>
        </div>

        {/* Prescription List */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            {
              name: 'Tab. Augmentin 625mg',
              generic: 'Amoxicillin 500mg + Potassium Clavulanate 125mg',
              dose: '1 Tablet',
              route: 'Oral',
              duration: '7 Days',
              schedule: 'Morning (1) • Afternoon (1) • Night (1)',
              timing: 'After meals with a glass of water',
              caution: 'Complete the entire 7-day course even if fever resolves completely.',
              batch: 'AUG-2024-09 (Exp: 12/2026)',
              status: 'DISPENSED',
            },
            {
              name: 'Tab. Paracetamol 650mg (Dolo 650)',
              generic: 'Paracetamol 650mg IP',
              dose: '1 Tablet',
              route: 'Oral',
              duration: 'SOS / 3 Days',
              schedule: 'As needed for fever > 100°F (Max 3 tabs/day)',
              timing: 'After food',
              caution: 'Keep minimum 6 hours gap between two doses. Do not exceed 3 grams daily.',
              batch: 'PCM-2024-11 (Exp: 08/2026)',
              status: 'DISPENSED',
            },
            {
              name: 'Tab. Metformin 500mg SR',
              generic: 'Metformin Hydrochloride Prolonged-Release',
              dose: '1 Tablet',
              route: 'Oral',
              duration: '30 Days',
              schedule: 'Morning (1) • Night (1)',
              timing: 'With or immediately after main meals',
              caution: 'Chronic medication for blood sugar control. Do not skip doses.',
              batch: 'MET-2024-04 (Exp: 05/2027)',
              status: 'DISPENSED',
            },
            {
              name: 'Tab. Telmisartan 40mg',
              generic: 'Telmisartan 40mg IP',
              dose: '1 Tablet',
              route: 'Oral',
              duration: '30 Days',
              schedule: 'Morning (1)',
              timing: 'Fixed time in the morning after breakfast',
              caution: 'For blood pressure maintenance. Regular monitoring recommended.',
              batch: 'TEL-2024-02 (Exp: 01/2027)',
              status: 'DISPENSED',
            },
          ].map((med, idx) => (
            <div key={idx} className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="font-bold text-xs text-slate-900">{med.name}</h4>
                  <div className="text-[11px] text-slate-500 font-mono">{med.generic}</div>
                </div>
                <Badge variant="emerald">{med.status}</Badge>
              </div>

              <div className="p-2.5 bg-slate-50 rounded-lg text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500 font-semibold">Dosage Schedule:</span>
                  <span className="font-bold text-indigo-700">{med.schedule}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Instructions:</span>
                  <span className="text-slate-700 font-medium">{med.timing}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Duration:</span>
                  <span className="text-slate-700 font-medium">{med.duration}</span>
                </div>
              </div>

              <div className="text-[11px] text-amber-800 bg-amber-50/70 p-2 rounded border border-amber-100 flex items-start space-x-1">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>{med.caution}</span>
              </div>

              <div className="text-[10px] text-slate-400 font-mono">
                Dispensed Batch: {med.batch}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // 5. Patient Billing, Invoices & Cashless Receipts Portal
  const renderPatientBilling = () => {
    return (
      <div className="space-y-5">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <CreditCard className="w-4 h-4 text-emerald-600" />
              <span>My Hospital Invoices & Official Payment Receipts</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Central Cashier & Ayushman Bharat Golden Card Desk • UPUMS Saifai
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5 mr-1.5" />
            Print Official Receipt
          </Button>
        </div>

        {/* Invoice Card */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 bg-emerald-50/50 border-b border-emerald-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-xs text-slate-900">Hospital Tax Invoice #INV-2024-00109</div>
              <div className="text-[11px] text-slate-500 font-mono">
                Encounter: ENC-201 • Date: 18 Oct 2024 • Scheme: Ayushman Bharat PM-JAY (100% Cashless)
              </div>
            </div>
            <Badge variant="emerald">PAID & SETTLED</Badge>
          </div>

          <div className="p-5 text-xs">
            <table className="w-full">
              <thead>
                <tr className="border-b text-slate-500 text-[11px] uppercase tracking-wider text-left">
                  <th className="pb-2">Service / Procedure Description</th>
                  <th className="pb-2">Department</th>
                  <th className="pb-2">Tariff Code</th>
                  <th className="pb-2 text-right">Standard Rate</th>
                  <th className="pb-2 text-right">Scheme Subsidy</th>
                  <th className="pb-2 text-right">Patient Payable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Specialist OPD Consultation (Dr. S. K. Sharma)</td>
                  <td className="py-2.5 text-slate-600">General Medicine</td>
                  <td className="py-2.5 font-mono text-slate-400">SRV-OPD-001</td>
                  <td className="py-2.5 text-right font-mono text-slate-900">₹250.00</td>
                  <td className="py-2.5 text-right font-mono text-emerald-600">-₹250.00</td>
                  <td className="py-2.5 text-right font-mono font-bold text-slate-900">₹0.00</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Complete Blood Count (CBC) with Differential</td>
                  <td className="py-2.5 text-slate-600">Pathology</td>
                  <td className="py-2.5 font-mono text-slate-400">LAB-CBC-001</td>
                  <td className="py-2.5 text-right font-mono text-slate-900">₹350.00</td>
                  <td className="py-2.5 text-right font-mono text-emerald-600">-₹350.00</td>
                  <td className="py-2.5 text-right font-mono font-bold text-slate-900">₹0.00</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Digital Chest Radiography (X-Ray PA View)</td>
                  <td className="py-2.5 text-slate-600">Radio-diagnosis</td>
                  <td className="py-2.5 font-mono text-slate-400">RAD-CXR-001</td>
                  <td className="py-2.5 text-right font-mono text-slate-900">₹450.00</td>
                  <td className="py-2.5 text-right font-mono text-emerald-600">-₹450.00</td>
                  <td className="py-2.5 text-right font-mono font-bold text-slate-900">₹0.00</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-semibold text-slate-900">Pharmacy Dispensation (Antibiotics & Analgesics)</td>
                  <td className="py-2.5 text-slate-600">Dispensary</td>
                  <td className="py-2.5 font-mono text-slate-400">PHARM-DISP-109</td>
                  <td className="py-2.5 text-right font-mono text-slate-900">₹820.00</td>
                  <td className="py-2.5 text-right font-mono text-emerald-600">-₹820.00</td>
                  <td className="py-2.5 text-right font-mono font-bold text-slate-900">₹0.00</td>
                </tr>
              </tbody>
            </table>

            {/* Financial Summary */}
            <div className="mt-4 pt-4 border-t border-slate-200 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
              <div className="text-[11px] text-slate-500 space-y-1">
                <div>Scheme Name: <b>Ayushman Bharat - PM-JAY (UP Golden Card)</b></div>
                <div>Card Reference: <b className="font-mono">AB-PMJAY-99238120</b></div>
                <div>Billing Officer: Rajesh Gupta • Counter #02</div>
              </div>

              <div className="w-full md:w-64 space-y-1.5 text-right">
                <div className="flex justify-between text-slate-600">
                  <span>Gross Hospital Charges:</span>
                  <span className="font-mono font-bold">₹1,870.00</span>
                </div>
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>PM-JAY Scheme Subsidy:</span>
                  <span className="font-mono">-₹1,870.00</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t">
                  <span>Net Patient Payable:</span>
                  <span className="font-mono text-emerald-700">₹0.00 (NIL)</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // 6. Patient Clinical Encounters Timeline Portal
  const renderPatientEncounters = () => {
    return (
      <div className="space-y-5">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <Activity className="w-4 h-4 text-purple-600" />
              <span>My Longitudinal Clinical Visits & Encounters</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chronological medical history verified across outpatient, emergency, and inpatient episodes
            </p>
          </div>
        </div>

        <div className="space-y-4">
          {[
            {
              title: 'Outpatient Consultation — General Medicine',
              date: '18 Oct 2024',
              doctor: 'Dr. S. K. Sharma (MD, General Medicine)',
              dept: 'OPD Room 104',
              type: 'OUTPATIENT',
              complaints: 'High fever with chills x 4 days, productive cough with yellowish phlegm, mild shortness of breath.',
              diagnosis: 'J18.9 — Acute Community-Acquired Pneumonia (CAP)',
              plan: '7-day course of Augmentin 625mg TID, Paracetamol 650mg SOS. CBC and Chest X-Ray performed. Follow-up after 14 days.',
            },
            {
              title: 'Routine Diabetes & Hypertension Review',
              date: '12 Sep 2024',
              doctor: 'Dr. S. K. Sharma (MD, General Medicine)',
              dept: 'OPD Room 104',
              type: 'FOLLOW_UP',
              complaints: 'Routine review for chronic diabetes mellitus and hypertension management.',
              diagnosis: 'E11.9 — Type 2 Diabetes Mellitus & I10 — Essential Hypertension',
              plan: 'Fasting blood sugar 142 mg/dL. Continue Tab. Metformin 500mg SR BD and Tab. Telmisartan 40mg OD. Dietary counseling provided.',
            },
            {
              title: 'Emergency Observation Attendance',
              date: '04 Jul 2024',
              doctor: 'Dr. A. Verma (Emergency Medical Officer)',
              dept: 'UPUMS Trauma Centre & Emergency Ward',
              type: 'EMERGENCY',
              complaints: 'Sudden onset acute epigastric burning pain with nausea following NSAID intake.',
              diagnosis: 'K29.0 — Acute Gastritis',
              plan: 'IV Pantoprazole 40mg given stat. Oral mucosal antacid prescribed. Symptoms settled within 3 hours. Discharged in hemodynamically stable condition.',
            },
          ].map((enc, i) => (
            <div key={i} className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <h4 className="font-bold text-xs text-slate-900">{enc.title}</h4>
                  <div className="text-[11px] text-slate-500 font-medium">
                    {enc.date} • {enc.doctor} • {enc.dept}
                  </div>
                </div>
                <Badge variant={enc.type === 'EMERGENCY' ? 'rose' : enc.type === 'OUTPATIENT' ? 'blue' : 'purple'}>
                  {enc.type}
                </Badge>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-slate-50 rounded-lg space-y-1">
                  <div className="font-semibold text-slate-500 text-[11px]">Chief Complaints:</div>
                  <div className="text-slate-800">{enc.complaints}</div>
                </div>
                <div className="p-3 bg-blue-50/50 rounded-lg space-y-1">
                  <div className="font-semibold text-blue-800 text-[11px]">Primary Clinical Diagnosis:</div>
                  <div className="text-blue-950 font-bold">{enc.diagnosis}</div>
                </div>
              </div>

              <div className="p-3 bg-emerald-50/50 rounded-lg border border-emerald-100 text-xs space-y-1">
                <div className="font-semibold text-emerald-800 text-[11px]">Clinical Advice & Treatment Plan:</div>
                <div className="text-emerald-950">{enc.plan}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // 7. Role Access Restriction Guard
  const renderAccessRestricted = (allowedRoles: string[]) => {
    const handleJumpToHome = () => {
      if (isPatient) {
        router.push('/patients');
      } else if (user?.roles.includes(SYSTEM_ROLES.NURSE)) {
        router.push('/nursing');
      } else if (user?.roles.includes(SYSTEM_ROLES.BILLING_OPERATOR)) {
        router.push('/billing');
      } else if (user?.roles.includes(SYSTEM_ROLES.LAB_TECHNICIAN)) {
        router.push('/lab');
      } else if (user?.roles.includes(SYSTEM_ROLES.RADIOLOGIST)) {
        router.push('/radiology');
      } else if (user?.roles.includes(SYSTEM_ROLES.PHARMACIST)) {
        router.push('/pharmacy');
      } else if (user?.roles.includes(SYSTEM_ROLES.OT_STAFF)) {
        router.push('/ot');
      } else if (user?.roles.includes(SYSTEM_ROLES.HOSPITAL_LEADERSHIP)) {
        router.push('/analytics');
      } else {
        router.push('/opd');
      }
    };

    return (
      <div className="bg-white rounded-xl border border-rose-200 p-8 text-center max-w-2xl mx-auto my-12 shadow-sm space-y-4">
        <div className="w-16 h-16 bg-rose-50 text-rose-600 rounded-full flex items-center justify-center mx-auto border border-rose-200">
          <ShieldAlert className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <h2 className="text-lg font-bold text-slate-900">
            Workstation Access Restricted
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            You are currently signed in as <b className="text-slate-900">{user?.fullName || 'Hospital User'}</b> with the active role profile:{' '}
            <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
              {user?.roles.join(', ') || 'Unassigned'}
            </span>.
          </p>
          <p className="text-xs text-slate-500">
            The <b className="text-slate-800">{moduleSlug.toUpperCase()}</b> module is reserved for authorized operational roles:{' '}
            <span className="font-semibold text-slate-700">{allowedRoles.join(' • ')}</span>.
          </p>
        </div>

        <div className="pt-3 flex justify-center space-x-3">
          <Button variant="primary" size="sm" onClick={handleJumpToHome}>
            {isPatient ? 'Go to My Health Profile' : 'Go to My Assigned Workstation'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => router.push('/')}>
            Hospital Main Page
          </Button>
        </div>
      </div>
    );
  };

  // Router dispatcher with Strict Role Enforcement
  const renderCurrentWorkstation = () => {
    const MODULE_ALLOWED_ROLES: Record<string, string[]> = {
      opd: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'HOSPITAL_LEADERSHIP'],
      emergency: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'REGISTRATION_DESK', 'ICU_STAFF'],
      ipd: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'REGISTRATION_DESK', 'OT_STAFF', 'ICU_STAFF', 'HOSPITAL_LEADERSHIP'],
      nursing: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'NURSE', 'DOCTOR'],
      icu: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'ICU_STAFF'],
      ot: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'OT_STAFF'],
      discharge: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'HOSPITAL_LEADERSHIP'],
      lab: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'LAB_TECHNICIAN', 'PATIENT'],
      radiology: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'RADIOLOGIST', 'PATIENT'],
      pharmacy: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'PHARMACIST', 'PATIENT'],
      billing: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'BILLING_OPERATOR', 'HOSPITAL_LEADERSHIP', 'PATIENT'],
      appointments: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'REGISTRATION_DESK', 'PATIENT'],
      encounters: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'REGISTRATION_DESK', 'BILLING_OPERATOR', 'OT_STAFF', 'ICU_STAFF', 'HOSPITAL_LEADERSHIP', 'PATIENT'],
      analytics: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'BILLING_OPERATOR', 'HOSPITAL_LEADERSHIP'],
      reports: ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'BILLING_OPERATOR', 'DOCTOR', 'HOSPITAL_LEADERSHIP'],
    };

    const allowedRoles = MODULE_ALLOWED_ROLES[moduleSlug] || ['SUPER_ADMIN', 'HOSPITAL_ADMIN'];
    const isSuperAdmin = Boolean(
      user?.roles.some((r) => r === SYSTEM_ROLES.SUPER_ADMIN || r === SYSTEM_ROLES.HOSPITAL_ADMIN) ||
      user?.permissions?.includes('*')
    );
    const hasAccess = isSuperAdmin || Boolean(user?.roles.some((r) => allowedRoles.includes(r)));

    if (!hasAccess) {
      return renderAccessRestricted(allowedRoles);
    }

    // Patient Role Workstations
    if (isPatient) {
      switch (moduleSlug) {
        case 'appointments':
          return renderPatientAppointments();
        case 'lab':
          return renderPatientLab();
        case 'radiology':
          return renderPatientRadiology();
        case 'pharmacy':
          return renderPatientPharmacy();
        case 'billing':
          return renderPatientBilling();
        case 'encounters':
          return renderPatientEncounters();
        default:
          return renderAccessRestricted(['DOCTOR', 'NURSE', 'STAFF']);
      }
    }

    // Staff Clinical & Operational Workstations
    switch (moduleSlug) {
      case 'opd':
        return renderOpdWorkstation();
      case 'appointments':
        return renderAppointmentsWorkstation();
      case 'emergency':
        return renderEmergencyWorkstation();
      case 'ipd':
        return renderIpdWorkstation();
      case 'nursing':
        return renderNursingWorkstation();
      case 'lab':
        return renderLabWorkstation();
      case 'radiology':
        return renderRadiologyWorkstation();
      case 'pharmacy':
        return renderPharmacyWorkstation();
      case 'billing':
        return renderBillingWorkstation();
      case 'analytics':
      case 'reports':
        return renderAnalyticsWorkstation();
      case 'ot':
        return (
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
              <Scissors className="w-4 h-4 text-indigo-600" />
              <span>Operation Theatres & Surgical Suite</span>
            </h3>
            <div className="space-y-3">
              {store.otBookings.map((b) => (
                <div key={b.id} className="p-4 bg-indigo-50/50 rounded-xl border border-indigo-100 text-xs space-y-2">
                  <div className="flex items-center justify-between font-bold">
                    <span>{b.procedureName}</span>
                    <Badge variant="amber">{b.status}</Badge>
                  </div>
                  <div className="text-slate-600">Patient: {b.patientName} • {b.otRoom}</div>
                  <div className="p-2 bg-white rounded border text-slate-700">Notes: {b.operativeNotes}</div>
                </div>
              ))}
            </div>
          </div>
        );
      case 'discharge':
        return (
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" />
              <span>Discharge Workflow & Summary Generator</span>
            </h3>
            <p className="text-xs text-slate-600">
              Auto-assembles clinical diagnoses, procedures, and discharge medications from active patient encounter records.
            </p>
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="w-4 h-4 mr-1.5" />
              Print Official Discharge Summary
            </Button>
          </div>
        );
      case 'encounters':
        return (
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
              <Activity className="w-4 h-4 text-blue-600" />
              <span>Unified Clinical Encounters Registry</span>
            </h3>
            <div className="space-y-2 text-xs">
              {store.patients.map((pat) => (
                <div key={pat.id} className="p-3 bg-slate-50 rounded-lg border flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-900">{pat.name}</span>
                    <span className="text-slate-400 font-mono ml-2">Encounter ID: {pat.currentEncounterId || 'ENC-ACTIVE'}</span>
                  </div>
                  <Button size="xs" variant="outline" onClick={() => router.push(`/patients/${pat.id}`)}>
                    View Longitudinal 360
                  </Button>
                </div>
              ))}
            </div>
          </div>
        );
      default:
        return renderOpdWorkstation();
    }
  };

  const getPageHeader = () => {
    if (isPatient) {
      const titles: Record<string, { title: string; subtitle: string }> = {
        appointments: {
          title: 'My Appointments & OPD Tokens',
          subtitle: 'Book doctor appointments and track real-time queue status at UPUMS Saifai',
        },
        lab: {
          title: 'My Diagnostic & Pathology Reports',
          subtitle: 'Verified biochemical, hematology, and clinical pathology results',
        },
        radiology: {
          title: 'My Diagnostic Imaging & Scan Reports',
          subtitle: 'Authentic digital X-Ray, Ultrasound, CT and MRI findings',
        },
        pharmacy: {
          title: 'My Prescriptions & Medicines',
          subtitle: 'Prescribed drug regimens, daily dosage instructions, and dispensing status',
        },
        billing: {
          title: 'My Hospital Bills & Receipts',
          subtitle: 'Invoices, Ayushman Bharat PM-JAY cashless subsidy, and payment receipts',
        },
        encounters: {
          title: 'My Clinical Visits Timeline',
          subtitle: 'Longitudinal record of your consultations, diagnoses, and hospital care',
        },
      };
      return (
        titles[moduleSlug] || {
          title: `${moduleSlug.toUpperCase()} Portal`,
          subtitle: 'Personal Digital Health Record verified by Uttar Pradesh University of Medical Sciences',
        }
      );
    }

    return {
      title: `${moduleSlug.toUpperCase()} Workstation`,
      subtitle: 'Connected to central Patient Master, Encounters, and Role-Based Workflow engine',
    };
  };

  const pageHeader = getPageHeader();

  return (
    <ProtectedRoute>
      <PageContainer
        title={pageHeader.title}
        subtitle={pageHeader.subtitle}
      >
        {successMessage && (
          <div className="mb-4">
            <AlertBanner type="success" title="Workflow Updated" message={successMessage} />
          </div>
        )}

        {renderCurrentWorkstation()}
      </PageContainer>
    </ProtectedRoute>
  );
}
