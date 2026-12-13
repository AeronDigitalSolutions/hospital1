import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type ApiInit } from './api';
import { clearCache } from './cache';
import { useCached } from './useCached';
import { secureStorage } from './storage';

/**
 * ABHA (ABDM PHR) sessions in the app. Several ABHA addresses can be signed in on one phone
 * (a family's profiles); one is active at a time. Refresh tokens live in the keychain /
 * keystore; access tokens only in memory. The server never stores them.
 */
const LIST_KEY = 'chikitsaalye.abha.profiles';
const ACTIVE_KEY = 'chikitsaalye.abha.active';
const AA_KEY = 'chikitsaalye.abha.autoApprovals';
const rtKey = (address: string) => `chikitsaalye.abha.rt.${address.replace(/[^A-Za-z0-9._-]/g, '_')}`;

export interface AbhaSession {
  token: string;
  expiresIn: number;
  refreshToken: string;
  abhaAddress: string | null;
}
export interface SavedProfile {
  abhaAddress: string;
  name: string;
}

const tokens = new Map<string, { token: string; at: number; expiresIn: number }>();
let activeAddress: string | null = null;
let onActiveLost: (() => void) | null = null;

async function readList(): Promise<SavedProfile[]> {
  try {
    const raw = await secureStorage.get(LIST_KEY);
    const list = raw ? (JSON.parse(raw) as SavedProfile[]) : [];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.abhaAddress === 'string') : [];
  } catch {
    return [];
  }
}
async function writeList(list: SavedProfile[]) {
  await secureStorage.set(LIST_KEY, JSON.stringify(list.slice(0, 8)));
}

async function refresh(address: string): Promise<string | null> {
  const rt = await secureStorage.get(rtKey(address));
  if (!rt) return null;
  try {
    const t = await api<{ token: string; expiresIn: number; refreshToken: string }>('/me/abha/session/refresh', { method: 'POST', json: { refreshToken: rt } });
    tokens.set(address, { token: t.token, at: Date.now(), expiresIn: t.expiresIn });
    if (t.refreshToken && t.refreshToken !== rt) await secureStorage.set(rtKey(address), t.refreshToken);
    return t.token;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.code === 'ABHA_SIGN_IN')) await secureStorage.remove(rtKey(address));
    return null;
  }
}

async function currentToken(): Promise<string | null> {
  if (!activeAddress) return null;
  const t = tokens.get(activeAddress);
  if (t && Date.now() - t.at < (t.expiresIn - 60) * 1000) return t.token;
  return refresh(activeAddress);
}

/**
 * Calls /me/abha/<path> as the active ABHA address. When ABDM says the session ended, it
 * refreshes once and retries; if that fails the person is asked to sign in again.
 */
