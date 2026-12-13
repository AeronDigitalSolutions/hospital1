'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { UserStatus, HospitalSummary } from '@chikitsaalye/types';
import { hasPermission as checkPermission, hasAnyRole } from '@chikitsaalye/auth/permissions';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  status: UserStatus;
  department?: string | null;
  patientId?: string | null;
  organizationId?: string;
  /** The hospital this session works in. */
  hospitalId?: string;
}

export type { HospitalSummary };

export interface AuthContextType {
  user: AuthUser | null;
  /** True until the stored session has been checked with the server. */
  isLoading: boolean;
  isAuthenticated: boolean;
  /** Throws an Error with the server's message when sign-in fails. */
  login: (usernameOrEmail: string, password: string, hospitalId?: string) => Promise<{ user: AuthUser; hospitals: HospitalSummary[] }>;
  /** The hospital the session works in, and every hospital the account may work in. */
  hospital: HospitalSummary | null;
  hospitals: HospitalSummary[];
  /** Moves this session to another of the user's hospitals. */
  switchHospital: (hospitalId: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  hasRole: (role: string) => boolean;
  /**
   * fetch() for the Chikitsaalye API: adds the access token, refreshes it once on 401,
   * and signs the user out if the session is no longer valid.
   */
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

/**
 * Token storage:
 * - The short-lived access token lives only in memory.
 * - The refresh token is kept in sessionStorage so a page reload keeps the user signed in,
 *   but closing the tab ends the session. (Moving it to an httpOnly cookie is the next
 *   hardening step; see docs/security.md.)
 * - No user profile, role or permission data is persisted in the browser: it is always
 *   re-read from /auth/me, so it cannot be edited in DevTools.
 */
const REFRESH_KEY = 'chikitsaalye.refresh';

function readRefresh(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

function writeRefresh(token: string | null) {
  try {
    if (typeof window === 'undefined') return;
    if (token) window.sessionStorage.setItem(REFRESH_KEY, token);
    else window.sessionStorage.removeItem(REFRESH_KEY);
    // Remove the insecure legacy demo session if present.
    window.localStorage.removeItem('chikitsaalye_auth');
    window.localStorage.removeItem('chikitsaalye_enterprise_state_v1');
  } catch {
    /* storage unavailable: session lasts for this page only */
  }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hospitals, setHospitals] = useState<HospitalSummary[]>([]);
  const [hospitalId, setHospitalId] = useState<string | null>(null);
  const accessTokenRef = useRef<string | null>(null);
  const refreshInFlight = useRef<Promise<boolean> | null>(null);

  const clearSession = useCallback(() => {
    accessTokenRef.current = null;
    writeRefresh(null);
    setUser(null);
    setHospitals([]);
    setHospitalId(null);
  }, []);

  /** Exchanges the stored refresh token for new tokens. Concurrent callers share one request. */
  const refresh = useCallback(async (): Promise<boolean> => {
    if (refreshInFlight.current) return refreshInFlight.current;
    const stored = readRefresh();
    if (!stored) return false;

    refreshInFlight.current = (async () => {
      try {
        const res = await fetch('/api/v1/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: stored }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) return false;
        accessTokenRef.current = json.data.accessToken;
        writeRefresh(json.data.refreshToken);
        return true;
      } catch {
        return false;
      } finally {
        refreshInFlight.current = null;
      }
    })();
    return refreshInFlight.current;
  }, []);

  const apiFetch = useCallback(
    async (input: string, init: RequestInit = {}): Promise<Response> => {
      const send = () => {
        const headers = new Headers(init.headers);
        if (accessTokenRef.current) headers.set('Authorization', `Bearer ${accessTokenRef.current}`);
        return fetch(input, { ...init, headers });
      };

      let res = await send();
      if (res.status === 401 && (await refresh())) {
        res = await send();
      }
      if (res.status === 401) {
        clearSession();
      }
      return res;
    },
    [refresh, clearSession]
  );

  const loadMe = useCallback(async (): Promise<AuthUser | null> => {
    const res = await apiFetch('/api/v1/auth/me');
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.user ?? null;
  }, [apiFetch]);

  const loadHospitals = useCallback(async () => {
    const res = await apiFetch('/api/v1/auth/hospitals');
    if (!res.ok) return;
    const json = await res.json().catch(() => null);
    if (json?.data) {
      setHospitals(json.data.hospitals ?? []);
      setHospitalId(json.data.current ?? null);
    }
  }, [apiFetch]);

  // Restore the session on page load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (readRefresh() && (await refresh())) {
          const me = await loadMe();
          if (me) await loadHospitals();
          if (!cancelled) setUser(me);
        } else {
          writeRefresh(null);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh, loadMe, loadHospitals]);

  const login = useCallback(
    async (usernameOrEmail: string, password: string, chosenHospitalId?: string) => {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernameOrEmail, password, ...(chosenHospitalId ? { hospitalId: chosenHospitalId } : {}) }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message || 'Sign-in failed. Please check your credentials.');
      }
      accessTokenRef.current = json.data.tokens.accessToken;
      writeRefresh(json.data.tokens.refreshToken);
      const me = (await loadMe()) || json.data.user;
      const list: HospitalSummary[] = json.data.hospitals ?? [];
      setHospitals(list);
      setHospitalId(json.data.hospital?.id ?? null);
      setUser(me);
      return { user: me as AuthUser, hospitals: list };
    },
    [loadMe]
  );

  const switchHospital = useCallback(
    async (id: string) => {
      const res = await apiFetch('/api/v1/auth/switch-hospital', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hospitalId: id }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error?.message || 'Could not switch hospital');
      setHospitalId(json.data.hospital.id);
      const me = await loadMe();
      if (me) setUser(me);
    },
    [apiFetch, loadMe]
  );

  const logout = useCallback(async () => {
    try {
      if (accessTokenRef.current) {
        await fetch('/api/v1/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessTokenRef.current}` },
        });
      }
    } catch {
      /* ignore network errors: the local session is cleared regardless */
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const hasPermission = (permission: string): boolean =>
    Boolean(user) && checkPermission({ permissions: user!.permissions, roles: user!.roles }, permission);

  const hasRole = (role: string): boolean => Boolean(user) && hasAnyRole({ roles: user!.roles }, [role]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: Boolean(user),
        login,
        logout,
        hospital: hospitals.find((h) => h.id === hospitalId) ?? null,
        hospitals,
        switchHospital,
        hasPermission,
        hasRole,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
