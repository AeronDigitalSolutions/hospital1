'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button, Modal } from '@chikitsaalye/ui';
import { apiJson, todayLocal, STATUS_LABEL, STATUS_STYLE, type AppointmentRow, type DoctorOption } from '../../lib/api';
import { CalendarPlus, RefreshCw, Search, AlertCircle } from 'lucide-react';

interface Slot {
  time: string;
  available: boolean;
}

export default function AppointmentDeskPage() {
  const { apiFetch, hasPermission } = useAuth();
  const [date, setDate] = useState(todayLocal());
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showBook, setShowBook] = useState(false);

  useEffect(() => {
    apiJson<DoctorOption[]>(apiFetch, '/appointments/doctors')
      .then((d) => {
        setDoctors(d);
        if (d[0]) setDoctorId((cur) => cur || d[0].id);
      })
      .catch((e) => setError(e.message));
  }, [apiFetch]);

  const load = useCallback(async () => {
    if (!doctorId) return;
    setLoading(true);
    setError(null);
    try {
      const q = await apiJson<{ items: AppointmentRow[] }>(apiFetch, `/appointments/queue?doctorId=${encodeURIComponent(doctorId)}&date=${date}`);
      setRows(q.items);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, doctorId, date]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (row: AppointmentRow, action: 'check-in' | 'no-show' | 'cancel') => {
    setError(null);
    setNotice(null);
    let json: unknown = undefined;
    if (action === 'cancel') {
      const reason = window.prompt(`Reason for cancelling token ${row.tokenNumber} (${row.patient.name})?`);
      if (!reason || reason.trim().length < 2) return;
      json = { reason: reason.trim() };
    }
    if (action === 'no-show' && !window.confirm(`Mark ${row.patient.name} (token ${row.tokenNumber}) as no-show?`)) return;
    try {
      await apiJson(apiFetch, `/appointments/${row.id}/${action}`, { method: 'POST', json: json ?? {} });
      setNotice(
        action === 'check-in'
          ? `Token ${row.tokenNumber} (${row.patient.name}) checked in.`
          : action === 'cancel'
          ? `Token ${row.tokenNumber} cancelled.`
          : `Token ${row.tokenNumber} marked no-show.`
      );
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const counts = useMemo(
    () => ({
      booked: rows.length,
      waiting: rows.filter((r) => r.status === 'CHECKED_IN').length,
      done: rows.filter((r) => r.status === 'COMPLETED').length,
    }),
    [rows]
  );
  const isToday = date === todayLocal();
  const canUpdate = hasPermission('APPOINTMENT.UPDATE');

  return (
    <ProtectedRoute requiredPermissions={['APPOINTMENT.READ']}>
      <PageContainer
        title="Appointments & Check-in"
        subtitle="Book OPD appointments, check patients in on arrival, and manage the day's list."
        breadcrumbs={[{ label: 'Appointments', current: true }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
            </Button>
            {hasPermission('APPOINTMENT.CREATE') && (
              <Button variant="primary" size="sm" onClick={() => setShowBook(true)}>
                <CalendarPlus className="w-3.5 h-3.5 mr-1.5" /> Book appointment
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-sm">
              <span className="block text-xs font-semibold text-slate-600 mb-1">Doctor</span>
              <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 min-w-[260px]">
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {d.departmentName}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="block text-xs font-semibold text-slate-600 mb-1">Date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2" />
            </label>
            <div className="text-sm text-slate-600 flex gap-4 pb-2">
              <span>Booked: <b>{counts.booked}</b></span>
              <span>Waiting: <b>{counts.waiting}</b></span>
              <span>Completed: <b>{counts.done}</b></span>
            </div>
          </div>

          {doctors.length === 0 && !error && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
              No doctors have an OPD timetable yet. Add one under Administration → Master Data (doctor schedules).
            </div>
          )}
          {error && (
            <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5" /> {error}
            </div>
          )}
          {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Token</th>
                  <th className="px-4 py-2">Time</th>
                  <th className="px-4 py-2">Patient</th>
                  <th className="px-4 py-2">Reason</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">Loading…</td></tr>
                )}
                {!loading && rows.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No appointments for this doctor on this date.</td></tr>
                )}
                {!loading &&
                  rows.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="px-4 py-2 font-bold text-lg text-blue-700">{r.tokenNumber}</td>
                      <td className="px-4 py-2">{r.time}</td>
                      <td className="px-4 py-2">
                        <div className="font-semibold text-slate-900">{r.patient.name}</div>
                        <div className="text-xs text-slate-500 font-mono">{r.patient.uhid}{r.source === 'APP' ? ' · booked in app' : ''}</div>
                      </td>
                      <td className="px-4 py-2 text-slate-700 max-w-xs truncate" title={r.reason}>{r.reason}</td>
                      <td className="px-4 py-2">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${STATUS_STYLE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                        {r.payment?.status === 'PAID' && (
                          <span className="ml-1 text-xs font-semibold px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200" title={r.payment.invoiceNumber}>
                            Paid online ₹{r.payment.amount}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap space-x-2">
                        {canUpdate && r.status === 'SCHEDULED' && isToday && (
                          <Button size="xs" variant="primary" onClick={() => act(r, 'check-in')}>Check in</Button>
                        )}
                        {canUpdate && r.status === 'SCHEDULED' && new Date(r.slotStart) < new Date() && (
                          <Button size="xs" variant="outline" onClick={() => act(r, 'no-show')}>No-show</Button>
                        )}
                        {canUpdate && r.status === 'SCHEDULED' && (
                          <Button size="xs" variant="ghost" onClick={() => act(r, 'cancel')}>Cancel</Button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        {showBook && (
          <BookModal
            doctors={doctors}
            initialDoctorId={doctorId}
            initialDate={date}
            onClose={() => setShowBook(false)}
            onBooked={(a) => {
              setShowBook(false);
              setNotice(`Booked token ${a.tokenNumber} for ${a.patient.name} at ${a.time} on ${a.date} (${a.appointmentNumber}).`);
              setDoctorId(a.doctor.id);
              setDate(a.date);
              load();
            }}
          />
        )}
      </PageContainer>
    </ProtectedRoute>
  );
}

function BookModal({
  doctors,
  initialDoctorId,
  initialDate,
  onClose,
  onBooked,
}: {
  doctors: DoctorOption[];
  initialDoctorId: string;
  initialDate: string;
  onClose: () => void;
  onBooked: (a: AppointmentRow) => void;
}) {
  const { apiFetch } = useAuth();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<{ id: string; uhid: string; fullName: string; primaryPhone?: string; ageYears: number; gender: string }>>([]);
  const [patient, setPatient] = useState<{ id: string; uhid: string; fullName: string } | null>(null);
  const [doctorId, setDoctorId] = useState(initialDoctorId);
  const [date, setDate] = useState(initialDate < todayLocal() ? todayLocal() : initialDate);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [onLeave, setOnLeave] = useState(false);
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [key] = useState(() => `desk-${crypto.randomUUID()}`);

  useEffect(() => {
    if (query.trim().length < 3) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      apiJson<any[]>(apiFetch, `/patients?search=${encodeURIComponent(query.trim())}&pageSize=8`)
        .then(setResults)
        .catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [query, apiFetch]);

  useEffect(() => {
    if (!doctorId || !date) return;
    setSlots(null);
    setTime('');
    apiJson<{ onLeave: boolean; slots: Slot[] }>(apiFetch, `/appointments/availability?doctorId=${encodeURIComponent(doctorId)}&date=${date}`)
      .then((a) => {
        setSlots(a.slots);
        setOnLeave(a.onLeave);
      })
      .catch((e) => setError(e.message));
  }, [doctorId, date, apiFetch]);

  const book = async () => {
    setError(null);
    if (!patient) return setError('Select a patient');
    if (!time) return setError('Select a time slot');
    if (reason.trim().length < 2) return setError('Enter the reason for the visit');
    setSaving(true);
    try {
      const a = await apiJson<AppointmentRow>(apiFetch, '/appointments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': key },
        json: { patientId: patient.id, doctorId, date, time, reason: reason.trim() },
      });
      onBooked(a);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Book OPD appointment">
      <div className="space-y-3 text-sm">
        {error && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-700 text-xs">{error}</div>}

        {!patient ? (
          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-1">Patient (search by UHID, name or mobile)</span>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. UPUMS-2026-000123 or 98765…" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg" />
            </div>
            <ul className="mt-2 divide-y divide-slate-100 border border-slate-100 rounded-lg">
              {results.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setPatient(p)} className="w-full text-left px-3 py-2 hover:bg-blue-50">
                    <span className="font-semibold">{p.fullName}</span>{' '}
                    <span className="text-xs text-slate-500">
                      {p.uhid} · {p.ageYears}y {p.gender.charAt(0)} · {p.primaryPhone || 'no phone'}
                    </span>
                  </button>
                </li>
              ))}
              {query.trim().length >= 3 && results.length === 0 && (
                <li className="px-3 py-2 text-slate-500 text-xs">No match. Register the patient first under Patients → New.</li>
              )}
            </ul>
          </div>
        ) : (
          <div className="flex justify-between items-center p-2 bg-blue-50 border border-blue-100 rounded-lg">
            <span>
              <b>{patient.fullName}</b> <span className="text-xs font-mono text-slate-600">{patient.uhid}</span>
            </span>
            <button type="button" className="text-xs text-blue-700 underline" onClick={() => setPatient(null)}>Change</button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="block text-xs font-semibold text-slate-700 mb-1">Doctor</span>
            <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2 py-2">
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="block text-xs font-semibold text-slate-700 mb-1">Date</span>
            <input type="date" min={todayLocal()} value={date} onChange={(e) => setDate(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2 py-2" />
          </label>
        </div>

        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-1">Time</span>
          {!slots && <span className="text-xs text-slate-500">Loading slots…</span>}
          {onLeave && <span className="text-xs text-amber-700">Doctor is on leave this day.</span>}
          {slots && !onLeave && slots.length === 0 && <span className="text-xs text-slate-500">No OPD session on this day.</span>}
          <div className="flex flex-wrap gap-1.5">
            {slots?.map((s) => (
              <button
                key={s.time}
                type="button"
                disabled={!s.available}
                onClick={() => setTime(s.time)}
                className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                  time === s.time ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200 hover:border-blue-400'
                } disabled:opacity-30 disabled:cursor-not-allowed`}
              >
                {s.time}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="block text-xs font-semibold text-slate-700 mb-1">Reason for visit</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" onClick={book} disabled={saving}>{saving ? 'Booking…' : 'Book'}</Button>
        </div>
      </div>
    </Modal>
  );
}
