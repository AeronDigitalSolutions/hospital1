import { secureStorage } from './storage';
import { API_URL } from './config';

/**
 * API client for the patient app.
 * - Access token in memory only; refresh token in the device keychain/keystore (SecureStore).
 * - On 401 it refreshes once (refresh tokens rotate) and retries; if that fails the user is signed out.
 */
const REFRESH_KEY = 'chikitsaalye.refreshToken';

let accessToken: string | null = null;
let onSignedOut: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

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
}

export async function hasStoredSession() {
  return Boolean(await secureStorage.get(REFRESH_KEY));
}

export async function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const stored = await secureStorage.get(REFRESH_KEY);
    if (!stored) return false;
    try {
      const res = await fetch(`${API_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: stored }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        // A definite rejection (not a network error) means the session is gone.
        if (res.status === 401) await clearSession();
        return false;
      }
      await saveSession(json.data);
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function send(path: string, init: RequestInit & { json?: unknown }) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return fetch(`${API_URL}/api/v1${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string>) },
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  let res: Response;
  const wasSignedIn = Boolean(accessToken);
  try {
    res = await send(path, init);
  } catch {
    throw new ApiError('No internet connection. Please check your network and try again.', 0);
  }
  // Only signed-in calls are retried with a refreshed token (sign-in endpoints also answer 401).
  if (res.status === 401 && wasSignedIn && (await refreshSession())) {
    try {
      res = await send(path, init);
    } catch {
      throw new ApiError('No internet connection. Please check your network and try again.', 0);
    }
  }
  const json = await res.json().catch(() => null);
  if (res.status === 401 && wasSignedIn) {
    await clearSession();
    onSignedOut?.();
  }
  if (!res.ok || !json?.success) {
    const details = json?.error?.details?.map((d: { message: string }) => d.message).join('\n');
    throw new ApiError(details || json?.error?.message || 'Something went wrong. Please try again.', res.status, json?.error?.code);
  }
  return json.data as T;
}

export const newIdempotencyKey = () =>
  `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
