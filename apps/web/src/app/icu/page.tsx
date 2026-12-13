'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, minutesLabel } from '../../lib/api';
import { DEVICE_LABEL, NEWS2_STYLE, OXYGEN_LABEL, clock, type IcuBoard, type IcuPatient } from '../../lib/ot-icu';
import { AlertCircle, AlertTriangle, Droplets, RefreshCw, Wind } from 'lucide-react';

export default function IcuBoardPage() {
  const { apiFetch, hasPermission } = useAuth();
  const router = useRouter();
  const [board, setBoard] = useState<IcuBoard | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBoard(await apiJson<IcuBoard>(apiFetch, '/icu/board'));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000); // overdue charting and new alerts
    return () => clearInterval(t);
  }, [load]);

  if (!hasPermission('ICU.ACCESS')) {
    return (
      <ProtectedRoute>
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to the ICU.</div>
      </ProtectedRoute>
    );
  }
  const c = board?.counts;
  return (
    <ProtectedRoute>
      <PageContainer
        title="Intensive care"
        subtitle="Bedside charting with NEWS2, ventilation, lines and fluid balance for every ICU bed."
        breadcrumbs={[{ label: 'ICU', current: true }]}
        actions={<Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh</Button>}
      >
        <div className="space-y-4">
          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
          {c && (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[
                ['Beds', c.beds, 'text-slate-900'],
                ['Occupied', c.occupied, 'text-slate-900'],
                ['Free', c.free, 'text-emerald-700'],
                ['Ventilated', c.ventilated, 'text-violet-700'],
                ['NEWS2 high', c.highRisk, c.highRisk ? 'text-rose-700' : 'text-slate-500'],
                ['Charting overdue', c.overdue, c.overdue ? 'text-amber-700' : 'text-slate-500'],
              ].map(([k, v, cls]) => (
                <div key={k as string} className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-xs text-slate-500">{k}</div>
                  <div className={`text-2xl font-bold ${cls}`}>{v}</div>
                </div>
              ))}
            </div>
          )}
          {board?.wards.map((w) => (
            <section key={w.id} aria-label={w.name} className="space-y-2">
              <h2 className="font-semibold text-slate-900">{w.name}</h2>
              <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {w.beds.map((b) =>
                  b.patient ? (
                    <PatientTile key={b.id} bed={b.name} p={b.patient} onOpen={() => router.push(`/icu/${b.patient!.admissionId}`)} />
                  ) : (
                    <div key={b.id} className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-3 text-sm text-slate-500">
                      <div className="font-semibold text-slate-700">{b.name}</div>
                      {b.status === 'AVAILABLE' ? 'Free' : b.status.charAt(0) + b.status.slice(1).toLowerCase()}
                    </div>
                  )
                )}
              </div>
            </section>
          ))}
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}

function PatientTile({ bed, p, onOpen }: { bed: string; p: IcuPatient; onOpen: () => void }) {
  const o = p.latest;
  const st = NEWS2_STYLE[o?.news2Risk ?? 'LOW'];
  return (
    <button type="button" onClick={onOpen} data-testid={`icu-${p.admissionNumber}`} className={`text-left bg-white border border-slate-200 border-l-8 ${o ? st.bar : 'border-l-slate-300'} rounded-xl p-3 space-y-1.5 hover:border-blue-300`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-500">{bed}</span>
        {o ? (
          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${st.chip}`}>NEWS2 {o.news2}{o.news2Complete ? '' : '*'}</span>
        ) : (
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">No observations</span>
        )}
      </div>
      <div className="font-semibold text-slate-900">{p.patient.name} <span className="text-xs font-normal text-slate-500">{p.patient.uhid}</span></div>
      <div className="text-xs text-slate-600 line-clamp-1">{p.diagnosis}{p.doctor ? ` · ${p.doctor}` : ''}</div>
      {o && (
        <div className="text-xs text-slate-700 flex flex-wrap gap-x-3">
          {o.heartRate != null && <span>HR {o.heartRate}</span>}
          {o.systolic != null && <span>BP {o.systolic}/{o.diastolic}{o.meanPressure != null ? ` (${o.meanPressure})` : ''}</span>}
          {o.spo2 != null && <span>SpO₂ {o.spo2}%</span>}
          {o.respiratoryRate != null && <span>RR {o.respiratoryRate}</span>}
          {o.temperature != null && <span>{o.temperature}°C</span>}
        </div>
      )}
      {o && o.alerts.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {o.alerts.map((a) => <span key={a.label} className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${a.level === 'RED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{a.label}</span>)}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        {p.ventilated && <span className="font-bold px-1.5 py-0.5 rounded bg-violet-600 text-white flex items-center gap-1"><Wind className="w-3 h-3" /> Ventilated{o?.ventilator?.mode ? ` · ${o.ventilator.mode}` : ''}</span>}
        {!p.ventilated && o?.oxygenDevice && o.oxygenDevice !== 'ROOM_AIR' && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900">{OXYGEN_LABEL[o.oxygenDevice]}</span>}
        {p.devices.map((d) => <span key={d.id} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">{DEVICE_LABEL[d.type] ?? d.type} d{d.days}</span>)}
      </div>
      <div className="flex justify-between text-xs">
        <span className={`flex items-center gap-1 ${p.observationOverdue ? 'text-amber-800 font-semibold' : 'text-slate-500'}`}>
          {p.observationOverdue && <AlertTriangle className="w-3 h-3" />}
          {o ? `Charted ${clock(o.recordedAt)} (${minutesLabel(p.minutesSinceObservation)} ago)` : `In ICU ${minutesLabel(p.minutesSinceObservation)}`}
        </span>
        <span className="flex items-center gap-1 text-slate-600"><Droplets className="w-3 h-3" /> {p.fluid24h.balance >= 0 ? '+' : ''}{p.fluid24h.balance} ml / 24 h</span>
      </div>
    </button>
  );
}
