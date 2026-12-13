import { Router, Request, Response, NextFunction } from 'express';
import { abdmIds } from '../../services/hospital-settings.js';
import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { runOnce } from './outbox.js';
import { IntegrationError, httpJson } from './http.js';
import { abdmEnabled, gatewayToken } from './abdm/client.js';
import { pacsEnabled } from './pacs/dicomweb.js';
import { bridgeStatus, hfrDistricts, hfrOwnerships, hfrStates, registerBridgeServices, searchFacilities, setBridgeUrl } from './abdm/registry.service.js';
// Registers the outbox handlers.
import './abdm/abdm.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const host = (u?: string) => {
  try {
    return u ? new URL(u).host : null;
  } catch {
    return null;
  }
};

const STATUSES = ['PENDING', 'IN_PROGRESS', 'AWAITING_CALLBACK', 'SUCCEEDED', 'FAILED', 'DEAD', 'CANCELLED'];
const KIND_LABEL: Record<string, string> = {
  ABDM_LINK_TOKEN: 'ABDM link token',
  ABDM_LINK_CARE_CONTEXT: 'ABDM record link',
  ABDM_SHARE_ACK: 'ABDM Scan & Share reply',
  PACS_STUDY_LOOKUP: 'PACS image lookup',
};

const toDto = (m: Prisma.IntegrationMessageGetPayload<object>) => ({
  id: m.id,
  target: m.target,
  kind: m.kind,
  kindLabel: KIND_LABEL[m.kind] ?? m.kind,
  status: m.status,
  attempts: m.attempts,
  maxAttempts: m.maxAttempts,
  nextAttemptAt: m.nextAttemptAt.toISOString(),
  lastError: m.lastError,
  lastHttpStatus: m.lastHttpStatus,
  patientId: m.patientId,
  payload: m.payload,
  result: m.result,
  createdAt: m.createdAt.toISOString(),
  updatedAt: m.updatedAt.toISOString(),
  completedAt: m.completedAt?.toISOString() ?? null,
});

const actor = (req: Request) => ({ id: req.auth!.userId, type: 'USER' as const, department: req.auth!.department || undefined });

/** Integrations console: settings at a glance, the outbox, retries. Administrators only. */
export const integrationsRouter = Router();
integrationsRouter.use(authenticate(), requirePermission('ADMIN.ACCESS'));

