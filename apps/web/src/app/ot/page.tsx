'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { ANAESTHESIA_TYPES, OT_PRIORITIES, OT_SIDES } from '@chikitsaalye/validation';
import { apiJson, todayLocal, type AdmissionView } from '../../lib/api';
import { ANAESTHESIA_LABEL, PRIORITY_CHIP, SIDE_LABEL, SURGERY_STATUS, clock, fieldInput, localInput, type OtSchedule, type Surgery } from '../../lib/ot-icu';
import { AlertCircle, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Clock, RefreshCw, Scissors, X } from 'lucide-react';

const shiftDate = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00`);
  x.setDate(x.getDate() + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

export default function OtSchedulePage() {
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [date, setDate] = useState(todayLocal());
  const [data, setData] = useState<OtSchedule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<string | false>(false);

  const load = useCallback(async () => {
    try {
      setData(await apiJson<OtSchedule>(apiFetch, `/ot/schedule?date=${date}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, date]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);
  // Opened from the inpatient chart: /ot?admission=<id> starts a booking for that patient.
  useEffect(() => {
    const adm = new URLSearchParams(window.location.search).get('admission');
    if (adm) setBooking(adm);
  }, []);

  if (!hasPermission('OT.ACCESS')) {
    return (
      <ProtectedRoute>
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to the operation theatres.</div>
      </ProtectedRoute>
    );
  }
  const c = data?.counts;
  return (
    <ProtectedRoute>
      <PageContainer
        title="Operation theatres"
        subtitle="Theatre lists, pre-operative readiness, WHO safety checklist and recovery."
        breadcrumbs={[{ label: 'Operation theatres', current: true }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh</Button>
            <Button variant="primary" size="sm" onClick={() => setBooking('')}><CalendarPlus className="w-4 h-4 mr-1.5" /> Book operation</Button>
          </div>
        }
      >
        <div className="space-y-4">
          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" aria-label="Previous day" onClick={() => setDate(shiftDate(date, -1))}><ChevronLeft className="w-4 h-4" /></Button>
            <input type="date" aria-label="List date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
            <Button variant="outline" size="sm" aria-label="Next day" onClick={() => setDate(shiftDate(date, 1))}><ChevronRight className="w-4 h-4" /></Button>
            {date !== todayLocal() && <Button variant="outline" size="sm" onClick={() => setDate(todayLocal())}>Today</Button>}
          </div>
          {c && (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[
                ['Booked', c.scheduled, 'text-slate-900'],
                ['Ready for theatre', c.ready, 'text-emerald-700'],
                ['In theatre', c.inTheatre, 'text-violet-700'],
                ['In recovery', c.inRecovery, 'text-sky-700'],
                ['Completed', c.completed, 'text-slate-700'],
                ['Cancelled', c.cancelled, 'text-rose-700'],
              ].map(([k, v, cls]) => (
                <div key={k as string} className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-xs text-slate-500">{k}</div>
                  <div className={`text-2xl font-bold ${cls}`}>{v}</div>
                </div>
              ))}
            </div>
          )}

          {data && data.recovery.length > 0 && (
            <section aria-label="Recovery" className="bg-sky-50 border border-sky-200 rounded-xl p-3">
              <h2 className="font-semibold text-sky-900 mb-2">Recovery room</h2>
              <ul className="grid sm:grid-cols-2 gap-2">
                {data.recovery.map((s) => <CaseRow key={s.id} s={s} onOpen={() => router.push(`/ot/${s.id}`)} />)}
              </ul>
            </section>
          )}

          <div className="grid lg:grid-cols-3 gap-3">
            {data?.theatres.map((t) => (
              <section key={t.id} aria-label={t.name} className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Scissors className="w-4 h-4 text-slate-500" />{t.name}</h2>
                  {t.inUse ? (
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-violet-600 text-white" data-testid={`inuse-${t.code}`}>In use</span>
                  ) : (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">Free</span>
                  )}
                </div>
                {t.surgeries.length === 0 && <p className="text-sm text-slate-500">No operations listed.</p>}
                <ul className="space-y-2">
                  {t.surgeries.map((s) => <CaseRow key={s.id} s={s} onOpen={() => router.push(`/ot/${s.id}`)} />)}
                </ul>
              </section>
            ))}
          </div>
        </div>
        {booking !== false && <BookDialog date={date} admissionId={booking || null} onClose={() => setBooking(false)} onBooked={(s) => router.push(`/ot/${s.id}`)} />}
      </PageContainer>
    </ProtectedRoute>
  );
}

