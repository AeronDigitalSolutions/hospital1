'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { ACVPU, DEVICE_TYPES, FLUID_IN_ROUTES, FLUID_OUT_ROUTES, OXYGEN_DEVICES, icuAlerts, meanArterialPressure, news2 } from '@chikitsaalye/validation';
import { apiJson } from '../../../lib/api';
import { DEVICE_LABEL, FLUID_ROUTE_LABEL, NEWS2_STYLE, OXYGEN_LABEL, clock, dayTime, fieldInput as input, type IcuChart, type IcuObservation } from '../../../lib/ot-icu';
import { Activity, AlertCircle, Cable, Droplets, RefreshCw, Stethoscope } from 'lucide-react';

const ACVPU_LABEL: Record<string, string> = { A: 'Alert', C: 'New confusion', V: 'Responds to voice', P: 'Responds to pain', U: 'Unresponsive' };

function Card({ title, icon, children, testid, tone }: { title: string; icon?: React.ReactNode; children: React.ReactNode; testid?: string; tone?: string }) {
  return (
    <section aria-label={title} data-testid={testid} className={`bg-white border rounded-xl p-4 space-y-3 ${tone ?? 'border-slate-200'}`}>
      <h2 className="font-semibold text-slate-900 flex items-center gap-2">{icon}{title}</h2>
      {children}
    </section>
  );
}

const EMPTY = {
  heartRate: '', systolic: '', diastolic: '', respiratoryRate: '', spo2: '', temperature: '', cvp: '',
  gcsEye: '', gcsVerbal: '', gcsMotor: '', intubated: false, consciousness: '', pupils: '', rass: '', painScore: '', bloodSugar: '',
  oxygenDevice: 'ROOM_AIR', oxygenFlow: '', fio2: '', ventMode: '', peep: '', tidalVolume: '', setRate: '', peakPressure: '', notes: '', at: '',
};

