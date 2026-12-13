'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Link2, Loader2, MessageSquare, ShieldCheck, XCircle } from 'lucide-react';
import { apiJson, type ApiFetch } from './api';
import { AbhaWizard } from './abha-wizard';

export interface AbdmPatientStatus {
  enabled: boolean;
  mode: string;
  abhaNumber: string | null;
  abhaAddress: string | null;
  lastVerification: { status: string; at: string; maskedId: string } | null;
  careContexts: { id: string; referenceNumber: string; display: string; hiType: string; status: 'PENDING' | 'LINKED' | 'FAILED'; linkedAt: string | null; lastError: string | null }[];
}

interface Verification {
  id: string;
  status: string;
  maskedId: string;
  method: 'mobile' | 'aadhaar';
  expiresAt: string;
  triesLeft: number;
  mismatches: string[];
  profile: { abhaNumber: string; abhaAddress: string | null; name: string; gender: string; yearOfBirth: number | null; dateOfBirth: string | null; mobile: string | null } | null;
}

const MISMATCH_LABEL: Record<string, string> = { name: 'Name', gender: 'Gender', yearOfBirth: 'Year of birth' };
const HI_LABEL: Record<string, string> = { OPConsultation: 'Consultation', Prescription: 'Prescription', DiagnosticReport: 'Report', DischargeSummary: 'Discharge summary' };
const CC_STYLE: Record<string, string> = {
  LINKED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  FAILED: 'bg-rose-50 text-rose-800 border-rose-200',
};

/** Formats as the user types: 91-1234-5678-9012. */
export function formatAbhaInput(v: string) {
  const d = v.replace(/\D/g, '').slice(0, 14);
  return [d.slice(0, 2), d.slice(2, 6), d.slice(6, 10), d.slice(10, 14)].filter(Boolean).join('-');
}

/**
 * ABHA on the patient record: verify an ABHA number by OTP, check the demographics, link it;
 * shows which records have been linked to the patient's ABHA.
 */
