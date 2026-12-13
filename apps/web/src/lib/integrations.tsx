'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Loader2, PlugZap, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { apiJson, type ApiFetch } from './api';

export interface ShareRow {
  id: string;
  tokenNumber: number;
  tokenDate: string;
  counterCode: string | null;
  status: 'NEW' | 'REGISTERED' | 'DISMISSED';
  name: string;
  gender: string;
  yearOfBirth: number | null;
  dateOfBirth: string | null;
  abhaAddress: string;
  abhaNumber: string | null;
  mobile: string | null;
  address: string | null;
  receivedAt: string;
  patientId: string | null;
  existingPatient: { id: string; uhid: string; name: string } | null;
}

const GENDER: Record<string, string> = { M: 'Male', F: 'Female', O: 'Other' };
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Patients who scanned the hospital's ABHA QR code and shared their profile, in token order. */
export function ShareQueue({ apiFetch, canRegister }: { apiFetch: ApiFetch; canRegister: boolean }) {
  const [rows, setRows] = useState<ShareRow[] | null>(null);
  const [show, setShow] = useState<'NEW' | ''>('NEW');
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiJson<ShareRow[]>(apiFetch, `/abdm/share-requests${show ? `?status=${show}` : ''}`));
      setUpdatedAt(new Date());
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, show]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <section aria-labelledby="share-h" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="share-h" className="text-base font-semibold text-slate-900">Scan &amp; Share queue (today)</h2>
          <p className="text-xs text-slate-500">Patients who scanned the hospital's ABHA QR code. Call them by token number. Refreshes every 15 seconds{updatedAt ? `; last ${updatedAt.toLocaleTimeString()}` : ''}.</p>
        </div>
        <div className="flex gap-2 items-center">
          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            Show
            <select value={show} onChange={(e) => setShow(e.target.value as 'NEW' | '')} className="border border-slate-300 rounded-lg px-2 py-1 text-sm">
              <option value="NEW">Waiting</option>
              <option value="">All today</option>
            </select>
          </label>
          <button type="button" onClick={load} className="p-1.5 rounded-lg border border-slate-300 hover:bg-slate-50" aria-label="Refresh queue">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700 flex gap-1.5"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</p>}
      {rows?.length === 0 && <p className="p-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">{show ? 'Nobody waiting.' : 'No shares today.'}</p>}
      <ul className="space-y-2">
        {rows?.map((r) => <ShareCard key={r.id} r={r} apiFetch={apiFetch} canRegister={canRegister} onDone={load} />)}
      </ul>
    </section>
  );
}

