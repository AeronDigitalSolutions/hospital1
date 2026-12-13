'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, inr, todayLocal, ADMISSION_STATUS_LABEL, type AdmissionView, type InvoiceView, type WardBoard } from '../../../lib/api';
import { CollectPayment } from '../../../components/CollectPayment';
import { SURGERY_STATUS, dayTime, type Surgery } from '../../../lib/ot-icu';
import { Activity, Scissors, AlertCircle, ArrowRightLeft, ClipboardList, FileText, Printer, RefreshCw, Stethoscope, Wallet } from 'lucide-react';

type Tab = 'overview' | 'notes' | 'vitals' | 'mar' | 'bill' | 'discharge';

interface MarRecord { status: 'GIVEN' | 'HELD' | 'REFUSED'; at: string | null; by: string; dose: string | null; notes: string | null }
interface MarItem {
  prescriptionItemId: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  route: string | null;
  instructions: string | null;
  stopped: boolean;
  active: boolean;
  asNeeded: boolean;
  slots: Array<{ scheduledAt: string; record: MarRecord | null }>;
  asNeededDoses: Array<{ scheduledAt: string; record: MarRecord }>;
}
interface RunningBill {
  final: boolean;
  invoice: InvoiceView | null;
  lines: Array<{ source: string; description: string; quantity: number; unitPrice: number; total: number }>;
  total: number;
  deposits: number;
  unpriced: Array<{ description: string }>;
}
interface Summary {
  summaryNumber: string;
  status: 'DRAFT' | 'FINAL';
  finalDiagnosis: string;
  clinicalCourse: string;
  investigationsSummary: string | null;
  proceduresDone: string | null;
  dischargeMedications: Array<{ medicineName: string; dosage: string; frequency: string; durationDays: number; instructions?: string | null }>;
  conditionAtDischarge: string;
  followUpDate: string | null;
  followUpAdvice: string | null;
  doctor: string | null;
}
interface Vital {
  id: string;
  recordedAt: string;
  heartRate: number | null;
  bloodPressureSystolic: number | null;
  bloodPressureDiastolic: number | null;
  respiratoryRate: number | null;
  temperature: number | null;
  spo2: number | null;
  painScore?: number | null;
  notes?: string | null;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const input = 'block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm';

export default function AdmissionChartPage() {
  const { id } = useParams<{ id: string }>();
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [a, setA] = useState<AdmissionView | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setA(await apiJson<AdmissionView>(apiFetch, `/ipd/admissions/${id}`));
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, id]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && ['overview', 'notes', 'vitals', 'mar', 'bill', 'discharge'].includes(t)) setTab(t as Tab);
  }, []);

  const act = async (path: string, json: unknown, ok: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiJson<any>(apiFetch, `/ipd/admissions/${id}${path}`, { method: 'POST', json });
      setNotice(ok);
      await load();
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  };

  const clinical = hasPermission('IPD.ACCESS');
  const tabs: Array<[Tab, string, boolean]> = [
    ['overview', 'Overview', true],
    ['notes', 'Notes', clinical],
    ['vitals', 'Vitals', clinical && hasPermission('ENCOUNTER.READ')],
    ['mar', 'Medicines (MAR)', clinical],
    ['bill', 'Bill & deposits', clinical || hasPermission('BILLING.READ')],
    ['discharge', 'Discharge', clinical || hasPermission('BILLING.READ')],
  ];
  const open = a && (a.status === 'ADMITTED' || a.status === 'DISCHARGE_INITIATED');

  return (
    <ProtectedRoute>
      <PageContainer
        title={a ? `${a.patient.name}` : 'Inpatient chart'}
        subtitle={a ? `${a.patient.uhid} · ${a.admissionNumber} · ${a.ward.name}, ${a.bed.name} · day ${a.lengthOfStayDays}` : undefined}
        breadcrumbs={[{ label: 'IPD', href: '/ipd' }, { label: a?.admissionNumber ?? 'Chart', current: true }]}
        actions={
          <div className="flex gap-2">
            {a && clinical && hasPermission('ENCOUNTER.READ') && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/opd/${a.encounterId}`)}>
                <Stethoscope className="w-3.5 h-3.5 mr-1.5" /> Orders & investigations
              </Button>
            )}
            {a && hasPermission('ICU.ACCESS') && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/icu/${a.id}`)}>
                <Activity className="w-3.5 h-3.5 mr-1.5" /> {a.ward.type === 'ICU' ? 'ICU chart' : 'Obs & fluid chart'}
              </Button>
            )}
            {a && a.status === 'ADMITTED' && hasPermission('OT.ACCESS') && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/ot?admission=${a.id}`)}>
                <Scissors className="w-3.5 h-3.5 mr-1.5" /> Book operation
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5" /></Button>
          </div>
        }
      >
        {!a ? (
          error ? <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div> : <div className="text-sm text-slate-500">Loading…</div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 items-center">
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${a.status === 'ADMITTED' ? 'bg-blue-100 text-blue-800' : a.status === 'DISCHARGE_INITIATED' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`} data-testid="admission-status">
                {ADMISSION_STATUS_LABEL[a.status]}
              </span>
              {a.isMlc && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">MLC</span>}
              {a.schemeCode && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">{a.schemeCode}</span>}
              <span className="text-xs text-slate-600">{a.patient.age ?? '?'}y {a.patient.gender.charAt(0)} · Dr {(a.attendingDoctor?.name ?? a.admittingDoctor?.name ?? '').replace(/^Dr\.?\s*/, '')}</span>
            </div>
            <div role="tablist" className="flex flex-wrap gap-2">
              {tabs.filter((t) => t[2]).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setNotice(null); setError(null); }} className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${tab === k ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
                  {label}
                </button>
              ))}
            </div>
            {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
            {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}

            {tab === 'overview' && <Overview a={a} open={Boolean(open)} act={act} onCancelled={() => router.push('/ipd')} />}
            {tab === 'notes' && <Notes id={a.id} open={Boolean(open)} />}
            {tab === 'vitals' && <Vitals encounterId={a.encounterId} open={Boolean(open)} />}
            {tab === 'mar' && <Mar id={a.id} open={Boolean(open)} />}
            {tab === 'bill' && <Bill a={a} act={act} />}
            {tab === 'discharge' && <Discharge a={a} act={act} />}
          </div>
        )}
      </PageContainer>
    </ProtectedRoute>
  );
}

