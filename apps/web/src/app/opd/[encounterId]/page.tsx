'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, FLAG_LABEL, FLAG_STYLE, type CatalogueTest, type LabOrderRow, type RadiologyRow } from '../../../lib/api';
import { AlertCircle, AlertTriangle, Plus, Trash2, Printer, CheckCircle2 } from 'lucide-react';

interface Consultation {
  encounter: {
    id: string;
    encounterNumber: string;
    type: string;
    status: string;
    department: string;
    reasonForVisit: string;
    startTime: string;
    doctor: { name: string } | null;
    advice: string | null;
    followUpDate: string | null;
  };
  appointment: { tokenNumber: number; status: string } | null;
  patient: {
    id: string;
    uhid: string;
    name: string;
    gender: string;
    dateOfBirth: string;
    bloodGroup: string;
    allergies: Array<{ allergen: string; severity: string; reaction: string | null }>;
  };
  vitals: Array<{
    id: string;
    recordedAt: string;
    heartRate: number | null;
    bloodPressureSystolic: number | null;
    bloodPressureDiastolic: number | null;
    respiratoryRate: number | null;
    temperature: number | null;
    spo2: number | null;
    weightKg: number | null;
    heightCm: number | null;
    bmi: number | null;
  }>;
  note: { chiefComplaint: string | null; history: string | null; examination: string | null; plan: string | null } | null;
  diagnoses: Array<{ id: string; icd10Code: string; name: string; type: string }>;
  prescriptions: Array<{
    id: string;
    prescriptionNumber: string;
    notes: string | null;
    items: Array<{ medicineName: string; dosage: string; frequency: string; durationDays: number; route: string; instructions: string | null }>;
  }>;
}

const ageFrom = (dob: string) => {
  const b = new Date(dob);
  const n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a;
};

const input = 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm';
const label = 'block text-xs font-semibold text-slate-600 mb-1';