export function AbhaPanel({ apiFetch, patientId, canEdit, patientName, onLinked }: { apiFetch: ApiFetch; patientId: string; canEdit: boolean; patientName: string; onLinked?: () => void }) {
  const [status, setStatus] = useState<AbdmPatientStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<'idle' | 'number' | 'otp' | 'review'>('idle');
  const [abha, setAbha] = useState('');
  const [method, setMethod] = useState<'mobile' | 'aadhaar'>('mobile');
  const [otp, setOtp] = useState('');
  const [v, setV] = useState<Verification | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [wizard, setWizard] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await apiJson<AbdmPatientStatus>(apiFetch, `/abdm/patients/${patientId}`));
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e.message);
    }
  }, [apiFetch, patientId]);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setStep('idle');
    setAbha('');
    setOtp('');
    setV(null);
    setConfirm(false);
    setReason('');
    setError(null);
  };

  const sendOtp = () =>
    run(async () => {
      const out = await apiJson<Verification>(apiFetch, '/abdm/abha/otp', { method: 'POST', json: { patientId, abhaNumber: abha, method } });
      setV(out);
      setOtp('');
      setStep('otp');
    });
  const verify = () =>
    run(async () => {
      const out = await apiJson<Verification>(apiFetch, '/abdm/abha/verify', { method: 'POST', json: { verificationId: v!.id, otp } });
      setV(out);
      setStep('review');
    });
  const link = () =>
    run(async () => {
      const out = await apiJson<{ careContextsQueued: number }>(apiFetch, '/abdm/abha/link', { method: 'POST', json: { verificationId: v!.id, confirmMismatch: confirm, reason: reason || undefined } });
      setNotice(`ABHA linked. ${out.careContextsQueued ? `${out.careContextsQueued} existing record${out.careContextsQueued === 1 ? '' : 's'} will be shared to the patient's ABHA.` : ''}`);
      reset();
      await load();
      onLinked?.();
    });

  if (loadError) return <p className="text-xs text-rose-700" role="alert">ABHA status could not be loaded: {loadError}</p>;
  if (!status) return <p className="text-xs text-slate-500">Loading ABHA…</p>;

  const linked = !!status.abhaNumber || !!status.abhaAddress;
  const counts = status.careContexts.reduce<Record<string, number>>((a, c) => ((a[c.status] = (a[c.status] ?? 0) + 1), a), {});

  return (
    <section aria-labelledby="abha-h" className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <h3 id="abha-h" className="text-xs font-bold uppercase text-slate-500 tracking-wider flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-blue-600" aria-hidden /> ABHA (Ayushman Bharat Health Account)
        </h3>
        {status.enabled && status.mode !== 'production' && <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">ABDM {status.mode}</span>}
      </div>

      {notice && (
        <p role="status" className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2 flex gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden /> {notice}
        </p>
      )}

      {linked ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-1" data-testid="abha-linked">
          <p className="flex items-center gap-1.5 font-semibold text-emerald-900">
            <CheckCircle2 className="w-4 h-4" aria-hidden /> Linked and verified
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            <dt className="text-slate-500">ABHA number</dt>
            <dd className="font-mono text-slate-900">{status.abhaNumber ?? '—'}</dd>
            <dt className="text-slate-500">ABHA address</dt>
            <dd className="font-mono text-slate-900 break-all">{status.abhaAddress ?? '—'}</dd>
          </dl>
          {status.careContexts.length > 0 && (
            <p className="text-xs text-slate-600 pt-1">
              Records shared to ABHA: {counts.LINKED ?? 0} linked
              {counts.PENDING ? `, ${counts.PENDING} in progress` : ''}
              {counts.FAILED ? `, ${counts.FAILED} failed` : ''}
            </p>
          )}
        </div>
      ) : !status.enabled ? (
        <p className="text-xs text-slate-500">ABDM is not switched on for this hospital yet.</p>
      ) : step === 'idle' && !wizard ? (
        <div className="space-y-2">
          <p className="text-xs text-slate-600">No ABHA linked. Linking lets the patient see this hospital's records in their ABHA app.</p>
          {canEdit && (
            <div className="flex flex-col items-start gap-1.5">
              <button type="button" onClick={() => setStep('number')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline">
                <Link2 className="w-4 h-4" aria-hidden /> Verify and link ABHA number
              </button>
              <button type="button" onClick={() => setWizard(true)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline">
                <ShieldCheck className="w-4 h-4" aria-hidden /> Create ABHA, or find it by mobile, Aadhaar or ABHA address
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await apiJson(apiFetch, `/abdm/patients/${patientId}/deep-link`, { method: 'POST' });
                    setNotice('SMS sent. The patient can open it to add this hospital’s records to their ABHA app.');
                  })
                }
                className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:underline disabled:opacity-50"
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden /> No ABHA number to hand? SMS the patient a link instead
              </button>
              {error && step === 'idle' && (
                <p role="alert" className="text-xs text-rose-700">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
      ) : null}

      {!linked && status.enabled && wizard && (
        <AbhaWizard
          apiFetch={apiFetch}
          patientId={patientId}
          onClose={() => setWizard(false)}
          onLinked={async (r) => {
            setWizard(false);
            setNotice(`ABHA linked. ${r.careContextsQueued ? `${r.careContextsQueued} existing record${r.careContextsQueued === 1 ? '' : 's'} will be shared to the patient's ABHA.` : ''}`);
            await load();
            onLinked?.();
          }}
        />
      )}

      {!linked && status.enabled && step !== 'idle' && (
        <div className="rounded-lg border border-slate-200 p-3 space-y-3 bg-white">
          {step === 'number' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendOtp();
              }}
              className="space-y-3"
            >
              <label className="block text-xs font-medium text-slate-700">
                ABHA number
                <input
                  inputMode="numeric"
                  autoComplete="off"
                  value={abha}
                  onChange={(e) => setAbha(formatAbhaInput(e.target.value))}
                  placeholder="91-XXXX-XXXX-XXXX"
                  className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-mono text-sm"
                />
              </label>
              <fieldset>
                <legend className="text-xs font-medium text-slate-700">Send OTP to</legend>
                <div className="flex gap-4 mt-1 text-sm">
                  <label className="flex items-center gap-1.5">
                    <input type="radio" name="abha-method" checked={method === 'mobile'} onChange={() => setMethod('mobile')} /> Mobile linked to ABHA
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="radio" name="abha-method" checked={method === 'aadhaar'} onChange={() => setMethod('aadhaar')} /> Aadhaar mobile
                  </label>
                </div>
              </fieldset>
              <div className="flex gap-2">
                <button type="submit" disabled={busy || abha.replace(/\D/g, '').length !== 14} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Sending" /> : 'Send OTP'}
                </button>
                <button type="button" onClick={reset} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {step === 'otp' && v && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                verify();
              }}
              className="space-y-3"
            >
              <p className="text-xs text-slate-600">
                OTP sent for {v.maskedId} to the {v.method === 'aadhaar' ? 'mobile registered with Aadhaar' : 'mobile linked to the ABHA'}. Ask the patient to read it out.
              </p>
              <label className="block text-xs font-medium text-slate-700">
                OTP
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="mt-1 w-40 border border-slate-300 rounded-lg px-2 py-1.5 font-mono text-lg tracking-widest"
                />
              </label>
              <div className="flex gap-2">
                <button type="submit" disabled={busy || otp.length !== 6} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Verifying" /> : 'Verify'}
                </button>
                <button type="button" onClick={() => setStep('number')} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm">
                  Send a new OTP
                </button>
                <button type="button" onClick={reset} className="px-3 py-1.5 text-sm text-slate-600">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {step === 'review' && v?.profile && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">Compare the ABHA profile with this patient before linking</p>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="font-medium py-1"></th>
                    <th className="font-medium py-1">ABHA profile</th>
                    <th className="font-medium py-1">Match</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['name', 'Name', v.profile.name],
                    ['gender', 'Gender', { M: 'Male', F: 'Female', O: 'Other' }[v.profile.gender] ?? v.profile.gender],
                    ['yearOfBirth', v.profile.dateOfBirth ? 'Date of birth' : 'Year of birth', v.profile.dateOfBirth ?? v.profile.yearOfBirth ?? '—'],
                  ].map(([k, label, val]) => {
                    const bad = v.mismatches.includes(String(k));
                    return (
                      <tr key={String(k)} className="border-t border-slate-100">
                        <th scope="row" className="text-left font-medium text-slate-600 py-1.5 pr-2">{label}</th>
                        <td className="py-1.5 text-slate-900">{String(val)}</td>
                        <td className="py-1.5">
                          {bad ? (
                            <span className="inline-flex items-center gap-1 text-rose-700"><XCircle className="w-3.5 h-3.5" aria-hidden /> Differs</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> Matches</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-xs text-slate-500">
                Patient record: {patientName}. ABHA address: <span className="font-mono">{v.profile.abhaAddress ?? '—'}</span>
              </p>
              {v.mismatches.length > 0 && (
                <div className="rounded border border-amber-300 bg-amber-50 p-2 space-y-2 text-xs">
                  <p className="flex gap-1.5 text-amber-900">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />
                    {v.mismatches.map((m) => MISMATCH_LABEL[m] ?? m).join(', ')} {v.mismatches.length === 1 ? 'differs' : 'differ'}. Check a photo ID before linking; if this is a different person, cancel.
                  </p>
                  <label className="flex items-start gap-1.5">
                    <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-0.5" /> I have checked an ID document and this is the same person
                  </label>
                  {confirm && (
                    <label className="block">
                      How was identity checked?
                      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Aadhaar card seen; spelling differs" className="mt-1 w-full border border-slate-300 rounded px-2 py-1" />
                    </label>
                  )}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={link}
                  disabled={busy || (v.mismatches.length > 0 && (!confirm || !reason.trim()))}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Linking" /> : 'Link ABHA to this patient'}
                </button>
                <button type="button" onClick={reset} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm">
                  Cancel
                </button>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-rose-700">
              {error}
            </p>
          )}
        </div>
      )}

      {linked && status.careContexts.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-slate-600">Records shared to ABHA ({status.careContexts.length})</summary>
          <ul className="mt-2 space-y-1">
            {status.careContexts.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span className="text-slate-700">
                  {c.display} <span className="text-slate-400">· {HI_LABEL[c.hiType] ?? c.hiType}</span>
                </span>
                <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${CC_STYLE[c.status]}`} title={c.lastError ?? undefined}>
                  {c.status === 'LINKED' ? 'Linked' : c.status === 'PENDING' ? 'In progress' : 'Failed'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
