import { Router, Request, Response, NextFunction } from 'express';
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