type Act = (path: string, json: unknown, ok: string) => Promise<any>;

function Card({ title, children, icon }: { title: string; children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3" aria-label={title}>
      <h2 className="font-semibold text-slate-900 flex items-center gap-2">{icon}{title}</h2>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ Overview
function Operations({ admissionId }: { admissionId: string }) {
  const { apiFetch } = useAuth();
  const router = useRouter();
  const [list, setList] = useState<Surgery[] | null>(null);
  useEffect(() => {
    apiJson<Surgery[]>(apiFetch, `/ot/surgeries?admissionId=${admissionId}`).then(setList).catch(() => setList([]));
  }, [apiFetch, admissionId]);
  if (!list || list.length === 0) return null;
  return (
    <Card title="Operations">
      <ul className="text-sm divide-y divide-slate-100">
        {list.map((s) => (
          <li key={s.id}>
            <button type="button" className="w-full text-left py-1.5 flex justify-between gap-2 hover:bg-slate-50" onClick={() => router.push(`/ot/${s.id}`)}>
              <span>{s.procedure.name} <span className="text-xs text-slate-500">{s.surgeryNumber} · {dayTime(s.scheduledStart)}</span></span>
              <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded h-fit ${SURGERY_STATUS[s.status].chip}`}>{SURGERY_STATUS[s.status].label}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Overview({ a, open, act, onCancelled }: { a: AdmissionView; open: boolean; act: Act; onCancelled: () => void }) {
  const { apiFetch, hasPermission } = useAuth();
  const [beds, setBeds] = useState<Array<{ id: string; label: string }>>([]);
  const [bedId, setBedId] = useState('');
  const [reason, setReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const canTransfer = open && a.status === 'ADMITTED' && hasPermission('IPD.ACCESS') && hasPermission('ENCOUNTER.UPDATE');
  useEffect(() => {
    if (!canTransfer) return;
    apiJson<WardBoard[]>(apiFetch, '/ipd/beds')
      .then((ws) => setBeds(ws.flatMap((w) => w.beds.filter((b) => b.status === 'AVAILABLE').map((b) => ({ id: b.id, label: `${w.name} — ${b.name} (${inr(b.dailyRate)}/day)` })))))
      .catch(() => {});
  }, [apiFetch, canTransfer]);

  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title="Admission">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          <dt className="text-slate-500">Admitted</dt><dd>{when(a.admissionDate)}</dd>
          <dt className="text-slate-500">From</dt><dd>{a.source}</dd>
          <dt className="text-slate-500">Reason</dt><dd>{a.reason}</dd>
          <dt className="text-slate-500">Provisional diagnosis</dt><dd>{a.provisionalDiagnosis ?? '—'}</dd>
          {a.attendant && (<><dt className="text-slate-500">Attendant</dt><dd>{[a.attendant.name, a.attendant.phone].filter(Boolean).join(' · ') || '—'}</dd></>)}
          {a.dischargeDate && (<><dt className="text-slate-500">Discharged</dt><dd>{when(a.dischargeDate)} ({a.dischargeType})</dd></>)}
        </dl>
      </Card>
      {hasPermission('OT.ACCESS') && <Operations admissionId={a.id} />}
      <Card title="Bed history">
        <ul className="text-sm divide-y divide-slate-100">
          {a.stays.map((s, i) => (
            <li key={i} className="py-1.5 flex justify-between gap-2">
              <span>{s.bed}{s.reason ? <span className="text-xs text-slate-500"> — {s.reason}</span> : null}</span>
              <span className="text-xs text-slate-500">{when(s.startAt)} → {s.endAt ? when(s.endAt) : 'now'}</span>
            </li>
          ))}
        </ul>
      </Card>
      {canTransfer && (
        <Card title="Transfer bed" icon={<ArrowRightLeft className="w-4 h-4" />}>
          <select aria-label="Transfer to bed" className={input} value={bedId} onChange={(e) => setBedId(e.target.value)}>
            <option value="">Select a free bed…</option>
            {beds.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
          <input aria-label="Transfer reason" className={input} placeholder="Reason (e.g. needs oxygen)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" variant="primary" disabled={!bedId} onClick={async () => { if (await act('/transfer', { bedId, reason }, 'Patient transferred.')) { setBedId(''); setReason(''); } }}>Transfer</Button>
        </Card>
      )}
      {a.status === 'ADMITTED' && hasPermission('IPD.ADMIT') && (
        <Card title="Cancel admission">
          <p className="text-xs text-slate-500">Only for an admission made in error, within 24 hours, before any deposit or order.</p>
          <input aria-label="Cancel reason" className={input} placeholder="Reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          <Button size="sm" variant="outline" onClick={async () => { if (window.confirm('Cancel this admission?') && (await act('/cancel', { reason: cancelReason }, 'Admission cancelled.'))) onCancelled(); }}>Cancel admission</Button>
        </Card>
      )}
    </div>
  );
}

// --------------------------------------------------------------------- Notes
function Notes({ id, open }: { id: string; open: boolean }) {
  const { apiFetch, hasPermission } = useAuth();
  const [notes, setNotes] = useState<Array<{ id: string; type: string; text: string; author: string; at: string }>>([]);
  const canDoctor = hasPermission('ENCOUNTER.CREATE');
  const canNurse = hasPermission('NURSING.ACCESS');
  const [type, setType] = useState(canDoctor ? 'PROGRESS_NOTE' : 'NURSING_NOTE');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiJson<typeof notes>(apiFetch, `/ipd/admissions/${id}/notes`).then(setNotes).catch((e) => setError(e.message));
  }, [apiFetch, id]);
  const save = async () => {
    setError(null);
    try {
      setNotes(await apiJson<typeof notes>(apiFetch, `/ipd/admissions/${id}/notes`, { method: 'POST', json: { type, text } }));
      setText('');
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <div className="space-y-3">
      {open && (canDoctor || canNurse) && (
        <Card title="Add note" icon={<ClipboardList className="w-4 h-4" />}>
          {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
          {canDoctor && canNurse && (
            <select aria-label="Note type" className={input} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="PROGRESS_NOTE">Progress note (doctor)</option>
              <option value="NURSING_NOTE">Nursing note</option>
            </select>
          )}
          <textarea aria-label="Note text" rows={3} className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={type === 'PROGRESS_NOTE' ? 'Ward round: findings, plan…' : 'Shift observations, care given…'} />
          <Button size="sm" variant="primary" disabled={text.trim().length < 3} onClick={save}>Save note</Button>
        </Card>
      )}
      {notes.length === 0 && <div className="text-sm text-slate-500">No notes yet.</div>}
      <ul className="space-y-2">
        {notes.map((n) => (
          <li key={n.id} className="bg-white border border-slate-200 rounded-xl p-3 text-sm">
            <div className="flex justify-between text-xs text-slate-500 mb-1">
              <span className={n.type === 'PROGRESS_NOTE' ? 'text-blue-700 font-semibold' : 'text-teal-700 font-semibold'}>{n.type === 'PROGRESS_NOTE' ? 'Progress' : 'Nursing'} · {n.author}</span>
              <span>{when(n.at)}</span>
            </div>
            <p className="whitespace-pre-wrap">{n.text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

// -------------------------------------------------------------------- Vitals
function Vitals({ encounterId, open }: { encounterId: string; open: boolean }) {
  const { apiFetch, hasPermission } = useAuth();
  const [vitals, setVitals] = useState<Vital[]>([]);
  const [form, setForm] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    apiJson<{ vitals: Vital[] }>(apiFetch, `/opd/encounters/${encounterId}`).then((c) => setVitals(c.vitals)).catch((e) => setError(e.message));
  }, [apiFetch, encounterId]);
  useEffect(load, [load]);
  const fields: Array<[string, string]> = [
    ['temperature', 'Temp °C'],
    ['heartRate', 'Pulse'],
    ['bloodPressureSystolic', 'BP sys'],
    ['bloodPressureDiastolic', 'BP dia'],
    ['respiratoryRate', 'Resp'],
    ['spo2', 'SpO₂ %'],
    ['painScore', 'Pain 0-10'],
  ];
  const save = async () => {
    setError(null);
    const json: Record<string, unknown> = {};
    for (const [k] of fields) if (form[k]?.trim()) json[k] = Number(form[k]);
    if (form.notes?.trim()) json.notes = form.notes.trim();
    try {
      await apiJson(apiFetch, `/opd/encounters/${encounterId}/vitals`, { method: 'POST', json });
      setForm({});
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <div className="space-y-3">
      {open && hasPermission('ENCOUNTER.UPDATE') && (
        <Card title="Record vitals">
          {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {fields.map(([k, label]) => (
              <label key={k} className="text-xs">{label}
                <input aria-label={label} inputMode="decimal" className={input} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <input aria-label="Vitals notes" className={input} placeholder="Notes" value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <Button size="sm" variant="primary" onClick={save}>Save vitals</Button>
        </Card>
      )}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr><th className="p-2 text-left">Time</th><th className="p-2">Temp</th><th className="p-2">Pulse</th><th className="p-2">BP</th><th className="p-2">Resp</th><th className="p-2">SpO₂</th><th className="p-2">Pain</th><th className="p-2 text-left">Notes</th></tr>
          </thead>
          <tbody>
            {vitals.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-slate-500">No vitals recorded.</td></tr>}
            {vitals.map((v) => (
              <tr key={v.id} className="border-t border-slate-100 text-center">
                <td className="p-2 text-left whitespace-nowrap">{when(v.recordedAt)}</td>
                <td className="p-2">{v.temperature ?? '—'}</td>
                <td className="p-2">{v.heartRate ?? '—'}</td>
                <td className="p-2">{v.bloodPressureSystolic ? `${v.bloodPressureSystolic}/${v.bloodPressureDiastolic ?? '?'}` : '—'}</td>
                <td className="p-2">{v.respiratoryRate ?? '—'}</td>
                <td className={`p-2 ${v.spo2 !== null && v.spo2 < 92 ? 'text-rose-700 font-bold' : ''}`}>{v.spo2 ?? '—'}</td>
                <td className="p-2">{v.painScore ?? '—'}</td>
                <td className="p-2 text-left text-xs">{v.notes ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------- MAR
function Mar({ id, open }: { id: string; open: boolean }) {
  const { apiFetch, hasPermission } = useAuth();
  const [date, setDate] = useState(todayLocal());
  const [items, setItems] = useState<MarItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const canChart = open && hasPermission('NURSING.ACCESS');
  const canStop = open && hasPermission('ENCOUNTER.CREATE');
  useEffect(() => {
    apiJson<{ items: MarItem[] }>(apiFetch, `/ipd/admissions/${id}/mar?date=${date}`).then((m) => setItems(m.items)).catch((e) => setError(e.message));
  }, [apiFetch, id, date]);

  const chart = async (item: MarItem, scheduledAt: string, status: 'GIVEN' | 'HELD' | 'REFUSED') => {
    setError(null);
    let notes: string | null = null;
    if (status !== 'GIVEN') {
      notes = window.prompt(`Why was ${item.medicineName} ${status.toLowerCase()}?`);
      if (!notes?.trim()) return;
    }
    try {
      const m = await apiJson<{ date: string; items: MarItem[] }>(apiFetch, `/ipd/admissions/${id}/mar`, { method: 'POST', json: { prescriptionItemId: item.prescriptionItemId, scheduledAt, status, notes } });
      if (m.date === date) setItems(m.items);
    } catch (e: any) {
      setError(e.message);
    }
  };
  const stop = async (item: MarItem) => {
    if (!window.confirm(`Stop ${item.medicineName}? Nurses will no longer be asked to give it.`)) return;
    try {
      const m = await apiJson<{ items: MarItem[] }>(apiFetch, `/ipd/admissions/${id}/orders/${item.prescriptionItemId}/stop`, { method: 'POST', json: {} });
      if (date === todayLocal()) setItems(m.items);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const badge = (r: MarRecord) => (
    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${r.status === 'GIVEN' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`} title={r.notes ?? undefined}>
      {r.status === 'GIVEN' ? `Given ${r.at ? time(r.at) : ''}` : r.status === 'HELD' ? 'Held' : 'Refused'} · {r.by}
    </span>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <label className="text-sm">Date <input type="date" aria-label="MAR date" className="border border-slate-200 rounded-lg px-2 py-1 text-sm" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} /></label>
        <span className="text-xs text-slate-500">New medicine orders are written from “Orders & investigations”.</span>
      </div>
      {error && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div>}
      {items.length === 0 && <div className="text-sm text-slate-500">No medicines ordered for this day.</div>}
      {items.map((item) => (
        <section key={item.prescriptionItemId} className="bg-white border border-slate-200 rounded-xl p-3 space-y-2" aria-label={item.medicineName}>
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <div className={`font-semibold ${item.stopped ? 'line-through text-slate-400' : ''}`}>{item.medicineName}</div>
              <div className="text-xs text-slate-500">{item.dosage} · {item.frequency}{item.route ? ` · ${item.route}` : ''}{item.instructions ? ` · ${item.instructions}` : ''}</div>
            </div>
            <div className="flex items-center gap-2">
              {item.stopped && <span className="text-xs font-bold text-rose-700">Stopped</span>}
              {!item.stopped && !item.active && <span className="text-xs text-slate-500">Course ended</span>}
              {canStop && item.active && <Button size="sm" variant="outline" onClick={() => stop(item)}>Stop</Button>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.slots.map((s) => (
              <div key={s.scheduledAt} className="border border-slate-200 rounded-lg p-2 text-sm min-w-[9rem]" data-testid={`slot-${item.medicineName}-${time(s.scheduledAt)}`}>
                <div className="text-xs font-semibold text-slate-600 mb-1">{time(s.scheduledAt)}</div>
                {s.record ? badge(s.record) : canChart ? (
                  <div className="flex gap-1">
                    <button type="button" className="text-xs px-2 py-0.5 rounded bg-emerald-600 text-white" onClick={() => chart(item, s.scheduledAt, 'GIVEN')}>Given</button>
                    <button type="button" className="text-xs px-2 py-0.5 rounded bg-slate-200" onClick={() => chart(item, s.scheduledAt, 'HELD')}>Held</button>
                    <button type="button" className="text-xs px-2 py-0.5 rounded bg-slate-200" onClick={() => chart(item, s.scheduledAt, 'REFUSED')}>Refused</button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">{new Date(s.scheduledAt) < new Date() ? 'Not charted' : 'Due'}</span>
                )}
              </div>
            ))}
            {item.asNeededDoses.map((d) => (
              <div key={d.scheduledAt} className="border border-slate-200 rounded-lg p-2 text-sm">
                <div className="text-xs font-semibold text-slate-600 mb-1">{time(d.scheduledAt)} (PRN)</div>
                {badge(d.record)}
              </div>
            ))}
            {item.asNeeded && item.active && canChart && date === todayLocal() && (
              <button type="button" className="text-xs px-2 py-1 rounded border border-emerald-300 text-emerald-800" onClick={() => chart(item, new Date().toISOString(), 'GIVEN')}>
                Give PRN dose now
              </button>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------- Bill
function Bill({ a, act }: { a: AdmissionView; act: Act }) {
  const { apiFetch, hasPermission } = useAuth();
  const [bill, setBill] = useState<RunningBill | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    apiJson<RunningBill>(apiFetch, `/ipd/admissions/${a.id}/bill`).then(setBill).catch((e) => setError(e.message));
  }, [apiFetch, a.id]);
  useEffect(load, [load, a]);
  const open = a.status === 'ADMITTED' || a.status === 'DISCHARGE_INITIATED';

  const deposit = async () => {
    const res = await act('/deposits', { amount: Number(amount), method, reference: reference.trim() || null }, `Deposit of ${inr(Number(amount))} received.`);
    if (res) { setAmount(''); setReference(''); }
  };

  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2">
        <Card title={bill?.final ? `Final bill ${bill.invoice?.invoiceNumber ?? ''}` : 'Running bill (estimate)'} icon={<FileText className="w-4 h-4" />}>
          {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
          {bill && (
            <>
              <table className="w-full text-sm">
                <tbody>
                  {(bill.final ? bill.invoice!.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, total: i.total, source: i.source })) : bill.lines).map((l, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="py-1.5 pr-2">{l.description}</td>
                      <td className="py-1.5 text-right text-xs text-slate-500 whitespace-nowrap">{l.quantity} × {inr(l.unitPrice)}</td>
                      <td className="py-1.5 text-right font-medium whitespace-nowrap">{inr(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {bill.unpriced.length > 0 && <p className="text-xs text-amber-700">No tariff yet for: {bill.unpriced.map((u) => u.description).join('; ')}</p>}
              <dl className="grid grid-cols-2 gap-1 text-sm border-t border-slate-200 pt-2">
                <dt>Total</dt><dd className="text-right font-semibold" data-testid="bill-total">{inr(bill.total)}</dd>
                {bill.final && bill.invoice!.schemeCoveredAmount > 0 && (<><dt>Scheme covers</dt><dd className="text-right">−{inr(bill.invoice!.schemeCoveredAmount)}</dd></>)}
                <dt>Deposits</dt><dd className="text-right">{inr(bill.deposits)}</dd>
                {bill.final ? (
                  <>
                    <dt className="font-semibold">Balance due</dt><dd className="text-right font-bold" data-testid="balance-due">{inr(bill.invoice!.balanceDue)}</dd>
                    {bill.invoice!.refundDue > 0 && (<><dt className="text-emerald-700">Refund due to patient</dt><dd className="text-right text-emerald-700 font-semibold">{inr(bill.invoice!.refundDue)}</dd></>)}
                  </>
                ) : (
                  <><dt className="text-slate-500">Estimated balance</dt><dd className="text-right text-slate-600">{inr(Math.max(0, bill.total - bill.deposits))}</dd></>
                )}
              </dl>
              {bill.final && hasPermission('BILLING.COLLECT') && (
                <CollectPayment invoice={bill.invoice!} onPaid={() => load()} onError={setError} />
              )}
              {!bill.final && a.status === 'DISCHARGE_INITIATED' && hasPermission('BILLING.CREATE') && (
                <Button size="sm" variant="primary" onClick={async () => { if (await act('/final-bill', {}, 'Final bill prepared.')) load(); }}>Prepare final bill</Button>
              )}
              {!bill.final && a.status === 'ADMITTED' && <p className="text-xs text-slate-500">The final bill is prepared after the doctor initiates discharge.</p>}
            </>
          )}
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Deposits" icon={<Wallet className="w-4 h-4" />}>
          {a.deposits.length === 0 && <p className="text-sm text-slate-500">No deposits.</p>}
          <ul className="text-sm divide-y divide-slate-100">
            {a.deposits.map((d) => (
              <li key={d.receiptNumber} className="py-1.5 flex justify-between gap-2">
                <span>{d.receiptNumber} <span className="text-xs text-slate-500">{d.method} · {when(d.collectedAt)}{d.applied ? ' · adjusted' : ''}</span></span>
                <span className="font-medium">{inr(d.amount)}</span>
              </li>
            ))}
          </ul>
          {open && !a.finalInvoiceId && hasPermission('BILLING.COLLECT') && (
            <div className="space-y-2 border-t border-slate-200 pt-2">
              <input aria-label="Deposit amount" inputMode="decimal" className={input} placeholder="Amount ₹" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <select aria-label="Deposit method" className={input} value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CARD">Card</option>
              </select>
              {method !== 'CASH' && <input aria-label="Deposit reference" className={input} placeholder={method === 'UPI' ? 'UPI reference (UTR)' : 'Card approval code'} value={reference} onChange={(e) => setReference(e.target.value)} />}
              <Button size="sm" variant="primary" disabled={!(Number(amount) > 0)} onClick={deposit}>Collect deposit</Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- Discharge
const blankSummary = { finalDiagnosis: '', clinicalCourse: '', investigationsSummary: '', proceduresDone: '', conditionAtDischarge: 'STABLE', followUpDate: '', followUpAdvice: '' };
type Med = { medicineName: string; dosage: string; frequency: string; durationDays: string; instructions: string };

function Discharge({ a, act }: { a: AdmissionView; act: Act }) {
  const { apiFetch, hasPermission } = useAuth();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [form, setForm] = useState(blankSummary);
  const [meds, setMeds] = useState<Med[]>([]);
  const [dischargeType, setDischargeType] = useState('NORMAL');
  const [creditReason, setCreditReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const doctor = hasPermission('IPD.ACCESS') && hasPermission('ENCOUNTER.CREATE');
  const editable = doctor && (a.status === 'ADMITTED' || a.status === 'DISCHARGE_INITIATED') && summary?.status !== 'FINAL';

  useEffect(() => {
    apiJson<Summary | null>(apiFetch, `/ipd/admissions/${a.id}/discharge-summary`)
      .then((s) => {
        setSummary(s);
        if (s) {
          setForm({
            finalDiagnosis: s.finalDiagnosis,
            clinicalCourse: s.clinicalCourse,
            investigationsSummary: s.investigationsSummary ?? '',
            proceduresDone: s.proceduresDone ?? '',
            conditionAtDischarge: s.conditionAtDischarge,
            followUpDate: s.followUpDate ?? '',
            followUpAdvice: s.followUpAdvice ?? '',
          });
          setMeds(s.dischargeMedications.map((m) => ({ ...m, durationDays: String(m.durationDays), instructions: m.instructions ?? '' })));
        }
      })
      .catch((e) => setError(e.message));
  }, [apiFetch, a.id]);

  const save = async () => {
    setError(null);
    setSaved(null);
    try {
      const s = await apiJson<Summary>(apiFetch, `/ipd/admissions/${a.id}/discharge-summary`, {
        method: 'PUT',
        json: {
          finalDiagnosis: form.finalDiagnosis,
          clinicalCourse: form.clinicalCourse,
          investigationsSummary: form.investigationsSummary || null,
          proceduresDone: form.proceduresDone || null,
          conditionAtDischarge: form.conditionAtDischarge,
          followUpDate: form.followUpDate || null,
          followUpAdvice: form.followUpAdvice || null,
          dischargeMedications: meds.filter((m) => m.medicineName.trim()).map((m) => ({ ...m, durationDays: Number(m.durationDays) || 1, instructions: m.instructions || null })),
        },
      });
      setSummary(s);
      setSaved('Discharge summary saved.');
    } catch (e: any) {
      setError(e.message);
    }
  };
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const setMed = (i: number, patch: Partial<Med>) => setMeds((ms) => ms.map((m, j) => (j === i ? { ...m, ...patch } : m)));

  return (
    <div className="space-y-4">
      <Card title="Discharge steps">
        <ol className="text-sm space-y-1 list-decimal pl-5">
          <li className={summary ? 'text-emerald-700' : ''}>Doctor writes the discharge summary {summary ? '✓' : ''}</li>
          <li className={a.status !== 'ADMITTED' ? 'text-emerald-700' : ''}>Doctor initiates discharge {a.status !== 'ADMITTED' ? '✓' : ''}</li>
          <li className={a.finalInvoiceId ? 'text-emerald-700' : ''}>Billing prepares the final bill and collects the balance {a.finalInvoiceId ? '✓' : ''}</li>
          <li className={a.status === 'DISCHARGED' ? 'text-emerald-700' : ''}>Ward completes discharge — bed goes for cleaning {a.status === 'DISCHARGED' ? '✓' : ''}</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          {doctor && a.status === 'ADMITTED' && (
            <>
              <select aria-label="Discharge type" className="border border-slate-200 rounded-lg px-2 py-1 text-sm" value={dischargeType} onChange={(e) => setDischargeType(e.target.value)}>
                <option value="NORMAL">Normal</option><option value="LAMA">LAMA</option><option value="REFERRED">Referred</option><option value="DEATH">Death</option><option value="ABSCONDED">Absconded</option>
              </select>
              <Button size="sm" variant="primary" onClick={() => act('/discharge/initiate', { dischargeType }, 'Discharge initiated. Billing can now prepare the final bill.')}>Initiate discharge</Button>
            </>
          )}
          {doctor && a.status === 'DISCHARGE_INITIATED' && !a.finalInvoiceId && (
            <Button size="sm" variant="outline" onClick={() => act('/discharge/revoke', {}, 'Discharge withdrawn; patient stays admitted.')}>Withdraw discharge</Button>
          )}
          {a.status === 'DISCHARGE_INITIATED' && hasPermission('IPD.ACCESS') && hasPermission('ENCOUNTER.UPDATE') && (
            <Button size="sm" variant="primary" onClick={() => { if (window.confirm('Complete discharge? The bed will be sent for cleaning.')) act('/discharge/complete', {}, 'Patient discharged.'); }}>Complete discharge</Button>
          )}
          {summary && (
            <Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="w-3.5 h-3.5 mr-1.5" /> Print summary</Button>
          )}
        </div>
        {a.status === 'DISCHARGE_INITIATED' && !a.creditApproved && hasPermission('BILLING.APPROVE') && (
          <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-2">
            <input aria-label="Credit approval reason" className="border border-slate-200 rounded-lg px-2 py-1 text-sm flex-1 min-w-[12rem]" placeholder="Reason to allow discharge with balance (e.g. scheme pre-auth pending)" value={creditReason} onChange={(e) => setCreditReason(e.target.value)} />
            <Button size="sm" variant="outline" onClick={() => act('/credit-approval', { reason: creditReason }, 'Credit approved; discharge can complete with a balance.')}>Approve credit</Button>
          </div>
        )}
        {a.creditApproved && <p className="text-xs text-amber-700">Credit approved — discharge allowed with an unpaid balance.</p>}
      </Card>

      <Card title={`Discharge summary${summary ? ` ${summary.summaryNumber} (${summary.status === 'FINAL' ? 'final' : 'draft'})` : ''}`} icon={<FileText className="w-4 h-4" />}>
        {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
        {saved && <div role="status" className="text-sm text-emerald-700">{saved}</div>}
        {!summary && !editable && <p className="text-sm text-slate-500">The doctor has not written the summary yet.</p>}
        {(summary || editable) && (
          <div className="space-y-2">
            <label className="text-xs block">Final diagnosis<textarea aria-label="Final diagnosis" rows={2} disabled={!editable} className={input} value={form.finalDiagnosis} onChange={(e) => set({ finalDiagnosis: e.target.value })} /></label>
            <label className="text-xs block">Course in hospital<textarea aria-label="Course in hospital" rows={4} disabled={!editable} className={input} value={form.clinicalCourse} onChange={(e) => set({ clinicalCourse: e.target.value })} /></label>
            <div className="grid sm:grid-cols-2 gap-2">
              <label className="text-xs">Key investigations<textarea aria-label="Key investigations" rows={2} disabled={!editable} className={input} value={form.investigationsSummary} onChange={(e) => set({ investigationsSummary: e.target.value })} /></label>
              <label className="text-xs">Procedures<textarea aria-label="Procedures" rows={2} disabled={!editable} className={input} value={form.proceduresDone} onChange={(e) => set({ proceduresDone: e.target.value })} /></label>
            </div>
            <div className="text-xs font-semibold text-slate-700 pt-1">Medicines to take home</div>
            {meds.map((m, i) => (
              <div key={i} className="grid grid-cols-2 sm:grid-cols-6 gap-1">
                <input aria-label={`Home medicine ${i + 1}`} disabled={!editable} className={`${input} sm:col-span-2`} placeholder="Medicine" value={m.medicineName} onChange={(e) => setMed(i, { medicineName: e.target.value })} />
                <input aria-label={`Home dose ${i + 1}`} disabled={!editable} className={input} placeholder="Dose" value={m.dosage} onChange={(e) => setMed(i, { dosage: e.target.value })} />
                <input aria-label={`Home frequency ${i + 1}`} disabled={!editable} className={input} placeholder="1-0-1" value={m.frequency} onChange={(e) => setMed(i, { frequency: e.target.value })} />
                <input aria-label={`Home days ${i + 1}`} disabled={!editable} className={input} placeholder="Days" inputMode="numeric" value={m.durationDays} onChange={(e) => setMed(i, { durationDays: e.target.value })} />
                <input aria-label={`Home instructions ${i + 1}`} disabled={!editable} className={input} placeholder="After food" value={m.instructions} onChange={(e) => setMed(i, { instructions: e.target.value })} />
              </div>
            ))}
            {editable && <button type="button" className="text-xs text-blue-700" onClick={() => setMeds([...meds, { medicineName: '', dosage: '', frequency: '', durationDays: '5', instructions: '' }])}>+ Add medicine</button>}
            <div className="grid sm:grid-cols-3 gap-2">
              <label className="text-xs">Condition at discharge
                <select aria-label="Condition at discharge" disabled={!editable} className={input} value={form.conditionAtDischarge} onChange={(e) => set({ conditionAtDischarge: e.target.value })}>
                  {['STABLE', 'IMPROVED', 'UNCHANGED', 'CRITICAL', 'EXPIRED'].map((c) => <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>)}
                </select>
              </label>
              <label className="text-xs">Follow-up date<input type="date" aria-label="Follow-up date" disabled={!editable} className={input} value={form.followUpDate} onChange={(e) => set({ followUpDate: e.target.value })} /></label>
              <label className="text-xs">Follow-up advice<input aria-label="Follow-up advice" disabled={!editable} className={input} value={form.followUpAdvice} onChange={(e) => set({ followUpAdvice: e.target.value })} /></label>
            </div>
            {editable && <Button size="sm" variant="primary" onClick={save}>Save summary</Button>}
          </div>
        )}
      </Card>
    </div>
  );
}
