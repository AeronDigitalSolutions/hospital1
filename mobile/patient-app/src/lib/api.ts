import { secureStorage } from './storage';
import { API_URL } from './config';
import { clearCache, dropCache, readCache, writeCache } from './cache';
import { chooseHospital, currentHospitalId } from './hospital';

/**
 * API client for the patient app.
 * - Access token in memory only; refresh token in the device keychain/keystore (SecureStore).
 * - On 401 it refreshes once (refresh tokens rotate) and retries; if that fails the user is signed out.
 */
const REFRESH_KEY = 'chikitsaalye.refreshToken';

let accessToken: string | null = null;
let onSignedOut: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;
/** The last refresh failed for lack of network (not because the session was rejected). */
let refreshOffline = false;

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export function setSignedOutHandler(fn: () => void) {
  onSignedOut = fn;
}

export async function saveSession(tokens: { accessToken: string; refreshToken: string }) {
  accessToken = tokens.accessToken;
  await secureStorage.set(REFRESH_KEY, tokens.refreshToken);
}

export async function clearSession() {
  accessToken = null;
  await secureStorage.remove(REFRESH_KEY);
  // Saved copies of health data and queued actions belong to the person who signed out.
  await clearCache();
  await chooseHospital(null);
}

/** Last refresh failed only because there was no network. */
export const lastRefreshWasOffline = () => refreshOffline;

export async function hasStoredSession() {
  return Boolean(await secureStorage.get(REFRESH_KEY));
}

export async function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const stored = await secureStorage.get(REFRESH_KEY);
    refreshOffline = false;
    if (!stored) return false;
    try {
      const res = await fetch(`${API_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: stored }),
        signal: AbortSignal.timeout?.(30_000),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        // A definite rejection (not a network error) means the session is gone.
        if (res.status === 401) await clearSession();
        else if (res.status >= 500 || res.status === 0) refreshOffline = true;
        return false;
      }
      await saveSession(json.data);
      return true;
    } catch {
      // No signal: keep the session (and the saved records) and try again later.
      refreshOffline = true;
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export type ApiInit = RequestInit & {
  json?: unknown;
  /** Give up waiting after this long (2G can be slow, so the defaults are generous). */
  timeoutMs?: number;
  /** Extra attempts after a dropped connection, a timeout or a 502/503/504. */
  retries?: number;
  /** Save the answer under this key and re-check it with its ETag (see lib/cache). */
  cacheKey?: string;
};

const NO_NETWORK = 'No internet connection. Please check your network and try again.';
const TOO_SLOW = 'The network is very slow right now. Please try again.';
const RETRY_STATUSES = new Set([502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** True when the failure was the network (no answer from the server), not a refusal. */
export const isOffline = (e: unknown) => e instanceof ApiError && e.status === 0;

async function send(path: string, init: ApiInit, etag: string | null) {
  const { json, timeoutMs, retries: _r, cacheKey: _c, ...rest } = init;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (etag) headers['If-None-Match'] = etag;
  // Which of the person's hospitals this request is for (see lib/hospital).
  const hospital = currentHospitalId();
  if (hospital) headers['X-Hospital-Id'] = hospital;
  const controller = new AbortController();
  const method = (rest.method ?? 'GET').toUpperCase();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? (method === 'GET' ? 25_000 : 40_000));
  try {
    return await fetch(`${API_URL}/api/v1${path}`, {
      ...rest,
      signal: controller.signal,
      headers: { ...headers, ...(rest.headers as Record<string, string>) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch (e) {
    throw new ApiError(controller.signal.aborted ? TOO_SLOW : NO_NETWORK, 0, controller.signal.aborted ? 'TIMEOUT' : 'OFFLINE');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends with retries. Reads are retried by default; writes only when they carry an
 * idempotency key, so a retried booking or payment can never happen twice.
 */
async function sendWithRetry(path: string, init: ApiInit, etag: string | null) {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = (init.headers ?? {}) as Record<string, string>;
  const safe = method === 'GET' || Boolean(headers['X-Idempotency-Key']);
  const retries = init.retries ?? (safe ? 2 : 0);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await send(path, init, etag);
      if (RETRY_STATUSES.has(res.status) && attempt < retries) {
        await sleep(1500 * 2 ** attempt);
        continue;
      }
      return res;
    } catch (e) {
      if (attempt >= retries) throw e;
      await sleep(1500 * 2 ** attempt);
    }
  }
}

let afterSuccess: (() => void) | null = null;
/** Called after any answered request (the outbox uses it to send queued actions). */
export function setAfterSuccess(fn: (() => void) | null) {
  afterSuccess = fn;
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  // Opened with no signal: the session was kept but has no access token yet. Get one first.
  if (!accessToken && path.startsWith('/me') && (await hasStoredSession())) {
    if (!(await refreshSession()) && refreshOffline) throw new ApiError(NO_NETWORK, 0, 'OFFLINE');
  }
  const wasSignedIn = Boolean(accessToken);
  const cached = init.cacheKey ? await readCache<T>(init.cacheKey) : null;
  let res = await sendWithRetry(path, init, cached?.etag ?? null);
  // Only signed-in calls are retried with a refreshed token (sign-in endpoints also answer 401).
  if (res.status === 401 && wasSignedIn) {
    if (await refreshSession()) res = await sendWithRetry(path, init, cached?.etag ?? null);
    else if (refreshOffline) throw new ApiError(NO_NETWORK, 0, 'OFFLINE');
  }
  if (res.status === 304 && cached && init.cacheKey) {
    await writeCache(init.cacheKey, cached.data, cached.etag);
    afterSuccess?.();
    return cached.data;
  }
  const json = await res.json().catch(() => null);
  if (res.status === 401 && wasSignedIn) {
    await clearSession();
    onSignedOut?.();
  }
  // Gone or no longer allowed (e.g. a consent expired or was revoked): the saved copy goes too.
  if (init.cacheKey && [403, 404, 410].includes(res.status)) await dropCache(init.cacheKey);
  if (!res.ok || !json?.success) {
    const details = json?.error?.details?.map((d: { message: string }) => d.message).join('\n');
    throw new ApiError(details || json?.error?.message || 'Something went wrong. Please try again.', res.status, json?.error?.code);
  }
  if (init.cacheKey) await writeCache(init.cacheKey, json.data, res.headers.get('ETag'));
  afterSuccess?.();
  return json.data as T;
}

export const newIdempotencyKey = () =>
  `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
