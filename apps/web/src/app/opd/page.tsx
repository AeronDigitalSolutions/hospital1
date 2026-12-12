'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, STATUS_LABEL, STATUS_STYLE, type AppointmentRow, type DoctorOption } from '../../lib/api';
import { RefreshCw, AlertCircle, Stethoscope } from 'lucide-react';

interface Queue {
  nowServing: { tokenNumber: number; appointmentId: string } | null;
  counts: { booked: number; waiting: number; notArrived: number; completed: number; noShow: number };
  items: AppointmentRow[];
}

export default function OpdQueuePage() {
  const router = useRouter();
  const { apiFetch, hasPermission } = useAuth();
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canConsult = hasPermission('ENCOUNTER.CREATE') && hasPermission('ENCOUNTER.UPDATE');

  useEffect(() => {
    (async () => {
      try {
        const [list, mine] = await Promise.all([
          apiJson<DoctorOption[]>(apiFetch, '/appointments/doctors'),
          apiJson<DoctorOption | null>(apiFetch, '/appointments/my-doctor-profile'),
        ]);
        setDoctors(list);
        setDoctorId(mine?.id || list[0]?.id || '');
      } catch (e: any) {
        setError(e.message);
      }
    })();
  }, [apiFetch]);

  const load = useCallback(async () => {
    if (!doctorId) return;
    try {
      setQueue(await apiJson<Queue>(apiFetch, `/appointments/queue?doctorId=${encodeURIComponent(doctorId)}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, doctorId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const start = async (row: AppointmentRow) => {
    setError(null);
    try {
      await apiJson(apiFetch, `/opd/appointments/${row.id}/start`, { method: 'POST', json: {} });
      router.push(`/opd/${row.encounterId}`);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const current = queue?.items.find((i) => i.status === 'IN_CONSULTATION');
  const nextUp = queue?.items.find((i) => i.status === 'CHECKED_IN');

  return (
    <ProtectedRoute requiredPermissions={['OPD.ACCESS']}>
      <PageContainer
        title="OPD Queue"
        subtitle="Today's checked-in patients in token order. The list refreshes every 20 seconds."
        breadcrumbs={[{ label: 'OPD', current: true }]}
        actions={
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
          </Button>
        }
      >
        <div className="space-y-4">
          <label className="text-sm block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">Doctor</span>
            <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 min-w-[260px]">
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>{d.name} — {d.departmentName}</option>
              ))}
            </select>
          </label>

          {error && (
            <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5" /> {error}
            </div>
          )}

          {queue && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                ['Now serving', queue.nowServing?.tokenNumber ?? '—'],
                ['Waiting', queue.counts.waiting],
                ['Not arrived', queue.counts.notArrived],
                ['Completed', queue.counts.completed],
                ['No-show', queue.counts.noShow],
              ].map(([label, value]) => (
                <div key={label as string} className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-xs text-slate-500">{label}</div>
                  <div className="text-2xl font-bold text-slate-900">{value}</div>
                </div>
              ))}
            </div>
          )}

          {current && (
            <div className="p-4 bg-purple-50 border border-purple-200 rounded-xl flex items-center justify-between">
              <div>
                <div className="text-xs text-purple-700 font-semibold">In consultation</div>
                <div className="font-bold text-slate-900">Token {current.tokenNumber} · {current.patient.name}</div>
              </div>
              <Button variant="primary" size="sm" onClick={() => router.push(`/opd/${current.encounterId}`)}>Open consultation</Button>
            </div>
          )}
          {!current && nextUp && canConsult && (
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between">
              <div>
                <div className="text-xs text-blue-700 font-semibold">Next patient</div>
                <div className="font-bold text-slate-900">Token {nextUp.tokenNumber} · {nextUp.patient.name}</div>
              </div>
              <Button variant="primary" size="sm" onClick={() => start(nextUp)}>
                <Stethoscope className="w-4 h-4 mr-1.5" /> Call next patient
              </Button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Token</th>
                  <th className="px-4 py-2">Patient</th>
                  <th className="px-4 py-2">Reason</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {queue?.items.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No appointments today.</td></tr>
                )}
                {queue?.items.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="px-4 py-2 font-bold text-lg text-blue-700">{r.tokenNumber}</td>
                    <td className="px-4 py-2">
                      <div className="font-semibold">{r.patient.name}</div>
                      <div className="text-xs text-slate-500 font-mono">{r.patient.uhid} · {r.time}</div>
                    </td>
                    <td className="px-4 py-2 max-w-xs truncate" title={r.reason}>{r.reason}</td>
                    <td className="px-4 py-2">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${STATUS_STYLE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {r.encounterId && (r.status === 'CHECKED_IN' || r.status === 'IN_CONSULTATION' || r.status === 'COMPLETED') && (
                        <Button size="xs" variant="outline" onClick={() => router.push(`/opd/${r.encounterId}`)}>
                          {r.status === 'CHECKED_IN' ? 'Vitals' : 'Open'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}
