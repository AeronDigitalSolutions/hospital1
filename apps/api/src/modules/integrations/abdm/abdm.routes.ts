import express, { Router, Request, Response, NextFunction } from 'express';
import { env } from '@chikitsaalye/config';
import { authenticate, requirePermission } from '../../../middleware/auth.js';
import { sendSuccess } from '../../../middleware/response-envelope.js';
import { ValidationError } from '../../../middleware/errors.js';
import { abdmEnabled, verifyGatewayJwt } from './client.js';
import {
  dismissShareRequest,
  linkAbha,
  listShareRequests,
  onGenerateToken,
  onLinkCareContext,
  onPatientShare,
  patientAbdmStatus,
  registerShareRequest,
  startVerification,
  unlinkAbha,
  verifyOtp,
} from './abdm.service.js';
import { onDiscover, onHealthInformationRequest, onHipConsentNotify, onLinkConfirm, onLinkInit, onSimpleAck, sendDeepLinkSms } from './hip.service.js';
import {
  HI_TYPES,
  PURPOSES,
  createConsentRequest,
  externalRecord,
  onConsentFetch,
  onConsentInit,
  onConsentStatus,
  onHiRequestAck,
  onHiuConsentNotify,
  patientExternalRecords,
  receiveDataPush,
  refetchRecords,
  refreshConsentStatus,
} from './hiu.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Staff-facing ABDM endpoints (registration desk, patient record). */
export const abdmRouter = Router();
abdmRouter.use(authenticate());

abdmRouter.get('/status', (req, res) => sendSuccess(req, res, { enabled: abdmEnabled(), mode: env.ABDM_MODE, hipId: abdmEnabled() ? env.ABDM_HIP_ID ?? null : null }));