integrationsRouter.get(
  '/',
  wrap(async (req, res) => {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [byStatus, recent, careContexts, shares, oldestPending] = await Promise.all([
      prisma.integrationMessage.groupBy({ by: ['target', 'status'], _count: { _all: true } }),
      prisma.integrationMessage.groupBy({ by: ['target', 'status'], where: { updatedAt: { gte: since } }, _count: { _all: true } }),
      prisma.abdmCareContext.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.abdmShareRequest.count({ where: { createdAt: { gte: since } } }),
      prisma.integrationMessage.findFirst({ where: { status: { in: ['PENDING', 'FAILED'] } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    ]);
    const counts = (rows: typeof byStatus, target: string) =>
      Object.fromEntries(STATUSES.map((s) => [s, rows.find((r) => r.target === target && r.status === s)?._count._all ?? 0]));
    sendSuccess(req, res, {
      worker: { enabled: env.INTEGRATION_WORKER, oldestWaitingSince: oldestPending?.createdAt.toISOString() ?? null },
      abdm: {
        enabled: abdmEnabled(),
        mode: env.ABDM_MODE,
        hipId: abdmIds().hipId || null,
        hipName: abdmIds().hipName || null,
        cmId: env.ABDM_CM_ID,
        gatewayHost: host(env.ABDM_GATEWAY_URL),
        abhaHost: host(env.ABDM_ABHA_URL),
        bridgeUrl: `${(env.PUBLIC_BASE_URL ?? env.API_URL).replace(/\/$/, '')}/api/v1/abdm`,
        messages: counts(byStatus, 'ABDM'),
        last24h: counts(recent, 'ABDM'),
        careContexts: Object.fromEntries(['PENDING', 'LINKED', 'FAILED'].map((s) => [s, careContexts.find((c) => c.status === s)?._count._all ?? 0])),
        shareRequests24h: shares,
      },
      pacs: {
        enabled: pacsEnabled(),
        mode: env.PACS_MODE,
        dicomwebHost: host(env.PACS_DICOMWEB_URL),
        viewerConfigured: !!env.PACS_VIEWER_URL,
        messages: counts(byStatus, 'PACS'),
        last24h: counts(recent, 'PACS'),
      },
    });
  })
);

integrationsRouter.get(
  '/messages',
  wrap(async (req, res) => {
    const status = str(req.query.status);
    const target = str(req.query.target);
    if (status && !STATUSES.includes(status)) throw new ValidationError('Unknown status');
    if (target && target !== 'ABDM' && target !== 'PACS') throw new ValidationError('target is ABDM or PACS');
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const before = str(req.query.before);
    const rows = await prisma.integrationMessage.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(target ? { target } : {}),
        ...(str(req.query.kind) ? { kind: str(req.query.kind) } : {}),
        ...(str(req.query.patientId) ? { patientId: str(req.query.patientId) } : {}),
        ...(before ? { createdAt: { lt: new Date(before) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });
    sendSuccess(req, res, { items: rows.slice(0, limit).map(toDto), hasMore: rows.length > limit, nextBefore: rows.length > limit ? rows[limit - 1].createdAt.toISOString() : null });
  })
);

integrationsRouter.get(
  '/messages/:id',
  wrap(async (req, res) => {
    const m = await prisma.integrationMessage.findUnique({ where: { id: req.params.id } });
    if (!m) throw new NotFoundError('Message not found');
    sendSuccess(req, res, toDto(m));
  })
);

integrationsRouter.post(
  '/messages/:id/retry',
  wrap(async (req, res) => {
    const m = await prisma.integrationMessage.findUnique({ where: { id: req.params.id } });
    if (!m) throw new NotFoundError('Message not found');
    const done = await prisma.integrationMessage.updateMany({
      where: { id: m.id, status: { in: ['DEAD', 'FAILED', 'CANCELLED'] } },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lockedAt: null, completedAt: null, correlationId: null },
    });
    if (!done.count) throw new ConflictError(`A ${m.status.toLowerCase().replace('_', ' ')} message cannot be retried`);
    await auditService.logEvent({ actor: actor(req), action: 'INTEGRATION_RETRIED', resource: 'IntegrationMessage', resourceId: m.id, requestId: req.requestId || 'integrations', metadata: { kind: m.kind, from: m.status } });
    sendSuccess(req, res, toDto(await prisma.integrationMessage.findUniqueOrThrow({ where: { id: m.id } })));
  })
);

integrationsRouter.post(
  '/messages/:id/cancel',
  wrap(async (req, res) => {
    const m = await prisma.integrationMessage.findUnique({ where: { id: req.params.id } });
    if (!m) throw new NotFoundError('Message not found');
    const done = await prisma.integrationMessage.updateMany({
      where: { id: m.id, status: { in: ['PENDING', 'FAILED', 'AWAITING_CALLBACK'] } },
      data: { status: 'CANCELLED', completedAt: new Date(), lockedAt: null, correlationId: null },
    });
    if (!done.count) throw new ConflictError(`A ${m.status.toLowerCase().replace('_', ' ')} message cannot be cancelled`);
    if (m.kind === 'ABDM_LINK_CARE_CONTEXT') {
      await prisma.abdmCareContext.updateMany({ where: { id: (m.payload as { careContextId?: string }).careContextId ?? '', status: 'PENDING' }, data: { status: 'FAILED', lastError: 'Cancelled by an administrator' } });
    }
    await auditService.logEvent({ actor: actor(req), action: 'INTEGRATION_CANCELLED', resource: 'IntegrationMessage', resourceId: m.id, requestId: req.requestId || 'integrations', metadata: { kind: m.kind, from: m.status } });
    sendSuccess(req, res, toDto(await prisma.integrationMessage.findUniqueOrThrow({ where: { id: m.id } })));
  })
);

/** Sends whatever is due now (useful when the background worker is off on this instance). */
integrationsRouter.post(
  '/run',
  wrap(async (req, res) => {
    let handled = 0;
    for (let i = 0; i < 5; i++) {
      const n = await runOnce(20);
      handled += n;
      if (!n) break;
    }
    sendSuccess(req, res, { handled });
  })
);

/** Connection checks from the console: can we reach the partner with the configured settings? */
integrationsRouter.post(
  '/test/:target',
  wrap(async (req, res) => {
    const target = req.params.target;
    const started = Date.now();
    try {
      if (target === 'abdm') {
        if (!abdmEnabled()) throw new ConflictError('ABDM is switched off');
        await gatewayToken();
      } else if (target === 'pacs') {
        if (!pacsEnabled()) throw new ConflictError('No PACS is configured');
        const headers: Record<string, string> = {};
        if (env.PACS_USERNAME) headers.Authorization = `Basic ${Buffer.from(`${env.PACS_USERNAME}:${env.PACS_PASSWORD ?? ''}`).toString('base64')}`;
        await httpJson(`${env.PACS_DICOMWEB_URL!.replace(/\/$/, '')}/studies?limit=1`, { headers, accept: 'application/dicom+json', timeoutMs: 8000 });
      } else throw new ValidationError('target is abdm or pacs');
      sendSuccess(req, res, { target, ok: true, ms: Date.now() - started });
    } catch (e) {
      if (!(e instanceof IntegrationError)) throw e;
      sendSuccess(req, res, { target, ok: false, ms: Date.now() - started, error: e.message });
    }
  })
);

// --- ABDM registries (M4): bridge URL, HFR service linkage, facility search ---
const q = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
integrationsRouter.get('/abdm/bridge', wrap(async (req, res) => sendSuccess(req, res, await bridgeStatus())));
integrationsRouter.post('/abdm/bridge/url', wrap(async (req, res) => sendSuccess(req, res, await setBridgeUrl(req.auth!, { url: q(req.body?.url) }, req.requestId))));
integrationsRouter.post(
  '/abdm/hfr/services',
  wrap(async (req, res) => {
    const b = req.body ?? {};
    sendSuccess(
      req,
      res,
      await registerBridgeServices(
        req.auth!,
        { facilityId: String(b.facilityId ?? ''), facilityName: String(b.facilityName ?? ''), hipName: q(b.hipName), services: Array.isArray(b.services) ? b.services : undefined, active: b.active !== false, bridgeId: q(b.bridgeId) },
        req.requestId
      )
    );
  })
);
integrationsRouter.get('/abdm/hfr/states', wrap(async (req, res) => sendSuccess(req, res, await hfrStates())));
integrationsRouter.get('/abdm/hfr/districts', wrap(async (req, res) => sendSuccess(req, res, await hfrDistricts(String(req.query.stateCode ?? '')))));
integrationsRouter.get('/abdm/hfr/ownerships', wrap(async (req, res) => sendSuccess(req, res, await hfrOwnerships())));
integrationsRouter.post(
  '/abdm/hfr/search',
  wrap(async (req, res) => {
    const b = req.body ?? {};
    sendSuccess(req, res, await searchFacilities({ facilityId: q(b.facilityId), facilityName: q(b.facilityName), ownershipCode: q(b.ownershipCode), stateCode: q(b.stateCode), districtCode: q(b.districtCode), pincode: q(b.pincode), page: Number(b.page) || 1 }));
  })
);
