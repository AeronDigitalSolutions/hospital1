import type { AuditEvent, IAuditService, AuditActor } from '@chikitsaalye/types';
import { env } from '@chikitsaalye/config';
import { prisma, Prisma } from '@chikitsaalye/database';

/** Keys whose values must never be written into audit metadata in clear text. */
const SENSITIVE_KEYS = /password|token|secret|otp|aadhaar|national_?id/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Durable audit trail stored in the `audit_events` table.
 *
 * Audit rows are append-only from the application's point of view (there is no
 * update/delete API). Failures to write are logged loudly; they do not crash the
 * request, but they are visible in the process logs for alerting.
 */
class AuditService implements IAuditService {
  async logEvent(event: {
    actor: AuditActor;
    action: string;
    resource: string;
    resourceId?: string;
    requestId: string;
    metadata?: Record<string, unknown>;
  }): Promise<AuditEvent> {
    const metadata = event.metadata ? (redact(event.metadata) as Record<string, unknown>) : undefined;
    const fallback: AuditEvent = { id: 'unsaved', timestamp: new Date(), ...event, metadata };

    if (!env.AUDIT_LOG_ENABLED) return fallback;

    try {
      const row = await prisma.auditEvent.create({
        data: {
          actorId: event.actor.id,
          actorType: (event.actor.type || 'USER') as any,
          action: event.action,
          resource: event.resource,
          resourceId: event.resourceId,
          requestId: event.requestId,
          ipAddress: event.actor.ipAddress,
          userAgent: event.actor.userAgent?.slice(0, 500),
          metadata: {
            ...(metadata || {}),
            ...(event.actor.department ? { actorDepartment: event.actor.department } : {}),
          } as Prisma.InputJsonValue,
        },
      });
      return { ...fallback, id: row.id, timestamp: row.timestamp };
    } catch (err) {
      // Never put PHI in the process log: only the action and correlation id.
      console.error(
        `[Audit] FAILED to persist audit event ${event.action} (request ${event.requestId}):`,
        err instanceof Error ? err.message : err
      );
      return fallback;
    }
  }

  async queryEvents(
    filter: {
      resource?: string;
      resourceId?: string;
      actorId?: string;
      action?: string;
      startDate?: Date;
      endDate?: Date;
      limit?: number;
    } = {}
  ): Promise<AuditEvent[]> {
    const rows = await prisma.auditEvent.findMany({
      where: {
        resource: filter.resource,
        resourceId: filter.resourceId,
        actorId: filter.actorId,
        action: filter.action,
        timestamp: filter.startDate || filter.endDate ? { gte: filter.startDate, lte: filter.endDate } : undefined,
      },
      orderBy: { timestamp: 'desc' },
      take: Math.min(Math.max(filter.limit ?? 200, 1), 1000),
    });

    return rows.map((r) => {
      const { actorDepartment, ...metadata } = (r.metadata as Record<string, unknown>) || {};
      return {
        id: r.id,
        timestamp: r.timestamp,
        actor: {
          id: r.actorId,
          type: r.actorType as AuditActor['type'],
          department: (actorDepartment as string) || undefined,
          ipAddress: r.ipAddress || undefined,
          userAgent: r.userAgent || undefined,
        },
        action: r.action,
        resource: r.resource,
        resourceId: r.resourceId || undefined,
        requestId: r.requestId,
        metadata,
      };
    });
  }
}

export const auditService = new AuditService();
