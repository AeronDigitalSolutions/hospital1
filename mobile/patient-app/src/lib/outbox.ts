import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError, isOffline, newIdempotencyKey, setAfterSuccess } from './api';
import { readCache, writeCache } from './cache';
import { currentHospitalId } from './hospital';

/**
 * Actions taken with no signal (mark a notification read, cancel an appointment, register for
 * push) are kept here and sent when the phone is back online: when the app comes to the
 * foreground, and after any request that gets through.
 *
 * Only actions that are safe to send late go here. Each carries an idempotency key, so a send
 * that was cut off half-way and repeated is applied once. Bookings and payments are never
 * queued: they need a live answer (the slot or the amount may have changed).
 */
export interface OutboxItem {
  id: string;
  path: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  json?: unknown;
  /** What the person sees in the "waiting to send" list. */
  label: string;
  createdAt: number;
  /** The hospital it was done in: sent there even if the patient has switched since. */
  hospitalId?: string | null;
}
export interface OutboxFailure {
  label: string;
  message: string;
  at: number;
}

const KEY = 'me:outbox';
const FAIL_KEY = 'me:outbox-failures';
const MAX_ITEMS = 50;
const listeners = new Set<() => void>();
let items: OutboxItem[] | null = null;
let failures: OutboxFailure[] = [];
let flushing: Promise<void> | null = null;

async function load() {
  if (!items) {
    items = (await readCache<OutboxItem[]>(KEY))?.data ?? [];
    failures = (await readCache<OutboxFailure[]>(FAIL_KEY))?.data ?? [];
  }
  return items;
}
async function save() {
  await writeCache(KEY, items ?? [], null);
  await writeCache(FAIL_KEY, failures.slice(-10), null);
  listeners.forEach((l) => l());
}

/**
 * Sends now if possible; with no signal, keeps the action and returns { queued: true }.
 * Errors other than "no network" (e.g. the appointment already started) are thrown as usual.
 */
export async function sendOrQueue<T>(item: Omit<OutboxItem, 'id' | 'createdAt'>): Promise<{ queued: false; data: T } | { queued: true }> {
  const id = newIdempotencyKey();
  try {
    const data = await api<T>(item.path, { method: item.method, json: item.json, headers: { 'X-Idempotency-Key': id } });
    return { queued: false, data };
  } catch (e) {
    if (!isOffline(e)) throw e;
    const list = await load();
    // The same action twice (e.g. tapping "mark read" again) is kept once.
    if (!list.some((x) => x.path === item.path && x.method === item.method)) {
      list.push({ ...item, id, createdAt: Date.now(), hospitalId: currentHospitalId() });
      if (list.length > MAX_ITEMS) list.splice(0, list.length - MAX_ITEMS);
      await save();
    }
    return { queued: true };
  }
}

/** Sends queued actions in order; stops at the first one that finds no network. */
export function flushOutbox(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    const list = await load();
    let changed = false;
    while (list.length) {
      const item = list[0]!;
      try {
        await api(item.path, {
          method: item.method,
          json: item.json,
          headers: { 'X-Idempotency-Key': item.id, ...(item.hospitalId ? { 'X-Hospital-Id': item.hospitalId } : {}) },
          retries: 1,
        });
      } catch (e) {
        if (isOffline(e) || (e instanceof ApiError && (e.status >= 500 || e.status === 401))) break;
        // Refused for good (e.g. 409: already cancelled or started): drop it and tell the person.
        failures.push({ label: item.label, message: e instanceof Error ? e.message : 'Could not be sent', at: Date.now() });
      }
      list.shift();
      changed = true;
    }
    if (changed) await save();
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** Starts sending queued actions on foreground and after successful requests. Returns a stop function. */
export function startOutbox() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer || !items?.length) return;
    timer = setTimeout(() => {
      timer = null;
      flushOutbox().catch(() => undefined);
    }, 500);
  };
  setAfterSuccess(soon);
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'active') flushOutbox().catch(() => undefined);
  });
  load().then(() => flushOutbox()).catch(() => undefined);
  return () => {
    setAfterSuccess(null);
    sub.remove();
    if (timer) clearTimeout(timer);
  };
}

/** Forget everything (sign-out). */
export function resetOutbox() {
  items = null;
  failures = [];
  listeners.forEach((l) => l());
}

/** Live view of what is waiting to be sent, and what could not be sent. */
export function useOutbox() {
  const [state, setState] = useState<{ pending: OutboxItem[]; failures: OutboxFailure[] }>({ pending: items ?? [], failures });
  useEffect(() => {
    const update = () => setState({ pending: [...(items ?? [])], failures: [...failures] });
    listeners.add(update);
    load().then(update).catch(() => undefined);
    return () => {
      listeners.delete(update);
    };
  }, []);
  const dismissFailures = async () => {
    failures = [];
    await save();
  };
  return { ...state, dismissFailures };
}
