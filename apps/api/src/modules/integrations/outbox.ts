import { prisma, Prisma, runWithHospital } from '@chikitsaalye/database';
import { IntegrationError, redact } from './http.js';

/**
 * Integration outbox. Work for outside systems is written to `integration_messages` (in the
 * same flow as the clinical change) and a worker sends it, retrying with exponential backoff.
 * Partners that answer asynchronously (the ABDM gateway) leave a message AWAITING_CALLBACK
 * until their callback arrives, matched on the correlation id; no callback in time is a retry.
 *
 * Several API instances may run the worker: rows are claimed with FOR UPDATE SKIP LOCKED.
 */

export type HandlerOutcome =
  | { status: 'SUCCEEDED'; result?: unknown }
  | { status: 'AWAITING_CALLBACK'; correlationId: string; result?: unknown }
  /** Not ready yet (e.g. waiting for another message); try again later without using an attempt. */
  | { status: 'DEFER'; seconds: number; reason: string };

export type Handler = (payload: any, message: { id: string; attempts: number }) => Promise<HandlerOutcome>;

const handlers = new Map<string, Handler>();
export function registerHandler(kind: string, handler: Handler) {
  handlers.set(kind, handler);
}

export const CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;
const LOCK_TIMEOUT_MS = 5 * 60 * 1000;

/** 30 s, 1, 2, 4, 8 ... minutes, capped at 6 hours. */
export function backoffSeconds(attempt: number) {
  return Math.min(6 * 3600, 30 * 2 ** Math.max(0, attempt - 1));
}

export async function enqueue(
  input: { target: 'ABDM' | 'PACS'; kind: string; payload: Prisma.InputJsonValue; dedupeKey?: string; patientId?: string | null; createdById?: string | null; maxAttempts?: number; delaySeconds?: number },
  tx: Prisma.TransactionClient = prisma
) {
  const data = {
    target: input.target,
    kind: input.kind,
    payload: input.payload,
    dedupeKey: input.dedupeKey ?? null,
    patientId: input.patientId ?? null,
    createdById: input.createdById ?? null,
    maxAttempts: input.maxAttempts ?? 8,
    nextAttemptAt: new Date(Date.now() + (input.delaySeconds ?? 0) * 1000),
  };
  if (!input.dedupeKey) return tx.integrationMessage.create({ data });
  // Re-queue a finished message with the same key only if it ended badly.
  const existing = await tx.integrationMessage.findUnique({ where: { dedupeKey: input.dedupeKey } });
  if (!existing) {
    try {
      return await tx.integrationMessage.create({ data });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return tx.integrationMessage.findUniqueOrThrow({ where: { dedupeKey: input.dedupeKey } });
      throw e;
    }
  }
  if (['DEAD', 'CANCELLED'].includes(existing.status)) {
    return tx.integrationMessage.update({
      where: { id: existing.id },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: data.nextAttemptAt, payload: input.payload, lastError: null, lockedAt: null, completedAt: null, correlationId: null },
    });
  }
  return existing;
}

/** Claims due messages; stale locks (a worker that died mid-send) are reclaimed. */
async function claim(limit: number) {
  return prisma.$queryRaw<{ id: string }[]>`
    UPDATE integration_messages SET status = 'IN_PROGRESS', "lockedAt" = now(), "updatedAt" = now()
    WHERE id IN (
      SELECT id FROM integration_messages
      WHERE (status IN ('PENDING', 'FAILED') AND "nextAttemptAt" <= now())
         OR (status = 'IN_PROGRESS' AND "lockedAt" < now() - (${LOCK_TIMEOUT_MS} * interval '1 millisecond'))
      ORDER BY "nextAttemptAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`;
}

/** Callbacks that never came back count as a failed attempt. */
async function expireCallbacks() {
  const stale = await prisma.integrationMessage.findMany({
    where: { status: 'AWAITING_CALLBACK', updatedAt: { lt: new Date(Date.now() - CALLBACK_TIMEOUT_MS) } },
    select: { id: true, attempts: true, maxAttempts: true },
  });
  for (const m of stale) {
    await fail(m.id, m.attempts, m.maxAttempts, new IntegrationError('No callback from the partner within 10 minutes', true));
  }
  return stale.length;
}

async function fail(id: string, attempts: number, maxAttempts: number, err: unknown) {
  const ie = err instanceof IntegrationError ? err : new IntegrationError((err as Error)?.message || String(err), true);
  const dead = !ie.retryable || attempts >= maxAttempts;
  await prisma.integrationMessage.update({
    where: { id },
    data: {
      status: dead ? 'DEAD' : 'FAILED',
      lastError: redact(ie.message),
      lastHttpStatus: ie.httpStatus ?? null,
      lockedAt: null,
      correlationId: null,
      nextAttemptAt: new Date(Date.now() + backoffSeconds(attempts) * 1000),
      completedAt: dead ? new Date() : null,
    },
  });
}

