'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Download, FileText, Globe2, Loader2, RefreshCw } from 'lucide-react';
import { apiJson, type ApiFetch } from './api';

interface ConsentRequestRow {
  id: string;
  status: 'SENDING' | 'REQUESTED' | 'GRANTED' | 'DENIED' | 'EXPIRED' | 'REVOKED' | 'ERROR';
  purpose: string;
  purposeText: string;
  hiTypes: string[];
  from: string;
  to: string;
  dataEraseAt: string;
  requesterName: string;
  lastError: string | null;
  createdAt: string;
}
interface ConsentRow {
  id: string;
  consentId: string;
  status: string;
  hipId: string | null;
  hiTypes: string[];
  transferStatus: string | null;
  transferError: string | null;
  dataEraseAt: string | null;
  records: number;
}
interface Summary {
  title: string;
  date: string | null;
  facility: string | null;
  sections: { title: string; items: string[] }[];
  attachments?: number;
}
interface RecordRow {
  id: string;
  consentId: string;
  hipId: string | null;
  careContextReference: string;
  receivedAt: string;
  checksumOk: boolean;
  availableUntil: string | null;
  summary: Summary;
}
interface Attachment {
  title: string;
  contentType: string;
  data?: string;
  url?: string;
}

/** Scanned reports and PDFs inside a FHIR bundle (DocumentReference attachments and Binary resources). */
function attachmentsOf(bundle: unknown): Attachment[] {
  const entries: any[] = Array.isArray((bundle as any)?.entry) ? (bundle as any).entry.map((e: any) => e?.resource).filter(Boolean) : [];
  const out: Attachment[] = [];
  for (const r of entries) {
    if (r.resourceType === 'Binary' && typeof r.data === 'string') out.push({ title: 'Attached file', contentType: String(r.contentType ?? 'application/octet-stream'), data: r.data });
    if (r.resourceType === 'DocumentReference' && Array.isArray(r.content))
      for (const c of r.content) {
        const a = c?.attachment;
        if (a?.data || a?.url) out.push({ title: String(a.title ?? r.description ?? r.type?.text ?? 'Document'), contentType: String(a.contentType ?? 'application/octet-stream'), data: a.data, url: a.url });
      }
  }
  return out;
}