export async function abhaApi<T>(path: string, init: ApiInit = {}): Promise<T> {
  const call = async (token: string | null) =>
    api<T>(`/me/abha${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), ...(token ? { 'X-ABHA-Token': token } : {}) } });
  const token = await currentToken();
  try {
    return await call(token);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'ABHA_SIGN_IN' && activeAddress) {
      tokens.delete(activeAddress);
      const again = await refresh(activeAddress);
      if (again) return call(again);
      onActiveLost?.();
    }
    throw e;
  }
}

/** Calls that need no ABHA session (sign-in, registration, lookups). */
export const abhaPublic = <T,>(path: string, init: ApiInit = {}) => api<T>(`/me/abha${path}`, init);

const abhaCacheScope = (address: string) => `abha:${address}`;

/**
 * Offline-first read of an ABHA call for the active profile (profile, card, linked
 * hospitals, fetched records). Saved copies are per ABHA address and deleted at sign-out.
 */
export function useAbhaCached<T>(path: string | null) {
  const { active } = useAbha();
  return useCached<T>(active && path ? path : null, {
    keyPrefix: active ? abhaCacheScope(active.abhaAddress) : 'abha',
    fetcher: (p, key) => abhaApi<T>(p, { cacheKey: key }),
  });
}

/** Auto-approval ids we created, per subscription (ABDM has no list call for them). */
export async function rememberAutoApproval(subscriptionId: string, autoApprovalId: string) {
  const all = await autoApprovals();
  all[subscriptionId] = autoApprovalId;
  await secureStorage.set(AA_KEY, JSON.stringify(all));
}
export async function autoApprovals(): Promise<Record<string, string>> {
  try {
    return JSON.parse((await secureStorage.get(AA_KEY)) || '{}');
  } catch {
    return {};
  }
}

interface AbhaState {
  ready: boolean;
  profiles: SavedProfile[];
  active: SavedProfile | null;
  /** Keep a new session and make it the active profile. */
  signIn: (s: AbhaSession, name?: string) => Promise<void>;
  switchTo: (address: string) => Promise<boolean>;
  signOut: (address?: string) => Promise<void>;
}
const Ctx = createContext<AbhaState | null>(null);

export function AbhaProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [profiles, setProfiles] = useState<SavedProfile[]>([]);
  const [active, setActive] = useState<SavedProfile | null>(null);

  useEffect(() => {
    onActiveLost = () => {
      setActive(null);
      activeAddress = null;
      secureStorage.remove(ACTIVE_KEY).catch(() => undefined);
    };
    (async () => {
      const list = await readList();
      setProfiles(list);
      const a = await secureStorage.get(ACTIVE_KEY);
      const p = list.find((x) => x.abhaAddress === a) ?? null;
      if (p && (await secureStorage.get(rtKey(p.abhaAddress)))) {
        activeAddress = p.abhaAddress;
        setActive(p);
      }
      setReady(true);
    })();
    return () => {
      onActiveLost = null;
    };
  }, []);

  const signIn = useCallback(async (s: AbhaSession, name?: string) => {
    const address = s.abhaAddress ?? '';
    if (!address) throw new Error('No ABHA address in the session');
    tokens.set(address, { token: s.token, at: Date.now(), expiresIn: s.expiresIn });
    await secureStorage.set(rtKey(address), s.refreshToken);
    const list = (await readList()).filter((p) => p.abhaAddress !== address);
    const entry = { abhaAddress: address, name: name ?? address };
    list.unshift(entry);
    await writeList(list);
    await secureStorage.set(ACTIVE_KEY, address);
    activeAddress = address;
    setProfiles(list);
    setActive(entry);
  }, []);

  const switchTo = useCallback(async (address: string) => {
    const list = await readList();
    const p = list.find((x) => x.abhaAddress === address);
    if (!p || !(await secureStorage.get(rtKey(address)))) return false;
    activeAddress = address;
    if (!(await currentToken())) {
      activeAddress = null;
      return false;
    }
    await secureStorage.set(ACTIVE_KEY, address);
    setActive(p);
    return true;
  }, []);

  const signOut = useCallback(async (address?: string) => {
    const target = address ?? activeAddress;
    if (!target) return;
    const t = tokens.get(target)?.token;
    if (t) await api('/me/abha/session/logout', { method: 'POST', headers: { 'X-ABHA-Token': t } }).catch(() => undefined);
    tokens.delete(target);
    await secureStorage.remove(rtKey(target));
    await clearCache(abhaCacheScope(target));
    const list = (await readList()).filter((p) => p.abhaAddress !== target);
    await writeList(list);
    setProfiles(list);
    if (activeAddress === target) {
      activeAddress = null;
      await secureStorage.remove(ACTIVE_KEY);
      setActive(null);
    }
  }, []);

  const value = useMemo(() => ({ ready, profiles, active, signIn, switchTo, signOut }), [ready, profiles, active, signIn, switchTo, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAbha() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAbha must be used inside AbhaProvider');
  return c;
}

// ---------------------------------------------------------------------------
// Shared types and rules (the server checks them again)
// ---------------------------------------------------------------------------

export const HI_TYPE_LABELS: Record<string, string> = {
  OPConsultation: 'OP consultation',
  Prescription: 'Prescription',
  DiagnosticReport: 'Diagnostic report',
  DischargeSummary: 'Discharge summary',
  ImmunizationRecord: 'Immunisation',
  HealthDocumentRecord: 'Health document',
  WellnessRecord: 'Wellness record',
  Invoice: 'Invoice',
};
export const HI_TYPES = Object.keys(HI_TYPE_LABELS);

export interface PhrProfile {
  abhaAddress: string;
  fullName: string;
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string | null;
  yearOfBirth: string | null;
  gender: string;
  email: string | null;
  mobile: string | null;
  abhaNumber: string | null;
  address: string | null;
  stateName: string | null;
  stateCode: string | null;
  districtName: string | null;
  districtCode: string | null;
  pinCode: string | null;
  kycVerified: boolean;
  authMethods: string[];
}
export interface GatewayRequest {
  id: string;
  kind: string;
  status: 'PENDING' | 'DONE' | 'FAILED';
  hipId: string | null;
  result: any;
  error: string | null;
}

/** Polls an asynchronous gateway request (discover, link, share) until it is answered. */
export async function waitForAnswer(id: string, maxMs = 65_000): Promise<GatewayRequest> {
  const end = Date.now() + maxMs;
  // Hospitals usually answer in a few seconds; checking every 2-8 s keeps this cheap on 2G
  // (each check is a few hundred bytes) without making the person wait much longer.
  let delay = 2000;
  for (;;) {
    await new Promise((res) => setTimeout(res, delay));
    const r = await abhaApi<GatewayRequest>(`/requests/${id}`, { retries: 1 });
    if (r.status !== 'PENDING' || Date.now() > end) return r;
    delay = Math.min(delay * 1.5, 8000);
  }
}

export function addressProblem(part: string): string | null {
  const p = part.trim().toLowerCase();
  if (p.length < 8 || p.length > 18) return 'Use 8 to 18 characters';
  if (/^[0-9]/.test(p)) return 'Cannot start with a number';
  if (!/^[a-z][a-z0-9._]*[a-z0-9]$/.test(p)) return 'Letters and numbers only, with a dot or underscore in the middle';
  if ((p.match(/\./g) ?? []).length > 1 || (p.match(/_/g) ?? []).length > 1 || /[._]{2}/.test(p)) return 'At most one dot and one underscore';
  return null;
}

const ROWS = ['abcdefghijklmnopqrstuvwxyz', '0123456789', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
export function passwordChecks(pw: string) {
  const low = pw.toLowerCase();
  let seq = false;
  for (let i = 0; i + 3 <= low.length; i++) {
    const t = low.slice(i, i + 3);
    if (ROWS.some((r) => r.includes(t) || [...r].reverse().join('').includes(t))) seq = true;
  }
  return [
    { ok: pw.length >= 8, label: 'At least 8 characters' },
    { ok: /[A-Z]/.test(pw), label: 'An uppercase letter' },
    { ok: /[a-z]/.test(pw), label: 'A lowercase letter' },
    { ok: /[0-9]/.test(pw), label: 'A number' },
    { ok: /[^A-Za-z0-9]/.test(pw), label: 'A special character (@ # $ ! …)' },
    { ok: pw.length > 0 && !/\s/.test(pw), label: 'No spaces' },
    { ok: pw.length > 0 && !/(.)\1\1/.test(pw) && !seq, label: 'No repeats (aaa) or sequences (abc, 123, qwe)' },
  ];
}

export const formatIsoDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const errorText = (e: unknown, fallback = 'Something went wrong. Please try again.') => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : fallback);