export default function ConsultationPage() {
  const { encounterId } = useParams<{ encounterId: string }>();
  const router = useRouter();
  const { apiFetch, hasPermission } = useAuth();
  const [data, setData] = useState<Consultation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canPrescribe = hasPermission('ENCOUNTER.CREATE') && hasPermission('ENCOUNTER.UPDATE');

  const load = useCallback(async () => {
    try {
      setData(await apiJson<Consultation>(apiFetch, `/opd/encounters/${encounterId}`));
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, encounterId]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (path: string, method: string, json: unknown, ok: string) => {
    setError(null);
    setNotice(null);
    try {
      setData(await apiJson<Consultation>(apiFetch, `/opd/encounters/${encounterId}${path}`, { method, json }));
      setNotice(ok);
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    }
  };

  if (!data) {
    return (
      <ProtectedRoute requiredPermissions={['OPD.ACCESS']}>
        <PageContainer title="Consultation">{error ? <div className="p-3 bg-rose-50 text-rose-700 rounded-lg text-sm">{error}</div> : 'Loading…'}</PageContainer>
      </ProtectedRoute>
    );
  }

  const done = data.encounter.status === 'COMPLETED';
  const emergency = data.encounter.type === 'EMERGENCY';
  // Inpatient stays and emergency cases are closed from their own screens (discharge / disposition).
  const inpatient = data.encounter.type === 'IPD' || emergency;
  const p = data.patient;

  return (
    <ProtectedRoute requiredPermissions={['OPD.ACCESS']}>
      <PageContainer
        title={emergency ? 'Emergency notes, orders & medicines' : inpatient ? 'Inpatient orders & investigations' : `Consultation · Token ${data.appointment?.tokenNumber ?? '—'}`}
        subtitle={`${data.encounter.encounterNumber} · ${data.encounter.department} · ${data.encounter.reasonForVisit}`}
        breadcrumbs={emergency ? [{ label: 'Emergency', href: '/emergency' }, { label: 'Orders', current: true }] : inpatient ? [{ label: 'IPD', href: '/ipd' }, { label: 'Orders', current: true }] : [{ label: 'OPD', href: '/opd' }, { label: 'Consultation', current: true }]}
        actions={
          <div className="flex gap-2 print:hidden">
            <Button variant="outline" size="sm" onClick={() => (inpatient ? router.back() : router.push('/opd'))}>{emergency ? 'Back to case' : inpatient ? 'Back to chart' : 'Back to queue'}</Button>
            {data.prescriptions.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5 mr-1.5" /> Print prescription
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-x-8 gap-y-1 text-sm">
            <div><span className="text-slate-500">Patient </span><b>{p.name}</b></div>
            <div><span className="text-slate-500">UHID </span><span className="font-mono">{p.uhid}</span></div>
            <div><span className="text-slate-500">Age/Sex </span>{ageFrom(p.dateOfBirth)}y / {p.gender.charAt(0)}</div>
            <div><span className="text-slate-500">Blood group </span>{p.bloodGroup.replace('_POSITIVE', '+').replace('_NEGATIVE', '-')}</div>
          </div>
          {p.allergies.length > 0 && (
            <div role="alert" className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-800 text-sm flex gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5" />
              <span>
                <b>Allergies:</b> {p.allergies.map((a) => `${a.allergen} (${a.severity.toLowerCase()})`).join(', ')}
              </span>
            </div>
          )}
          {done && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm flex gap-2">
              <CheckCircle2 className="w-4 h-4 mt-0.5" /> {emergency ? 'Emergency case closed.' : inpatient ? 'Patient discharged.' : 'Consultation completed.'} The record is now read-only.
            </div>
          )}
          {error && (
            <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2 print:hidden">
              <AlertCircle className="w-4 h-4 mt-0.5" /> {error}
            </div>
          )}
          {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm print:hidden">{notice}</div>}

          <div className="grid lg:grid-cols-2 gap-4 print:hidden">
            <VitalsCard data={data} disabled={done} onSave={(v) => run('/vitals', 'POST', v, 'Vitals saved')} />
            {canPrescribe && <NoteCard data={data} disabled={done} onSave={(n) => run('/note', 'PUT', n, 'Notes saved')} />}
          </div>

          {canPrescribe && (
            <div className="grid lg:grid-cols-2 gap-4 print:hidden">
              <DiagnosisCard
                data={data}
                disabled={done}
                onAdd={(d) => run('/diagnoses', 'POST', d, 'Diagnosis added')}
                onRemove={(id) => run(`/diagnoses/${id}`, 'DELETE', undefined, 'Diagnosis removed')}
              />
              <PrescriptionCard data={data} disabled={done} onSave={(rx) => run('/prescriptions', 'POST', rx, 'Prescription saved')} />
            </div>
          )}

          {canPrescribe && <InvestigationsCard encounterId={encounterId} disabled={done} />}

          {canPrescribe && !done && !inpatient && (
            <CompleteCard onComplete={(c) => run('/complete', 'POST', c, 'Consultation completed').then((ok) => ok && router.push('/opd'))} />
          )}

          {/* Printable prescription */}
          <div className="hidden print:block text-sm">
            <h2 className="text-lg font-bold">Prescription</h2>
            <p>{p.name} · {p.uhid} · {ageFrom(p.dateOfBirth)}y/{p.gender.charAt(0)} · {new Date(data.encounter.startTime).toLocaleDateString()}</p>
            <p>Doctor: {data.encounter.doctor?.name ?? ''}</p>
            <p className="mt-2"><b>Diagnosis:</b> {data.diagnoses.map((d) => `${d.name} (${d.icd10Code})`).join('; ')}</p>
            {data.prescriptions.map((rx) => (
              <div key={rx.id} className="mt-2">
                <b>{rx.prescriptionNumber}</b>
                <ol className="list-decimal ml-5">
                  {rx.items.map((i, k) => (
                    <li key={k}>{i.medicineName} {i.dosage} — {i.frequency} × {i.durationDays} days{i.instructions ? ` (${i.instructions})` : ''}</li>
                  ))}
                </ol>
              </div>
            ))}
            {data.encounter.advice && <p className="mt-2"><b>Advice:</b> {data.encounter.advice}</p>}
            {data.encounter.followUpDate && <p><b>Follow-up:</b> {data.encounter.followUpDate}</p>}
          </div>
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <h2 className="text-sm font-bold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

function VitalsCard({ data, disabled, onSave }: { data: Consultation; disabled: boolean; onSave: (v: Record<string, number | null>) => Promise<boolean> }) {
  const fields = [
    ['bloodPressureSystolic', 'BP systolic'],
    ['bloodPressureDiastolic', 'BP diastolic'],
    ['heartRate', 'Pulse /min'],
    ['temperature', 'Temp °C/°F'],
    ['spo2', 'SpO₂ %'],
    ['respiratoryRate', 'Resp. rate'],
    ['weightKg', 'Weight kg'],
    ['heightCm', 'Height cm'],
  ] as const;
  const [v, setV] = useState<Record<string, string>>({});
  const last = data.vitals[0];
  const save = async () => {
    const body: Record<string, number | null> = {};
    for (const [k] of fields) body[k] = v[k] ? Number(v[k]) : null;
    if (await onSave(body)) setV({});
  };
  return (
    <Card title="Vitals">
      {last && (
        <p className="text-xs text-slate-600">
          Last: BP {last.bloodPressureSystolic ?? '—'}/{last.bloodPressureDiastolic ?? '—'} · Pulse {last.heartRate ?? '—'} · Temp {last.temperature ?? '—'} · SpO₂{' '}
          {last.spo2 ?? '—'} · Wt {last.weightKg ?? '—'} · BMI {last.bmi ?? '—'} ({new Date(last.recordedAt).toLocaleTimeString()})
        </p>
      )}
      {!disabled && (
        <>
          <div className="grid grid-cols-4 gap-2">
            {fields.map(([k, l]) => (
              <label key={k}>
                <span className={label}>{l}</span>
                <input inputMode="decimal" className={input} value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^0-9.]/g, '') })} />
              </label>
            ))}
          </div>
          <Button size="sm" variant="primary" onClick={save}>Save vitals</Button>
        </>
      )}
    </Card>
  );
}

function NoteCard({ data, disabled, onSave }: { data: Consultation; disabled: boolean; onSave: (n: Record<string, string>) => Promise<boolean> }) {
  const [n, setN] = useState({
    chiefComplaint: data.note?.chiefComplaint || data.encounter.reasonForVisit || '',
    history: data.note?.history || '',
    examination: data.note?.examination || '',
    plan: data.note?.plan || '',
  });
  return (
    <Card title="Clinical notes">
      {(['chiefComplaint', 'history', 'examination', 'plan'] as const).map((k) => (
        <label key={k} className="block">
          <span className={label}>{{ chiefComplaint: 'Chief complaint', history: 'History', examination: 'Examination', plan: 'Plan' }[k]}</span>
          <textarea disabled={disabled} rows={k === 'chiefComplaint' ? 1 : 2} className={input} value={n[k]} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
        </label>
      ))}
      {!disabled && <Button size="sm" variant="primary" onClick={() => onSave(n)}>Save notes</Button>}
    </Card>
  );
}

function DiagnosisCard({
  data,
  disabled,
  onAdd,
  onRemove,
}: {
  data: Consultation;
  disabled: boolean;
  onAdd: (d: { icd10Code: string; name: string; type: string }) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
}) {
  const [d, setD] = useState({ icd10Code: '', name: '', type: 'PROVISIONAL' });
  return (
    <Card title="Diagnosis">
      <ul className="text-sm space-y-1">
        {data.diagnoses.length === 0 && <li className="text-slate-500">None yet.</li>}
        {data.diagnoses.map((x) => (
          <li key={x.id} className="flex justify-between items-center">
            <span>
              {x.name} <span className="font-mono text-xs text-slate-500">{x.icd10Code}</span>{' '}
              <span className="text-xs text-slate-500">{x.type.toLowerCase()}</span>
            </span>
            {!disabled && (
              <button type="button" aria-label={`Remove ${x.name}`} onClick={() => onRemove(x.id)} className="text-rose-600 p-1">
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!disabled && (
        <div className="grid grid-cols-6 gap-2 items-end">
          <label className="col-span-1"><span className={label}>ICD-10</span><input className={input} value={d.icd10Code} onChange={(e) => setD({ ...d, icd10Code: e.target.value })} /></label>
          <label className="col-span-3"><span className={label}>Diagnosis</span><input className={input} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
          <label className="col-span-2">
            <span className={label}>Type</span>
            <select className={input} value={d.type} onChange={(e) => setD({ ...d, type: e.target.value })}>
              <option value="PROVISIONAL">Provisional</option>
              <option value="FINAL">Final</option>
              <option value="DIFFERENTIAL">Differential</option>
            </select>
          </label>
          <div className="col-span-6">
            <Button size="sm" variant="primary" onClick={async () => (await onAdd(d)) && setD({ icd10Code: '', name: '', type: 'PROVISIONAL' })}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add diagnosis
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

type RxItem = { medicineName: string; dosage: string; frequency: string; durationDays: string; instructions: string };
const emptyItem = (): RxItem => ({ medicineName: '', dosage: '', frequency: '', durationDays: '', instructions: '' });

function PrescriptionCard({ data, disabled, onSave }: { data: Consultation; disabled: boolean; onSave: (rx: unknown) => Promise<boolean> }) {
  const [items, setItems] = useState<RxItem[]>([emptyItem()]);
  const [notes, setNotes] = useState('');
  const save = async () => {
    const rows = items.filter((i) => i.medicineName.trim());
    const ok = await onSave({
      items: rows.map((i) => ({
        medicineName: i.medicineName.trim(),
        dosage: i.dosage.trim(),
        frequency: i.frequency.trim(),
        durationDays: Number(i.durationDays),
        instructions: i.instructions.trim() || null,
      })),
      notes: notes.trim() || null,
    });
    if (ok) {
      setItems([emptyItem()]);
      setNotes('');
    }
  };
  return (
    <Card title="Prescription">
      {data.prescriptions.map((rx) => (
        <div key={rx.id} className="text-sm border border-slate-100 rounded-lg p-2">
          <div className="font-semibold">{rx.prescriptionNumber}</div>
          <ol className="list-decimal ml-5">
            {rx.items.map((i, k) => (
              <li key={k}>{i.medicineName} {i.dosage} — {i.frequency} × {i.durationDays}d{i.instructions ? ` (${i.instructions})` : ''}</li>
            ))}
          </ol>
        </div>
      ))}
      {!disabled && (
        <>
          {items.map((it, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-1.5">
              <input aria-label="Medicine" placeholder="Medicine" className={`${input} col-span-3`} value={it.medicineName} onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, medicineName: e.target.value } : x)))} />
              <input aria-label="Dose" placeholder="Dose" className={`${input} col-span-2`} value={it.dosage} onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, dosage: e.target.value } : x)))} />
              <input aria-label="Frequency" placeholder="1-0-1" className={`${input} col-span-2`} value={it.frequency} onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, frequency: e.target.value } : x)))} />
              <input aria-label="Days" placeholder="Days" inputMode="numeric" className={`${input} col-span-2`} value={it.durationDays} onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, durationDays: e.target.value.replace(/\D/g, '') } : x)))} />
              <input aria-label="Instructions" placeholder="After food" className={`${input} col-span-3`} value={it.instructions} onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, instructions: e.target.value } : x)))} />
            </div>
          ))}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setItems([...items, emptyItem()])}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add medicine
            </Button>
          </div>
          <input placeholder="Notes for patient (optional)" className={input} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <Button size="sm" variant="primary" onClick={save}>Save prescription</Button>
        </>
      )}
    </Card>
  );
}

