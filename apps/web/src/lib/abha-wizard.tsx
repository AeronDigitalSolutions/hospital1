'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Eye, Loader2, Search, ShieldCheck, UserPlus, X } from 'lucide-react';
import { apiJson, type ApiFetch } from './api';

/**
 * ABDM milestone 1 at the desk: create an ABHA with Aadhaar OTP, find one by mobile, or log in
 * with an Aadhaar number or ABHA address. With a patientId the verified ABHA is linked to that
 * patient; without one, `onUse` hands the profile to the registration form.
 */

export interface AbhaProfileView {
  abhaNumber: string;
  abhaAddress: string | null;
  name: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  gender: string;
  yearOfBirth: number | null;
  dateOfBirth: string | null;
  mobile: string | null;
  address: string | null;
  district: string | null;
  state: string | null;
  pincode: string | null;
  photo: string | null;
}
export interface AbhaPrefill {
  firstName: string;
  middleName: string;
  lastName: string;
  gender: string;
  dateOfBirth: string;
  isEstimatedDob: boolean;
  phone: string;
  address: { addressLine1: string; district: string; state: string; postalCode: string } | null;
}
export interface AbhaSessionView {
  id: string;
  flow: 'CREATE' | 'FIND_MOBILE' | 'LOGIN_AADHAAR' | 'LOGIN_ADDRESS';
  step: 'OTP_SENT' | 'SELECT_ACCOUNT' | 'MOBILE_OTP_SENT' | 'NEEDS_ADDRESS' | 'VERIFIED' | 'LINKED' | 'FAILED' | 'EXPIRED';
  patientId: string | null;
  maskedId: string;
  message: string | null;
  otp: { resendAvailableAt: string; resendsLeft: number; triesLeft: number; method: 'mobile' | 'aadhaar' } | null;
  accounts?: { index: number; abhaNumber: string; name: string; gender: string; kycVerified: boolean; authMethods: string[] }[];
  isNew: boolean | null;
  mobileVerified: boolean | null;
  profile: AbhaProfileView | null;
  cardAvailable: boolean;
  alreadyLinkedTo: { patientId: string; uhid: string; name: string } | null;
  prefill: AbhaPrefill | null;
}
interface Info {
  consentText: string;
  consentVersion: string;
  addressSuffix: string;
  resendAfterSeconds: number;
  maxResends: number;
}

type Mode = 'create' | 'find' | 'aadhaar' | 'address';
const MODES: [Mode, string, string][] = [
  ['create', 'Create new ABHA', 'With Aadhaar OTP'],
  ['find', 'Find ABHA', 'By mobile number'],
  ['aadhaar', 'Verify ABHA', 'By Aadhaar number'],
  ['address', 'Verify ABHA', 'By ABHA address'],
];
const GENDER: Record<string, string> = { M: 'Male', F: 'Female', O: 'Other', T: 'Transgender' };
const input = 'mt-1 block w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const primary = 'px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-1.5';
const secondary = 'px-3 py-1.5 rounded-lg border border-slate-300 text-sm inline-flex items-center gap-1.5 disabled:opacity-50';

/**
 * A form-like group that is not a <form>: the wizard sits inside the registration form, and
 * nested forms are invalid. Enter in a text field, or the button marked data-submit, submits.
 */
function Step({ onSubmit, className, children }: { onSubmit: () => void; className?: string; children: React.ReactNode }) {
  return (
    <div
      role="group"
      className={className}
      onKeyDown={(e) => {
        const t = e.target as HTMLElement;
        if (e.key === 'Enter' && t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox' && (t as HTMLInputElement).type !== 'radio') {
          e.preventDefault();
          const btn = e.currentTarget.querySelector<HTMLButtonElement>('button[data-submit]');
          if (btn && !btn.disabled) onSubmit();
        }
      }}
      onClick={(e) => {
        const btn = (e.target as HTMLElement).closest('button[data-submit]') as HTMLButtonElement | null;
        if (btn && !btn.disabled && e.currentTarget.contains(btn)) onSubmit();
      }}
    >
      {children}
    </div>
  );
}

function useCountdown(until: string | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000)) : 0;
}