function openAttachment(a: Attachment) {
  if (a.data) {
    const bin = atob(a.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // Files from other hospitals are untrusted: only PDFs, images and plain text open in the browser
    // (a blob: URL runs in this site's origin); anything else is saved as a download.
    const safe = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/i.test(a.contentType);
    const url = URL.createObjectURL(new Blob([bytes], { type: safe ? a.contentType : 'application/octet-stream' }));
    if (safe) window.open(url, '_blank', 'noopener');
    else {
      const link = document.createElement('a');
      link.href = url;
      link.download = a.title.replace(/[^\w.-]+/g, '_') || 'attachment';
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } else if (a.url && /^https:\/\//.test(a.url)) window.open(a.url, '_blank', 'noopener,noreferrer');
}

interface ExternalData {
  requests: ConsentRequestRow[];
  consents: ConsentRow[];
  records: RecordRow[];
}

export const HI_TYPE_LABEL: Record<string, string> = {
  OPConsultation: 'Consultations',
  Prescription: 'Prescriptions',
  DiagnosticReport: 'Lab and imaging reports',
  DischargeSummary: 'Discharge summaries',
  ImmunizationRecord: 'Immunisations',
  HealthDocumentRecord: 'Other health documents',
  WellnessRecord: 'Wellness records',
};
const STATUS_STYLE: Record<string, string> = {
  SENDING: 'bg-slate-100 text-slate-700',
  REQUESTED: 'bg-amber-100 text-amber-800',
  GRANTED: 'bg-emerald-100 text-emerald-800',
  DENIED: 'bg-rose-100 text-rose-800',
  REVOKED: 'bg-rose-100 text-rose-800',
  EXPIRED: 'bg-slate-200 text-slate-700',
  ERROR: 'bg-rose-100 text-rose-800',
};
const STATUS_LABEL: Record<string, string> = {
  SENDING: 'Sending',
  REQUESTED: 'Waiting for patient',
  GRANTED: 'Granted',
  DENIED: 'Declined by patient',
  REVOKED: 'Withdrawn by patient',
  EXPIRED: 'Expired',
  ERROR: 'Not sent',
};
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Records from other hospitals (ABDM HIU): the doctor asks for the patient's consent through
 * their ABHA app; once granted, the records arrive encrypted, are decrypted here, and are kept
 * only until the consent allows.
 */
const KEEP_OPTIONS: [number, string][] = [
  [2, '2 minutes (testing)'],
  [60, '1 hour'],
  [1440, '1 day'],
  [7 * 1440, '7 days'],
  [30 * 1440, '30 days'],
  [90 * 1440, '90 days'],
];

export function ExternalRecordsPanel({ apiFetch, patientId }: { apiFetch: ApiFetch; patientId: string }) {
  const [abdm, setAbdm] = useState<{ enabled: boolean; abhaAddress: string | null } | null>(null);
  const [data, setData] = useState<ExternalData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [types, setTypes] = useState<string[]>(['OPConsultation', 'Prescription', 'DiagnosticReport', 'DischargeSummary']);
  const [from, setFrom] = useState(isoDay(new Date(Date.now() - 2 * 365 * 86_400_000)));
  const [to, setTo] = useState(isoDay(new Date()));
  const [purpose, setPurpose] = useState('CAREMGT');
  const [keepMinutes, setKeepMinutes] = useState(7 * 1440);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [raw, setRaw] = useState<Record<string, unknown>>({});

  const load = useCallback(async () => {
    try {
      const st = await apiJson<{ enabled: boolean; abhaAddress: string | null }>(apiFetch, `/abdm/patients/${patientId}`);
      setAbdm(st);
      if (st.enabled) setData(await apiJson<ExternalData>(apiFetch, `/abdm/hiu/patients/${patientId}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, patientId]);

  useEffect(() => {
    load();
  }, [load]);

  // While anything is in flight, look again every 10 seconds.
  const inFlight = !!data && (data.requests.some((r) => r.status === 'SENDING' || r.status === 'REQUESTED') || data.consents.some((c) => c.transferStatus === 'REQUESTED' || c.transferStatus === 'ACKNOWLEDGED'));
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [inFlight, load]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!abdm) return error ? <p className="text-xs text-rose-700" role="alert">{error}</p> : null;
  if (!abdm.enabled) return null;

  const submit = () =>
    act(async () => {
      await apiJson(apiFetch, '/abdm/hiu/consent-requests', { method: 'POST', json: { patientId, hiTypes: types, from, to, purpose, expiryMinutes: keepMinutes } });
      setFormOpen(false);
      setNotice('Consent request sent. The patient will see it in their ABHA app; records appear here once they approve.');
    });

  const toggleRaw = (id: string) =>
    act(async () => {
      if (raw[id]) {
        setRaw((r) => ({ ...r, [id]: undefined }));
        return;
      }
      const out = await apiJson<{ bundle: unknown }>(apiFetch, `/abdm/hiu/records/${id}`);
      setRaw((r) => ({ ...r, [id]: out.bundle }));
    });

  return (
    <section aria-labelledby="ext-h" className="bg-white p-5 border border-slate-200 rounded-lg space-y-4" data-testid="external-records">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="ext-h" className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Globe2 className="w-4 h-4 text-blue-600" aria-hidden /> Records from other hospitals
          </h3>
          <p className="text-xs text-slate-500">Through ABDM, with the patient’s consent in their ABHA app.</p>
        </div>
        {abdm.abhaAddress && !formOpen && (
          <button type="button" onClick={() => setFormOpen(true)} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold">
            Request records
          </button>
        )}
      </div>

      {!abdm.abhaAddress && <p className="text-xs text-slate-600">Link the patient’s ABHA first (Overview tab). Consent is asked through their ABHA app.</p>}
      {notice && (
        <p role="status" className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}

      {formOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="rounded-lg border border-slate-200 p-3 space-y-3"
        >
          <p className="text-xs text-slate-600">
            The request goes to <span className="font-mono">{abdm.abhaAddress}</span>.
          </p>
          <fieldset>
            <legend className="text-xs font-medium text-slate-700">Record types</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 mt-1">
              {Object.entries(HI_TYPE_LABEL).map(([k, label]) => (
                <label key={k} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={types.includes(k)} onChange={(e) => setTypes((t) => (e.target.checked ? [...t, k] : t.filter((x) => x !== k)))} /> {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <label className="text-xs font-medium text-slate-700">
              From
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="mt-1 block border border-slate-300 rounded-lg px-2 py-1 text-sm" />
            </label>
            <label className="text-xs font-medium text-slate-700">
              To
              <input type="date" value={to} min={from} max={isoDay(new Date())} onChange={(e) => setTo(e.target.value)} className="mt-1 block border border-slate-300 rounded-lg px-2 py-1 text-sm" />
            </label>
            <label className="text-xs font-medium text-slate-700">
              Purpose
              <select value={purpose} onChange={(e) => setPurpose(e.target.value)} className="mt-1 block border border-slate-300 rounded-lg px-2 py-1 text-sm">
                <option value="CAREMGT">Care management</option>
                <option value="BTG">Break the glass (emergency)</option>
                <option value="PATRQT">Patient requested</option>
              </select>
            </label>
            <label className="text-xs font-medium text-slate-700">
              Keep records for
              <select value={keepMinutes} onChange={(e) => setKeepMinutes(Number(e.target.value))} className="mt-1 block border border-slate-300 rounded-lg px-2 py-1 text-sm">
                {KEEP_OPTIONS.map(([m, label]) => (
                  <option key={m} value={m}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !types.length} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Sending" /> : 'Send consent request'}
            </button>
            <button type="button" onClick={() => setFormOpen(false)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm">
              Cancel
            </button>
          </div>
        </form>
      )}

      {data && data.requests.length > 0 && (
        <div>
          <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider mb-1.5">Consent requests</h4>
          <ul className="divide-y divide-slate-100 text-sm">
            {data.requests.map((r) => (
              <li key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-slate-800">
                    {r.hiTypes.map((t) => HI_TYPE_LABEL[t] ?? t).join(', ')}
                  </p>
                  <p className="text-xs text-slate-500">
                    {day(r.from)} – {day(r.to)} · {r.purposeText} · asked {day(r.createdAt)} by {r.requesterName} · expires {new Date(r.dataEraseAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                  {r.lastError && <p className="text-xs text-rose-700">{r.lastError}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${STATUS_STYLE[r.status] ?? ''}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                  {r.status === 'REQUESTED' && (
                    <button type="button" disabled={busy} onClick={() => act(async () => void (await apiJson(apiFetch, `/abdm/hiu/consent-requests/${r.id}/refresh`, { method: 'POST' })))} className="p-1 rounded hover:bg-slate-100" aria-label="Check status">
                      <RefreshCw className="w-3.5 h-3.5 text-slate-600" aria-hidden />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data?.consents
        .filter((c) => c.status === 'GRANTED' && c.transferStatus === 'FAILED')
        .map((c) => (
          <div key={c.id} className="rounded border border-amber-300 bg-amber-50 p-2 text-xs flex items-center justify-between gap-2">
            <span className="flex gap-1.5 text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden /> Records from {c.hipId ?? 'a hospital'} did not arrive{c.transferError ? `: ${c.transferError}` : ''}.
            </span>
            <button type="button" disabled={busy} onClick={() => act(async () => void (await apiJson(apiFetch, `/abdm/hiu/consents/${c.id}/refetch`, { method: 'POST' })))} className="font-semibold text-blue-700 hover:underline">
              Fetch again
            </button>
          </div>
        ))}

      {data && (
        <div>
          <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider mb-1.5">Received records</h4>
          {data.records.length === 0 ? (
            <p className="text-xs text-slate-500">None yet.</p>
          ) : (
            <ul className="space-y-2">
              {data.records.map((r) => (
                <li key={r.id} className="rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))}
                    aria-expanded={!!open[r.id]}
                    className="w-full flex items-start justify-between gap-2 p-3 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900">{r.summary.title}</span>
                      <span className="block text-xs text-slate-500">
                        {r.summary.facility ?? r.hipId ?? 'Other hospital'} · {day(r.summary.date)} · available until {day(r.availableUntil)}
                      </span>
                    </span>
                    {open[r.id] ? <ChevronDown className="w-4 h-4 shrink-0 text-slate-500" aria-hidden /> : <ChevronRight className="w-4 h-4 shrink-0 text-slate-500" aria-hidden />}
                  </button>
                  {open[r.id] && (
                    <div className="border-t border-slate-100 p-3 space-y-3 text-sm">
                      {!r.checksumOk && (
                        <p className="text-xs text-amber-800 flex gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden /> The sender’s checksum did not match; confirm important details with the patient.
                        </p>
                      )}
                      {r.summary.sections.length === 0 && <p className="text-xs text-slate-500">This document has no structured sections.</p>}
                      {r.summary.sections.map((s, i) => (
                        <div key={i}>
                          <p className="text-xs font-bold uppercase text-slate-500">{s.title}</p>
                          {s.items.length ? (
                            <ul className="list-disc pl-5 text-slate-800">
                              {s.items.map((it, j) => (
                                <li key={j}>{it}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-slate-500">—</p>
                          )}
                        </div>
                      ))}
                      {!!r.summary.attachments && !raw[r.id] && (
                        <p className="text-xs text-slate-600">
                          {r.summary.attachments} attached {r.summary.attachments === 1 ? 'file' : 'files'} (scanned report or PDF). Open the full document to view.
                        </p>
                      )}
                      {raw[r.id] !== undefined && raw[r.id] !== null && attachmentsOf(raw[r.id]).length > 0 && (
                        <ul className="space-y-1">
                          {attachmentsOf(raw[r.id]).map((a, k) => (
                            <li key={k}>
                              <button type="button" onClick={() => openAttachment(a)} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
                                <FileText className="w-3.5 h-3.5" aria-hidden /> {a.title} <span className="font-normal text-slate-500">({a.contentType})</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <button type="button" onClick={() => toggleRaw(r.id)} className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
                        <Download className="w-3.5 h-3.5" aria-hidden /> {raw[r.id] ? 'Hide' : 'Show'} the full FHIR document{r.summary.attachments ? ' and attachments' : ''}
                      </button>
                      {raw[r.id] !== undefined && raw[r.id] !== null && (
                        <pre className="max-h-80 overflow-auto rounded bg-slate-900 text-slate-100 text-[11px] p-2">{JSON.stringify(raw[r.id], null, 2)}</pre>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