abdmRouter.post(
  '/abha/otp',
  requirePermission('PATIENT.UPDATE'),
  wrap(async (req, res) => {
    const b = req.body ?? {};
    if (!str(b.patientId)) throw new ValidationError('patientId is required');
    sendSuccess(req, res, await startVerification(req.auth!, { patientId: b.patientId, abhaNumber: String(b.abhaNumber ?? ''), method: b.method ?? 'mobile' }, req.requestId), 201);
  })
);
abdmRouter.post(
  '/abha/verify',
  requirePermission('PATIENT.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await verifyOtp(req.auth!, { verificationId: String(req.body?.verificationId ?? ''), otp: String(req.body?.otp ?? '') }, req.requestId)))
);
abdmRouter.post(
  '/abha/link',
  requirePermission('PATIENT.UPDATE'),
  wrap(async (req, res) =>
    sendSuccess(req, res, await linkAbha(req.auth!, { verificationId: String(req.body?.verificationId ?? ''), confirmMismatch: req.body?.confirmMismatch === true, reason: str(req.body?.reason) }, req.requestId))
  )
);
abdmRouter.post(
  '/patients/:id/unlink',
  requirePermission('PATIENT.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await unlinkAbha(req.auth!, req.params.id, String(req.body?.reason ?? ''), req.requestId)))
);
abdmRouter.get(
  '/patients/:id',
  requirePermission('PATIENT.READ'),
  wrap(async (req, res) => sendSuccess(req, res, await patientAbdmStatus(req.params.id)))
);

abdmRouter.get(
  '/share-requests',
  requirePermission('PATIENT.READ'),
  wrap(async (req, res) => {
    const date = str(req.query.date);
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError('date is YYYY-MM-DD');
    sendSuccess(req, res, await listShareRequests(str(req.query.status), date));
  })
);
abdmRouter.post(
  '/share-requests/:id/register',
  requirePermission('PATIENT.CREATE', 'PATIENT.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await registerShareRequest(req.auth!, req.params.id, req.body ?? {}, req.requestId)))
);
abdmRouter.post(
  '/share-requests/:id/dismiss',
  requirePermission('PATIENT.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await dismissShareRequest(req.auth!, req.params.id)))
);

abdmRouter.post(
  '/patients/:id/deep-link',
  requirePermission('PATIENT.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await sendDeepLinkSms(req.auth!, req.params.id, req.requestId), 202))
);

// HIU (M3): records from other facilities, with the patient's consent.
abdmRouter.get('/hiu/options', requirePermission('PATIENT.READ'), (req, res) => sendSuccess(req, res, { hiTypes: HI_TYPES, purposes: PURPOSES }));
abdmRouter.post(
  '/hiu/consent-requests',
  requirePermission('PATIENT.READ', 'ENCOUNTER.UPDATE'),
  wrap(async (req, res) => {
    const b = req.body ?? {};
    if (!str(b.patientId)) throw new ValidationError('patientId is required');
    sendSuccess(
      req,
      res,
      await createConsentRequest(req.auth!, { patientId: b.patientId, purpose: str(b.purpose), hiTypes: Array.isArray(b.hiTypes) ? b.hiTypes.map(String) : [], from: String(b.from ?? ''), to: String(b.to ?? ''), expiryDays: b.expiryDays }, req.requestId),
      201
    );
  })
);
abdmRouter.post(
  '/hiu/consent-requests/:id/refresh',
  requirePermission('PATIENT.READ', 'ENCOUNTER.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await refreshConsentStatus(req.auth!, req.params.id)))
);
abdmRouter.post(
  '/hiu/consents/:id/refetch',
  requirePermission('PATIENT.READ', 'ENCOUNTER.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await refetchRecords(req.auth!, req.params.id), 202))
);
abdmRouter.get(
  '/hiu/patients/:id',
  // Records from other hospitals are for the treating clinicians (doctors, nurses), not billing or desk staff.
  requirePermission('PATIENT.READ', 'ENCOUNTER.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await patientExternalRecords(req.auth!, req.params.id, req.requestId)))
);
abdmRouter.get(
  '/hiu/records/:id',
  requirePermission('PATIENT.READ', 'ENCOUNTER.UPDATE'),
  wrap(async (req, res) => sendSuccess(req, res, await externalRecord(req.auth!, req.params.id, req.requestId)))
);

/**
 * Encrypted records pushed by another facility (HIP) for a transfer we requested. Mounted
 * before the app's 1 MB JSON parser because a page of documents can be larger.
 */
export const abdmDataPushRouter = Router();
abdmDataPushRouter.post(
  '/',
  express.json({ limit: '25mb' }),
  (req, res, next) => {
    if (!abdmEnabled()) {
      res.status(404).json({ error: { code: 'ABDM_OFF', message: 'ABDM is not enabled' } });
      return;
    }
    receiveDataPush(req.body ?? {})
      .then((out) => res.status(202).json(out))
      .catch(next);
  }
);

/**
 * Callbacks from the ABDM gateway. The bridge URL registered with ABDM is
 * https://<domain>/api/v1/abdm, and the gateway appends /api/v3/... (this router is mounted there). They are authenticated by
 * the gateway's signed token, not by a staff login. ABDM expects 202 Accepted.
 */
export const abdmCallbackRouter = Router();
abdmCallbackRouter.use((req, res, next) => {
  if (!abdmEnabled()) {
    res.status(404).json({ error: { code: 'ABDM_OFF', message: 'ABDM is not enabled' } });
    return;
  }
  verifyGatewayJwt(req.headers.authorization)
    .then((why) => {
      if (why) {
        console.warn(`[ABDM] rejected callback ${req.path}: ${why}`);
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Gateway token not accepted' } });
        return;
      }
      next();
    })
    .catch(next);
});

const accepted =
  (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req)
      .then(() => res.status(202).end())
      .catch(next);

abdmCallbackRouter.post('/hip/token/on-generate-token', accepted((req) => onGenerateToken(req.body ?? {})));
abdmCallbackRouter.post('/link/on_carecontext', accepted((req) => onLinkCareContext(req.body ?? {})));
abdmCallbackRouter.post('/hip/patient/share', accepted((req) => onPatientShare(req.header('REQUEST-ID'), req.body ?? {})));

// M2 — this hospital as a Health Information Provider
abdmCallbackRouter.post('/hip/patient/care-context/discover', accepted((req) => onDiscover(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/hip/link/care-context/init', accepted((req) => onLinkInit(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/hip/link/care-context/confirm', accepted((req) => onLinkConfirm(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/consent/request/hip/notify', accepted((req) => onHipConsentNotify(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/hip/health-information/request', accepted((req) => onHealthInformationRequest(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/links/context/on-notify', accepted((req) => onSimpleAck(req.body ?? {})));
abdmCallbackRouter.post('/patients/sms/on-notify', accepted((req) => onSimpleAck(req.body ?? {})));

// M3 — this hospital as a Health Information User
abdmCallbackRouter.post('/hiu/consent/request/on-init', accepted((req) => onConsentInit(req.body ?? {})));
abdmCallbackRouter.post('/hiu/consent/request/on-status', accepted((req) => onConsentStatus(req.body ?? {})));
abdmCallbackRouter.post('/hiu/consent/request/notify', accepted((req) => onHiuConsentNotify(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/hiu/consent/on-fetch', accepted((req) => onConsentFetch(req.body ?? {})));
abdmCallbackRouter.post('/hiu/health-information/on-request', accepted((req) => onHiRequestAck(req.body ?? {})));
