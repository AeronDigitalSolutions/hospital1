import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, clearSession, hasStoredSession, refreshSession, saveSession, setSignedOutHandler } from './api';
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);

  const reloadProfile = useCallback(async () => {
    setProfile(await api<Profile>('/me/profile'));
  }, []);

  useEffect(() => {
    setSignedOutHandler(() => {
      setProfile(null);
      setStatus('signedOut');
    });
    (async () => {
      try {
        if ((await hasStoredSession()) && (await refreshSession())) {
          await reloadProfile();
          setStatus('signedIn');
          registerForPush();
          return;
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
