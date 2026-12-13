'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { ANAESTHESIA_TYPES } from '@chikitsaalye/validation';
import { apiJson, type WardBoard } from '../../../lib/api';
import { ANAESTHESIA_LABEL, PRIORITY_CHIP, SIDE_LABEL, SURGERY_STATUS, clock, dayTime, fieldInput as input, localInput, type Surgery } from '../../../lib/ot-icu';
import { AlertCircle, AlertTriangle, BedDouble, CheckCircle2, CircleDashed, ClipboardCheck, FileText, HeartPulse, RefreshCw, Scissors, ShieldCheck, Stethoscope, Syringe } from 'lucide-react';

const EVENT_LABEL: Record<string, string> = {
  SCHEDULED: 'Booked',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  PAC_RECORDED: 'Pre-anaesthetic check',
  PRE_OP_CHECKLIST: 'Pre-op checklist saved',
  IN_ROOM: 'Patient in theatre',
  WHO_SIGN_IN: 'WHO sign in',
  ANAESTHESIA_START: 'Anaesthesia started',
  WHO_TIME_OUT: 'WHO time out',
  INCISION: 'Incision',
  CLOSURE: 'Closure',
  WHO_SIGN_OUT: 'WHO sign out',
  COUNT_DISCREPANCY: 'Count discrepancy',
  ANAESTHESIA_END: 'Anaesthesia ended',
  OUT_OF_ROOM: 'Out of theatre',
  OPERATIVE_NOTE_SIGNED: 'Operative note signed',
  OPERATIVE_NOTE_AMENDED: 'Operative note amended',
  RECOVERY_DISCHARGE: 'Shifted out of recovery',
};

