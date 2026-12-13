import express, { Router, Request, Response, NextFunction } from 'express';
import { abdmIds, hospitalIdForAbdmId } from '../../../services/hospital-settings.js';
import { runWithHospital } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { authenticate, requirePermission } from '../../../middleware/auth.js';
import { sendSuccess } from '../../../middleware/response-envelope.js';
import { ValidationError } from '../../../middleware/errors.js';
import { abdmEnabled, verifyGatewayJwt } from './client.js';
import { onPhrDiscover, onPhrLinkConfirm, onPhrLinkInit, onPhrShare, onSubscriptionEvent, onSubscriptionInit, onSubscriptionRequestNotify } from './phr.service.js';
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
import {
  abhaInfo,
  addressSuggestions,
  chooseAddress,
  endSession,
  getSession,
  linkSession,
  resendOtp,
  selectAccount,
  sessionCard,
  startCreate,
  startFindByMobile,
  startLogin,
  verifySessionOtp,
} from './abha.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Staff-facing ABDM endpoints (registration desk, patient record). */
export const abdmRouter = Router();
abdmRouter.use(authenticate());

abdmRouter.get('/status', (req, res) => sendSuccess(req, res, { enabled: abdmEnabled(), mode: env.ABDM_MODE, hipId: abdmEnabled() ? abdmIds().hipId || null : null }));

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

// --- ABHA creation, find by mobile, login by Aadhaar / ABHA address (M1) ---
const ABHA_DESK = requirePermission('PATIENT.READ', 'PATIENT.UPDATE');
abdmRouter.get('/abha-sessions/info', ABHA_DESK, (req, res) => sendSuccess(req, res, abhaInfo()));
abdmRouter.post(
  '/abha-sessions/create',
  ABHA_DESK,
  wrap(async (req, res) => {
    const b = req.body ?? {};
    sendSuccess(req, res, await startCreate(req.auth!, { aadhaar: String(b.aadhaar ?? ''), consentAgreed: b.consentAgreed === true, consentVersion: str(b.consentVersion), patientId: str(b.patientId) }, req.requestId), 201);
  })
);
abdmRouter.post(
  '/abha-sessions/find',
  ABHA_DESK,
  wrap(async (req, res) => sendSuccess(req, res, await startFindByMobile(req.auth!, { mobile: String(req.body?.mobile ?? ''), patientId: str(req.body?.patientId) }, req.requestId), 201))
);
abdmRouter.post(
  '/abha-sessions/login',
  ABHA_DESK,
  wrap(async (req, res) => {
    const b = req.body ?? {};
    sendSuccess(req, res, await startLogin(req.auth!, { kind: b.kind, value: String(b.value ?? ''), method: b.method === 'aadhaar' ? 'aadhaar' : 'mobile', patientId: str(b.patientId) }, req.requestId), 201);
  })
);
abdmRouter.get('/abha-sessions/:id', ABHA_DESK, wrap(async (req, res) => sendSuccess(req, res, await getSession(req.auth!, req.params.id))));
abdmRouter.post(
  '/abha-sessions/:id/select',
  ABHA_DESK,
  wrap(async (req, res) => sendSuccess(req, res, await selectAccount(req.auth!, req.params.id, { index: Number(req.body?.index), method: req.body?.method === 'aadhaar' ? 'aadhaar' : 'mobile' }, req.requestId)))
);
abdmRouter.post('/abha-sessions/:id/resend', ABHA_DESK, wrap(async (req, res) => sendSuccess(req, res, await resendOtp(req.auth!, req.params.id, req.requestId))));
abdmRouter.post(
  '/abha-sessions/:id/verify',
  ABHA_DESK,
  wrap(async (req, res) => sendSuccess(req, res, await verifySessionOtp(req.auth!, req.params.id, { otp: String(req.body?.otp ?? ''), mobile: str(req.body?.mobile) }, req.requestId)))
);
abdmRouter.get('/abha-sessions/:id/suggestions', ABHA_DESK, wrap(async (req, res) => sendSuccess(req, res, await addressSuggestions(req.auth!, req.params.id))));
abdmRouter.post(
  '/abha-sessions/:id/address',
  ABHA_DESK,
  wrap(async (req, res) => sendSuccess(req, res, await chooseAddress(req.auth!, req.params.id, { abhaAddress: String(req.body?.abhaAddress ?? '') }, req.requestId)))
);
abdmRouter.get(
  '/abha-sessions/:id/card',
  ABHA_DESK,
  wrap(async (req, res) => {
    const card = await sessionCard(req.auth!, req.params.id, req.requestId);
    res.setHeader('Content-Type', card.contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="abha-card.${card.contentType === 'application/pdf' ? 'pdf' : card.contentType === 'image/jpeg' ? 'jpg' : 'png'}"`);
    res.status(200).end(card.bytes);
  })
);
abdmRouter.post(
  '/abha-sessions/:id/link',
  ABHA_DESK,
  wrap(async (req, res) =>
    sendSuccess(req, res, await linkSession(req.auth!, req.params.id, { patientId: str(req.body?.patientId), confirmMismatch: req.body?.confirmMismatch === true, reason: str(req.body?.reason) }, req.requestId))
  )
);
abdmRouter.post('/abha-sessions/:id/end', ABHA_DESK, wrap(async (req, res) => sendSuccess(req, res, await endSession(req.auth!, req.params.id))));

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
      await createConsentRequest(req.auth!, { patientId: b.patientId, purpose: str(b.purpose), hiTypes: Array.isArray(b.hiTypes) ? b.hiTypes.map(String) : [], from: String(b.from ?? ''), to: String(b.to ?? ''), expiryDays: b.expiryDays, expiryMinutes: b.expiryMinutes }, req.requestId),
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
      // One bridge serves every hospital: the gateway names the facility in X-HIP-ID / X-HIU-ID,
      // and the callback is handled inside that hospital. Without either header it runs unscoped
      // and the handler finds its hospital from the message it answers.
      const named = req.header('x-hip-id') || req.header('x-hiu-id');
      if (!named) return next();
      return hospitalIdForAbdmId(named).then((hospitalId) => {
        if (!hospitalId) {
          res.status(404).json({ error: { code: 'UNKNOWN_FACILITY', message: 'This bridge does not serve that facility' } });
          return;
        }
        runWithHospital(hospitalId, () => next());
      });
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

// P2/P3 — the patient app (PHR) acting as HIU: user-initiated linking, profile share, subscriptions
abdmCallbackRouter.post('/hiu/patient/care-context/on-discover', accepted((req) => onPhrDiscover(req.body ?? {})));
abdmCallbackRouter.post('/hiu/patient/care-context/on-init', accepted((req) => onPhrLinkInit(req.body ?? {})));
abdmCallbackRouter.post('/hiu/patient/care-context/on-confirm', accepted((req) => onPhrLinkConfirm(req.body ?? {})));
abdmCallbackRouter.post('/hiu/patient/on-share', accepted((req) => onPhrShare(req.body ?? {})));
abdmCallbackRouter.post('/hiu/hiecm/subscription-requests/on-init', accepted((req) => onSubscriptionInit(req.body ?? {})));
abdmCallbackRouter.post('/hiu/subscription-requests/on-init', accepted((req) => onSubscriptionInit(req.body ?? {})));
abdmCallbackRouter.post('/hiu/subscription-requests/hiu/notify', accepted((req) => onSubscriptionRequestNotify(req.header('REQUEST-ID'), req.body ?? {})));
abdmCallbackRouter.post('/hiu/subscription/notify', accepted((req) => onSubscriptionEvent(req.header('REQUEST-ID'), req.body ?? {})));