export default function IcuChartPage() {
  const { id } = useParams<{ id: string }>();
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [chart, setChart] = useState<IcuChart | null>(null);
  const [hours, setHours] = useState(24);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setChart(await apiJson<IcuChart>(apiFetch, `/icu/admissions/${id}/chart?hours=${hours}`));
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, id, hours]);
  useEffect(() => {
    load();
  }, [load]);

  const post = async (path: string, json: unknown, ok: string) => {
    setError(null);
    setNotice(null);
    try {
      const r = await apiJson<any>(apiFetch, path, { method: 'POST', json });
      setNotice(ok);
      await load();
      return r ?? true;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  };
  const voidEntry = async (path: string) => {
    const reason = window.prompt('Reason this entry is wrong (it stays on the record, struck through)');
    if (reason && reason.trim().length >= 3) await post(path, { reason: reason.trim() }, 'Marked as entered in error.');
  };

  const active = chart && ['ADMITTED', 'DISCHARGE_INITIATED'].includes(chart.admission.status);
  const latest = chart?.latest;
  return (
    <ProtectedRoute>
      <PageContainer
        title={chart ? chart.admission.patient.name : 'ICU chart'}
        subtitle={chart ? `${chart.admission.admissionNumber} · ${chart.admission.patient.uhid} · ${chart.admission.ward}, ${chart.admission.bed}` : undefined}
        breadcrumbs={[{ label: 'ICU', href: '/icu' }, { label: chart?.admission.bed ?? 'Chart', current: true }]}
        actions={
          <div className="flex gap-2">
            {hasPermission('IPD.ACCESS') && <Button variant="outline" size="sm" onClick={() => router.push(`/ipd/${id}`)}><Stethoscope className="w-3.5 h-3.5 mr-1.5" /> Inpatient chart</Button>}
            <Button variant="outline" size="sm" aria-label="Reload" onClick={load}><RefreshCw className="w-3.5 h-3.5" /></Button>
          </div>
        }
      >
        {!chart ? (
          error ? <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</div> : <div className="text-sm text-slate-500">Loading…</div>
        ) : (
          <div className="space-y-4">
            {latest && (
              <div className="flex flex-wrap items-center gap-2" data-testid="latest">
                <span className={`text-sm font-bold px-3 py-1 rounded-full ${NEWS2_STYLE[latest.news2Risk].chip}`}>NEWS2 {latest.news2} — {NEWS2_STYLE[latest.news2Risk].label}</span>
                {latest.alerts.map((a) => <span key={a.label} className={`text-xs font-semibold px-2 py-0.5 rounded ${a.level === 'RED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{a.label}</span>)}
                <span className="text-sm text-slate-500">charted {dayTime(latest.recordedAt)} by {latest.recordedBy}</span>
              </div>
            )}
            {!chart.admission.inIcu && <div role="note" className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700">The patient is now in {chart.admission.ward}; the chart stays available.</div>}
            {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
            {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}

            {active && <ObservationForm onSave={(body) => post(`/icu/admissions/${id}/observations`, body, 'Observations saved.')} />}

            <Card title="Flowsheet" icon={<Activity className="w-4 h-4 text-slate-500" />} testid="flowsheet">
              <div className="flex gap-1 text-xs">
                {[12, 24, 72].map((h) => (
                  <button key={h} onClick={() => setHours(h)} aria-pressed={hours === h} className={`px-2 py-1 rounded border ${hours === h ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-200'}`}>{h} h</button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-left text-slate-500 bg-slate-50">
                    <tr>{['Time', 'HR', 'BP (MAP)', 'RR', 'SpO₂', 'Temp', 'GCS / ACVPU', 'O₂ / ventilator', 'Sugar', 'NEWS2', 'By', ''].map((h) => <th key={h} className="p-1.5 whitespace-nowrap">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {chart.observations.length === 0 && <tr><td colSpan={12} className="p-3 text-center text-slate-500">No observations in this period.</td></tr>}
                    {chart.observations.map((o) => <ObsRow key={o.id} o={o} onVoid={active ? () => voidEntry(`/icu/observations/${o.id}/void`) : undefined} />)}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="grid lg:grid-cols-2 gap-4">
              <FluidCard chart={chart} active={Boolean(active)} onAdd={(b) => post(`/icu/admissions/${id}/fluids`, b, 'Fluid entry added.')} onVoid={(fid) => voidEntry(`/icu/fluids/${fid}/void`)} />
              <DeviceCard chart={chart} active={Boolean(active)} onInsert={(b) => post(`/icu/admissions/${id}/devices`, b, 'Device recorded.')} onRemove={async (did) => {
                const reason = window.prompt('Reason for removal (e.g. extubated, line no longer needed)');
                if (reason && reason.trim().length >= 3) await post(`/icu/devices/${did}/remove`, { reason: reason.trim() }, 'Removal recorded.');
              }} />
            </div>
          </div>
        )}
      </PageContainer>
    </ProtectedRoute>
  );
}

function ObsRow({ o, onVoid }: { o: IcuObservation; onVoid?: () => void }) {
  const red = (l: string) => o.alerts.some((a) => a.level === 'RED' && a.label.startsWith(l));
  const cls = o.voided ? 'line-through text-slate-400' : '';
  return (
    <tr className={`border-t border-slate-100 ${cls}`}>
      <td className="p-1.5 font-mono whitespace-nowrap">{dayTime(o.recordedAt)}</td>
      <td className={`p-1.5 ${red('Pulse') ? 'text-rose-700 font-bold' : ''}`}>{o.heartRate ?? '—'}</td>
      <td className={`p-1.5 whitespace-nowrap ${red('MAP') ? 'text-rose-700 font-bold' : ''}`}>{o.systolic != null ? `${o.systolic}/${o.diastolic} (${o.meanPressure})` : '—'}</td>
      <td className="p-1.5">{o.respiratoryRate ?? '—'}</td>
      <td className={`p-1.5 ${red('SpO') ? 'text-rose-700 font-bold' : ''}`}>{o.spo2 != null ? `${o.spo2}%` : '—'}</td>
      <td className="p-1.5">{o.temperature ?? '—'}</td>
      <td className="p-1.5 whitespace-nowrap">{[o.gcs, o.consciousness].filter(Boolean).join(' · ') || '—'}</td>
      <td className="p-1.5 whitespace-nowrap">
        {o.ventilator ? `${o.ventilator.mode} FiO₂ ${o.ventilator.fio2}% PEEP ${o.ventilator.peep}${o.ventilator.tidalVolume ? ` Vt ${o.ventilator.tidalVolume}` : ''}` : o.oxygenDevice ? `${OXYGEN_LABEL[o.oxygenDevice]}${o.oxygenFlow ? ` ${o.oxygenFlow} L` : ''}${o.fio2 ? ` ${o.fio2}%` : ''}` : '—'}
      </td>
      <td className="p-1.5">{o.bloodSugar ?? '—'}</td>
      <td className="p-1.5">{o.voided ? '—' : <span className={`font-bold px-1.5 py-0.5 rounded ${NEWS2_STYLE[o.news2Risk].chip}`}>{o.news2}</span>}</td>
      <td className="p-1.5 whitespace-nowrap">{o.recordedBy}{o.voided && <span className="block no-underline text-rose-700" style={{ textDecoration: 'none' }}>Error: {o.voided.reason}</span>}</td>
      <td className="p-1.5">{!o.voided && onVoid && <button className="text-[11px] text-rose-700 underline" onClick={onVoid}>Entered in error</button>}</td>
    </tr>
  );
}

function ObservationForm({ onSave }: { onSave: (body: Record<string, unknown>) => Promise<unknown> }) {
  const [f, setF] = useState({ ...EMPTY });
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  const n = (v: string) => (v === '' ? null : Number(v));
  const body = useMemo(
    () => ({
      recordedAt: f.at ? new Date(f.at).toISOString() : null,
      heartRate: n(f.heartRate), systolic: n(f.systolic), diastolic: n(f.diastolic), respiratoryRate: n(f.respiratoryRate), spo2: n(f.spo2), temperature: n(f.temperature), cvp: n(f.cvp),
      gcsEye: n(f.gcsEye), gcsVerbal: f.intubated ? null : n(f.gcsVerbal), gcsMotor: n(f.gcsMotor), intubated: f.intubated, consciousness: f.consciousness || null,
      pupils: f.pupils || null, rass: n(f.rass), painScore: n(f.painScore), bloodSugar: n(f.bloodSugar),
      oxygenDevice: f.oxygenDevice || null, oxygenFlow: n(f.oxygenFlow), fio2: n(f.fio2),
      ventMode: f.oxygenDevice === 'VENTILATOR' ? f.ventMode || null : null, peep: n(f.peep), tidalVolume: n(f.tidalVolume), setRate: n(f.setRate), peakPressure: n(f.peakPressure),
      notes: f.notes || null,
    }),
    [f]
  );
  const score = news2(body);
  const alerts = icuAlerts({ ...body, meanPressure: meanArterialPressure(body.systolic, body.diastolic) });
  const num = (k: keyof typeof EMPTY, label: string) => (
    <label className="block">{label}<input type="number" inputMode="decimal" className={input} value={f[k] as string} onChange={(e) => set({ [k]: e.target.value } as any)} /></label>
  );
  const sel = (k: keyof typeof EMPTY, label: string, opts: Array<[string, string]>) => (
    <label className="block">{label}<select className={input} value={f[k] as string} onChange={(e) => set({ [k]: e.target.value } as any)}><option value="">—</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  );
  const vent = f.oxygenDevice === 'VENTILATOR';
  return (
    <Card title="Record observations" icon={<Activity className="w-4 h-4 text-blue-600" />} tone="border-blue-200" testid="obs-form">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-sm">
        {num('heartRate', 'Pulse')}
        {num('systolic', 'BP systolic')}
        {num('diastolic', 'BP diastolic')}
        {num('respiratoryRate', 'Resp rate')}
        {num('spo2', 'SpO₂ %')}
        {num('temperature', 'Temp °C')}
        {num('cvp', 'CVP')}
        {num('bloodSugar', 'Blood sugar')}
        {sel('gcsEye', 'GCS eye', [['4', '4 Spontaneous'], ['3', '3 To voice'], ['2', '2 To pain'], ['1', '1 None']])}
        {!f.intubated && sel('gcsVerbal', 'GCS verbal', [['5', '5 Oriented'], ['4', '4 Confused'], ['3', '3 Words'], ['2', '2 Sounds'], ['1', '1 None']])}
        {sel('gcsMotor', 'GCS motor', [['6', '6 Obeys'], ['5', '5 Localises'], ['4', '4 Withdraws'], ['3', '3 Flexion'], ['2', '2 Extension'], ['1', '1 None']])}
        <label className="flex items-end gap-1 pb-2"><input type="checkbox" checked={f.intubated} onChange={(e) => set({ intubated: e.target.checked })} /> Intubated (V = T)</label>
        {sel('consciousness', 'ACVPU', ACVPU.map((a) => [a, `${a} — ${ACVPU_LABEL[a]}`]))}
        {sel('rass', 'RASS', ['4', '3', '2', '1', '0', '-1', '-2', '-3', '-4', '-5'].map((r) => [r, r]))}
        {num('painScore', 'Pain 0-10')}
        <label className="block">Pupils<input className={input} placeholder="3 R / 3 R" value={f.pupils} onChange={(e) => set({ pupils: e.target.value })} /></label>
        {sel('oxygenDevice', 'Oxygen', OXYGEN_DEVICES.map((d) => [d, OXYGEN_LABEL[d]]))}
        {!vent && f.oxygenDevice !== 'ROOM_AIR' && num('oxygenFlow', 'O₂ L/min')}
        {f.oxygenDevice !== 'ROOM_AIR' && num('fio2', 'FiO₂ %')}
        {vent && <label className="block">Vent mode<input className={input} placeholder="SIMV / PC / PS" value={f.ventMode} onChange={(e) => set({ ventMode: e.target.value })} /></label>}
        {vent && num('peep', 'PEEP')}
        {vent && num('tidalVolume', 'Tidal vol ml')}
        {vent && num('setRate', 'Set rate')}
        {vent && num('peakPressure', 'Peak pressure')}
        <label className="block col-span-2">Time (blank = now)<input type="datetime-local" className={input} value={f.at} onChange={(e) => set({ at: e.target.value })} /></label>
        <label className="block col-span-2 sm:col-span-4">Notes<input className={input} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-sm font-bold px-2.5 py-1 rounded-full ${NEWS2_STYLE[score.risk].chip}`} data-testid="news2-preview">NEWS2 {score.score}{score.complete ? '' : ' (incomplete)'}</span>
        {alerts.map((a) => <span key={a.label} className={`text-xs font-semibold px-2 py-0.5 rounded ${a.level === 'RED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{a.label}</span>)}
        <span className="flex-1" />
        <Button variant="primary" size="sm" onClick={async () => { if (await onSave(body)) setF({ ...EMPTY, oxygenDevice: f.oxygenDevice, intubated: f.intubated, ventMode: f.ventMode, fio2: f.fio2, peep: f.peep, tidalVolume: f.tidalVolume, setRate: f.setRate }); }}>
          Save observations
        </Button>
      </div>
    </Card>
  );
}

function FluidCard({ chart, active, onAdd, onVoid }: { chart: IcuChart; active: boolean; onAdd: (b: Record<string, unknown>) => Promise<unknown>; onVoid: (id: string) => void }) {
  const [f, setF] = useState({ direction: 'IN', route: 'IV', volumeMl: '', notes: '' });
  const routes = f.direction === 'IN' ? FLUID_IN_ROUTES : FLUID_OUT_ROUTES;
  const t = chart.fluidTotals;
  return (
    <Card title="Intake / output" icon={<Droplets className="w-4 h-4 text-sky-600" />} testid="fluids">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="bg-slate-50 rounded-lg p-2"><div className="text-xs text-slate-500">In</div><div className="font-bold">{t.intake} ml</div></div>
        <div className="bg-slate-50 rounded-lg p-2"><div className="text-xs text-slate-500">Out</div><div className="font-bold">{t.output} ml</div></div>
        <div className="bg-slate-50 rounded-lg p-2"><div className="text-xs text-slate-500">Balance ({chart.hours} h)</div><div className={`font-bold ${t.balance < 0 ? 'text-amber-700' : 'text-slate-900'}`} data-testid="balance">{t.balance >= 0 ? '+' : ''}{t.balance} ml</div></div>
      </div>
      {active && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-sm items-end">
          <label className="block">In / out<select className={input} value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value, route: e.target.value === 'IN' ? 'IV' : 'URINE' })}><option value="IN">Intake</option><option value="OUT">Output</option></select></label>
          <label className="block">Route<select className={input} value={f.route} onChange={(e) => setF({ ...f, route: e.target.value })}>{routes.map((r) => <option key={r} value={r}>{FLUID_ROUTE_LABEL[r]}</option>)}</select></label>
          <label className="block">Volume ml<input type="number" min={1} className={input} value={f.volumeMl} onChange={(e) => setF({ ...f, volumeMl: e.target.value })} /></label>
          <label className="block">Notes<input className={input} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
          <Button size="sm" variant="primary" onClick={async () => { if (await onAdd({ direction: f.direction, route: f.route, volumeMl: Number(f.volumeMl), notes: f.notes || null })) setF({ ...f, volumeMl: '', notes: '' }); }}>Add</Button>
        </div>
      )}
      <ul className="text-sm divide-y divide-slate-100 max-h-64 overflow-y-auto">
        {chart.fluids.map((x) => (
          <li key={x.id} className={`py-1 flex gap-2 ${x.voided ? 'line-through text-slate-400' : ''}`}>
            <span className="font-mono text-xs w-12 pt-0.5">{clock(x.at)}</span>
            <span className={`w-10 text-xs font-semibold pt-0.5 ${x.direction === 'IN' ? 'text-sky-700' : 'text-amber-700'}`}>{x.direction}</span>
            <span className="flex-1">{FLUID_ROUTE_LABEL[x.route]} {x.volumeMl} ml{x.notes ? ` — ${x.notes}` : ''}</span>
            {active && !x.voided && <button className="text-[11px] text-rose-700 underline" onClick={() => onVoid(x.id)}>Entered in error</button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function DeviceCard({ chart, active, onInsert, onRemove }: { chart: IcuChart; active: boolean; onInsert: (b: Record<string, unknown>) => Promise<unknown>; onRemove: (id: string) => void }) {
  const [f, setF] = useState({ type: 'CENTRAL_LINE', site: '', details: '' });
  const inPlace = chart.devices.filter((d) => !d.removedAt);
  const removed = chart.devices.filter((d) => d.removedAt);
  return (
    <Card title="Lines, tubes & drains" icon={<Cable className="w-4 h-4 text-slate-500" />} testid="devices">
      {inPlace.length === 0 && <p className="text-sm text-slate-500">None in place.</p>}
      <ul className="text-sm space-y-1">
        {inPlace.map((d) => (
          <li key={d.id} className="flex items-center gap-2">
            <span className="flex-1"><b>{DEVICE_LABEL[d.type] ?? d.type}</b>{d.site ? ` — ${d.site}` : ''} <span className="text-xs text-slate-500">since {dayTime(d.insertedAt)} · day {d.days}</span></span>
            {active && <Button size="sm" variant="outline" onClick={() => onRemove(d.id)}>Remove</Button>}
          </li>
        ))}
      </ul>
      {active && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm items-end border-t border-slate-100 pt-3">
          <label className="block">Device<select className={input} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{DEVICE_TYPES.map((t) => <option key={t} value={t}>{DEVICE_LABEL[t]}</option>)}</select></label>
          <label className="block">Site / size<input className={input} value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })} /></label>
          <label className="block">Details<input className={input} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></label>
          <Button size="sm" variant="primary" onClick={async () => { if (await onInsert({ type: f.type, site: f.site || null, details: f.details || null })) setF({ ...f, site: '', details: '' }); }}>Record insertion</Button>
        </div>
      )}
      {removed.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary>Removed ({removed.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {removed.map((d) => <li key={d.id}>{DEVICE_LABEL[d.type]} — {d.days} day(s), removed {dayTime(d.removedAt!)}: {d.removalReason}</li>)}
          </ul>
        </details>
      )}
    </Card>
  );
}