function Card({ title, icon, children, tone, testid }: { title: string; icon?: React.ReactNode; children: React.ReactNode; tone?: string; testid?: string }) {
  return (
    <section aria-label={title} data-testid={testid} className={`bg-white border rounded-xl p-4 space-y-3 ${tone ?? 'border-slate-200'}`}>
      <h2 className="font-semibold text-slate-900 flex items-center gap-2">{icon}{title}</h2>
      {children}
    </section>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm py-0.5">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function YesNo({ label, value, onChange, options = ['YES', 'NA'] as string[] }: { label: string; value: string; onChange: (v: string) => void; options?: string[] }) {
  return (
    <fieldset className="text-sm">
      <legend className="text-slate-700">{label}</legend>
      <div className="flex gap-3 mt-0.5">
        {options.map((o) => (
          <label key={o} className="flex items-center gap-1">
            <input type="radio" checked={value === o} onChange={() => onChange(o)} /> {o === 'NA' ? 'Not applicable' : o === 'YES' ? 'Yes' : o === 'NO' ? 'No' : o}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function SurgeryPage() {
  const { id } = useParams<{ id: string }>();
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [s, setS] = useState<Surgery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setS(await apiJson<Surgery>(apiFetch, `/ot/surgeries/${id}`));
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, id]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (path: string, json: unknown, ok: string) => {
    setError(null);
    setNotice(null);
    try {
      const r = await apiJson<Surgery>(apiFetch, `/ot/surgeries/${id}${path}`, { method: 'POST', json });
      setS(r);
      setNotice(ok);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return r;
    } catch (e: any) {
      setError(e.message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return null;
    }
  };

  const doctor = hasPermission('ENCOUNTER.CREATE') && hasPermission('ENCOUNTER.UPDATE');
  const st = s ? SURGERY_STATUS[s.status] : null;

  return (
    <ProtectedRoute>
      <PageContainer
        title={s ? s.patient.name : 'Operation'}
        subtitle={s ? `${s.surgeryNumber} · ${s.patient.uhid} · ${s.patient.age ?? '?'}y ${s.patient.gender.toLowerCase()} · ${s.admission?.admissionNumber ?? ''}` : undefined}
        breadcrumbs={[{ label: 'Operation theatres', href: '/ot' }, { label: s?.surgeryNumber ?? 'Operation', current: true }]}
        actions={
          <div className="flex gap-2">
            {s && hasPermission('IPD.ACCESS') && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/ipd/${s.admissionId}`)}><Stethoscope className="w-3.5 h-3.5 mr-1.5" /> Inpatient chart</Button>
            )}
            <Button variant="outline" size="sm" aria-label="Reload" onClick={load}><RefreshCw className="w-3.5 h-3.5" /></Button>
          </div>
        }
      >
        {!s ? (
          error ? <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div> : <div className="text-sm text-slate-500">Loading…</div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm font-bold px-3 py-1 rounded-full ${st!.chip}`} data-testid="status">{st!.label}</span>
              {s.priority !== 'ELECTIVE' && <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${PRIORITY_CHIP[s.priority]}`}>{s.priority}</span>}
              <span className="text-sm text-slate-700 font-semibold">{s.procedure.name}{s.side !== 'NA' ? ` — ${SIDE_LABEL[s.side].toLowerCase()}` : ''}</span>
              <span className="text-sm text-slate-500">{s.theatre.name} · {dayTime(s.scheduledStart)}–{clock(s.scheduledEnd)}</span>
            </div>
            {s.patient.allergies.length > 0 && (
              <div role="note" className="p-2.5 bg-rose-50 border border-rose-300 rounded-lg text-rose-800 text-sm font-semibold flex gap-2">
                <AlertTriangle className="w-4 h-4 mt-0.5" /> Allergy: {s.patient.allergies.map((a) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ')}
              </div>
            )}
            {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
            {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}

            <div className="grid lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 space-y-4">
                {s.status === 'SCHEDULED' && (
                  <>
                    <PacCard s={s} doctor={doctor} act={act} />
                    <PreOpCard s={s} act={act} />
                  </>
                )}
                {(s.status === 'SCHEDULED' || s.status === 'IN_THEATRE') && <TheatreCard s={s} act={act} />}
                {(s.status === 'IN_THEATRE' || s.status === 'IN_RECOVERY') && <AnaesthesiaChart s={s} act={act} />}
                {s.times.incisionAt && s.status !== 'CANCELLED' && <OperativeNoteCard s={s} doctor={doctor} act={act} />}
                {s.status === 'IN_RECOVERY' && <RecoveryCard s={s} act={act} />}
                {s.status === 'COMPLETED' && s.recovery && (
                  <Card title="Recovery" icon={<BedDouble className="w-4 h-4 text-emerald-600" />} tone="border-emerald-300" testid="recovery-done">
                    <p className="text-sm">Shifted to <b>{s.recovery.destination === 'ICU' ? 'ICU' : 'the ward'}</b> at {dayTime(s.times.recoveryOutAt!)} with Aldrete {s.recovery.aldreteScore}/10.</p>
                    {s.recovery.notes && <p className="text-sm text-slate-600 whitespace-pre-line">{s.recovery.notes}</p>}
                    {s.recovery.destination === 'ICU' && hasPermission('ICU.ACCESS') && <Button size="sm" variant="outline" onClick={() => router.push(`/icu/${s.admissionId}`)}>Open ICU chart</Button>}
                  </Card>
                )}
                {s.status === 'CANCELLED' && s.cancellation && (
                  <Card title="Cancelled" tone="border-rose-300"><p className="text-sm">{s.cancellation.reason} — {s.cancellation.by?.name}, {dayTime(s.cancellation.at)}</p></Card>
                )}
              </div>
              <div className="space-y-4">
                <BookingCard s={s} act={act} />
                <Card title="Timeline" testid="timeline">
                  <ol className="space-y-1.5 text-sm">
                    {(s.events ?? []).filter((e) => !e.type.startsWith('ANAES_')).map((e) => (
                      <li key={e.id} className="flex gap-2">
                        <span className="font-mono text-xs text-slate-500 w-12 shrink-0 pt-0.5">{clock(e.at)}</span>
                        <span className={e.type === 'COUNT_DISCREPANCY' || e.type === 'CANCELLED' ? 'text-rose-700 font-semibold' : ''}>
                          {EVENT_LABEL[e.type] ?? e.type}
                          {e.by && <span className="text-xs text-slate-500"> · {e.by}</span>}
                          {e.type === 'COUNT_DISCREPANCY' && e.details?.action && <span className="block text-xs">{e.details.action}</span>}
                          {(e.type === 'RESCHEDULED' || e.type === 'CANCELLED') && e.details?.reason && <span className="block text-xs text-slate-500">{e.details.reason}</span>}
                        </span>
                      </li>
                    ))}
                  </ol>
                </Card>
              </div>
            </div>
          </div>
        )}
      </PageContainer>
    </ProtectedRoute>
  );
}

type Act = (path: string, json: unknown, ok: string) => Promise<Surgery | null>;

function BookingCard({ s, act }: { s: Surgery; act: Act }) {
  const [mode, setMode] = useState<'none' | 'move' | 'cancel'>('none');
  const [move, setMove] = useState({ start: localInput(new Date(s.scheduledStart)), duration: String(s.durationMinutes), reason: '' });
  const [reason, setReason] = useState('');
  return (
    <Card title="Booking" icon={<Scissors className="w-4 h-4 text-slate-500" />}>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
        <dt className="text-slate-500">Diagnosis</dt><dd>{s.diagnosis}</dd>
        <dt className="text-slate-500">Surgeon</dt><dd>{s.surgeon.name}</dd>
        <dt className="text-slate-500">Assistants</dt><dd>{s.assistants || '—'}</dd>
        <dt className="text-slate-500">Anaesthetist</dt><dd>{s.anaesthetist?.name ?? '—'}</dd>
        <dt className="text-slate-500">Anaesthesia</dt><dd>{ANAESTHESIA_LABEL[s.anaesthesiaType ?? s.plannedAnaesthesia]}{s.anaesthesiaType ? '' : ' (planned)'}</dd>
        <dt className="text-slate-500">Blood</dt><dd>{s.bloodUnitsRequired ? `${s.bloodUnitsRequired} unit(s)` : 'Not required'}</dd>
        <dt className="text-slate-500">Ward</dt><dd>{s.admission ? `${s.admission.ward}, ${s.admission.bed}` : '—'}</dd>
        {s.rescheduleCount > 0 && <><dt className="text-slate-500">Moved</dt><dd>{s.rescheduleCount}×</dd></>}
      </dl>
      {s.status === 'SCHEDULED' && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setMode(mode === 'move' ? 'none' : 'move')}>Reschedule</Button>
            <Button size="sm" variant="outline" onClick={() => setMode(mode === 'cancel' ? 'none' : 'cancel')}>Cancel operation</Button>
          </div>
          {mode === 'move' && (
            <div className="space-y-2 text-sm">
              <label className="block">New start<input type="datetime-local" className={input} value={move.start} onChange={(e) => setMove({ ...move, start: e.target.value })} /></label>
              <label className="block">Duration (minutes)<input type="number" className={input} value={move.duration} onChange={(e) => setMove({ ...move, duration: e.target.value })} /></label>
              <label className="block">Reason for moving<input className={input} value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })} /></label>
              <Button size="sm" variant="primary" onClick={async () => (await act('/reschedule', { scheduledStart: new Date(move.start).toISOString(), durationMinutes: Number(move.duration), reason: move.reason }, 'Operation moved.')) && setMode('none')}>Save new time</Button>
            </div>
          )}
          {mode === 'cancel' && (
            <div className="space-y-2 text-sm">
              <label className="block">Reason for cancellation<input className={input} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <Button size="sm" variant="primary" onClick={() => act('/cancel', { reason }, 'Operation cancelled.')}>Confirm cancellation</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function PacCard({ s, doctor, act }: { s: Surgery; doctor: boolean; act: Act }) {
  const p = s.pac;
  const [f, setF] = useState({
    asaGrade: String(p?.asaGrade ?? 1),
    emergency: Boolean(p?.emergency ?? s.priority === 'EMERGENCY'),
    mallampati: String(p?.mallampati ?? ''),
    comorbidities: p?.comorbidities ?? '',
    airwayNotes: p?.airwayNotes ?? '',
    plannedAnaesthesia: p?.plannedAnaesthesia ?? s.plannedAnaesthesia,
    fitness: p?.fitness ?? 'FIT',
    advice: p?.advice ?? '',
  });
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  const done = Boolean(p);
  return (
    <Card title="Pre-anaesthetic check" icon={done ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <CircleDashed className="w-4 h-4 text-amber-600" />} tone={p?.fitness === 'UNFIT' ? 'border-rose-300' : undefined} testid="pac">
      {p && (
        <p className="text-sm">
          ASA {p.asaGrade}{p.emergency ? 'E' : ''} · <b>{p.fitness === 'FIT' ? 'Fit' : p.fitness === 'FIT_WITH_RISK' ? 'Fit with risk' : 'Unfit'}</b> for {ANAESTHESIA_LABEL[s.plannedAnaesthesia]?.toLowerCase()} anaesthesia — {p.by?.name}, {dayTime(p.at)}
          {p.advice && <span className="block text-slate-600">{p.advice}</span>}
        </p>
      )}
      {doctor ? (
        <div className="grid sm:grid-cols-4 gap-2 text-sm">
          <label className="block">ASA grade<select className={input} value={f.asaGrade} onChange={(e) => set({ asaGrade: e.target.value })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>ASA {n}</option>)}</select></label>
          <label className="flex items-end gap-1 pb-2"><input type="checkbox" checked={f.emergency} onChange={(e) => set({ emergency: e.target.checked })} /> Emergency (E)</label>
          <label className="block">Mallampati<select className={input} value={f.mallampati} onChange={(e) => set({ mallampati: e.target.value })}><option value="">—</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Class {n}</option>)}</select></label>
          <label className="block">Planned anaesthesia<select className={input} value={f.plannedAnaesthesia} onChange={(e) => set({ plannedAnaesthesia: e.target.value })}>{ANAESTHESIA_TYPES.map((t) => <option key={t} value={t}>{ANAESTHESIA_LABEL[t]}</option>)}</select></label>
          <label className="block sm:col-span-2">Comorbidities<input className={input} value={f.comorbidities} onChange={(e) => set({ comorbidities: e.target.value })} /></label>
          <label className="block sm:col-span-2">Airway notes<input className={input} value={f.airwayNotes} onChange={(e) => set({ airwayNotes: e.target.value })} /></label>
          <fieldset className="sm:col-span-4">
            <legend>Fitness</legend>
            <div className="flex gap-4">
              {[['FIT', 'Fit'], ['FIT_WITH_RISK', 'Fit with risk'], ['UNFIT', 'Unfit']].map(([v, l]) => (
                <label key={v} className="flex items-center gap-1"><input type="radio" name="fitness" checked={f.fitness === v} onChange={() => set({ fitness: v })} /> {l}</label>
              ))}
            </div>
          </fieldset>
          <label className="block sm:col-span-4">Risk / advice<textarea className={input} rows={2} value={f.advice} onChange={(e) => set({ advice: e.target.value })} /></label>
          <div className="sm:col-span-4">
            <Button size="sm" variant="primary" onClick={() => act('/pac', { asaGrade: Number(f.asaGrade), emergency: f.emergency, mallampati: f.mallampati ? Number(f.mallampati) : null, comorbidities: f.comorbidities || null, airwayNotes: f.airwayNotes || null, plannedAnaesthesia: f.plannedAnaesthesia, fitness: f.fitness, advice: f.advice || null }, 'Pre-anaesthetic check saved.')}>
              Save pre-anaesthetic check
            </Button>
          </div>
        </div>
      ) : (
        !p && <p className="text-sm text-amber-800">Waiting for the anaesthetist.</p>
      )}
    </Card>
  );
}

function PreOpCard({ s, act }: { s: Surgery; act: Act }) {
  const p = s.preOp;
  const [f, setF] = useState({
    consentSigned: Boolean(p.consentSigned),
    anaesthesiaConsentSigned: Boolean(p.anaesthesiaConsentSigned),
    consentWitness: p.consentWitness ?? '',
    siteMarked: Boolean(p.siteMarked),
    npoSince: p.npoSince ? localInput(new Date(p.npoSince)) : '',
    investigationsReviewed: Boolean(p.investigationsReviewed),
    bloodArranged: Boolean(p.bloodArranged),
    idBandChecked: Boolean(p.idBandChecked),
    allergiesChecked: Boolean(p.allergiesChecked),
    jewelleryAndProsthesesRemoved: Boolean(p.jewelleryAndProsthesesRemoved),
    preOpMedicationGiven: p.preOpMedicationGiven ?? '',
    notes: p.notes ?? '',
  });
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  return (
    <Card title="Pre-operative checklist" icon={p.complete ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <ClipboardCheck className="w-4 h-4 text-amber-600" />} testid="preop">
      {!p.complete && p.missing.length > 0 && <p className="text-sm text-amber-800">Still needed: {p.missing.join(', ')}</p>}
      {p.complete && <p className="text-sm text-emerald-700">Complete — {p.by?.name}, {p.at && dayTime(p.at)}</p>}
      <div className="grid sm:grid-cols-2 gap-x-4">
        <Check label="Surgical consent signed" checked={f.consentSigned} onChange={(v) => set({ consentSigned: v })} />
        <Check label="Anaesthesia consent signed" checked={f.anaesthesiaConsentSigned} onChange={(v) => set({ anaesthesiaConsentSigned: v })} />
        {s.side !== 'NA' && <Check label={`Site marked (${SIDE_LABEL[s.side].toLowerCase()})`} checked={f.siteMarked} onChange={(v) => set({ siteMarked: v })} />}
        <Check label="Investigations reviewed" checked={f.investigationsReviewed} onChange={(v) => set({ investigationsReviewed: v })} />
        {s.bloodUnitsRequired > 0 && <Check label={`${s.bloodUnitsRequired} unit(s) of blood arranged`} checked={f.bloodArranged} onChange={(v) => set({ bloodArranged: v })} />}
        <Check label="Identity band checked" checked={f.idBandChecked} onChange={(v) => set({ idBandChecked: v })} />
        <Check label="Allergies checked" checked={f.allergiesChecked} onChange={(v) => set({ allergiesChecked: v })} />
        <Check label="Jewellery, dentures, prostheses removed" checked={f.jewelleryAndProsthesesRemoved} onChange={(v) => set({ jewelleryAndProsthesesRemoved: v })} />
      </div>
      <div className="grid sm:grid-cols-2 gap-2 text-sm">
        <label className="block">Nil by mouth since<input type="datetime-local" className={input} value={f.npoSince} onChange={(e) => set({ npoSince: e.target.value })} /></label>
        <label className="block">Consent witness<input className={input} value={f.consentWitness} onChange={(e) => set({ consentWitness: e.target.value })} /></label>
        <label className="block">Pre-op medication given<input className={input} value={f.preOpMedicationGiven} onChange={(e) => set({ preOpMedicationGiven: e.target.value })} /></label>
        <label className="block">Notes<input className={input} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
      <Button size="sm" variant="primary" onClick={() => act('/pre-op', { ...f, siteMarked: s.side === 'NA' ? true : f.siteMarked, bloodArranged: s.bloodUnitsRequired > 0 ? f.bloodArranged : true, npoSince: f.npoSince ? new Date(f.npoSince).toISOString() : null, consentWitness: f.consentWitness || null, preOpMedicationGiven: f.preOpMedicationGiven || null, notes: f.notes || null }, 'Pre-op checklist saved.')}>
        Save checklist
      </Button>
    </Card>
  );
}

const STEPS: Array<{ key: string; label: string; time?: keyof Surgery['times']; check?: 'signIn' | 'timeOut' | 'signOut' }> = [
  { key: 'IN_ROOM', label: 'Patient in theatre', time: 'inRoomAt' },
  { key: 'sign-in', label: 'WHO sign in (before induction)', check: 'signIn' },
  { key: 'ANAESTHESIA_START', label: 'Anaesthesia start', time: 'anaesthesiaStartAt' },
  { key: 'time-out', label: 'WHO time out (before incision)', check: 'timeOut' },
  { key: 'INCISION', label: 'Incision', time: 'incisionAt' },
  { key: 'CLOSURE', label: 'Closure', time: 'closureAt' },
  { key: 'sign-out', label: 'WHO sign out (before leaving)', check: 'signOut' },
  { key: 'ANAESTHESIA_END', label: 'Anaesthesia end', time: 'anaesthesiaEndAt' },
  { key: 'OUT_OF_ROOM', label: 'Out of theatre to recovery', time: 'outOfRoomAt' },
];

function TheatreCard({ s, act }: { s: Surgery; act: Act }) {
  const next = STEPS.find((x) => (x.time ? !s.times[x.time] : !s.checklist[x.check!]));
  const [at, setAt] = useState('');
  const [type, setType] = useState(s.plannedAnaesthesia);
  const record = async (event: string) => {
    const r = await act('/times', { event, at: at ? new Date(at).toISOString() : null, ...(event === 'ANAESTHESIA_START' ? { anaesthesiaType: type } : {}) }, `${STEPS.find((x) => x.key === event)!.label} recorded.`);
    if (r) setAt('');
  };
  return (
    <Card title="In theatre" icon={<ShieldCheck className="w-4 h-4 text-violet-600" />} tone={s.status === 'IN_THEATRE' ? 'border-violet-300' : undefined} testid="theatre">
      {s.status === 'SCHEDULED' && !s.readiness.canWheelIn && (
        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900">
          Not ready for theatre:
          <ul className="list-disc ml-5">{s.readiness.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        </div>
      )}
      <ol className="space-y-1.5">
        {STEPS.map((x) => {
          const doneAt = x.time ? s.times[x.time] : s.checklist[x.check!]?.at;
          const isNext = next?.key === x.key;
          return (
            <li key={x.key} className={`flex items-center gap-2 text-sm ${isNext ? 'font-semibold text-slate-900' : doneAt ? 'text-slate-700' : 'text-slate-400'}`}>
              {doneAt ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <CircleDashed className="w-4 h-4" />}
              <span className="flex-1">{x.label}</span>
              {doneAt && <span className="font-mono text-xs">{clock(doneAt)}</span>}
            </li>
          );
        })}
      </ol>
      {next && (next.time ? (
        <div className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-2 text-sm">
          {next.key === 'ANAESTHESIA_START' && (
            <label className="block">Anaesthesia given<select className={input} value={type} onChange={(e) => setType(e.target.value)}>{ANAESTHESIA_TYPES.map((t) => <option key={t} value={t}>{ANAESTHESIA_LABEL[t]}</option>)}</select></label>
          )}
          <label className="block">Time (blank = now)<input type="datetime-local" className={input} value={at} onChange={(e) => setAt(e.target.value)} /></label>
          <Button variant="primary" size="sm" disabled={next.key === 'IN_ROOM' && !s.readiness.canWheelIn} onClick={() => record(next.key)}>Record: {next.label}</Button>
        </div>
      ) : (
        <WhoForm phase={next.key as 'sign-in' | 'time-out' | 'sign-out'} s={s} act={act} />
      ))}
    </Card>
  );
}

function WhoForm({ phase, s, act }: { phase: 'sign-in' | 'time-out' | 'sign-out'; s: Surgery; act: Act }) {
  const allergy = s.patient.allergies.map((a) => a.allergen).join(', ');
  const [f, setF] = useState<Record<string, any>>(
    phase === 'sign-in'
      ? { identitySiteProcedureConsentConfirmed: false, siteMarkedOrNotApplicable: false, anaesthesiaSafetyCheckDone: false, pulseOximeterOn: false, knownAllergy: allergy ? 'YES' : 'NO', allergyDetails: allergy, difficultAirwayRisk: 'NO', airwayEquipmentAvailable: false, bloodLossRiskOver500ml: s.bloodUnitsRequired > 0 ? 'YES' : 'NO', accessAndFluidsPlanned: false }
      : phase === 'time-out'
        ? { teamIntroduced: false, patientSiteProcedureConfirmed: false, antibioticProphylaxis: 'YES', surgeonCriticalStepsReviewed: false, anaesthesiaConcernsReviewed: false, sterilityConfirmed: false, essentialImagingDisplayed: 'NA' }
        : { procedureNameRecorded: false, countsCorrect: 'YES', countDiscrepancyAction: '', specimensLabelled: 'YES', equipmentProblems: '', recoveryConcerns: '' }
  );
  const set = (x: Record<string, any>) => setF((v) => ({ ...v, ...x }));
  const yes = (k: string) => f[k] === 'YES';
  const submit = () => {
    let body: Record<string, unknown> = { ...f };
    if (phase === 'sign-in') body = { ...f, knownAllergy: yes('knownAllergy'), difficultAirwayRisk: yes('difficultAirwayRisk'), bloodLossRiskOver500ml: yes('bloodLossRiskOver500ml'), allergyDetails: f.allergyDetails || null };
    if (phase === 'sign-out') body = { ...f, countsCorrect: yes('countsCorrect'), countDiscrepancyAction: f.countDiscrepancyAction || null, equipmentProblems: f.equipmentProblems || null, recoveryConcerns: f.recoveryConcerns || null };
    act(`/checklist/${phase}`, body, `WHO ${phase.replace('-', ' ')} done.`);
  };
  const title = phase === 'sign-in' ? 'WHO sign in — before induction' : phase === 'time-out' ? 'WHO time out — before skin incision' : 'WHO sign out — before the patient leaves theatre';
  return (
    <div className="border-t border-slate-100 pt-3 space-y-2" data-testid={`who-${phase}`}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {phase === 'sign-in' && (
        <>
          <Check label="Patient has confirmed identity, site, procedure and consent" checked={f.identitySiteProcedureConsentConfirmed} onChange={(v) => set({ identitySiteProcedureConsentConfirmed: v })} />
          <Check label="Site marked / not applicable" checked={f.siteMarkedOrNotApplicable} onChange={(v) => set({ siteMarkedOrNotApplicable: v })} />
          <Check label="Anaesthesia machine and medication check complete" checked={f.anaesthesiaSafetyCheckDone} onChange={(v) => set({ anaesthesiaSafetyCheckDone: v })} />
          <Check label="Pulse oximeter on the patient and working" checked={f.pulseOximeterOn} onChange={(v) => set({ pulseOximeterOn: v })} />
          <YesNo label="Known allergy?" value={f.knownAllergy} options={['NO', 'YES']} onChange={(v) => set({ knownAllergy: v })} />
          {yes('knownAllergy') && <label className="block text-sm">Allergy<input className={input} value={f.allergyDetails} onChange={(e) => set({ allergyDetails: e.target.value })} /></label>}
          <YesNo label="Difficult airway / aspiration risk?" value={f.difficultAirwayRisk} options={['NO', 'YES']} onChange={(v) => set({ difficultAirwayRisk: v })} />
          {yes('difficultAirwayRisk') && <Check label="Equipment and assistance available" checked={f.airwayEquipmentAvailable} onChange={(v) => set({ airwayEquipmentAvailable: v })} />}
          <YesNo label="Risk of more than 500 ml blood loss?" value={f.bloodLossRiskOver500ml} options={['NO', 'YES']} onChange={(v) => set({ bloodLossRiskOver500ml: v })} />
          {yes('bloodLossRiskOver500ml') && <Check label="Two IVs / central access and fluids planned" checked={f.accessAndFluidsPlanned} onChange={(v) => set({ accessAndFluidsPlanned: v })} />}
        </>
      )}
      {phase === 'time-out' && (
        <>
          <Check label="All team members introduced by name and role" checked={f.teamIntroduced} onChange={(v) => set({ teamIntroduced: v })} />
          <Check label="Patient, site and procedure confirmed" checked={f.patientSiteProcedureConfirmed} onChange={(v) => set({ patientSiteProcedureConfirmed: v })} />
          <YesNo label="Antibiotic prophylaxis given in the last 60 minutes?" value={f.antibioticProphylaxis} onChange={(v) => set({ antibioticProphylaxis: v })} />
          <Check label="Surgeon: critical steps, duration and expected blood loss reviewed" checked={f.surgeonCriticalStepsReviewed} onChange={(v) => set({ surgeonCriticalStepsReviewed: v })} />
          <Check label="Anaesthetist: patient-specific concerns reviewed" checked={f.anaesthesiaConcernsReviewed} onChange={(v) => set({ anaesthesiaConcernsReviewed: v })} />
          <Check label="Nursing: sterility confirmed, equipment issues addressed" checked={f.sterilityConfirmed} onChange={(v) => set({ sterilityConfirmed: v })} />
          <YesNo label="Essential imaging displayed?" value={f.essentialImagingDisplayed} onChange={(v) => set({ essentialImagingDisplayed: v })} />
        </>
      )}
      {phase === 'sign-out' && (
        <>
          <Check label="Name of the procedure recorded" checked={f.procedureNameRecorded} onChange={(v) => set({ procedureNameRecorded: v })} />
          <YesNo label="Instrument, swab and needle counts correct?" value={f.countsCorrect} options={['YES', 'NO']} onChange={(v) => set({ countsCorrect: v })} />
          {f.countsCorrect === 'NO' && <label className="block text-sm text-rose-800">Search and action taken<textarea className={input} rows={2} value={f.countDiscrepancyAction} onChange={(e) => set({ countDiscrepancyAction: e.target.value })} /></label>}
          <YesNo label="Specimens labelled (with patient name)?" value={f.specimensLabelled} onChange={(v) => set({ specimensLabelled: v })} />
          <label className="block text-sm">Equipment problems<input className={input} value={f.equipmentProblems} onChange={(e) => set({ equipmentProblems: e.target.value })} /></label>
          <label className="block text-sm">Key concerns for recovery<input className={input} value={f.recoveryConcerns} onChange={(e) => set({ recoveryConcerns: e.target.value })} /></label>
        </>
      )}
      <Button size="sm" variant="primary" onClick={submit}>Complete {phase.replace('-', ' ')}</Button>
    </div>
  );
}

function AnaesthesiaChart({ s, act }: { s: Surgery; act: Act }) {
  const [kind, setKind] = useState<'VITALS' | 'DRUG' | 'FLUID' | 'BLOOD' | 'NOTE'>('VITALS');
  const [f, setF] = useState<Record<string, string>>({});
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const n = (k: string) => (f[k] ? Number(f[k]) : null);
  const entries = (s.events ?? []).filter((e) => e.type.startsWith('ANAES_')).reverse();
  const save = async () => {
    const body =
      kind === 'VITALS' ? { kind, heartRate: n('hr'), systolic: n('sbp'), diastolic: n('dbp'), spo2: n('spo2'), etco2: n('etco2') }
      : kind === 'DRUG' ? { kind, drug: f.drug, dose: f.dose, route: f.route || 'IV' }
      : kind === 'FLUID' ? { kind, fluid: f.fluid, volumeMl: n('vol') }
      : kind === 'BLOOD' ? { kind, product: f.product, bagNumber: f.bag, volumeMl: n('vol') }
      : { kind, text: f.text };
    if (await act('/anaesthesia', body, 'Added to the anaesthesia chart.')) setF({});
  };
  const fld = (k: string, label: string, type = 'text') => (
    <label className="block">{label}<input type={type} className={input} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></label>
  );
  return (
    <Card title="Anaesthesia chart" icon={<Syringe className="w-4 h-4 text-slate-500" />} testid="anaesthesia">
      <div role="tablist" className="flex flex-wrap gap-1">
        {(['VITALS', 'DRUG', 'FLUID', 'BLOOD', 'NOTE'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setF({}); }} className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${kind === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white border-slate-200'}`}>
            {k.charAt(0) + k.slice(1).toLowerCase()}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-sm items-end">
        {kind === 'VITALS' && <>{fld('hr', 'Pulse', 'number')}{fld('sbp', 'BP systolic', 'number')}{fld('dbp', 'BP diastolic', 'number')}{fld('spo2', 'SpO₂ %', 'number')}{fld('etco2', 'EtCO₂', 'number')}</>}
        {kind === 'DRUG' && <>{fld('drug', 'Drug')}{fld('dose', 'Dose')}{fld('route', 'Route')}</>}
        {kind === 'FLUID' && <>{fld('fluid', 'Fluid')}{fld('vol', 'Volume ml', 'number')}</>}
        {kind === 'BLOOD' && <>{fld('product', 'Product')}{fld('bag', 'Bag number')}{fld('vol', 'Volume ml', 'number')}</>}
        {kind === 'NOTE' && <div className="col-span-2 sm:col-span-4">{fld('text', 'Note')}</div>}
        <Button size="sm" variant="primary" onClick={save}>Add</Button>
      </div>
      {entries.length > 0 && (
        <table className="w-full text-sm">
          <tbody>
            {entries.map((e) => {
              const d = e.details ?? {};
              const text =
                e.type === 'ANAES_VITALS' ? [d.heartRate && `HR ${d.heartRate}`, d.systolic && `BP ${d.systolic}/${d.diastolic ?? '?'}`, d.spo2 && `SpO₂ ${d.spo2}%`, d.etco2 && `EtCO₂ ${d.etco2}`].filter(Boolean).join(' · ')
                : e.type === 'ANAES_DRUG' ? `${d.drug} ${d.dose} ${d.route}`
                : e.type === 'ANAES_FLUID' ? `${d.fluid} ${d.volumeMl} ml`
                : e.type === 'ANAES_BLOOD' ? `${d.product} (bag ${d.bagNumber}) ${d.volumeMl} ml`
                : d.text;
              return (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="py-1 pr-2 font-mono text-xs text-slate-500 w-12">{clock(e.at)}</td>
                  <td className="py-1 pr-2 text-xs text-slate-500 w-14">{e.type.replace('ANAES_', '').toLowerCase()}</td>
                  <td className="py-1">{text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function OperativeNoteCard({ s, doctor, act }: { s: Surgery; doctor: boolean; act: Act }) {
  const n = s.operativeNote;
  const [edit, setEdit] = useState(!n);
  const [f, setF] = useState({
    preOpDiagnosis: n?.preOpDiagnosis ?? s.diagnosis,
    postOpDiagnosis: n?.postOpDiagnosis ?? '',
    procedurePerformed: n?.procedurePerformed ?? s.procedure.name,
    findings: n?.findings ?? '',
    procedureDetails: n?.procedureDetails ?? '',
    estimatedBloodLossMl: String(n?.estimatedBloodLossMl ?? ''),
    complications: n?.complications ?? 'None',
    drains: n?.drains ?? '',
    postOpInstructions: n?.postOpInstructions ?? '',
  });
  const [implants, setImplants] = useState<Array<{ name: string; lotNumber: string; quantity: number }>>(n?.implants ?? []);
  const [specimens, setSpecimens] = useState<Array<{ name: string; sentFor: string }>>(n?.specimens ?? []);
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  const locked = s.status === 'COMPLETED';
  const area = (k: keyof typeof f, label: string, rows = 2) => (
    <label className="block sm:col-span-2">{label}<textarea className={input} rows={rows} value={f[k]} onChange={(e) => set({ [k]: e.target.value } as any)} /></label>
  );
  return (
    <Card title="Operative note" icon={<FileText className="w-4 h-4 text-slate-500" />} tone={n ? 'border-emerald-300' : 'border-amber-300'} testid="opnote">
      {n && !edit && (
        <div className="text-sm space-y-1">
          <p><b>{n.procedurePerformed}</b> — {n.postOpDiagnosis}</p>
          <p><span className="text-slate-500">Findings:</span> {n.findings}</p>
          <p className="whitespace-pre-line"><span className="text-slate-500">Procedure:</span> {n.procedureDetails}</p>
          <p><span className="text-slate-500">Blood loss:</span> {n.estimatedBloodLossMl} ml · <span className="text-slate-500">Complications:</span> {n.complications}{n.drains ? ` · Drains: ${n.drains}` : ''}</p>
          {n.implants?.length > 0 && <p><span className="text-slate-500">Implants:</span> {n.implants.map((i: any) => `${i.name} ×${i.quantity} (lot ${i.lotNumber})`).join(', ')}</p>}
          {n.specimens?.length > 0 && <p><span className="text-slate-500">Specimens:</span> {n.specimens.map((x: any) => `${x.name} → ${x.sentFor.toLowerCase()}`).join(', ')}</p>}
          <p className="whitespace-pre-line"><span className="text-slate-500">Post-op orders:</span> {n.postOpInstructions}</p>
          <p className="text-xs text-slate-500">Signed by {n.by?.name}, {dayTime(n.at)}</p>
          {doctor && !locked && <Button size="sm" variant="outline" onClick={() => setEdit(true)}>Amend</Button>}
        </div>
      )}
      {!n && !doctor && <p className="text-sm text-amber-800">Waiting for the surgeon to sign the operative note.</p>}
      {doctor && edit && !locked && (
        <div className="grid sm:grid-cols-2 gap-2 text-sm">
          <label className="block">Pre-operative diagnosis<input className={input} value={f.preOpDiagnosis} onChange={(e) => set({ preOpDiagnosis: e.target.value })} /></label>
          <label className="block">Post-operative diagnosis<input className={input} value={f.postOpDiagnosis} onChange={(e) => set({ postOpDiagnosis: e.target.value })} /></label>
          <label className="block sm:col-span-2">Procedure performed<input className={input} value={f.procedurePerformed} onChange={(e) => set({ procedurePerformed: e.target.value })} /></label>
          {area('findings', 'Findings')}
          {area('procedureDetails', 'Procedure details', 4)}
          <label className="block">Estimated blood loss (ml)<input type="number" min={0} className={input} value={f.estimatedBloodLossMl} onChange={(e) => set({ estimatedBloodLossMl: e.target.value })} /></label>
          <label className="block">Complications<input className={input} value={f.complications} onChange={(e) => set({ complications: e.target.value })} /></label>
          <label className="block sm:col-span-2">Drains<input className={input} value={f.drains} onChange={(e) => set({ drains: e.target.value })} /></label>
          <div className="sm:col-span-2 space-y-1">
            <div className="flex items-center justify-between"><span>Implants</span><button type="button" className="text-xs text-blue-700" onClick={() => setImplants([...implants, { name: '', lotNumber: '', quantity: 1 }])}>+ Add implant</button></div>
            {implants.map((im, i) => (
              <div key={i} className="grid grid-cols-[1fr_8rem_4rem_auto] gap-1">
                <input aria-label="Implant" className={input} placeholder="Implant" value={im.name} onChange={(e) => setImplants(implants.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input aria-label="Lot number" className={input} placeholder="Lot no." value={im.lotNumber} onChange={(e) => setImplants(implants.map((x, j) => (j === i ? { ...x, lotNumber: e.target.value } : x)))} />
                <input aria-label="Quantity" type="number" min={1} className={input} value={im.quantity} onChange={(e) => setImplants(implants.map((x, j) => (j === i ? { ...x, quantity: Number(e.target.value) || 1 } : x)))} />
                <button type="button" aria-label="Remove implant" className="text-xs text-rose-700" onClick={() => setImplants(implants.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
          </div>
          <div className="sm:col-span-2 space-y-1">
            <div className="flex items-center justify-between"><span>Specimens</span><button type="button" className="text-xs text-blue-700" onClick={() => setSpecimens([...specimens, { name: '', sentFor: 'HISTOPATHOLOGY' }])}>+ Add specimen</button></div>
            {specimens.map((sp, i) => (
              <div key={i} className="grid grid-cols-[1fr_10rem_auto] gap-1">
                <input aria-label="Specimen" className={input} placeholder="Specimen" value={sp.name} onChange={(e) => setSpecimens(specimens.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <select aria-label="Sent for" className={input} value={sp.sentFor} onChange={(e) => setSpecimens(specimens.map((x, j) => (j === i ? { ...x, sentFor: e.target.value } : x)))}>
                  {['HISTOPATHOLOGY', 'CULTURE', 'CYTOLOGY', 'OTHER'].map((o) => <option key={o} value={o}>{o.charAt(0) + o.slice(1).toLowerCase()}</option>)}
                </select>
                <button type="button" aria-label="Remove specimen" className="text-xs text-rose-700" onClick={() => setSpecimens(specimens.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
          </div>
          {area('postOpInstructions', 'Post-operative orders', 3)}
          <div className="sm:col-span-2 flex gap-2">
            <Button size="sm" variant="primary" onClick={async () => (await act('/operative-note', { ...f, estimatedBloodLossMl: Number(f.estimatedBloodLossMl) || 0, drains: f.drains || null, implants, specimens }, 'Operative note signed.')) && setEdit(false)}>
              Sign operative note
            </Button>
            {n && <Button size="sm" variant="outline" onClick={() => setEdit(false)}>Cancel</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}

function RecoveryCard({ s, act }: { s: Surgery; act: Act }) {
  const { apiFetch } = useAuth();
  const [f, setF] = useState({ aldreteScore: '9', destination: 'WARD', icuBedId: '', lowScoreReason: '', notes: '' });
  const [icuBeds, setIcuBeds] = useState<Array<{ id: string; name: string; ward: string }>>([]);
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  useEffect(() => {
    apiJson<WardBoard[]>(apiFetch, '/ipd/beds')
      .then((w) => setIcuBeds(w.filter((x) => x.wardType === 'ICU').flatMap((x) => x.beds.filter((b) => b.status === 'AVAILABLE').map((b) => ({ id: b.id, name: b.name, ward: x.name })))))
      .catch(() => setIcuBeds([]));
  }, [apiFetch]);
  const low = Number(f.aldreteScore) < 9;
  return (
    <Card title="Recovery" icon={<HeartPulse className="w-4 h-4 text-sky-600" />} tone="border-sky-300" testid="recovery">
      <p className="text-sm text-slate-600">In recovery since {s.times.outOfRoomAt && clock(s.times.outOfRoomAt)}. Record recovery vitals in the anaesthesia chart. Shift out with a modified Aldrete score of 9 or more.</p>
      {!s.operativeNote && <p className="text-sm text-amber-800">The surgeon must sign the operative note before the patient leaves recovery.</p>}
      <div className="grid sm:grid-cols-3 gap-2 text-sm">
        <label className="block">Aldrete score (0–10)<input type="number" min={0} max={10} className={input} value={f.aldreteScore} onChange={(e) => set({ aldreteScore: e.target.value })} /></label>
        <fieldset className="sm:col-span-2">
          <legend>Shift to</legend>
          <div className="flex gap-4 mt-1">
            <label className="flex items-center gap-1"><input type="radio" checked={f.destination === 'WARD'} onChange={() => set({ destination: 'WARD' })} /> Back to ward ({s.admission?.bed})</label>
            <label className="flex items-center gap-1"><input type="radio" checked={f.destination === 'ICU'} onChange={() => set({ destination: 'ICU' })} /> ICU</label>
          </div>
        </fieldset>
        {f.destination === 'ICU' && (
          <label className="block sm:col-span-3">ICU bed
            <select className={input} value={f.icuBedId} onChange={(e) => set({ icuBedId: e.target.value })}>
              <option value="">— choose a free ICU bed —</option>
              {icuBeds.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.ward}</option>)}
            </select>
          </label>
        )}
        {low && <label className="block sm:col-span-3 text-amber-900">Reason for shifting with a score below 9<input className={input} value={f.lowScoreReason} onChange={(e) => set({ lowScoreReason: e.target.value })} /></label>}
        <label className="block sm:col-span-3">Handover notes<textarea className={input} rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
      <Button size="sm" variant="primary" disabled={!s.operativeNote} onClick={() => act('/recovery-discharge', { aldreteScore: Number(f.aldreteScore), destination: f.destination, icuBedId: f.destination === 'ICU' ? f.icuBedId || null : null, lowScoreReason: f.lowScoreReason || null, notes: f.notes || null }, f.destination === 'ICU' ? 'Shifted to ICU.' : 'Shifted to the ward.')}>
        Shift out of recovery
      </Button>
    </Card>
  );
}
