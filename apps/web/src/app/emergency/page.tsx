'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, ACUITY_STYLE, ER_ARRIVAL_LABEL, ER_DISPOSITION_LABEL, minutesLabel, type ErCase } from '../../lib/api';
import { AlertCircle, AlertTriangle, Ambulance, HeartPulse, RefreshCw, Siren, UserPlus, X } from 'lucide-react';

interface Board {
  cases: ErCase[];
  counts: { open: number; awaitingTriage: number; red: number; yellow: number; green: number; overdue: number };
  last24h: Record<string, number>;
}

export default function EmergencyPage() {
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState<'board' | 'closed'>('board');
  const [board, setBoard] = useState<Board | null>(null);
  const [closed, setClosed] = useState<ErCase[] | null>(null);
  const [arrival, setArrival] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBoard(await apiJson<Board>(apiFetch, '/emergency/board'));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // waiting times and new arrivals
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (tab !== 'closed') return;
    const from = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    apiJson<ErCase[]>(apiFetch, `/emergency/cases?status=DISPOSED&from=${encodeURIComponent(from)}`).then(setClosed).catch((e) => setError(e.message));
  }, [tab, apiFetch]);

  if (!hasPermission('EMERGENCY.ACCESS')) {
    return (
      <ProtectedRoute>
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to the emergency department.</div>
      </ProtectedRoute>
    );
  }

  const c = board?.counts;
  return (
    <ProtectedRoute>
      <PageContainer
        title="Emergency department"
        subtitle="Register arrivals, triage by acuity, and track every patient until disposition."
        breadcrumbs={[{ label: 'Emergency', current: true }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh</Button>
            <Button variant="primary" size="sm" onClick={() => setArrival(true)}><UserPlus className="w-4 h-4 mr-1.5" /> New arrival</Button>
          </div>
        }
      >
        <div className="space-y-4">
          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
          {c && (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[
                ['In department', c.open, 'text-slate-900'],
                ['Awaiting triage', c.awaitingTriage, 'text-slate-700'],
                ['Red', c.red, 'text-rose-700'],
                ['Yellow', c.yellow, 'text-amber-700'],
                ['Green', c.green, 'text-emerald-700'],
                ['Doctor overdue', c.overdue, c.overdue ? 'text-rose-700' : 'text-slate-500'],
              ].map(([k, v, cls]) => (
                <div key={k as string} className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-xs text-slate-500">{k}</div>
                  <div className={`text-2xl font-bold ${cls}`}>{v}</div>
                </div>
              ))}
            </div>
          )}
          <div role="tablist" className="flex gap-2">
            {(['board', 'closed'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${tab === t ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
                {t === 'board' ? 'In department' : 'Closed (24 h)'}
              </button>
            ))}
          </div>

          {tab === 'board' && board && board.cases.length === 0 && <div className="p-8 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">No patients in the department.</div>}
          {tab === 'board' && board && (
            <ul className="space-y-2">
              {board.cases.map((x) => {
                const st = ACUITY_STYLE[x.acuity ?? 'NONE'];
                return (
                  <li key={x.id}>
                    <button type="button" onClick={() => router.push(`/emergency/${x.id}`)} data-testid={`er-${x.caseNumber}`} className={`w-full text-left bg-white border border-slate-200 border-l-8 ${st.bar} rounded-xl p-3 flex flex-wrap gap-3 justify-between hover:border-blue-300`}>
                      <div className="min-w-[14rem] flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${st.chip}`}>{x.acuity ?? 'TRIAGE'}</span>
                          <span className="font-semibold text-slate-900">{x.patient.name}</span>
                          <span className="text-xs text-slate-500">{x.patient.age ?? '?'}{x.patient.ageEstimated ? '~' : ''}y {x.patient.gender.charAt(0)} · {x.caseNumber}</span>
                          {x.isMlc && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">MLC</span>}
                          {x.resuscitation?.active && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white flex items-center gap-1"><HeartPulse className="w-3 h-3" /> Resus</span>}
                        </div>
                        <div className="text-sm text-slate-700 mt-0.5">{x.chiefComplaint}</div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3">
                          <span className="flex items-center gap-1">{x.arrivalMode.startsWith('AMBULANCE') && <Ambulance className="w-3 h-3" />}{ER_ARRIVAL_LABEL[x.arrivalMode] ?? x.arrivalMode}</span>
                          <span>{x.bed ? x.bed.name : 'No trolley'}</span>
                          <span>{x.doctor?.name ? `Dr ${x.doctor.name.replace(/^Dr\.?\s*/, '')}` : 'No doctor'}</span>
                        </div>
                        {x.alerts.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {x.alerts.map((a) => (
                              <span key={a.label} className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${a.level === 'RED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{a.label}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="text-right self-center">
                        <div className={`text-lg font-bold ${x.overdue ? 'text-rose-700' : 'text-slate-800'}`}>{minutesLabel(x.waitingMinutes)}</div>
                        <div className={`text-xs ${x.overdue ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>
                          {x.seenAt ? 'seen by doctor' : x.overdue ? (
                            <span className="flex items-center gap-1 justify-end"><AlertTriangle className="w-3 h-3" /> doctor overdue</span>
                          ) : x.acuity ? `waiting (target ${x.targetMinutes} min)` : 'waiting for triage'}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {tab === 'closed' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 text-left">
                  <tr><th className="p-2">Case</th><th className="p-2">Patient</th><th className="p-2">Acuity</th><th className="p-2">Outcome</th><th className="p-2">Time in ED</th></tr>
                </thead>
                <tbody>
                  {(closed ?? []).length === 0 && <tr><td colSpan={5} className="p-4 text-center text-slate-500">No closed cases in the last 24 hours.</td></tr>}
                  {(closed ?? []).map((x) => (
                    <tr key={x.id} className="border-t border-slate-100 cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/emergency/${x.id}`)}>
                      <td className="p-2 font-mono text-xs">{x.caseNumber}{x.isMlc ? ' · MLC' : ''}</td>
                      <td className="p-2">{x.patient.name} <span className="text-xs text-slate-500">{x.patient.uhid}</span></td>
                      <td className="p-2">{x.acuity ?? '—'}</td>
                      <td className="p-2">{ER_DISPOSITION_LABEL[x.disposition ?? ''] ?? x.disposition}</td>
                      <td className="p-2">{minutesLabel(Math.round((new Date(x.dispositionAt!).getTime() - new Date(x.arrivalAt).getTime()) / 60000))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {arrival && <ArrivalDialog onClose={() => setArrival(false)} onRegistered={(x) => router.push(`/emergency/${x.id}`)} />}
      </PageContainer>
    </ProtectedRoute>
  );
}

interface PatientHit {
  id: string;
  uhid: string;
  fullName: string;
  ageYears: number;
  gender: string;
}

const input = 'block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm';

function ArrivalDialog({ onClose, onRegistered }: { onClose: () => void; onRegistered: (c: ErCase) => void }) {
  const { apiFetch } = useAuth();
  const [mode, setMode] = useState<'known' | 'unknown'>('known');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [unknown, setUnknown] = useState({ gender: 'MALE', age: '', description: '' });
  const [form, setForm] = useState({ arrivalMode: 'WALK_IN', chiefComplaint: '', broughtBy: '', broughtByPhone: '', referredFrom: '', isMlc: false, policeStation: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => `er-${crypto.randomUUID()}`);
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));

  useEffect(() => {
    if (query.trim().length < 3) return setHits([]);
    const t = setTimeout(() => {
      apiJson<PatientHit[]>(apiFetch, `/patients?search=${encodeURIComponent(query.trim())}&pageSize=8`).then(setHits).catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [query, apiFetch]);

  const submit = async () => {
    setError(null);
    if (mode === 'known' && !patient) return setError('Find the patient, or register an unknown patient');
    if (mode === 'unknown' && !(Number(unknown.age) >= 0 && unknown.age !== '')) return setError('Enter the estimated age');
    setBusy(true);
    try {
      const c = await apiJson<ErCase>(apiFetch, '/emergency/cases', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': key },
        json: {
          ...(mode === 'known'
            ? { patientId: patient!.id }
            : { unidentified: { gender: unknown.gender, estimatedAgeYears: Number(unknown.age), description: unknown.description || null } }),
          arrivalMode: form.arrivalMode,
          chiefComplaint: form.chiefComplaint,
          broughtBy: form.broughtBy || null,
          broughtByPhone: form.broughtByPhone || null,
          referredFrom: form.arrivalMode === 'REFERRED_IN' ? form.referredFrom || null : null,
          isMlc: form.isMlc,
          policeStation: form.isMlc ? form.policeStation || null : null,
        },
      });
      onRegistered(c);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="New emergency arrival" className="fixed inset-0 z-50 bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl w-full max-w-xl p-5 space-y-3 mt-8">
        <div className="flex justify-between items-center">
          <h2 className="font-bold text-slate-900 flex items-center gap-2"><Siren className="w-5 h-5 text-rose-600" /> New arrival</h2>
          <button type="button" aria-label="Close" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        {error && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div>}
        <div className="flex gap-2">
          <button type="button" aria-pressed={mode === 'known'} onClick={() => setMode('known')} className={`px-3 py-1 rounded-lg text-sm border ${mode === 'known' ? 'bg-slate-900 text-white' : 'bg-white'}`}>Registered patient</button>
          <button type="button" aria-pressed={mode === 'unknown'} onClick={() => setMode('unknown')} className={`px-3 py-1 rounded-lg text-sm border ${mode === 'unknown' ? 'bg-slate-900 text-white' : 'bg-white'}`}>Unknown patient</button>
        </div>
        {mode === 'known' ? (
          patient ? (
            <div className="flex justify-between items-center p-2 bg-slate-50 rounded-lg text-sm">
              <span><b>{patient.fullName}</b> {patient.uhid} · {patient.ageYears}y {patient.gender.charAt(0)}</span>
              <button type="button" className="text-blue-700 text-xs" onClick={() => setPatient(null)}>Change</button>
            </div>
          ) : (
            <div>
              <input aria-label="Find patient" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="UHID, name or phone" className={input} />
              {hits.length > 0 && (
                <ul className="border border-slate-200 rounded-lg mt-1 divide-y divide-slate-100">
                  {hits.map((h) => (
                    <li key={h.id}>
                      <button type="button" className="w-full text-left px-2 py-1.5 text-sm hover:bg-blue-50" onClick={() => { setPatient(h); setHits([]); }}>
                        <b>{h.fullName}</b> <span className="text-xs text-slate-500">{h.uhid} · {h.ageYears}y {h.gender.charAt(0)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-slate-500 mt-1">Not registered and conscious? Register them at the desk first — or use “Unknown patient” to start care now.</p>
            </div>
          )
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs">Sex
              <select aria-label="Sex" className={input} value={unknown.gender} onChange={(e) => setUnknown({ ...unknown, gender: e.target.value })}>
                <option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option>
              </select>
            </label>
            <label className="text-xs">Estimated age<input aria-label="Estimated age" inputMode="numeric" className={input} value={unknown.age} onChange={(e) => setUnknown({ ...unknown, age: e.target.value })} /></label>
            <label className="text-xs">Description<input aria-label="Description" className={input} placeholder="Clothes, marks…" value={unknown.description} onChange={(e) => setUnknown({ ...unknown, description: e.target.value })} /></label>
          </div>
        )}
        <label className="text-xs block">Chief complaint<input aria-label="Chief complaint" className={input} value={form.chiefComplaint} onChange={(e) => set({ chiefComplaint: e.target.value })} /></label>
        <div className="grid sm:grid-cols-3 gap-2">
          <label className="text-xs">Arrived by
            <select aria-label="Arrived by" className={input} value={form.arrivalMode} onChange={(e) => set({ arrivalMode: e.target.value })}>
              {Object.entries(ER_ARRIVAL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs">Brought by<input aria-label="Brought by" className={input} value={form.broughtBy} onChange={(e) => set({ broughtBy: e.target.value })} /></label>
          <label className="text-xs">Their phone<input aria-label="Brought by phone" className={input} value={form.broughtByPhone} onChange={(e) => set({ broughtByPhone: e.target.value })} /></label>
        </div>
        {form.arrivalMode === 'REFERRED_IN' && <label className="text-xs block">Referred from<input aria-label="Referred from" className={input} value={form.referredFrom} onChange={(e) => set({ referredFrom: e.target.value })} /></label>}
        <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={form.isMlc} onChange={(e) => set({ isMlc: e.target.checked })} /> Medico-legal case (accident, assault, poisoning, burns…)</label>
        {form.isMlc && <label className="text-xs block">Police station<input aria-label="Police station" className={input} value={form.policeStation} onChange={(e) => set({ policeStation: e.target.value })} /></label>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={submit}>{busy ? 'Registering…' : 'Register arrival'}</Button>
        </div>
      </div>
    </div>
  );
}
