import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';

export type NotificationKind =
  | 'APPOINTMENT_BOOKED'
  | 'APPOINTMENT_CANCELLED'
  | 'APPOINTMENT_RESCHEDULED'
  | 'LAB_REPORT_READY'
  | 'RADIOLOGY_REPORT_READY'
  | 'CRITICAL_LAB_RESULT'
  | 'CONSULTATION_COMPLETED'
  | 'ADMITTED'
  | 'DISCHARGED'
  | 'EMERGENCY_VISIT'
  | 'OT_SCHEDULED'
  | 'ICU_ALERT';

interface NotifyInput {
  kind: NotificationKind;
  title: string;
  /** Shown on the lock screen: never put results, diagnoses or other clinical details here. */
  body: string;
  data?: Record<string, string | number | null>;
}

/** Messages captured by the console provider (used by tests). */
export const sentPushes: Array<{ to: string; title: string; body: string }> = [];

async function sendPush(tokens: string[], msg: NotifyInput) {
  if (tokens.length === 0 || env.PUSH_PROVIDER === 'none') return;
  if (env.PUSH_PROVIDER === 'console') {
    for (const to of tokens) sentPushes.push({ to, title: msg.title, body: msg.body });
    if (env.NODE_ENV === 'development') console.log(`[Push:console] ${msg.kind} -> ${tokens.length} device(s): ${msg.title}`);
    return;
  }
  const messages = tokens.map((to) => ({ to, title: msg.title, body: msg.body, data: { kind: msg.kind, ...(msg.data || {}) }, sound: 'default' }));
  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
    },
    body: JSON.stringify(messages),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: Array<{ status: string; details?: { error?: string } }> };
  // Remove tokens of uninstalled apps so we stop sending to them.
  const dead = (json.data || [])
    .map((r, i) => (r.status === 'error' && r.details?.error === 'DeviceNotRegistered' ? tokens[i] : null))
    .filter((t): t is string => Boolean(t));
  if (dead.length) await prisma.devicePushToken.deleteMany({ where: { token: { in: dead } } });
}

/**
 * Stores an in-app notification and pushes it to the recipient's registered devices.
 * Never throws: a notification failure must not break the clinical action that caused it.
 */
export async function notify(recipient: { userId?: string | null; patientId?: string | null }, msg: NotifyInput): Promise<void> {
  try {
    let userIds: string[] = [];
    if (recipient.userId) userIds = [recipient.userId];
    else if (recipient.patientId) {
      const accounts = await prisma.user.findMany({ where: { patientId: recipient.patientId, status: 'ACTIVE' }, select: { id: true } });
      userIds = accounts.map((a) => a.id);
    }
    await prisma.notification.create({
      data: {
        userId: recipient.userId ?? null,
        patientId: recipient.patientId ?? null,
        kind: msg.kind,
        title: msg.title,
        body: msg.body,
        data: (msg.data as Prisma.InputJsonValue) ?? undefined,
        pushedAt: userIds.length ? new Date() : null,
      },
    });
    if (userIds.length) {
      const tokens = await prisma.devicePushToken.findMany({ where: { userId: { in: userIds } }, select: { token: true } });
      await sendPush(tokens.map((t) => t.token), msg);
    }
  } catch (err) {
    console.error(`[Notify] ${msg.kind} failed:`, err instanceof Error ? err.message : err);
  }
}

export async function listNotifications(recipient: { userId: string; patientId?: string | null }, limit = 50) {
  const rows = await prisma.notification.findMany({
    where: { OR: [{ userId: recipient.userId }, ...(recipient.patientId ? [{ patientId: recipient.patientId, userId: null }] : [])] },
    orderBy: { createdAt: 'desc' },
    take: Math.min(limit, 100),
  });
  return rows.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, data: n.data, read: Boolean(n.readAt), createdAt: n.createdAt.toISOString() }));
}

export async function markRead(recipient: { userId: string; patientId?: string | null }, id: string | 'all') {
  const owner = { OR: [{ userId: recipient.userId }, ...(recipient.patientId ? [{ patientId: recipient.patientId, userId: null }] : [])] };
  await prisma.notification.updateMany({ where: { ...(id === 'all' ? {} : { id }), ...owner, readAt: null }, data: { readAt: new Date() } });
}

export async function registerPushToken(userId: string, token: string, platform: string) {
  if (!/^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(token)) throw new Error('Invalid push token');
  await prisma.devicePushToken.upsert({
    where: { token },
    update: { userId, platform, lastSeenAt: new Date() },
    create: { userId, token, platform },
  });
}

export async function unregisterPushToken(userId: string, token: string) {
  await prisma.devicePushToken.deleteMany({ where: { userId, token } });
}