function ShareCard({ r, apiFetch, canRegister, onDone }: { r: ShareRow; apiFetch: ApiFetch; canRegister: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needs, setNeeds] = useState(false);
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [result, setResult] = useState<{ patientId: string; created: boolean } | null>(null);

  const register = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await apiJson<{ patientId: string; created: boolean }>(apiFetch, `/abdm/share-requests/${r.id}/register`, {
        method: 'POST',
        json: { ...(lastName ? { lastName } : {}), ...(phone ? { phone } : {}) },
      });
      setResult(out);
      setTimeout(onDone, 4000);
    } catch (e: any) {
      setError(e.message);
      if (/last name|phone/i.test(e.message)) setNeeds(true);
    } finally {
      setBusy(false);
    }
  };
  const dismiss = async () => {
    setBusy(true);
    try {
      await apiJson(apiFetch, `/abdm/share-requests/${r.id}/dismiss`, { method: 'POST' });
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap gap-3 items-start" data-testid={`share-${r.tokenNumber}`}>
      <div className="w-14 h-14 shrink-0 rounded-lg bg-indigo-50 text-indigo-800 flex flex-col items-center justify-center" aria-label={`Token ${r.tokenNumber}`}>
        <span className="text-[10px] uppercase tracking-wide">Token</span>
        <span className="text-xl font-bold leading-none">{r.tokenNumber}</span>
      </div>
      <div className="flex-1 min-w-[200px] text-sm space-y-0.5">
        <p className="font-semibold text-slate-900">
          {r.name} <span className="font-normal text-slate-500">· {GENDER[r.gender] ?? r.gender}{r.dateOfBirth ? ` · born ${r.dateOfBirth}` : r.yearOfBirth ? ` · born ${r.yearOfBirth}` : ''}</span>
        </p>
        <p className="text-xs text-slate-600">
          <span className="font-mono">{r.abhaAddress}</span>
          {r.abhaNumber ? <> · <span className="font-mono">{r.abhaNumber}</span></> : null}
          {r.mobile ? ` · ${r.mobile}` : ''}
        </p>
        <p className="text-xs text-slate-500">
          Shared {time(r.receivedAt)}{r.counterCode ? ` at counter ${r.counterCode}` : ''}
          {r.status !== 'NEW' ? ` · ${r.status === 'REGISTERED' ? 'Registered' : 'Dismissed'}` : ''}
        </p>
        {r.existingPatient && r.status === 'NEW' && (
          <p className="text-xs text-emerald-800 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> Existing patient: {r.existingPatient.name} (<span className="font-mono">{r.existingPatient.uhid}</span>)
          </p>
        )}
        {needs && (
          <div className="flex flex-wrap gap-2 pt-1">
            <label className="text-xs text-slate-700">
              Last name
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} className="block mt-0.5 border border-slate-300 rounded px-2 py-1 text-sm" />
            </label>
            <label className="text-xs text-slate-700">
              Phone
              <input value={phone} inputMode="tel" onChange={(e) => setPhone(e.target.value)} className="block mt-0.5 border border-slate-300 rounded px-2 py-1 text-sm" />
            </label>
          </div>
        )}
        {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        {result && (
          <p role="status" className="text-xs text-emerald-800">
            {result.created ? 'New patient registered with ABHA. ' : 'Matched to the existing record. '}
            <Link href={`/patients/${result.patientId}`} className="underline font-semibold">Open patient record</Link>
          </p>
        )}
      </div>
      {canRegister && r.status === 'NEW' && !result && (
        <div className="flex gap-2 self-center">
          <button type="button" onClick={register} disabled={busy} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Working" /> : r.existingPatient ? 'Check in existing patient' : 'Register patient'}
          </button>
          <button type="button" onClick={dismiss} disabled={busy} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm">
            Dismiss
          </button>
        </div>
      )}
      {r.status === 'REGISTERED' && r.patientId && (
        <Link href={`/patients/${r.patientId}`} className="self-center text-sm text-blue-700 underline">Patient record</Link>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Admin console
// ---------------------------------------------------------------------------

type Counts = Record<string, number>;
export interface IntegrationStatus {
  worker: { enabled: boolean; oldestWaitingSince: string | null };
  abdm: { enabled: boolean; mode: string; hipId: string | null; hipName: string | null; cmId: string; gatewayHost: string | null; abhaHost: string | null; bridgeUrl: string; messages: Counts; last24h: Counts; careContexts: Counts; shareRequests24h: number };
  pacs: { enabled: boolean; mode: string; dicomwebHost: string | null; viewerConfigured: boolean; messages: Counts; last24h: Counts };
}
export interface MessageRow {
  id: string;
  target: string;
  kind: string;
  kindLabel: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  lastHttpStatus: number | null;
  patientId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

const STATUS_STYLE: Record<string, string> = {
  SUCCEEDED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PENDING: 'bg-slate-50 text-slate-700 border-slate-200',
  IN_PROGRESS: 'bg-sky-50 text-sky-800 border-sky-200',
  AWAITING_CALLBACK: 'bg-sky-50 text-sky-800 border-sky-200',
  FAILED: 'bg-amber-50 text-amber-900 border-amber-200',
  DEAD: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
};
const STATUS_LABEL: Record<string, string> = {
  SUCCEEDED: 'Done',
  PENDING: 'Queued',
  IN_PROGRESS: 'Sending',
  AWAITING_CALLBACK: 'Waiting for reply',
  FAILED: 'Will retry',
  DEAD: 'Gave up',
  CANCELLED: 'Cancelled',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`inline-block px-1.5 py-0.5 rounded border text-[11px] font-semibold ${STATUS_STYLE[status] ?? ''}`}>{STATUS_LABEL[status] ?? status}</span>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-slate-900 break-all">{children}</dd>
    </>
  );
}

function ConnectionTest({ apiFetch, target, disabled }: { apiFetch: ApiFetch; target: 'abdm' | 'pacs'; disabled: boolean }) {
  const [state, setState] = useState<{ ok: boolean; ms: number; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setState(await apiJson(apiFetch, `/integrations/test/${target}`, { method: 'POST' }));
    } catch (e: any) {
      setState({ ok: false, ms: 0, error: e.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 pt-2">
      <button type="button" onClick={run} disabled={busy || disabled} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50">
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <PlugZap className="w-3.5 h-3.5" aria-hidden />} Test connection
      </button>
      {state && (
        <span role="status" className={`text-xs flex items-center gap-1 ${state.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
          {state.ok ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> : <XCircle className="w-3.5 h-3.5" aria-hidden />}
          {state.ok ? `Connected (${state.ms} ms)` : `Failed: ${state.error}`}
        </span>
      )}
    </div>
  );
}

export function IntegrationCards({ s, apiFetch }: { s: IntegrationStatus; apiFetch: ApiFetch }) {
  const problem = (c: Counts) => (c.DEAD ?? 0) + (c.FAILED ?? 0);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <section aria-labelledby="abdm-card" className="bg-white border border-slate-200 rounded-xl p-4 text-sm space-y-2">
        <div className="flex items-center justify-between">
          <h2 id="abdm-card" className="font-semibold text-slate-900">ABDM</h2>
          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${s.abdm.enabled ? (s.abdm.mode === 'production' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800') : 'bg-slate-100 text-slate-600'}`}>
            {s.abdm.enabled ? s.abdm.mode : 'off'}
          </span>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          <Field label="Facility (HIP) id">{s.abdm.hipId ?? '—'}</Field>
          <Field label="Gateway">{s.abdm.gatewayHost ?? '—'}</Field>
          <Field label="ABHA service">{s.abdm.abhaHost ?? '—'}</Field>
          <Field label="Bridge URL to register">
            <span className="font-mono">{s.abdm.bridgeUrl}</span>
          </Field>
          <Field label="Records linked">
            {s.abdm.careContexts.LINKED ?? 0} linked, {s.abdm.careContexts.PENDING ?? 0} in progress, {s.abdm.careContexts.FAILED ?? 0} failed
          </Field>
          <Field label="Scan & Share (24 h)">{s.abdm.shareRequests24h}</Field>
          <Field label="Needs attention">
            <span className={problem(s.abdm.messages) ? 'text-rose-700 font-semibold' : ''}>{problem(s.abdm.messages)}</span>
          </Field>
        </dl>
        <ConnectionTest apiFetch={apiFetch} target="abdm" disabled={!s.abdm.enabled} />
      </section>
      <section aria-labelledby="pacs-card" className="bg-white border border-slate-200 rounded-xl p-4 text-sm space-y-2">
        <div className="flex items-center justify-between">
          <h2 id="pacs-card" className="font-semibold text-slate-900">PACS (DICOMweb)</h2>
          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${s.pacs.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{s.pacs.enabled ? 'connected' : 'off'}</span>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          <Field label="DICOMweb server">{s.pacs.dicomwebHost ?? '—'}</Field>
          <Field label="Image viewer">{s.pacs.viewerConfigured ? 'Configured' : 'Not configured'}</Field>
          <Field label="Lookups done (24 h)">{s.pacs.last24h.SUCCEEDED ?? 0}</Field>
          <Field label="Waiting for images">{(s.pacs.messages.PENDING ?? 0) + (s.pacs.messages.FAILED ?? 0)}</Field>
          <Field label="Gave up">
            <span className={s.pacs.messages.DEAD ? 'text-rose-700 font-semibold' : ''}>{s.pacs.messages.DEAD ?? 0}</span>
          </Field>
        </dl>
        <ConnectionTest apiFetch={apiFetch} target="pacs" disabled={!s.pacs.enabled} />
      </section>
    </div>
  );
}

export function MessageTable({ apiFetch, refreshKey }: { apiFetch: ApiFetch; refreshKey: number }) {
  const [status, setStatus] = useState('');
  const [target, setTarget] = useState('');
  const [rows, setRows] = useState<MessageRow[] | null>(null);
  const [more, setMore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (before?: string) => {
      try {
        const q = new URLSearchParams({ limit: '50' });
        if (status) q.set('status', status);
        if (target) q.set('target', target);
        if (before) q.set('before', before);
        const out = await apiJson<{ items: MessageRow[]; nextBefore: string | null }>(apiFetch, `/integrations/messages?${q}`);
        setRows((prev) => (before ? [...(prev ?? []), ...out.items] : out.items));
        setMore(out.nextBefore);
        setError(null);
      } catch (e: any) {
        setError(e.message);
      }
    },
    [apiFetch, status, target]
  );
  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const act = async (m: MessageRow, action: 'retry' | 'cancel') => {
    try {
      const out = await apiJson<MessageRow>(apiFetch, `/integrations/messages/${m.id}/${action}`, { method: 'POST' });
      setRows((prev) => prev?.map((x) => (x.id === m.id ? out : x)) ?? null);
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <section aria-labelledby="msg-h" className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="msg-h" className="text-base font-semibold text-slate-900">Message log</h2>
        <div className="flex gap-2" role="group" aria-label="Message filters">
          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            System
            <select value={target} onChange={(e) => setTarget(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1 text-sm">
              <option value="">All</option>
              <option value="ABDM">ABDM</option>
              <option value="PACS">PACS</option>
            </select>
          </label>
          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1 text-sm">
              <option value="">All</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 bg-slate-50">
            <tr>
              <th className="px-3 py-2 font-medium">Created</th>
              <th className="px-3 py-2 font-medium">What</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Tries</th>
              <th className="px-3 py-2 font-medium">Last error / next try</th>
              <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows?.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">No messages.</td>
              </tr>
            )}
            {rows?.map((m) => (
              <tr key={m.id} className="border-t border-slate-100 align-top">
                <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-600">{new Date(m.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td className="px-3 py-2">
                  <span className="text-slate-900">{m.kindLabel}</span>
                  {m.patientId && (
                    <Link href={`/patients/${m.patientId}`} className="block text-xs text-blue-700 underline">Patient</Link>
                  )}
                </td>
                <td className="px-3 py-2"><StatusBadge status={m.status} /></td>
                <td className="px-3 py-2 tabular-nums text-xs">{m.attempts}/{m.maxAttempts}</td>
                <td className="px-3 py-2 text-xs text-slate-600 max-w-[340px]">
                  {m.lastError && <span className={m.status === 'DEAD' ? 'text-rose-700' : ''}>{m.lastError}</span>}
                  {(m.status === 'FAILED' || m.status === 'PENDING') && <span className="block text-slate-400">Next try {new Date(m.nextAttemptAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {['DEAD', 'FAILED', 'CANCELLED'].includes(m.status) && (
                    <button type="button" onClick={() => act(m, 'retry')} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline mr-3">
                      <RotateCcw className="w-3 h-3" aria-hidden /> Retry
                    </button>
                  )}
                  {['PENDING', 'FAILED', 'AWAITING_CALLBACK'].includes(m.status) && (
                    <button type="button" onClick={() => act(m, 'cancel')} className="text-xs text-slate-600 hover:underline">Cancel</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && (
        <button type="button" onClick={() => load(more)} className="text-sm text-blue-700 underline">Show older</button>
      )}
    </section>
  );
}
