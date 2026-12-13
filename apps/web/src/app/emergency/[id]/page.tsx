'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { suggestAcuity, ER_RED_SIGNS, ER_YELLOW_SIGNS } from '@chikitsaalye/validation';
import { apiJson, inr, ACUITY_STYLE, ER_ARRIVAL_LABEL, ER_DISPOSITION_LABEL, minutesLabel, type Acuity, type ErCase, type WardBoard } from '../../../lib/api';
import { AlertCircle, AlertTriangle, BedDouble, FileText, HeartPulse, RefreshCw, ShieldAlert, Stethoscope, UserCheck } from 'lucide-react';

const SIGN_LABEL: Record<string, string> = {
  AIRWAY_COMPROMISE: 'Airway compromise',
  SEVERE_RESPIRATORY_DISTRESS: 'Severe respiratory distress',
  SHOCK: 'Shock / cold clammy',
  UNRESPONSIVE: 'Unresponsive',
  ACTIVE_SEIZURE: 'Active seizure',
  MAJOR_TRAUMA: 'Major trauma',
  CARDIAC_ARREST: 'Cardiac arrest',
  CHEST_PAIN: 'Chest pain',
  SEVERE_PAIN: 'Severe pain',
  ACTIVE_BLEEDING: 'Active bleeding',
  POISONING: 'Poisoning / overdose',
  PREGNANCY_COMPLICATION: 'Pregnancy complication',
  ALTERED_SENSORIUM: 'Altered sensorium',
  STROKE_SYMPTOMS: 'Stroke symptoms',
};
const EVENT_LABEL: Record<string, string> = {
  ARRIVED: 'Arrived',
  MLC_REGISTERED: 'Registered as MLC',
  POLICE_INFORMED: 'Police informed',
  TRIAGED: 'Triaged',
  RETRIAGED: 'Re-triaged',
  TROLLEY_ASSIGNED: 'Trolley',
  DOCTOR_ASSIGNED: 'Doctor assigned',
  SEEN_BY_DOCTOR: 'Seen by doctor',
  RESUSCITATION_STARTED: 'Resuscitation started',
  RESUSCITATION_STOPPED: 'Resuscitation stopped',
  IDENTIFIED: 'Patient identified',
};
const input = 'block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm';
const time = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function Card({ title, icon, children, tone }: { title: string; icon?: React.ReactNode; children: React.ReactNode; tone?: string }) {
  return (
    <section aria-label={title} className={`bg-white border rounded-xl p-4 space-y-3 ${tone ?? 'border-slate-200'}`}>
      <h2 className="font-semibold text-slate-900 flex items-center gap-2">{icon}{title}</h2>
      {children}
    </section>
  );
}

