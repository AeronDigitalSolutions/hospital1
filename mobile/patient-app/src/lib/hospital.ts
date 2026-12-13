import { useEffect, useState } from 'react';
import { secureStorage } from './storage';

/**
 * The hospital the patient app is working in. One account belongs to one person, who may be
 * registered at several hospitals ("My hospitals"); every request names the chosen one with
 * X-Hospital-Id and the server answers with that hospital's registration (UHID, visits, bills).
 * Null means the hospital of the account's first registration.
 */
const KEY = 'chikitsaalye.hospitalId';
let current: string | null = null;
const listeners = new Set<(id: string | null) => void>();

export const currentHospitalId = () => current;

/** Restores the last choice (call once at start-up, before the first request). */
export async function loadHospital() {
  current = (await secureStorage.get(KEY)) || null;
}

export async function chooseHospital(id: string | null) {
  current = id;
  if (id) await secureStorage.set(KEY, id);
  else await secureStorage.remove(KEY);
  listeners.forEach((l) => l(id));
}

/** Re-renders when the patient switches hospital (screens refetch for the new one). */
export function useHospitalId() {
  const [id, setId] = useState(current);
  useEffect(() => {
    const l = (v: string | null) => setId(v);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return id;
}
