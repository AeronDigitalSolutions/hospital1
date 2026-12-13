import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { api, isOffline } from './api';
import { readCache } from './cache';

export interface Cached<T> {
  data: T | null;
  /** Shown only when there is nothing saved to fall back on. */
  error: string | null;
  loading: boolean;
  /** Showing a saved copy because the network failed. */
  offline: boolean;
  /** When the copy on screen was last confirmed by the server. */
  savedAt: number | null;
  refresh: () => Promise<void>;
}

/**
 * Offline-first read: shows the saved copy at once, then asks the server (with the saved
 * ETag, so an unchanged answer costs almost nothing) and swaps in the new copy. With no
 * signal the saved copy stays on screen, marked as offline.
 *
 * `path` null means "not yet" (e.g. waiting for an id). The default fetcher is the hospital
 * API; pass one (e.g. ABHA calls) with its own cache key.
 */
export function useCached<T>(
  path: string | null,
  opts: { fetcher?: (path: string, cacheKey: string) => Promise<T>; keyPrefix?: string; refreshOnFocus?: boolean } = {}
): Cached<T> {
  const key = path ? `${opts.keyPrefix ?? 'me'}:${path}` : null;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [offline, setOffline] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const fetcherRef = useRef(opts.fetcher);
  fetcherRef.current = opts.fetcher;
  const current = useRef(key);
  current.current = key;
  const hasData = useRef(false);

  const refresh = useCallback(async () => {
    if (!path || !key) return;
    const k = key;
    if (!hasData.current) {
      const saved = await readCache<T>(k);
      if (saved && current.current === k) {
        hasData.current = true;
        setData(saved.data);
        setSavedAt(saved.savedAt);
        setLoading(false);
      }
    }
    try {
      const fresh = fetcherRef.current ? await fetcherRef.current(path, k) : await api<T>(path, { cacheKey: k });
      if (current.current !== k) return;
      hasData.current = true;
      setData(fresh);
      setSavedAt(Date.now());
      setOffline(false);
      setError(null);
    } catch (e) {
      if (current.current !== k) return;
      if (hasData.current && isOffline(e)) setOffline(true);
      else if (!hasData.current || !isOffline(e)) setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      if (current.current === k) setLoading(false);
    }
  }, [path, key]);

  useEffect(() => {
    hasData.current = false;
    setData(null);
    setError(null);
    setOffline(false);
    setSavedAt(null);
    setLoading(Boolean(path));
  }, [key, path]);

  useFocusEffect(
    useCallback(() => {
      if (opts.refreshOnFocus === false && hasData.current) return;
      refresh();
    }, [refresh, opts.refreshOnFocus])
  );

  return { data, error, loading, offline, savedAt, refresh };
}

/**
 * One-off offline-aware read for screens that load in their own way (polling, follow-up
 * calls): fresh when possible, otherwise the saved copy marked offline.
 */
export async function apiOrSaved<T>(path: string): Promise<{ data: T; offline: boolean; savedAt: number }> {
  const key = `me:${path}`;
  try {
    return { data: await api<T>(path, { cacheKey: key }), offline: false, savedAt: Date.now() };
  } catch (e) {
    const saved = isOffline(e) ? await readCache<T>(key) : null;
    if (!saved) throw e;
    return { data: saved.data, offline: true, savedAt: saved.savedAt };
  }
}
