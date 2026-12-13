import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { currentHospitalId } from './hospital';

/**
 * Saved copies of API answers so screens open instantly and still work with no signal.
 *
 * - Stored in the app's private documents folder (other apps cannot read it; Android app
 *   sandbox, iOS data protection). Everything is deleted when the person signs out.
 * - Each entry keeps the server's ETag, so a refresh that finds nothing new costs a
 *   few hundred bytes (304 Not Modified) instead of the whole list.
 * - Kept in memory too, so a screen opened twice reads no file.
 */
export interface CacheEntry<T = unknown> {
  data: T;
  etag: string | null;
  savedAt: number;
}

const memory = new Map<string, CacheEntry>();
const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
let dir: Directory | null = null;

function folder(): Directory | null {
  if (Platform.OS === 'web') return null;
  if (!dir) {
    dir = new Directory(Paths.document, 'offline-cache');
    try {
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    } catch {
      dir = null;
    }
  }
  return dir;
}

/** File name from the key: readable prefix plus a hash, safe on every file system. */
function fileName(key: string) {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  return `${key.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 60)}-${h.toString(36)}.json`;
}

/**
 * Answers of hospital endpoints ("me:/me/...") belong to one hospital: they are kept apart per
 * hospital, so switching never shows one hospital's bills under another's name.
 */
function scoped(key: string) {
  const h = currentHospitalId();
  return h && key.startsWith('me:/') ? `h:${h}|${key}` : key;
}

export async function readCache<T>(rawKey: string): Promise<CacheEntry<T> | null> {
  const key = scoped(rawKey);
  const hit = memory.get(key);
  if (hit) return hit as CacheEntry<T>;
  const d = folder();
  if (!d) return null;
  try {
    const f = new File(d, fileName(key));
    if (!f.exists) return null;
    const entry = JSON.parse(await f.text()) as CacheEntry<T> & { key?: string };
    if (entry.key !== undefined && entry.key !== key) return null;
    memory.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

export async function writeCache<T>(rawKey: string, data: T, etag: string | null) {
  const key = scoped(rawKey);
  const entry: CacheEntry<T> = { data, etag, savedAt: Date.now() };
  memory.set(key, entry);
  const d = folder();
  if (!d) return;
  try {
    const text = JSON.stringify({ ...entry, key });
    if (text.length > MAX_ENTRY_BYTES) return;
    const f = new File(d, fileName(key));
    if (!f.exists) f.create({ overwrite: true });
    f.write(text);
  } catch {
    // A full disk must never break the app; the copy just is not saved.
  }
}

/** Deletes one saved copy (the server says it no longer exists or may no longer be seen). */
export async function dropCache(rawKey: string) {
  const key = scoped(rawKey);
  memory.delete(key);
  const d = folder();
  if (!d) return;
  try {
    const f = new File(d, fileName(key));
    if (f.exists) f.delete();
  } catch {
    // Already gone.
  }
}

/** Drops saved copies whose key starts with the prefix (all of them when empty). */
export async function clearCache(prefix = '') {
  for (const k of [...memory.keys()]) if (k.startsWith(prefix)) memory.delete(k);
  const d = folder();
  if (!d) return;
  try {
    if (!prefix) {
      d.delete();
      dir = null;
      return;
    }
    const safe = prefix.replace(/[^A-Za-z0-9]+/g, '_');
    for (const item of d.list()) if (item instanceof File && item.name.startsWith(safe)) item.delete();
  } catch {
    // Nothing to clear.
  }
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ageText(savedAt: number) {
  const s = Math.max(0, Math.round((Date.now() - savedAt) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} day${s >= 172800 ? 's' : ''} ago`;
}