export function AbhaWizard({
  apiFetch,
  patientId,
  defaultMode = 'find',
  defaultMobile = '',
  onLinked,
  onUse,
  onClose,
}: {
  apiFetch: ApiFetch;
  patientId?: string;
  defaultMode?: Mode;
  defaultMobile?: string;
  onLinked?: (r: { abhaNumber: string; abhaAddress: string | null; careContextsQueued: number }) => void;
  onUse?: (s: AbhaSessionView) => void;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [s, setS] = useState<AbhaSessionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Start forms
  const [aadhaar, setAadhaar] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [mobile, setMobile] = useState(defaultMobile.replace(/\D/g, '').slice(-10));
  const [address, setAddress] = useState('');
  const [method, setMethod] = useState<'mobile' | 'aadhaar'>('mobile');
  // Steps
  const [otp, setOtp] = useState('');
  const [commMobile, setCommMobile] = useState(defaultMobile.replace(/\D/g, '').slice(-10));
  const [pick, setPick] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  const [custom, setCustom] = useState('');
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [card, setCard] = useState<string | null>(null);
  const wait = useCountdown(s?.otp?.resendAvailableAt);

  useEffect(() => {
    apiJson<Info>(apiFetch, '/abdm/abha-sessions/info').then(setInfo, (e) => setError(e.message));
  }, [apiFetch]);
  useEffect(() => () => void (card && URL.revokeObjectURL(card)), [card]);
  useEffect(() => {
    if (s?.step === 'NEEDS_ADDRESS' && suggestions === null)
      apiJson<{ suggestions: string[] }>(apiFetch, `/abdm/abha-sessions/${s.id}/suggestions`).then(
        (r) => setSuggestions(r.suggestions),
        () => setSuggestions([])
      );
  }, [s, suggestions, apiFetch]);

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
  const call = (path: string, json?: unknown) => apiJson<AbhaSessionView>(apiFetch, `/abdm/abha-sessions${path}`, { method: 'POST', json: json ?? {} });
  const next = (v: AbhaSessionView) => {
    setS(v);
    setOtp('');
  };

  const start = () =>
    run(async () => {
      const pid = patientId || undefined;
      if (mode === 'create') next(await call('/create', { aadhaar, consentAgreed: agreed, consentVersion: info?.consentVersion, patientId: pid }));
      else if (mode === 'find') next(await call('/find', { mobile, patientId: pid }));
      else if (mode === 'aadhaar') next(await call('/login', { kind: 'aadhaar', value: aadhaar, patientId: pid }));
      else next(await call('/login', { kind: 'abha-address', value: address, method, patientId: pid }));
    });

  const restart = () => {
    if (s && s.step !== 'LINKED') apiJson(apiFetch, `/abdm/abha-sessions/${s.id}/end`, { method: 'POST' }).catch(() => undefined);
    setS(null);
    setOtp('');
    setPick(null);
    setSuggestions(null);
    setCustom('');
    setMismatch(null);
    setReason('');
    setCard(null);
    setError(null);
  };

  const openCard = (download: boolean) =>
    run(async () => {
      const res = await apiFetch(`/api/v1/abdm/abha-sessions/${s!.id}/card${download ? '?download=1' : ''}`);
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error?.message ?? 'The ABHA card could not be fetched');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (download) {
        const a = document.createElement('a');
        a.href = url;
        a.download = blob.type === 'application/pdf' ? 'abha-card.pdf' : 'abha-card.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      } else setCard(url);
    });

  const link = () =>
    run(async () => {
      try {
        const r = await apiJson<{ abhaNumber: string; abhaAddress: string | null; careContextsQueued: number }>(apiFetch, `/abdm/abha-sessions/${s!.id}/link`, {
          method: 'POST',
          json: { patientId, confirmMismatch: !!mismatch, reason: reason || undefined },
        });
        setS({ ...s!, step: 'LINKED' });
        onLinked?.(r);
      } catch (e: any) {
        if (/differ from the patient record/.test(e.message) && !mismatch) {
          setMismatch(e.message);
          return;
        }
        throw e;
      }
    });

  const p = s?.profile;
  const otpStep = s && (s.step === 'OTP_SENT' || s.step === 'MOBILE_OTP_SENT');

  return (
    <div className="rounded-lg border border-blue-200 bg-white p-4 space-y-4 text-sm" data-testid="abha-wizard">
      <div className="flex items-start justify-between gap-2">
        <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-blue-600" aria-hidden /> ABHA
        </h4>
        <button type="button" onClick={() => (restart(), onClose())} aria-label="Close" className="p-1 rounded hover:bg-slate-100">
          <X className="w-4 h-4" aria-hidden />
        </button>
      </div>

      {!s && (
        <>
          <div role="tablist" aria-label="How to get the ABHA" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {MODES.map(([m, title, sub]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => (setMode(m), setError(null))}
                className={`text-left rounded-lg border px-2.5 py-2 ${mode === m ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-slate-200 hover:border-slate-300'}`}
              >
                <span className="block text-xs font-semibold text-slate-900">{title}</span>
                <span className="block text-[11px] text-slate-500">{sub}</span>
              </button>
            ))}
          </div>

          <Step onSubmit={() => { start(); }} className="space-y-3">
            {mode === 'create' && (
              <>
                <div>
                  <p className="text-xs font-semibold text-slate-700 mb-1">Patient consent (read it to the patient)</p>
                  <div className="max-h-40 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-700" data-testid="abha-consent-text">
                    {info?.consentText ?? 'Loading…'}
                  </div>
                  <label className="mt-2 flex items-start gap-2 text-xs text-slate-800">
                    <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
                    <span>
                      <strong>I agree.</strong> The patient has heard this and agrees to share their Aadhaar number and details with NHA to create an ABHA.
                    </span>
                  </label>
                </div>
              </>
            )}
            {(mode === 'create' || mode === 'aadhaar') && (
              <label className="block text-xs font-medium text-slate-700">
                Aadhaar number
                <input
                  value={aadhaar}
                  onChange={(e) => setAadhaar(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="12 digits"
                  className={`${input} font-mono tracking-wider max-w-xs`}
                  aria-describedby="aadhaar-help"
                />
                <span id="aadhaar-help" className="block mt-1 text-[11px] text-slate-500">
                  The OTP goes to the mobile registered with Aadhaar. The number is not stored here.
                </span>
              </label>
            )}
            {mode === 'find' && (
              <label className="block text-xs font-medium text-slate-700">
                Mobile number
                <input value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" placeholder="10 digits" className={`${input} font-mono max-w-xs`} />
              </label>
            )}
            {mode === 'address' && (
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-slate-700">
                  ABHA address
                  <input value={address} onChange={(e) => setAddress(e.target.value.trim())} autoComplete="off" placeholder={`name.1990${info?.addressSuffix ?? '@sbx'}`} className={`${input} font-mono`} />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  OTP by
                  <select value={method} onChange={(e) => setMethod(e.target.value as 'mobile' | 'aadhaar')} className={input}>
                    <option value="mobile">Mobile linked to ABHA</option>
                    <option value="aadhaar">Aadhaar-registered mobile</option>
                  </select>
                </label>
              </div>
            )}
            <button
              type="button" data-submit
              disabled={busy || (mode === 'create' && (!agreed || aadhaar.length !== 12)) || (mode === 'aadhaar' && aadhaar.length !== 12) || (mode === 'find' && mobile.length !== 10) || (mode === 'address' && address.length < 3)}
              className={primary}
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Working" /> : mode === 'find' ? <Search className="w-4 h-4" aria-hidden /> : null}
              {mode === 'find' ? 'Search' : 'Send OTP'}
            </button>
          </Step>
        </>
      )}

      {s?.message && s.step !== 'VERIFIED' && s.step !== 'LINKED' && (
        <p role="status" className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-2">
          {s.message}
        </p>
      )}

      {s?.step === 'SELECT_ACCOUNT' && (
        <Step onSubmit={() => { run(async () => next(await call(`/${s.id}/select`, { index: pick, method }))); }} className="space-y-3">
          {s.accounts?.length ? (
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-slate-700 mb-1">ABHA accounts on {s.maskedId} — ask the patient which is theirs</legend>
              {s.accounts.map((a) => (
                <label key={a.index} className={`flex items-center gap-2 rounded border px-2.5 py-2 cursor-pointer ${pick === a.index ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                  <input type="radio" name="abha-acct" checked={pick === a.index} onChange={() => setPick(a.index)} />
                  <span className="font-semibold text-slate-900">{a.name}</span>
                  <span className="text-xs text-slate-500">{GENDER[a.gender] ?? a.gender}</span>
                  <span className="ml-auto font-mono text-xs text-slate-700">{a.abhaNumber}</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-xs text-slate-600">No ABHA is registered with this mobile. Create one with Aadhaar instead.</p>
          )}
          <div className="flex flex-wrap gap-2 items-end">
            {!!s.accounts?.length && (
              <>
                <label className="text-xs font-medium text-slate-700">
                  OTP by
                  <select value={method} onChange={(e) => setMethod(e.target.value as 'mobile' | 'aadhaar')} className={input}>
                    <option value="mobile">Mobile OTP</option>
                    <option value="aadhaar">Aadhaar OTP</option>
                  </select>
                </label>
                <button type="button" data-submit disabled={busy || pick === null} className={primary}>
                  Send OTP
                </button>
              </>
            )}
            <button type="button" onClick={restart} className={secondary}>
              Start again
            </button>
          </div>
        </Step>
      )}

      {otpStep && (
        <Step onSubmit={() => { run(async () => next(await call(`/${s!.id}/verify`, { otp, mobile: s!.flow === 'CREATE' && s!.step === 'OTP_SENT' ? commMobile : undefined }))); }} className="space-y-3">
          <p className="text-xs text-slate-600">
            {s!.step === 'MOBILE_OTP_SENT' ? (
              <>The mobile given differs from the one on Aadhaar. Enter the OTP sent to ******{commMobile.slice(-4)} to verify it.</>
            ) : (
              <>
                Enter the OTP sent for <span className="font-mono">{s!.maskedId}</span>.
              </>
            )}
          </p>
          <div className="flex flex-wrap gap-3">
            <label className="text-xs font-medium text-slate-700">
              OTP
              <input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" className={`${input} font-mono tracking-[0.3em] w-32`} />
            </label>
            {s!.flow === 'CREATE' && s!.step === 'OTP_SENT' && (
              <label className="text-xs font-medium text-slate-700">
                Mobile for ABHA communication
                <input value={commMobile} onChange={(e) => setCommMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" className={`${input} font-mono w-40`} />
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" data-submit disabled={busy || otp.length !== 6 || (s!.flow === 'CREATE' && s!.step === 'OTP_SENT' && commMobile.length !== 10)} className={primary}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Working" /> : null} Verify
            </button>
            <button type="button" disabled={busy || wait > 0 || s!.otp!.resendsLeft <= 0} onClick={() => run(async () => next(await call(`/${s!.id}/resend`)))} className={secondary}>
              {s!.otp!.resendsLeft <= 0 ? 'No resends left' : wait > 0 ? `Resend OTP in ${wait}s` : `Resend OTP (${s!.otp!.resendsLeft} left)`}
            </button>
            <button type="button" onClick={restart} className="text-xs text-slate-600 hover:underline">
              Start again
            </button>
          </div>
        </Step>
      )}

      {s?.step === 'NEEDS_ADDRESS' && (
        <Step onSubmit={() => { run(async () => next(await call(`/${s.id}/address`, { abhaAddress: custom }))); }} className="space-y-3">
          <p className="text-xs text-slate-700">
            ABHA number <span className="font-mono font-semibold">{p?.abhaNumber}</span> {s.isNew ? 'created' : 'found'}. Now choose an ABHA address (like an email ID for health records).
          </p>
          {suggestions === null ? (
            <p className="text-xs text-slate-500">Loading suggestions…</p>
          ) : suggestions.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" aria-label="Suggested ABHA addresses">
              {suggestions.map((x) => (
                <button key={x} type="button" onClick={() => setCustom(x)} className={`px-2 py-1 rounded-full border text-xs font-mono ${custom === x ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 text-slate-700'}`}>
                  {x}
                </button>
              ))}
            </div>
          ) : null}
          <label className="block text-xs font-medium text-slate-700">
            ABHA address
            <span className="mt-1 flex items-center max-w-sm">
              <input value={custom} onChange={(e) => setCustom(e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 18))} className={`${input} mt-0 font-mono rounded-r-none`} aria-describedby="addr-help" />
              <span className="px-2 py-1.5 border border-l-0 border-slate-300 rounded-r-lg bg-slate-50 font-mono text-xs">{info?.addressSuffix ?? '@sbx'}</span>
            </span>
            <span id="addr-help" className="block mt-1 text-[11px] text-slate-500">
              8–18 letters or digits; one dot and one underscore allowed, not at the start or end.
            </span>
          </label>
          <button type="button" data-submit disabled={busy || custom.length < 8} className={primary}>
            Create ABHA address
          </button>
        </Step>
      )}

      {p && (s?.step === 'VERIFIED' || s?.step === 'LINKED') && (
        <div className="space-y-3" data-testid="abha-profile">
          {s.flow === 'CREATE' && (
            <p role="status" className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2 flex gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden /> {s.isNew ? 'ABHA created.' : 'This Aadhaar already has an ABHA; it is shown below.'}
            </p>
          )}
          <div className="flex gap-3 rounded-lg border border-slate-200 p-3">
            {p.photo ? <img src={`data:image/jpeg;base64,${p.photo}`} alt="" className="w-16 h-20 rounded object-cover border border-slate-200" /> : null}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs flex-1 min-w-0">
              <dt className="text-slate-500">Name</dt>
              <dd className="font-semibold text-slate-900">{p.name}</dd>
              <dt className="text-slate-500">ABHA number</dt>
              <dd className="font-mono text-slate-900">{p.abhaNumber}</dd>
              <dt className="text-slate-500">ABHA address</dt>
              <dd className="font-mono text-slate-900 break-all">{p.abhaAddress ?? '—'}</dd>
              <dt className="text-slate-500">Gender</dt>
              <dd>{GENDER[p.gender] ?? p.gender}</dd>
              <dt className="text-slate-500">Date of birth</dt>
              <dd>{p.dateOfBirth ?? p.yearOfBirth ?? '—'}</dd>
              <dt className="text-slate-500">Mobile</dt>
              <dd className="font-mono">{p.mobile ?? '—'}</dd>
              {(p.address || p.state) && (
                <>
                  <dt className="text-slate-500">Address</dt>
                  <dd>{[p.address, p.district, p.state, p.pincode].filter(Boolean).join(', ')}</dd>
                </>
              )}
            </dl>
          </div>

          {s.cardAvailable && (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => openCard(false)} className={secondary}>
                <Eye className="w-4 h-4" aria-hidden /> View ABHA card
              </button>
              <button type="button" disabled={busy} onClick={() => openCard(true)} className={secondary}>
                <Download className="w-4 h-4" aria-hidden /> Download ABHA card
              </button>
            </div>
          )}
          {card && <img src={card} alt="ABHA card" className="max-w-md w-full rounded border border-slate-200" />}

          {s.alreadyLinkedTo && s.step !== 'LINKED' && (
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2 flex gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />
              <span>
                This ABHA is already linked to{' '}
                <a className="font-semibold underline" href={`/patients/${s.alreadyLinkedTo.patientId}`}>
                  {s.alreadyLinkedTo.name} ({s.alreadyLinkedTo.uhid})
                </a>
                . Use that record instead of registering again.
              </span>
            </p>
          )}

          {s.step === 'LINKED' ? (
            <p className="text-xs text-emerald-800 flex gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> Linked to the patient record.
            </p>
          ) : patientId ? (
            <div className="space-y-2">
              {mismatch && (
                <div className="space-y-2 rounded border border-amber-200 bg-amber-50 p-2">
                  <p className="text-xs text-amber-900">{mismatch}</p>
                  <label className="block text-xs font-medium text-slate-700">
                    How was the identity checked?
                    <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Aadhaar card seen" className={input} />
                  </label>
                </div>
              )}
              <button type="button" disabled={busy || (!!mismatch && !reason.trim()) || (!!s.alreadyLinkedTo && s.alreadyLinkedTo.patientId !== patientId)} onClick={link} className={primary}>
                {mismatch ? 'Confirm and link' : 'Link to this patient'}
              </button>
            </div>
          ) : onUse && !s.alreadyLinkedTo ? (
            <button type="button" onClick={() => onUse(s)} className={primary}>
              <UserPlus className="w-4 h-4" aria-hidden /> Fill registration from ABHA
            </button>
          ) : null}
        </div>
      )}

      {s && (s.step === 'FAILED' || s.step === 'EXPIRED') && (
        <div className="space-y-2">
          <p className="text-xs text-rose-700">This attempt has ended. Start again.</p>
          <button type="button" onClick={restart} className={secondary}>
            Start again
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
