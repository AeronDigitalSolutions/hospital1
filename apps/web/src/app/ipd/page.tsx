'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, inr, ADMISSION_STATUS_LABEL, type AdmissionView, type WardBoard } from '../../lib/api';
import { AlertCircle, BedDouble, RefreshCw, Search, Sparkles, UserPlus, X } from 'lucide-react';

const BED_STYLE: Record<string, string> = {
  AVAILABLE: 'bg-emerald-50 border-emerald-300 text-emerald-900',
  OCCUPIED: 'bg-blue-50 border-blue-300 text-blue-900',
  CLEANING: 'bg-amber-50 border-amber-300 text-amber-900',
  MAINTENANCE: 'bg-slate-100 border-slate-300 text-slate-500',
  RESERVED: 'bg-purple-50 border-purple-300 text-purple-900',
};

export default function IpdPage() {
  return (
    <Suspense>
      <IpdInner />
    </Suspense>
  );
}

function IpdInner() {
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const view = params.get('view') === 'list' || params.get('view') === 'discharge' ? 'list' : 'beds';
  const [board, setBoard] = useState<WardBoard[] | null>(null);
  const [list, setList] = useState<AdmissionView[] | null>(null);
  const [admitBed, setAdmitBed] = useState<WardBoard['beds'][number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const onlyDischarge = params.get('view') === 'discharge';

  const load = useCallback(async () => {
    try {
      setBoard(await apiJson<WardBoard[]>(apiFetch, '/ipd/beds'));
      setList(await apiJson<AdmissionView[]>(apiFetch, `/ipd/admissions${onlyDischarge ? '?status=DISCHARGE_INITIATED' : ''}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, onlyDischarge]);
  useEffect(() => {
    load();
  }, [load]);

  const markClean = async (bedId: string) => {
    try {
      await apiJson(apiFetch, `/ipd/beds/${bedId}/status`, { method: 'POST', json: { status: 'AVAILABLE' } });
      setNotice('Bed marked clean and available.');
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const total = board?.reduce((s, w) => ({ total: s.total + w.counts.total, available: s.available + w.counts.available, occupied: s.occupied + w.counts.occupied, cleaning: s.cleaning + w.counts.cleaning }), { total: 0, available: 0, occupied: 0, cleaning: 0 });
  const filtered = (list ?? []).filter((a) => !search.trim() || `${a.patient.name} ${a.patient.uhid} ${a.admissionNumber}`.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <ProtectedRoute>
      {!hasPermission('IPD.ACCESS') && !hasPermission('IPD.ADMIT') ? (
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to inpatient services.</div>
      ) : (
      <PageContainer
        title={onlyDischarge ? 'Discharges in progress' : 'Inpatients & beds'}
        subtitle="Admit to a free bed, open the inpatient chart, and turn beds around after discharge."
        breadcrumbs={[{ label: 'IPD', current: true }]}
        actions={<Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh</Button>}
      >
        <div className="space-y-4">
          <div role="tablist" className="flex flex-wrap gap-2">
            {[
              ['beds', 'Bed board', '/ipd'],
              ['list', 'Admitted patients', '/ipd?view=list'],
            ].map(([id, label, href]) => (
              <button key={id} role="tab" aria-selected={view === id && !onlyDischarge} onClick={() => router.push(href)} className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${view === id && !onlyDischarge ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
                {label}
              </button>
            ))}
            <button role="tab" aria-selected={onlyDischarge} onClick={() => router.push('/ipd?view=discharge')} className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${onlyDischarge ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
              Discharges in progress
            </button>
          </div>
          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
          {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}

          {view === 'beds' && total && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Beds', total.total],
                ['Free', total.available],
                ['Occupied', total.occupied],
                ['Cleaning', total.cleaning],
              ].map(([k, v]) => (
                <div key={k} className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-xs text-slate-500">{k}</div>
                  <div className="text-2xl font-bold">{v}</div>
                </div>
              ))}
            </div>
          )}

          {view === 'beds' &&
            board?.map((w) => (
              <section key={w.id} className="bg-white border border-slate-200 rounded-xl p-4" aria-label={w.name}>
                <div className="flex flex-wrap justify-between gap-2 mb-3">
                  <div>
                    <h2 className="font-semibold text-slate-900">{w.name}</h2>
                    <div className="text-xs text-slate-500">{w.floor} · {w.genderAllowed === 'ALL' ? 'All patients' : `${w.genderAllowed.toLowerCase()} only`}</div>
                  </div>
                  <div className="text-xs text-slate-600">{w.counts.available} free of {w.counts.total}</div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                  {w.beds.map((b) => (
                    <div key={b.id} className={`border rounded-lg p-2 text-sm ${BED_STYLE[b.status]}`} data-testid={`bed-${b.code}`}>
                      <div className="flex justify-between gap-1">
                        <span className="font-semibold">{b.name}</span>
                        <span className="text-[10px] font-bold uppercase">{b.status === 'AVAILABLE' ? 'Free' : b.status.toLowerCase()}</span>
                      </div>
                      <div className="text-[11px] opacity-80">{b.bedType.replace(/_/g, ' ').toLowerCase()} · {inr(b.dailyRate)}/day</div>
                      {b.admission && (
                        <button type="button" onClick={() => router.push(`/ipd/${b.admission!.id}`)} className="mt-1 text-left w-full underline-offset-2 hover:underline">
                          <div className="font-semibold">{b.admission.patient.name}</div>
                          <div className="text-[11px]">{b.admission.patient.uhid}{b.admission.status === 'DISCHARGE_INITIATED' ? ' · discharge in progress' : ''}</div>
                        </button>
                      )}
                      {b.emergencyCase && (
                        <button type="button" onClick={() => router.push(`/emergency/${b.emergencyCase!.id}`)} className="mt-1 text-left w-full hover:underline">
                          <div className="font-semibold">{b.emergencyCase.patient.name}</div>
                          <div className="text-[11px]">Emergency {b.emergencyCase.caseNumber}{b.emergencyCase.acuity ? ` · ${b.emergencyCase.acuity}` : ''}</div>
                        </button>
                      )}
                      {b.status === 'AVAILABLE' && hasPermission('IPD.ADMIT') && (
                        <button type="button" onClick={() => { setAdmitBed(b); setNotice(null); }} className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline">
                          <UserPlus className="w-3.5 h-3.5" /> Admit here
                        </button>
                      )}
                      {b.status === 'CLEANING' && hasPermission('BED.STATUS_UPDATE') && (
                        <button type="button" onClick={() => markClean(b.id)} className="mt-1 flex items-center gap-1 text-xs font-semibold text-amber-900 hover:underline">
                          <Sparkles className="w-3.5 h-3.5" /> Mark clean
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))}

          {view === 'list' && (
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input aria-label="Search inpatients" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, UHID or admission no." className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
              </div>
              {filtered.length === 0 && <div className="p-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">No patients.</div>}
              {filtered.map((a) => (
                <button key={a.id} type="button" onClick={() => router.push(`/ipd/${a.id}`)} className="w-full text-left bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap justify-between gap-2 hover:border-blue-300">
                  <div>
                    <div className="font-semibold">{a.patient.name} <span className="font-mono text-xs text-slate-500">{a.patient.uhid}</span></div>
                    <div className="text-xs text-slate-500">{a.admissionNumber} · {a.ward.name} · {a.bed.name} · day {a.lengthOfStayDays} · {a.attendingDoctor?.name ?? ''}</div>
                  </div>
                  <div className="flex gap-2 items-center">
                    {a.isMlc && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">MLC</span>}
                    {a.schemeCode && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">{a.schemeCode}</span>}
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">{ADMISSION_STATUS_LABEL[a.status]}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        {admitBed && <AdmitDialog bed={admitBed} onClose={() => setAdmitBed(null)} onAdmitted={(a) => router.push(`/ipd/${a.id}`)} />}
      </PageContainer>
      )}
    </ProtectedRoute>
  );
}

interface PatientHit {
  id: string;
  uhid: string;
  fullName: string;
  ageYears: number;
  gender: string;
  primaryPhone: string | null;
}

function AdmitDialog({ bed, onClose, onAdmitted }: { bed: WardBoard['beds'][number]; onClose: () => void; onAdmitted: (a: AdmissionView) => void }) {
  const { apiFetch } = useAuth();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [doctors, setDoctors] = useState<Array<{ id: string; fullName: string; department: string | null }>>([]);
  const [schemes, setSchemes] = useState<Array<{ code: string; name: string }>>([]);
  const [form, setForm] = useState({ admittingDoctorId: '', reason: '', provisionalDiagnosis: '', source: 'OPD', schemeCode: '', isMlc: false, attendantName: '', attendantPhone: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => `adm-${crypto.randomUUID()}`);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    apiJson<typeof doctors>(apiFetch, '/ipd/doctors').then(setDoctors).catch(() => {});
    apiJson<typeof schemes>(apiFetch, '/master-data/schemes').then(setSchemes).catch(() => {});
  }, [apiFetch]);
  useEffect(() => {
    if (query.trim().length < 3) return setHits([]);
    const t = setTimeout(() => {
      apiJson<PatientHit[]>(apiFetch, `/patients?search=${encodeURIComponent(query.trim())}&pageSize=8`).then(setHits).catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [query, apiFetch]);

  const submit = async () => {
    setError(null);
    if (!patient) return setError('Select the patient');
    if (!form.admittingDoctorId) return setError('Select the admitting doctor');
    setBusy(true);
    try {
      const a = await apiJson<AdmissionView>(apiFetch, '/ipd/admissions', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': key },
        json: {
          patientId: patient.id,
          bedId: bed.id,
          admittingDoctorId: form.admittingDoctorId,
          reason: form.reason,
          provisionalDiagnosis: form.provisionalDiagnosis || null,
          source: form.source,
          schemeCode: form.schemeCode || null,
          isMlc: form.isMlc,
          attendantName: form.attendantName || null,
          attendantPhone: form.attendantPhone || null,
        },
      });
      onAdmitted(a);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm';
  return (
    <div role="dialog" aria-modal="true" aria-label="Admit patient" className="fixed inset-0 z-50 bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl w-full max-w-xl p-5 space-y-3 mt-10">
        <div className="flex justify-between items-center">
          <h2 className="font-bold text-slate-900 flex items-center gap-2"><BedDouble className="w-5 h-5" /> Admit to {bed.name}</h2>
          <button type="button" aria-label="Close" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        {error && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div>}
        {patient ? (
          <div className="flex justify-between items-center p-2 bg-slate-50 rounded-lg text-sm">
            <span><b>{patient.fullName}</b> {patient.uhid} · {patient.ageYears}y {patient.gender.charAt(0)}</span>
            <button type="button" className="text-blue-700 text-xs" onClick={() => setPatient(null)}>Change</button>
          </div>
        ) : (
          <div>
            <input aria-label="Find patient to admit" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find patient by UHID, name or phone" className={input} />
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
          </div>
        )}
        <div className="grid sm:grid-cols-2 gap-2">
          <label className="text-xs">Admitting doctor
            <select aria-label="Admitting doctor" className={input} value={form.admittingDoctorId} onChange={(e) => set({ admittingDoctorId: e.target.value })}>
              <option value="">Select…</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.fullName}{d.department ? ` — ${d.department}` : ''}</option>)}
            </select>
          </label>
          <label className="text-xs">Admitted from
            <select aria-label="Admitted from" className={input} value={form.source} onChange={(e) => set({ source: e.target.value })}>
              <option value="OPD">OPD</option><option value="EMERGENCY">Emergency</option><option value="REFERRAL">Referral</option><option value="DIRECT">Direct</option>
            </select>
          </label>
        </div>
        <label className="text-xs block">Reason for admission
          <input aria-label="Reason for admission" className={input} value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
        </label>
        <label className="text-xs block">Provisional diagnosis
          <input aria-label="Provisional diagnosis" className={input} value={form.provisionalDiagnosis} onChange={(e) => set({ provisionalDiagnosis: e.target.value })} />
        </label>
        <div className="grid sm:grid-cols-2 gap-2">
          <label className="text-xs">Attendant name<input aria-label="Attendant name" className={input} value={form.attendantName} onChange={(e) => set({ attendantName: e.target.value })} /></label>
          <label className="text-xs">Attendant phone<input aria-label="Attendant phone" className={input} value={form.attendantPhone} onChange={(e) => set({ attendantPhone: e.target.value })} /></label>
        </div>
        <label className="text-xs block">Government scheme (cashless)
          <select aria-label="Scheme" className={input} value={form.schemeCode} onChange={(e) => set({ schemeCode: e.target.value })}>
            <option value="">None — self pay</option>
            {schemes.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={form.isMlc} onChange={(e) => set({ isMlc: e.target.checked })} /> Medico-legal case (MLC)</label>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={submit}><UserPlus className="w-4 h-4 mr-1.5" /> {busy ? 'Admitting…' : 'Admit'}</Button>
        </div>
      </div>
    </div>
  );
}
