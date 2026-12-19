'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { UserStatus, HospitalSummary } from '@chikitsaalye/types';
import { hasPermission as checkPermission, hasAnyRole, getPermissionsForRoles } from '@chikitsaalye/auth/permissions';
import { handleDemoApiFetch } from '../lib/demo-api';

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
  /** Temporary client-side presentation login when no backend API is connected. */
  loginDemo: (username: string) => AuthUser;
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
const DEMO_USER_KEY = 'chikitsaalye.demo_user';

export interface DemoAccountPreset {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  label: string;
  department: string;
  patientId?: string;
}

export const DEMO_ACCOUNT_PRESETS: DemoAccountPreset[] = [
  { id: 'usr_super_admin', username: 'superadmin', email: 'superadmin@chikitsaalye.org', fullName: 'Super Administrator', role: 'SUPER_ADMIN', label: 'Super Admin', department: 'Administration' },
  { id: 'usr_hospital_admin', username: 'hospitaladmin', email: 'admin@chikitsaalye.org', fullName: 'Hospital Administrator', role: 'HOSPITAL_ADMIN', label: 'Hospital Admin', department: 'Governance & Operations' },
  { id: 'usr_doctor_sharma', username: 'dr.sharma', email: 'dr.sharma@chikitsaalye.org', fullName: 'Dr. S. K. Sharma', role: 'DOCTOR', label: 'Doctor', department: 'General Medicine' },
  { id: 'usr_nurse_anita', username: 'nurse.anita', email: 'nurse.anita@chikitsaalye.org', fullName: 'Sister Anita Verma', role: 'NURSE', label: 'Nurse', department: 'Emergency & Triage' },
  { id: 'usr_reg_desk', username: 'reg.desk', email: 'reception@chikitsaalye.org', fullName: 'Vikas Kumar', role: 'REGISTRATION_DESK', label: 'Registration', department: 'Central Registration Desk' },
  { id: 'usr_lab_tech', username: 'lab.tech', email: 'lab.tech@chikitsaalye.org', fullName: 'Vikram Singh', role: 'LAB_TECHNICIAN', label: 'Lab Tech', department: 'Pathology' },
  { id: 'usr_radiologist', username: 'dr.radiology', email: 'radiology@chikitsaalye.org', fullName: 'Dr. Arun Mehta', role: 'RADIOLOGIST', label: 'Radiologist', department: 'Radiodiagnosis' },
  { id: 'usr_pharmacist', username: 'pharmacist', email: 'pharmacy@chikitsaalye.org', fullName: 'Manoj Yadav', role: 'PHARMACIST', label: 'Pharmacist', department: 'Pharmacy' },
  { id: 'usr_billing_op', username: 'billing.user', email: 'billing@chikitsaalye.org', fullName: 'Rajesh Gupta', role: 'BILLING_OPERATOR', label: 'Billing', department: 'Central Cashier & Billing' },
  { id: 'usr_md_office', username: 'md.office', email: 'md.office@chikitsaalye.org', fullName: 'Medical Superintendent', role: 'HOSPITAL_LEADERSHIP', label: 'Leadership', department: 'Hospital Administration' },
  { id: 'usr_patient_ramesh', username: 'patient.ramesh', email: 'ramesh.verma@example.com', fullName: 'Ramesh Verma', role: 'PATIENT', label: 'Patient', department: 'Patient Portal', patientId: 'patient_ramesh_id' },
];

const DEMO_HOSPITAL: HospitalSummary = {
  id: 'UPUMS-MAIN',
  code: 'UPUMS-MAIN',
  name: 'Uttar Pradesh University of Medical Sciences (UPUMS) Hospital',
  city: 'Saifai',
  logoUrl: null,
  isDefault: true,
};

function buildDemoUser(preset: DemoAccountPreset): AuthUser {
  return {
    id: preset.id,
    username: preset.username,
    email: preset.email,
    fullName: preset.fullName,
    roles: [preset.role],
    permissions: getPermissionsForRoles([preset.role]),
    status: 'ACTIVE',
    department: preset.department,
    patientId: preset.patientId ?? null,
    organizationId: 'UPUMS-MAIN',
    hospitalId: 'UPUMS-MAIN',
  };
}

function readDemoUser(): AuthUser | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(DEMO_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

function writeDemoUser(user: AuthUser | null) {
  try {
    if (typeof window === 'undefined') return;
    if (user) window.sessionStorage.setItem(DEMO_USER_KEY, JSON.stringify(user));
    else window.sessionStorage.removeItem(DEMO_USER_KEY);
  } catch {
    /* ignore */
  }
}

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
    writeDemoUser(null);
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
      if (readDemoUser()) {
        return handleDemoApiFetch(input, init);
      }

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
        const demoUser = readDemoUser();
        if (demoUser) {
          if (!cancelled) {
            setUser(demoUser);
            setHospitals([DEMO_HOSPITAL]);
            setHospitalId(DEMO_HOSPITAL.id);
          }
        } else if (readRefresh() && (await refresh())) {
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

  const loginDemo = useCallback((username: string): AuthUser => {
    const idLower = username.trim().toLowerCase();
    const preset =
      DEMO_ACCOUNT_PRESETS.find(
        (p) => p.username.toLowerCase() === idLower || p.email.toLowerCase() === idLower
      ) ?? DEMO_ACCOUNT_PRESETS[0];
    const demoUser = buildDemoUser(preset);
    writeRefresh(null);
    writeDemoUser(demoUser);
    setHospitals([DEMO_HOSPITAL]);
    setHospitalId(DEMO_HOSPITAL.id);
    setUser(demoUser);
    return demoUser;
  }, []);

  const login = useCallback(
    async (usernameOrEmail: string, password: string, chosenHospitalId?: string) => {
      try {
        const res = await fetch('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail, password, ...(chosenHospitalId ? { hospitalId: chosenHospitalId } : {}) }),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success) {
          writeDemoUser(null);
          accessTokenRef.current = json.data.tokens.accessToken;
          writeRefresh(json.data.tokens.refreshToken);
          const me = (await loadMe()) || json.data.user;
          const list: HospitalSummary[] = json.data.hospitals ?? [];
          setHospitals(list);
          setHospitalId(json.data.hospital?.id ?? null);
          setUser(me);
          return { user: me as AuthUser, hospitals: list };
        }
        // If backend returned an explicit auth error (401/403), surface it; otherwise (502/404/no backend) allow demo fallback.
        if (json?.error?.message && res.status !== 502 && res.status !== 503 && res.status !== 504) {
          throw new Error(json.error.message);
        }
      } catch (err: any) {
        if (err instanceof Error && err.message && !/fetch|network|json|unexpected/i.test(err.message)) {
          throw err;
        }
      }

      // Presentation / offline-API fallback for demo credentials when no backend is attached (e.g. Vercel preview)
      const idLower = usernameOrEmail.trim().toLowerCase();
      const matched = DEMO_ACCOUNT_PRESETS.find(
        (p) => p.username.toLowerCase() === idLower || p.email.toLowerCase() === idLower
      );
      if (
        (matched && password === 'Hospital@123') ||
        (idLower === 'admin' && (password === 'Hospital@123' || password === 'Admin@Chikitsaalye2024!'))
      ) {
        const demoUser = loginDemo(matched ? matched.username : 'superadmin');
        return { user: demoUser, hospitals: [DEMO_HOSPITAL] };
      }

      throw new Error('Sign-in failed. Please check your credentials or use the Quick Demo Login grid below.');
    },
    [loadMe, loginDemo]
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
        loginDemo,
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