export default function EmergencyCasePage() {
  const { id } = useParams<{ id: string }>();
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [c, setC] = useState<ErCase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setC(await apiJson<ErCase>(apiFetch, `/emergency/cases/${id}`));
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
      const r = await apiJson<ErCase>(apiFetch, `/emergency/cases/${id}${path}`, { method: 'POST', json });
      setC(r);
      setNotice(ok);
      return r;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  };

  const doctor = hasPermission('ENCOUNTER.CREATE') && hasPermission('ENCOUNTER.UPDATE');
  const clinical = doctor || hasPermission('NURSING.ACCESS');
  const open = c && c.status !== 'DISPOSED';
  const st = ACUITY_STYLE[c?.acuity ?? 'NONE'];

  return (
    <ProtectedRoute>
      <PageContainer
        title={c ? c.patient.name : 'Emergency case'}
        subtitle={c ? `${c.caseNumber} · ${c.patient.uhid} · ${c.patient.age ?? '?'}${c.patient.ageEstimated ? ' (est.)' : ''}y ${c.patient.gender.toLowerCase()}` : undefined}
        breadcrumbs={[{ label: 'Emergency', href: '/emergency' }, { label: c?.caseNumber ?? 'Case', current: true }]}
        actions={
          <div className="flex gap-2">
            {c && clinical && hasPermission('ENCOUNTER.READ') && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/opd/${c.encounterId}`)}><Stethoscope className="w-3.5 h-3.5 mr-1.5" /> Notes, orders & medicines</Button>
            )}
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5" /></Button>
          </div>
        }
      >
        {!c ? (
          error ? <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div> : <div className="text-sm text-slate-500">Loading…</div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm font-bold px-3 py-1 rounded-full ${st.chip}`} data-testid="acuity">{st.label}</span>
              {c.isMlc && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">MLC {c.mlcNumber}</span>}
              {c.isUnidentified && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">Unidentified</span>}
              {c.resuscitation?.active && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white flex items-center gap-1"><HeartPulse className="w-3 h-3" /> Resuscitation in progress</span>}
              <span className="text-sm text-slate-600">
                {c.status === 'DISPOSED' ? `Closed: ${ER_DISPOSITION_LABEL[c.disposition ?? ''] ?? c.disposition}` : c.seenAt ? `Seen by doctor after ${minutesLabel(c.waitingMinutes)}` : `Waiting ${minutesLabel(c.waitingMinutes)}`}
              </span>
              {c.overdue && <span className="text-xs font-bold text-rose-700 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Doctor overdue</span>}
            </div>
            {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
            {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}

            {c.status === 'DISPOSED' && (
              <Card title="Outcome" icon={<FileText className="w-4 h-4" />}>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  <dt className="text-slate-500">Outcome</dt><dd data-testid="outcome">{ER_DISPOSITION_LABEL[c.disposition ?? ''] ?? c.disposition}</dd>
                  <dt className="text-slate-500">At</dt><dd>{c.dispositionAt ? time(c.dispositionAt) : ''} {c.dispositionBy ? `by ${c.dispositionBy}` : ''}</dd>
                  {c.referredTo && (<><dt className="text-slate-500">Referred to</dt><dd>{c.referredTo}</dd></>)}
                  {c.timeOfDeath && (<><dt className="text-slate-500">Time of death</dt><dd>{time(c.timeOfDeath)}</dd></>)}
                  {c.dispositionNotes && (<><dt className="text-slate-500">Notes</dt><dd className="whitespace-pre-wrap">{c.dispositionNotes}</dd></>)}
                </dl>
                {c.admissionId && <Button size="sm" variant="outline" onClick={() => router.push(`/ipd/${c.admissionId}`)}>Open inpatient chart</Button>}
              </Card>
            )}

            <div className="grid lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 space-y-4">
                {open && clinical && <Triage c={c} act={act} />}
                {open && clinical && <Treatment c={c} act={act} doctor={doctor} />}
                {open && <Disposition c={c} act={act} doctor={doctor} />}
              </div>
              <div className="space-y-4">
                <Card title="Arrival">
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt className="text-slate-500">Arrived</dt><dd>{time(c.arrivalAt)}</dd>
                    <dt className="text-slate-500">Mode</dt><dd>{ER_ARRIVAL_LABEL[c.arrivalMode] ?? c.arrivalMode}</dd>
                    <dt className="text-slate-500">Complaint</dt><dd>{c.chiefComplaint}</dd>
                    {c.broughtBy && (<><dt className="text-slate-500">Brought by</dt><dd>{c.broughtBy}{c.broughtByPhone ? ` · ${c.broughtByPhone}` : ''}</dd></>)}
                    {c.referredFrom && (<><dt className="text-slate-500">Referred from</dt><dd>{c.referredFrom}</dd></>)}
                    <dt className="text-slate-500">Trolley</dt><dd>{c.bed?.name ?? '—'}</dd>
                    <dt className="text-slate-500">Doctor</dt><dd>{c.doctor?.name ?? '—'}</dd>
                  </dl>
                </Card>
                <Card title="Latest vitals">
                  {c.latestVitals ? (
                    <>
                      <dl className="grid grid-cols-3 gap-2 text-sm text-center">
                        {[
                          ['Pulse', c.latestVitals.heartRate],
                          ['BP', c.latestVitals.bloodPressureSystolic ? `${c.latestVitals.bloodPressureSystolic}/${c.latestVitals.bloodPressureDiastolic ?? '?'}` : null],
                          ['SpO₂', c.latestVitals.spo2 != null ? `${c.latestVitals.spo2}%` : null],
                          ['Resp', c.latestVitals.respiratoryRate],
                          ['Temp', c.latestVitals.temperature],
                          ['GCS', c.gcsScore],
                        ].map(([k, v]) => (
                          <div key={k as string} className="bg-slate-50 rounded-lg p-1.5"><dt className="text-[11px] text-slate-500">{k}</dt><dd className="font-semibold">{v ?? '—'}</dd></div>
                        ))}
                      </dl>
                      {c.latestVitals.recordedAt && <p className="text-xs text-slate-500">Recorded {time(c.latestVitals.recordedAt)}</p>}
                    </>
                  ) : (
                    <p className="text-sm text-slate-500">No vitals yet.</p>
                  )}
                  {c.alerts.length > 0 && (
                    <div className="flex flex-wrap gap-1" aria-label="Vital alerts">
                      {c.alerts.map((a) => <span key={a.label} className={`text-xs font-semibold px-2 py-0.5 rounded ${a.level === 'RED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{a.label}</span>)}
                    </div>
                  )}
                </Card>
                <Mlc c={c} act={act} />
                {c.isUnidentified && (hasPermission('PATIENT.UPDATE') || hasPermission('NURSING.ACCESS')) && <Identify act={act} />}
                <Card title="Timeline">
                  <ol className="text-sm space-y-2" data-testid="timeline">
                    {(c.timeline ?? []).map((e, i) => (
                      <li key={i} className="border-l-2 border-slate-200 pl-2">
                        <div className="font-medium">{EVENT_LABEL[e.type] ?? (e.type.startsWith('DISPOSED_') ? ER_DISPOSITION_LABEL[e.type.slice(9)] : e.type)}{eventDetail(e)}</div>
                        <div className="text-xs text-slate-500">{time(e.at)}{e.by ? ` · ${e.by}` : ''}</div>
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

function eventDetail(e: { type: string; details: Record<string, any> | null }) {
  const d = e.details ?? {};
  if (e.type === 'TRIAGED' || e.type === 'RETRIAGED') return `: ${d.acuity}${d.overrideReason ? ` (suggested ${d.suggested}: ${d.overrideReason})` : ''}`;
  if (e.type === 'TROLLEY_ASSIGNED') return `: ${d.to ?? 'none'}`;
  if (e.type === 'DOCTOR_ASSIGNED') return d.doctor ? `: ${d.doctor}` : '';
  if (e.type === 'SEEN_BY_DOCTOR') return ` after ${minutesLabel(d.minutesFromArrival ?? 0)}`;
  if (e.type === 'RESUSCITATION_STOPPED') return ` after ${d.minutes} min${d.outcome ? ` — ${d.outcome}` : ''}`;
  if (e.type === 'MLC_REGISTERED' || e.type === 'POLICE_INFORMED') return d.mlcNumber ? `: ${d.mlcNumber}${d.policeStation ? `, ${d.policeStation}` : ''}` : '';
  if (e.type === 'IDENTIFIED') return `: ${d.name}`;
  return '';
}

type Act = (path: string, json: unknown, ok: string) => Promise<ErCase | null>;
const RANK: Record<Acuity, number> = { RED: 0, YELLOW: 1, GREEN: 2 };

// ------------------------------------------------------------------- Triage
function Triage({ c, act }: { c: ErCase; act: Act }) {
  const [openForm, setOpenForm] = useState(!c.acuity);
  const [v, setV] = useState<Record<string, string>>({});
  const [gcs, setGcs] = useState('');
  const [signs, setSigns] = useState<string[]>([]);
  const [acuity, setAcuity] = useState<Acuity | null>(null);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const num = (k: string) => (v[k]?.trim() ? Number(v[k]) : null);
  const vitals = { heartRate: num('heartRate'), bloodPressureSystolic: num('sbp'), bloodPressureDiastolic: num('dbp'), respiratoryRate: num('rr'), temperature: num('temp'), spo2: num('spo2'), painScore: num('pain') };
  const suggested = useMemo(() => suggestAcuity(vitals, gcs ? Number(gcs) : null, signs), [JSON.stringify(vitals), gcs, signs.join()]);
  const chosen = acuity ?? suggested;
  const lower = RANK[chosen] > RANK[suggested];

  if (!openForm) {
    return (
      <Card title="Triage" icon={<ShieldAlert className="w-4 h-4" />}>
        <p className="text-sm">
          <b>{c.acuity}</b> at {c.triagedAt ? time(c.triagedAt) : ''}{c.triagedBy ? ` by ${c.triagedBy}` : ''}
          {c.acuityOverrideReason && <span className="text-slate-600"> — below the suggested {c.suggestedAcuity}: {c.acuityOverrideReason}</span>}
        </p>
        {c.dangerSigns.length > 0 && <p className="text-xs text-slate-600">Danger signs: {c.dangerSigns.map((s) => SIGN_LABEL[s] ?? s).join(', ')}</p>}
        {c.triageNotes && <p className="text-xs text-slate-600">{c.triageNotes}</p>}
        <Button size="sm" variant="outline" onClick={() => setOpenForm(true)}>Re-triage</Button>
      </Card>
    );
  }
  const field = (k: string, label: string) => (
    <label key={k} className="text-xs">{label}<input aria-label={label} inputMode="decimal" className={input} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>
  );
  const submit = async () => {
    const r = await act(
      '/triage',
      { acuity: chosen, vitals: Object.fromEntries(Object.entries(vitals).filter(([, x]) => x !== null)), gcsScore: gcs ? Number(gcs) : null, dangerSigns: signs, notes: notes || null, overrideReason: lower ? reason : null },
      `Triaged ${chosen}.`
    );
    if (r) {
      setOpenForm(false);
      setV({});
      setSigns([]);
      setAcuity(null);
      setReason('');
    }
  };
  return (
    <Card title={c.acuity ? 'Re-triage' : 'Triage'} icon={<ShieldAlert className="w-4 h-4" />} tone="border-blue-300">
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {field('heartRate', 'Pulse')}
        {field('sbp', 'BP systolic')}
        {field('dbp', 'BP diastolic')}
        {field('rr', 'Resp rate')}
        {field('spo2', 'SpO₂ %')}
        {field('temp', 'Temp')}
        {field('pain', 'Pain 0-10')}
        <label className="text-xs">GCS<input aria-label="GCS" inputMode="numeric" className={input} value={gcs} onChange={(e) => setGcs(e.target.value)} /></label>
      </div>
      <fieldset className="text-sm">
        <legend className="text-xs font-semibold text-slate-700 mb-1">Danger signs</legend>
        <div className="flex flex-wrap gap-1.5">
          {[...ER_RED_SIGNS, ...ER_YELLOW_SIGNS].map((s) => {
            const on = signs.includes(s);
            const red = (ER_RED_SIGNS as readonly string[]).includes(s);
            return (
              <button key={s} type="button" aria-pressed={on} onClick={() => setSigns(on ? signs.filter((x) => x !== s) : [...signs, s])} className={`text-xs px-2 py-1 rounded-full border ${on ? (red ? 'bg-rose-600 text-white border-rose-600' : 'bg-amber-400 border-amber-400') : 'bg-white border-slate-300'}`}>
                {SIGN_LABEL[s]}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Suggested: <b data-testid="suggested">{suggested}</b></span>
        {(['RED', 'YELLOW', 'GREEN'] as Acuity[]).map((a) => (
          <button key={a} type="button" aria-pressed={chosen === a} onClick={() => setAcuity(a)} className={`text-sm font-bold px-3 py-1 rounded-lg border-2 ${chosen === a ? ACUITY_STYLE[a].chip + ' border-transparent' : 'bg-white border-slate-200'}`}>
            {a}
          </button>
        ))}
      </div>
      {lower && <input aria-label="Reason for lower acuity" className={input} placeholder={`Why ${chosen} when the signs suggest ${suggested}?`} value={reason} onChange={(e) => setReason(e.target.value)} />}
      <input aria-label="Triage notes" className={input} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={submit}>Save triage</Button>
        {c.acuity && <Button size="sm" variant="outline" onClick={() => setOpenForm(false)}>Cancel</Button>}
      </div>
    </Card>
  );
}

// ------------------------------------------------------- Trolley, doctor, resus
function Treatment({ c, act, doctor }: { c: ErCase; act: Act; doctor: boolean }) {
  const { apiFetch } = useAuth();
  const [trolleys, setTrolleys] = useState<Array<{ id: string; name: string; status: string; caseNumber: string | null }>>([]);
  const [doctors, setDoctors] = useState<Array<{ id: string; fullName: string }>>([]);
  const [bedId, setBedId] = useState(c.bed?.id ?? '');
  const [doctorId, setDoctorId] = useState(c.doctor?.id ?? '');
  const [outcome, setOutcome] = useState('');
  useEffect(() => {
    apiJson<typeof trolleys>(apiFetch, '/emergency/trolleys').then(setTrolleys).catch(() => {});
    apiJson<typeof doctors>(apiFetch, '/emergency/doctors').then(setDoctors).catch(() => {});
  }, [apiFetch, c.bed?.id]);
  const changed = bedId !== (c.bed?.id ?? '') || doctorId !== (c.doctor?.id ?? '');
  return (
    <Card title="Care in the department" icon={<BedDouble className="w-4 h-4" />}>
      <div className="grid sm:grid-cols-2 gap-2">
        <label className="text-xs">Trolley
          <select aria-label="Trolley" className={input} value={bedId} onChange={(e) => setBedId(e.target.value)}>
            <option value="">— none —</option>
            {trolleys.filter((t) => t.status === 'AVAILABLE' || t.id === c.bed?.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="text-xs">Doctor
          <select aria-label="ER doctor" className={input} value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
            <option value="">— none —</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.fullName}</option>)}
          </select>
        </label>
      </div>
      {changed && (
        <Button size="sm" variant="outline" onClick={() => act('/assign', { ...(bedId !== (c.bed?.id ?? '') ? { bedId: bedId || null } : {}), ...(doctorId !== (c.doctor?.id ?? '') ? { doctorId: doctorId || null } : {}) }, 'Updated.')}>
          Save trolley / doctor
        </Button>
      )}
      <div className="flex flex-wrap gap-2 items-center border-t border-slate-100 pt-3">
        {doctor && !c.seenAt && (
          <Button size="sm" variant="primary" onClick={() => act('/seen', {}, 'You are now the treating doctor.')}><UserCheck className="w-4 h-4 mr-1.5" /> I am seeing this patient</Button>
        )}
        {c.resuscitation?.active ? (
          <>
            <input aria-label="Resuscitation outcome" className="border border-slate-200 rounded-lg px-2 py-1 text-sm" placeholder="Outcome (e.g. ROSC)" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
            <Button size="sm" variant="outline" onClick={() => act('/resuscitation', { action: 'STOP', outcome: outcome || null }, 'Resuscitation stopped.')}>Stop resuscitation</Button>
            <span className="text-xs text-rose-700">started {time(c.resuscitation.startedAt)}</span>
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={() => act('/resuscitation', { action: 'START' }, 'Resuscitation started — time recorded.')}><HeartPulse className="w-4 h-4 mr-1.5 text-rose-600" /> Start resuscitation</Button>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------- MLC
function Mlc({ c, act }: { c: ErCase; act: Act }) {
  const [station, setStation] = useState(c.policeStation ?? '');
  const [at, setAt] = useState(localInput(new Date()));
  if (c.isMlc && c.policeInformedAt) {
    return (
      <Card title="Medico-legal">
        <p className="text-sm"><b>{c.mlcNumber}</b> · {c.policeStation} · police informed {time(c.policeInformedAt)}</p>
      </Card>
    );
  }
  return (
    <Card title="Medico-legal" tone={c.isMlc ? 'border-rose-300' : undefined}>
      {c.isMlc ? <p className="text-sm text-rose-700">{c.mlcNumber}: record the police intimation.</p> : <p className="text-xs text-slate-500">Accident, assault, burns, poisoning or unknown cause: register as MLC and inform the police.</p>}
      <input aria-label="MLC police station" className={input} placeholder="Police station" value={station} onChange={(e) => setStation(e.target.value)} />
      <label className="text-xs block">Police informed at<input type="datetime-local" aria-label="Police informed at" className={input} value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <Button size="sm" variant="outline" onClick={() => act('/mlc', { policeStation: station, policeInformedAt: new Date(at).toISOString() }, 'MLC recorded.')}>{c.isMlc ? 'Record police intimation' : 'Register as MLC'}</Button>
    </Card>
  );
}

function Identify({ act }: { act: Act }) {
  const [f, setF] = useState({ firstName: '', lastName: '', dateOfBirth: '', phone: '' });
  return (
    <Card title="Identify patient">
      <div className="grid grid-cols-2 gap-2">
        <input aria-label="First name" className={input} placeholder="First name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
        <input aria-label="Last name" className={input} placeholder="Last name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
        <input type="date" aria-label="Date of birth" className={input} value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} />
        <input aria-label="Phone" className={input} placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      </div>
      <Button size="sm" variant="outline" onClick={() => act('/identify', { firstName: f.firstName, lastName: f.lastName, dateOfBirth: f.dateOfBirth || null, phone: f.phone || null }, 'Patient identified.')}>Save identity</Button>
    </Card>
  );
}

// -------------------------------------------------------------- Disposition
function Disposition({ c, act, doctor }: { c: ErCase; act: Act; doctor: boolean }) {
  const { apiFetch, hasPermission } = useAuth();
  const options = doctor ? ['DISCHARGED', 'ADMITTED', 'REFERRED', 'LAMA', 'ABSCONDED', 'DECEASED'] : ['LAMA', 'ABSCONDED'];
  const [type, setType] = useState('');
  const [notes, setNotes] = useState('');
  const [referredTo, setReferredTo] = useState('');
  const [tod, setTod] = useState(localInput(new Date()));
  const [beds, setBeds] = useState<Array<{ id: string; label: string }>>([]);
  const [doctors, setDoctors] = useState<Array<{ id: string; fullName: string }>>([]);
  const [schemes, setSchemes] = useState<Array<{ code: string; name: string }>>([]);
  const [admit, setAdmit] = useState({ bedId: '', admittingDoctorId: c.doctor?.id ?? '', reason: c.chiefComplaint, provisionalDiagnosis: '', schemeCode: '' });

  useEffect(() => {
    if (type !== 'ADMITTED') return;
    apiJson<WardBoard[]>(apiFetch, '/ipd/beds')
      .then((ws) =>
        setBeds([
          ...(c.bed ? [{ id: c.bed.id, label: `Stay on ${c.bed.name} (observation)` }] : []),
          ...ws.flatMap((w) => w.beds.filter((b) => b.status === 'AVAILABLE' && (w.genderAllowed === 'ALL' || w.genderAllowed === c.patient.gender)).map((b) => ({ id: b.id, label: `${w.name} — ${b.name} (${inr(b.dailyRate)}/day)` }))),
        ])
      )
      .catch(() => {});
    apiJson<typeof doctors>(apiFetch, '/emergency/doctors').then(setDoctors).catch(() => {});
    apiJson<typeof schemes>(apiFetch, '/master-data/schemes').then(setSchemes).catch(() => {});
  }, [type, apiFetch, c.bed, c.patient.gender]);

  if (!hasPermission('ENCOUNTER.UPDATE')) return null;
  const submit = () => {
    if (type === 'DECEASED' && !window.confirm('Record this patient as deceased?')) return;
    act(
      '/disposition',
      {
        disposition: type,
        notes: notes || null,
        referredTo: type === 'REFERRED' ? referredTo : null,
        timeOfDeath: type === 'DECEASED' ? new Date(tod).toISOString() : null,
        admit: type === 'ADMITTED' ? { ...admit, provisionalDiagnosis: admit.provisionalDiagnosis || null, schemeCode: admit.schemeCode || null } : null,
      },
      `Case closed: ${ER_DISPOSITION_LABEL[type]}.`
    );
  };
  return (
    <Card title="Disposition" icon={<FileText className="w-4 h-4" />}>
      {doctor && !c.seenAt && <p className="text-xs text-amber-700">Discharge, admission and referral need the doctor to take the patient first.</p>}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Outcome">
        {options.map((o) => (
          <button key={o} type="button" role="radio" aria-checked={type === o} onClick={() => setType(o)} className={`text-sm px-3 py-1 rounded-lg border ${type === o ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'}`}>
            {ER_DISPOSITION_LABEL[o]}
          </button>
        ))}
      </div>
      {type === 'ADMITTED' && (
        <div className="grid sm:grid-cols-2 gap-2">
          <label className="text-xs">Bed
            <select aria-label="Admit to bed" className={input} value={admit.bedId} onChange={(e) => setAdmit({ ...admit, bedId: e.target.value })}>
              <option value="">Select…</option>
              {beds.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
          </label>
          <label className="text-xs">Admitting consultant
            <select aria-label="Admitting consultant" className={input} value={admit.admittingDoctorId} onChange={(e) => setAdmit({ ...admit, admittingDoctorId: e.target.value })}>
              <option value="">Select…</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.fullName}</option>)}
            </select>
          </label>
          <label className="text-xs">Reason<input aria-label="Admission reason" className={input} value={admit.reason} onChange={(e) => setAdmit({ ...admit, reason: e.target.value })} /></label>
          <label className="text-xs">Provisional diagnosis<input aria-label="Admission diagnosis" className={input} value={admit.provisionalDiagnosis} onChange={(e) => setAdmit({ ...admit, provisionalDiagnosis: e.target.value })} /></label>
          <label className="text-xs sm:col-span-2">Scheme
            <select aria-label="Admission scheme" className={input} value={admit.schemeCode} onChange={(e) => setAdmit({ ...admit, schemeCode: e.target.value })}>
              <option value="">None — self pay</option>
              {schemes.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
          </label>
        </div>
      )}
      {type === 'REFERRED' && <input aria-label="Referred to" className={input} placeholder="Hospital / department referred to" value={referredTo} onChange={(e) => setReferredTo(e.target.value)} />}
      {type === 'DECEASED' && <label className="text-xs block">Time of death<input type="datetime-local" aria-label="Time of death" className={input} value={tod} onChange={(e) => setTod(e.target.value)} /></label>}
      {type && <textarea aria-label="Disposition notes" rows={3} className={input} placeholder={type === 'DISCHARGED' ? 'Treatment given, advice, when to return' : 'Notes / circumstances'} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      {type && <Button size="sm" variant="primary" onClick={submit}>Close case: {ER_DISPOSITION_LABEL[type]}</Button>}
    </Card>
  );
}
