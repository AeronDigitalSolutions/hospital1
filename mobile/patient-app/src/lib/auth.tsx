import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, clearSession, hasStoredSession, lastRefreshWasOffline, refreshSession, saveSession, setSignedOutHandler } from './api';
import { readCache } from './cache';
import { loadHospital } from './hospital';
import { resetOutbox, startOutbox } from './outbox';
import type { LoginResult, Profile } from './types';
import { registerForPush, unregisterPush } from './push';

interface AuthState {
  status: 'loading' | 'signedOut' | 'signedIn';
  profile: Profile | null;
  completeSignIn: (result: LoginResult) => Promise<void>;
  signOut: () => Promise<void>;
  reloadProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);
const PROFILE_KEY = 'me:/me/profile';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);

  const reloadProfile = useCallback(async () => {
    setProfile(await api<Profile>('/me/profile', { cacheKey: PROFILE_KEY }));
  }, []);

  useEffect(() => (status === 'signedIn' ? startOutbox() : undefined), [status]);

  useEffect(() => {
    setSignedOutHandler(() => {
      resetOutbox();
      setProfile(null);
      setStatus('signedOut');
    });
    (async () => {
      try {
        await loadHospital();
        if (await hasStoredSession()) {
          if (await refreshSession()) {
            await reloadProfile().catch(async () => setProfile((await readCache<Profile>(PROFILE_KEY))?.data ?? null));
            setStatus('signedIn');
            registerForPush();
            return;
          }
          // Opened with no signal: stay signed in and show the saved copies; it reconnects later.
          if (lastRefreshWasOffline()) {
            setProfile((await readCache<Profile>(PROFILE_KEY))?.data ?? null);
            setStatus('signedIn');
            return;
          }
        }
      } catch {
        /* fall through to signed out */
      }
      setStatus('signedOut');
    })();
  }, [reloadProfile]);

  const completeSignIn = useCallback(
    async (result: LoginResult) => {
      await saveSession(result.tokens);
      await reloadProfile();
      setStatus('signedIn');
      registerForPush();
    },
    [reloadProfile]
  );

  const signOut = useCallback(async () => {
    await unregisterPush();
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* the local session is cleared regardless */
    }
    await clearSession();
    resetOutbox();
    setProfile(null);
    setStatus('signedOut');
  }, []);

  return (
    <AuthContext.Provider value={{ status, profile, completeSignIn, signOut, reloadProfile }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
