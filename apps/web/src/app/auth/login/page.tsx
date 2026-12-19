'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth, DEMO_ACCOUNT_PRESETS, type AuthUser, type HospitalSummary } from '../../../context/AuthContext';
import { Hospital, Lock, User, AlertCircle, ArrowRight, ShieldCheck, Building2, Check } from 'lucide-react';

function LoginForm() {
  const router = useRouter();
  const { login, loginDemo, user, switchHospital } = useAuth();
  // Staff who work at more than one hospital pick today's before entering.
  const [choice, setChoice] = useState<{ user: AuthUser; hospitals: HospitalSummary[]; selected: string } | null>(null);
  const signingIn = useRef(false);
  const searchParams = useSearchParams();
  const next = searchParams?.get('next');
  // Only allow same-site relative redirects after login (prevents open redirects).
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : null;

  useEffect(() => {
    if (user && !signingIn.current) router.replace(safeNext || '/patients');
  }, [user, safeNext, router]);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    signingIn.current = true;
    try {
      const { user: signedIn, hospitals } = await login(identifier, password);
      setPassword('');
      if (hospitals.length > 1) {
        const selected = hospitals.find((h) => h.isDefault)?.id ?? hospitals[0].id;
        setChoice({ user: signedIn, hospitals, selected });
        return;
      }
      goHome(signedIn);
    } catch (err: any) {
      signingIn.current = false;
      setError(err.message || 'Authentication failed. Please verify credentials.');
    } finally {
      setLoading(false);
    }
  };

  const goHome = (signedIn: AuthUser) => {
    const home =
      signedIn.roles.length === 1 && signedIn.roles[0] === 'PATIENT' && signedIn.patientId
        ? `/patients/${encodeURIComponent(signedIn.patientId)}`
        : '/patients';
    router.replace(safeNext || home);
  };

  const enterHospital = async () => {
    if (!choice) return;
    setError(null);
    setLoading(true);
    try {
      const current = choice.hospitals.find((h) => h.isDefault)?.id ?? choice.hospitals[0].id;
      if (choice.selected !== current) await switchHospital(choice.selected);
      goHome(choice.user);
    } catch (err: any) {
      setError(err.message || 'Could not open that hospital.');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center items-center p-4">
      <div className="max-w-md w-full space-y-6">
        {/* Hospital Branding */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 bg-blue-600 rounded-xl mx-auto flex items-center justify-center text-white shadow-lg ring-2 ring-blue-400">
            <Hospital className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Chikitsaalye</h1>
          <p className="text-xs text-blue-400 font-mono">
            Uttar Pradesh University of Medical Sciences (UPUMS)
          </p>
        </div>

        {/* Login Card */}
        <div className="bg-white rounded-2xl shadow-xl border border-slate-200 p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Hospital Portal Sign In</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter official hospital ID or patient credentials to continue.
            </p>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center space-x-2 text-rose-700 text-xs">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {choice ? (
            <div className="space-y-3 text-xs">
              <p className="font-semibold text-slate-700">You work at more than one hospital. Which one are you working at now?</p>
              <div role="radiogroup" aria-label="Hospital" className="space-y-2">
                {choice.hospitals.map((h) => {
                  const on = h.id === choice.selected;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setChoice({ ...choice, selected: h.id })}
                      className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                        on ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {h.logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={h.logoUrl} alt="" className="w-8 h-8 rounded object-contain" />
                      ) : (
                        <Building2 className="w-8 h-8 p-1.5 rounded bg-slate-100 text-slate-500" />
                      )}
                      <span className="flex-1">
                        <span className="block font-semibold text-slate-900">{h.name}</span>
                        <span className="block text-[11px] text-slate-500 font-mono">
                          {h.code}
                          {h.city ? ` · ${h.city}` : ''}
                          {h.isDefault ? ' · usual' : ''}
                        </span>
                      </span>
                      {on && <Check className="w-4 h-4 text-blue-600" />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={enterHospital}
                disabled={loading}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md transition-colors flex items-center justify-center space-x-1.5"
              >
                <span>{loading ? 'Opening…' : 'Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <p className="text-[11px] text-slate-500">You can switch hospital later from the top bar.</p>
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Username or Official Email</label>
              <div className="relative">
                <User className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="e.g. dr.sharma or reception@chikitsaalye.org"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md transition-colors flex items-center justify-center space-x-1.5"
            >
              <span>{loading ? 'Authenticating...' : 'Sign In to Clinical Workstation'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
          )}

          {/* 1-Click Presentation / Demo Login Grid */}
          {!choice && (
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                  <span>Quick Role Access (1-Click)</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400">Presentation Mode</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {DEMO_ACCOUNT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      signingIn.current = true;
                      const signedIn = loginDemo(preset.username);
                      goHome(signedIn);
                    }}
                    className="p-2 text-left bg-slate-50 hover:bg-blue-50 hover:border-blue-300 border border-slate-200 rounded-xl transition-all group"
                  >
                    <span className="block text-[11px] font-bold text-slate-800 group-hover:text-blue-700 truncate">
                      {preset.label}
                    </span>
                    <span className="block text-[10px] text-slate-400 font-mono truncate">
                      {preset.username}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

        </div>

        {/* Footer info */}
        <p className="text-center text-[11px] text-slate-500">
          Authorised hospital staff and registered patients only. All access is audited.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  // useSearchParams requires a Suspense boundary in the Next.js app router.
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