async function processMessage(id: string) {
  const m = await prisma.integrationMessage.findUnique({ where: { id } });
  if (!m || m.status !== 'IN_PROGRESS') return;
  // The worker serves every hospital: each message is handled inside the hospital that queued it,
  // so its reads are scoped and its writes (and ABDM ids in headers) are that hospital's.
  return runWithHospital(m.hospitalId, () => processClaimed(m));
}

async function processClaimed(m: NonNullable<Awaited<ReturnType<typeof prisma.integrationMessage.findUnique>>>) {
  const id = m.id;
  const handler = handlers.get(m.kind);
  if (!handler) {
    await fail(m.id, m.maxAttempts, m.maxAttempts, new IntegrationError(`No handler for ${m.kind}`, false));
    return;
  }
  let outcome: HandlerOutcome;
  try {
    outcome = await handler(m.payload, { id: m.id, attempts: m.attempts + 1 });
  } catch (e) {
    await prisma.integrationMessage.update({ where: { id }, data: { attempts: { increment: 1 } } });
    await fail(m.id, m.attempts + 1, m.maxAttempts, e);
    return;
  }
  if (outcome.status === 'DEFER') {
    await prisma.integrationMessage.update({
      where: { id },
      data: { status: 'PENDING', lockedAt: null, nextAttemptAt: new Date(Date.now() + outcome.seconds * 1000), lastError: outcome.reason },
    });
    return;
  }
  // Only if still ours: a fast partner may already have called back and finished the message.
  const done = await prisma.integrationMessage.updateMany({
    where: { id, status: 'IN_PROGRESS' },
    data: {
      attempts: { increment: 1 },
      status: outcome.status,
      lockedAt: null,
      lastError: null,
      lastHttpStatus: null,
      result: (outcome.result ?? undefined) as Prisma.InputJsonValue | undefined,
      correlationId: outcome.status === 'AWAITING_CALLBACK' ? outcome.correlationId : null,
      completedAt: outcome.status === 'SUCCEEDED' ? new Date() : null,
    },
  });
  if (!done.count) await prisma.integrationMessage.update({ where: { id }, data: { attempts: { increment: 1 } } });
}

/**
 * Records the request id before the request is sent, so a callback that arrives before the
 * sender has finished (fast partners do this) still finds its message.
 */
export async function setCorrelation(id: string, correlationId: string) {
  await prisma.integrationMessage.update({ where: { id }, data: { correlationId } });
}

const maintenance: { name: string; everyMs: number; last: number; fn: () => Promise<unknown> }[] = [];
/** Periodic housekeeping run by the worker (e.g. erasing health data whose consent has lapsed). */
export function registerMaintenance(name: string, everyMs: number, fn: () => Promise<unknown>) {
  if (!maintenance.some((m) => m.name === name)) maintenance.push({ name, everyMs, last: 0, fn });
}
export async function runMaintenance(force = false) {
  for (const m of maintenance) {
    if (!force && Date.now() - m.last < m.everyMs) continue;
    m.last = Date.now();
    try {
      await m.fn();
    } catch (e) {
      console.error(`[Integrations] maintenance ${m.name} failed:`, (e as Error).message);
    }
  }
}

/** One pass of the worker. Returns how many messages it handled. */
export async function runOnce(limit = 20) {
  await expireCallbacks();
  await runMaintenance();
  const ids = await claim(limit);
  for (const { id } of ids) await processMessage(id);
  return ids.length;
}

/** Called from a partner callback: finishes (or fails) the message waiting for it. */
export async function completeByCorrelation(correlationId: string, outcome: { ok: true; result?: unknown } | { ok: false; error: string; retryable?: boolean }) {
  const m = await prisma.integrationMessage.findUnique({ where: { correlationId } });
  if (!m || (m.status !== 'AWAITING_CALLBACK' && m.status !== 'IN_PROGRESS')) return null;
  if (outcome.ok) {
    return prisma.integrationMessage.update({
      where: { id: m.id },
      data: { status: 'SUCCEEDED', lockedAt: null, completedAt: new Date(), result: (outcome.result ?? m.result ?? undefined) as Prisma.InputJsonValue | undefined, lastError: null },
    });
  }
  await fail(m.id, m.attempts, m.maxAttempts, new IntegrationError(outcome.error, outcome.retryable ?? true));
  return prisma.integrationMessage.findUnique({ where: { id: m.id } });
}

/** Brings deferred messages forward (e.g. care contexts waiting for a link token that just arrived). */
export async function wake(where: Prisma.IntegrationMessageWhereInput) {
  return prisma.integrationMessage.updateMany({ where: { ...where, status: { in: ['PENDING', 'FAILED'] } }, data: { nextAttemptAt: new Date() } });
}

let timer: NodeJS.Timeout | null = null;
let running = false;
export function startWorker(intervalMs = 5000) {
  if (timer) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      while ((await runOnce()) > 0) {
        /* drain */
      }
    } catch (e) {
      console.error('[Integrations] worker error:', (e as Error).message);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
}
export function stopWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}