function CaseRow({ s, onOpen }: { s: Surgery; onOpen: () => void }) {
  const st = SURGERY_STATUS[s.status];
  return (
    <li>
      <button type="button" onClick={onOpen} data-testid={`srg-${s.surgeryNumber}`} className={`w-full text-left bg-white border rounded-lg p-2.5 hover:border-blue-300 ${s.status === 'CANCELLED' ? 'opacity-60 border-slate-200' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs font-semibold text-slate-700 flex items-center gap-1"><Clock className="w-3 h-3" />{clock(s.scheduledStart)}–{clock(s.scheduledEnd)}</span>
          <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${st.chip}`}>{st.label}</span>
          {s.priority !== 'ELECTIVE' && <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_CHIP[s.priority]}`}>{s.priority}</span>}
        </div>
        <div className="font-semibold text-slate-900 mt-1">{s.patient.name} <span className="text-xs font-normal text-slate-500">{s.patient.age ?? '?'}y {s.patient.gender.charAt(0)} · {s.admission?.bed}</span></div>
        <div className="text-sm text-slate-700">{s.procedure.name}{s.side !== 'NA' ? ` — ${SIDE_LABEL[s.side].toLowerCase()}` : ''}</div>
        <div className="text-xs text-slate-500">{s.surgeon.name} · {ANAESTHESIA_LABEL[s.plannedAnaesthesia] ?? s.plannedAnaesthesia}</div>
        {s.status === 'SCHEDULED' && (
          s.readiness.canWheelIn ? (
            <div className="text-xs text-emerald-700 font-semibold mt-1 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Ready for theatre</div>
          ) : (
            <div className="text-xs text-amber-800 mt-1">Pending: {s.readiness.blockers.map((b) => b.replace('Pre-op: ', '')).slice(0, 3).join(', ')}{s.readiness.blockers.length > 3 ? ` +${s.readiness.blockers.length - 3}` : ''}</div>
          )
        )}
      </button>
    </li>
  );
}

interface Option { id: string; name: string }
interface Procedure { id: string; code: string; name: string; typicalDurationMinutes: number }
interface Theatre { id: string; code: string; name: string }

function BookDialog({ date, admissionId, onClose, onBooked }: { date: string; admissionId: string | null; onClose: () => void; onBooked: (s: Surgery) => void }) {
  const { apiFetch, user } = useAuth();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<AdmissionView[]>([]);
  const [adm, setAdm] = useState<AdmissionView | null>(null);
  const [procedures, setProcedures] = useState<Procedure[]>([]);
  const [theatres, setTheatres] = useState<Theatre[]>([]);
  const [doctors, setDoctors] = useState<Option[]>([]);
  const start = new Date(`${date}T09:00`);
  const [f, setF] = useState({
    theatreId: '',
    procedureId: '',
    side: 'NA',
    priority: 'ELECTIVE',
    diagnosis: '',
    start: localInput(start.getTime() < Date.now() ? new Date(Math.ceil(Date.now() / 900000) * 900000 + 3600000) : start),
    duration: '60',
    surgeonId: '',
    anaesthetistId: '',
    assistants: '',
    plannedAnaesthesia: 'GA',
    bloodUnits: '0',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    Promise.all([
      apiJson<Procedure[]>(apiFetch, '/ot/procedures'),
      apiJson<Theatre[]>(apiFetch, '/ot/theatres'),
      apiJson<Array<{ id: string; fullName: string }>>(apiFetch, '/ot/doctors'),
    ])
      .then(([p, t, d]) => {
        setProcedures(p);
        setTheatres(t);
        setDoctors(d.map((x) => ({ id: x.id, name: x.fullName })));
        setF((x) => ({ ...x, theatreId: x.theatreId || t[0]?.id || '', surgeonId: x.surgeonId || (d.some((y) => y.id === user?.id) ? user!.id : '') }));
      })
      .catch((e) => setError(e.message));
    if (admissionId) apiJson<AdmissionView>(apiFetch, `/ipd/admissions/${admissionId}`).then((a) => { setAdm(a); setF((x) => ({ ...x, diagnosis: x.diagnosis || a.provisionalDiagnosis || '' })); }).catch((e) => setError(e.message));
  }, [apiFetch, admissionId, user]);

  useEffect(() => {
    if (adm || query.trim().length < 2) return setHits([]);
    const t = setTimeout(() => {
      apiJson<AdmissionView[]>(apiFetch, `/ipd/admissions?status=ADMITTED&search=${encodeURIComponent(query.trim())}`).then((r) => setHits(r.slice(0, 8))).catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [query, adm, apiFetch]);

  const submit = async () => {
    setError(null);
    if (!adm) return setError('Choose the admitted patient');
    if (!f.procedureId || !f.surgeonId || !f.theatreId) return setError('Choose the procedure, theatre and surgeon');
    setBusy(true);
    try {
      const s = await apiJson<Surgery>(apiFetch, '/ot/surgeries', {
        method: 'POST',
        headers: { 'Idempotency-Key': `ot-${adm.id}-${f.start}-${f.procedureId}` },
        json: {
          admissionId: adm.id,
          theatreId: f.theatreId,
          procedureId: f.procedureId,
          side: f.side,
          priority: f.priority,
          diagnosis: f.diagnosis,
          scheduledStart: new Date(f.start).toISOString(),
          durationMinutes: Number(f.duration),
          surgeonId: f.surgeonId,
          anaesthetistId: f.anaesthetistId || null,
          assistants: f.assistants || null,
          plannedAnaesthesia: f.plannedAnaesthesia,
          bloodUnitsRequired: Number(f.bloodUnits) || 0,
        },
      });
      onBooked(s);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Book operation" className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-5 space-y-4 my-8">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Book operation</h2>
          <button aria-label="Close" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        {error && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-700 text-sm">{error}</div>}
        {adm ? (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex justify-between gap-2 text-sm">
            <div>
              <div className="font-semibold">{adm.patient.name} <span className="text-xs text-slate-500">{adm.patient.uhid}</span></div>
              <div className="text-xs text-slate-600">{adm.admissionNumber} · {adm.ward.name}, {adm.bed.name}</div>
            </div>
            {!admissionId && <button className="text-xs text-blue-700" onClick={() => setAdm(null)}>Change</button>}
          </div>
        ) : (
          <label className="block text-sm">
            <span className="text-slate-700">Admitted patient</span>
            <input className={fieldInput} placeholder="Name, UHID or admission number" value={query} onChange={(e) => setQuery(e.target.value)} />
            {hits.length > 0 && (
              <ul className="border border-slate-200 rounded-lg mt-1 divide-y">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" className="w-full text-left p-2 text-sm hover:bg-slate-50" onClick={() => { setAdm(h); set({ diagnosis: f.diagnosis || h.provisionalDiagnosis || '' }); }}>
                      {h.patient.name} <span className="text-xs text-slate-500">{h.patient.uhid} · {h.admissionNumber} · {h.bed.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </label>
        )}
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <label className="block sm:col-span-2"><span className="text-slate-700">Procedure</span>
            <select className={fieldInput} value={f.procedureId} onChange={(e) => { const p = procedures.find((x) => x.id === e.target.value); set({ procedureId: e.target.value, duration: String(p?.typicalDurationMinutes ?? f.duration) }); }}>
              <option value="">— choose —</option>
              {procedures.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="text-slate-700">Side</span>
            <select className={fieldInput} value={f.side} onChange={(e) => set({ side: e.target.value })}>{OT_SIDES.map((s) => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}</select>
          </label>
          <label className="block"><span className="text-slate-700">Priority</span>
            <select className={fieldInput} value={f.priority} onChange={(e) => set({ priority: e.target.value })}>{OT_PRIORITIES.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}</select>
          </label>
          <label className="block sm:col-span-2"><span className="text-slate-700">Diagnosis</span>
            <input className={fieldInput} value={f.diagnosis} onChange={(e) => set({ diagnosis: e.target.value })} />
          </label>
          <label className="block"><span className="text-slate-700">Theatre</span>
            <select className={fieldInput} value={f.theatreId} onChange={(e) => set({ theatreId: e.target.value })}>{theatres.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </label>
          <label className="block"><span className="text-slate-700">Start</span>
            <input type="datetime-local" className={fieldInput} value={f.start} onChange={(e) => set({ start: e.target.value })} />
          </label>
          <label className="block"><span className="text-slate-700">Duration (minutes)</span>
            <input type="number" min={10} step={5} className={fieldInput} value={f.duration} onChange={(e) => set({ duration: e.target.value })} />
          </label>
          <label className="block"><span className="text-slate-700">Planned anaesthesia</span>
            <select className={fieldInput} value={f.plannedAnaesthesia} onChange={(e) => set({ plannedAnaesthesia: e.target.value })}>{ANAESTHESIA_TYPES.map((s) => <option key={s} value={s}>{ANAESTHESIA_LABEL[s]}</option>)}</select>
          </label>
          <label className="block"><span className="text-slate-700">Surgeon</span>
            <select className={fieldInput} value={f.surgeonId} onChange={(e) => set({ surgeonId: e.target.value })}>
              <option value="">— choose —</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="text-slate-700">Anaesthetist (optional)</span>
            <select className={fieldInput} value={f.anaesthetistId} onChange={(e) => set({ anaesthetistId: e.target.value })}>
              <option value="">— assigned at the pre-anaesthetic check —</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="text-slate-700">Assistants</span>
            <input className={fieldInput} value={f.assistants} onChange={(e) => set({ assistants: e.target.value })} />
          </label>
          <label className="block"><span className="text-slate-700">Blood units to arrange</span>
            <input type="number" min={0} max={20} className={fieldInput} value={f.bloodUnits} onChange={(e) => set({ bloodUnits: e.target.value })} />
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={submit} disabled={busy}>{busy ? 'Booking…' : 'Book operation'}</Button>
        </div>
      </div>
    </div>
  );
}