function CompleteCard({ onComplete }: { onComplete: (c: { advice: string | null; followUpDate: string | null }) => void }) {
  const [advice, setAdvice] = useState('');
  const [followUp, setFollowUp] = useState('');
  return (
    <section className="bg-white border-2 border-emerald-200 rounded-xl p-4 space-y-3 print:hidden">
      <h2 className="text-sm font-bold text-slate-900">Complete consultation</h2>
      <div className="grid md:grid-cols-3 gap-3">
        <label className="md:col-span-2 block"><span className={label}>Advice to patient</span><textarea rows={2} className={input} value={advice} onChange={(e) => setAdvice(e.target.value)} /></label>
        <label className="block"><span className={label}>Follow-up date</span><input type="date" className={input} value={followUp} onChange={(e) => setFollowUp(e.target.value)} /></label>
      </div>
      <Button variant="primary" size="sm" onClick={() => onComplete({ advice: advice.trim() || null, followUpDate: followUp || null })}>
        <CheckCircle2 className="w-4 h-4 mr-1.5" /> Complete and close visit
      </Button>
    </section>
  );
}

function InvestigationsCard({ encounterId, disabled }: { encounterId: string; disabled: boolean }) {
  const { apiFetch } = useAuth();
  const [catalogue, setCatalogue] = useState<{ lab: CatalogueTest[]; imaging: CatalogueTest[] } | null>(null);
  const [orders, setOrders] = useState<{ lab: LabOrderRow[]; imaging: RadiologyRow[] } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [urgency, setUrgency] = useState('ROUTINE');
  const [imagingId, setImagingId] = useState('');
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setOrders(await apiJson(apiFetch, `/opd/encounters/${encounterId}/orders`));
  }, [apiFetch, encounterId]);

  useEffect(() => {
    apiJson<{ lab: CatalogueTest[]; imaging: CatalogueTest[] }>(apiFetch, '/opd/catalogue').then(setCatalogue).catch((e) => setError(e.message));
    load().catch((e) => setError(e.message));
  }, [apiFetch, load]);

  const orderLab = async () => {
    setError(null);
    try {
      await apiJson(apiFetch, `/opd/encounters/${encounterId}/lab-orders`, { method: 'POST', json: { investigationIds: selected, urgency } });
      setSelected([]);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };
  const orderImaging = async () => {
    setError(null);
    try {
      await apiJson(apiFetch, `/opd/encounters/${encounterId}/radiology-orders`, { method: 'POST', json: { investigationId: imagingId, urgency, clinicalNotes: clinicalNotes || null } });
      setImagingId('');
      setClinicalNotes('');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 print:hidden">
      <h2 className="text-sm font-bold text-slate-900">Investigations</h2>
      {error && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-700 text-xs">{error}</div>}

      {orders && (orders.lab.length > 0 || orders.imaging.length > 0) && (
        <div className="space-y-2 text-sm">
          {orders.lab.map((o) => (
            <div key={o.id} className="border border-slate-100 rounded-lg p-2">
              <div className="font-semibold">{o.orderNumber} <span className="text-xs text-slate-500">{o.status.replace('_', ' ')}</span></div>
              {o.items.map((i) => (
                <div key={i.id} className="ml-2">
                  {i.testName} — <span className="text-xs text-slate-500">{i.status.toLowerCase()}</span>
                  {i.status === 'VERIFIED' && (
                    <ul className="ml-4">
                      {i.results.map((r) => (
                        <li key={r.parameter} className={FLAG_STYLE[r.flag]}>
                          {r.parameter}: {r.value} {r.unit} {FLAG_LABEL[r.flag] && `(${FLAG_LABEL[r.flag]})`} <span className="text-xs text-slate-400">{r.referenceRange}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          ))}
          {orders.imaging.map((r) => (
            <div key={r.id} className="border border-slate-100 rounded-lg p-2">
              <div className="font-semibold">{r.procedureName} <span className="text-xs text-slate-500">{r.status.replace('_', ' ')}</span></div>
              {r.status === 'REPORTED' && <div className="ml-2"><b>Impression:</b> {r.impression}</div>}
            </div>
          ))}
        </div>
      )}

      {!disabled && catalogue && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div>
            <span className="block text-xs font-semibold text-slate-600 mb-1">Lab tests</span>
            <div className="flex flex-wrap gap-1.5">
              {catalogue.lab.map((t) => (
                <label key={t.id} className={`text-xs border rounded-md px-2 py-1 cursor-pointer ${selected.includes(t.id) ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200'}`}>
                  <input type="checkbox" className="sr-only" checked={selected.includes(t.id)} onChange={() => setSelected(selected.includes(t.id) ? selected.filter((x) => x !== t.id) : [...selected, t.id])} />
                  {t.name}
                </label>
              ))}
            </div>
            <div className="flex gap-2 mt-2 items-center">
              <select aria-label="Urgency" value={urgency} onChange={(e) => setUrgency(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm">
                <option value="ROUTINE">Routine</option>
                <option value="URGENT">Urgent</option>
                <option value="STAT">STAT</option>
              </select>
              <Button size="sm" variant="primary" disabled={selected.length === 0} onClick={orderLab}>Order lab tests</Button>
            </div>
          </div>
          <div>
            <span className="block text-xs font-semibold text-slate-600 mb-1">Imaging</span>
            <select aria-label="Imaging study" value={imagingId} onChange={(e) => setImagingId(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm">
              <option value="">Select a study…</option>
              {catalogue.imaging.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <input aria-label="Clinical notes for imaging" placeholder="Clinical notes for the radiologist" value={clinicalNotes} onChange={(e) => setClinicalNotes(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-2" />
            <div className="mt-2"><Button size="sm" variant="primary" disabled={!imagingId} onClick={orderImaging}>Order imaging</Button></div>
          </div>
        </div>
      )}
    </section>
  );
}
