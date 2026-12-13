/**
 * /api/v1/me/abha — the patient app as an ABDM PHR application (milestones P1-P4).
 * Mounted on the signed-in patient router, so every call is a hospital patient account. The
 * patient's ABHA token travels in the X-ABHA-Token header (the app keeps it in secure storage).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { sendSuccess } from '../../../middleware/response-envelope.js';
import { rateLimit } from '../../../middleware/rate-limit.js';
import { hfrDistricts, hfrStates } from './registry.service.js';
import * as phr from './phr.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);
const pid = (req: Request) => req.auth!.patientId as string;
const tok = (req: Request) => req.get('x-abha-token') || undefined;
const rid = (req: Request) => req.requestId;
const send = (fn: (req: Request) => Promise<unknown> | unknown, status?: number) => wrap(async (req, res) => sendSuccess(req, res, await fn(req), status));

// OTPs: per number/identifier and per IP (ABDM limits again on its side).
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 8, maxPerIp: 200, keyPrefix: 'phr-otp', keyFromBody: 'value' });
const verifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, maxPerIp: 300, keyPrefix: 'phr-verify', keyFromBody: 'txnId' });

export const phrRouter = Router();

phrRouter.get('/info', send(() => phr.phrInfo()));

// P1 — login
phrRouter.post('/login/search', otpLimiter, send((req) => phr.searchAddress(req.body ?? {})));
phrRouter.post('/login/otp', otpLimiter, send((req) => phr.loginRequestOtp(req.body ?? {})));
phrRouter.post('/login/verify', verifyLimiter, send((req) => phr.loginVerify(req.body ?? {})));
phrRouter.post('/login/user', verifyLimiter, send((req) => phr.verifyUser(req.body ?? {})));
phrRouter.post('/session/refresh', send((req) => phr.refreshSession(req.body ?? {})));
phrRouter.post('/session/logout', send((req) => phr.logout(tok(req))));

// P1 — registration
phrRouter.post('/register/otp', rateLimit({ windowMs: 15 * 60 * 1000, max: 8, maxPerIp: 200, keyPrefix: 'phr-enrol', keyFromBody: 'mobile' }), send((req) => phr.enrolRequestOtp(req.body ?? {})));
phrRouter.post('/register/verify', verifyLimiter, send((req) => phr.enrolVerifyOtp(req.body ?? {})));
phrRouter.post('/register/suggestions', send((req) => phr.enrolSuggestions(req.body ?? {})));
phrRouter.get('/register/available', send((req) => phr.addressAvailable({ abhaAddress: req.query.abhaAddress })));
phrRouter.post('/register', send((req) => phr.enrol(pid(req), req.body ?? {}, rid(req)), 201));
phrRouter.get('/states', send(() => hfrStates()));
phrRouter.get('/states/:code/districts', send((req) => hfrDistricts(String(req.params.code))));

// P2 — profile
phrRouter.get('/profile', send((req) => phr.profile(tok(req))));
phrRouter.patch('/profile', send((req) => phr.updateProfile(tok(req), req.body ?? {})));
phrRouter.post('/profile/otp', otpLimiter, send((req) => phr.profileRequestOtp(tok(req), req.body ?? {})));
phrRouter.post('/profile/verify', verifyLimiter, send((req) => phr.profileVerifyOtp(tok(req), req.body ?? {}, pid(req), rid(req))));
phrRouter.post('/profile/password', send((req) => phr.changePassword(tok(req), req.body ?? {}, pid(req), rid(req))));
phrRouter.post('/profile/email-link', otpLimiter, send((req) => phr.emailVerificationLink(tok(req), req.body ?? {})));
phrRouter.get('/profile/card', send((req) => phr.card(tok(req), 'card')));
phrRouter.get('/profile/qr', send((req) => phr.card(tok(req), 'qr')));

// P2 — facilities and linking
phrRouter.get('/providers', send((req) => phr.searchProviders({ name: req.query.name, stateCode: req.query.stateCode, districtCode: req.query.districtCode })));
phrRouter.get('/programs', send(() => phr.governmentPrograms()));
phrRouter.get('/links', send((req) => phr.linkedFacilities(tok(req))));
phrRouter.post('/discover', send((req) => phr.discover(tok(req), pid(req), req.body ?? {}), 202));
phrRouter.post('/link/init', send((req) => phr.linkInit(tok(req), pid(req), req.body ?? {}), 202));
phrRouter.post('/link/confirm', verifyLimiter, send((req) => phr.linkConfirm(tok(req), pid(req), req.body ?? {}, rid(req)), 202));
phrRouter.get('/requests/:id', send((req) => phr.gatewayRequest(pid(req), String(req.params.id))));

// P2 — Scan & Share
phrRouter.post('/share', send((req) => phr.share(tok(req), pid(req), req.body ?? {}, rid(req)), 202));
phrRouter.get('/share/history', send((req) => phr.shareHistory(tok(req))));

// P2 — consents
phrRouter.get('/consents/requests', send((req) => phr.consentRequests(tok(req), req.query.status)));
phrRouter.get('/consents/requests/:id', send((req) => phr.consentRequest(tok(req), req.params.id)));
phrRouter.post('/consents/requests/:id/approve', send((req) => phr.approveConsent(tok(req), pid(req), req.params.id, req.body ?? {}, rid(req))));
phrRouter.post('/consents/requests/:id/deny', send((req) => phr.denyConsent(tok(req), pid(req), req.params.id, req.body ?? {}, rid(req))));
phrRouter.get('/consents/artefacts', send((req) => phr.consentArtefacts(tok(req), req.query.status)));
phrRouter.get('/consents/artefacts/:id', send((req) => phr.consentArtefact(tok(req), req.params.id)));
phrRouter.post('/consents/revoke', send((req) => phr.revokeConsents(tok(req), pid(req), req.body ?? {}, rid(req))));

// P3 — subscriptions and auto-approval
phrRouter.get('/subscriptions/requests', send((req) => phr.subscriptionRequests(tok(req), req.query.status)));
phrRouter.get('/subscriptions/requests/:id', send((req) => phr.subscriptionRequest(tok(req), req.params.id)));
phrRouter.post('/subscriptions/requests/:id/approve', send((req) => phr.approveSubscription(tok(req), pid(req), req.params.id, req.body ?? {}, rid(req))));
phrRouter.post('/subscriptions/requests/:id/deny', send((req) => phr.denySubscription(tok(req), pid(req), req.params.id, req.body ?? {}, rid(req))));
phrRouter.get('/subscriptions/:id', send((req) => phr.subscription(tok(req), req.params.id)));
phrRouter.put('/subscriptions/:id', send((req) => phr.editSubscription(tok(req), pid(req), req.params.id, req.body ?? {}, rid(req))));
phrRouter.post('/subscriptions/:id/enable', send((req) => phr.setSubscriptionActive(tok(req), pid(req), req.params.id, true, rid(req))));
phrRouter.post('/subscriptions/:id/disable', send((req) => phr.setSubscriptionActive(tok(req), pid(req), req.params.id, false, rid(req))));
phrRouter.post('/auto-approvals', send((req) => phr.addAutoApproval(tok(req), pid(req), req.body ?? {}, rid(req)), 201));
phrRouter.post('/auto-approvals/:id/enable', send((req) => phr.setAutoApprovalActive(tok(req), pid(req), req.params.id, true, rid(req))));
phrRouter.post('/auto-approvals/:id/disable', send((req) => phr.setAutoApprovalActive(tok(req), pid(req), req.params.id, false, rid(req))));

// P3 — records fetched for the patient
phrRouter.post('/records/pull', send((req) => phr.pullRecords(tok(req), pid(req), req.body ?? {}, rid(req)), 202));
phrRouter.get('/records', send((req) => phr.myRecords(pid(req), typeof req.query.abhaAddress === 'string' ? req.query.abhaAddress : null)));
phrRouter.get('/records/:id', send((req) => phr.myRecord(pid(req), String(req.params.id), rid(req))));
phrRouter.get('/hospital-subscriptions', send((req) => phr.mySubscriptions(pid(req))));

// P4 — health lockers
phrRouter.get('/lockers/available', send(() => phr.availableLockers()));
phrRouter.get('/lockers', send((req) => phr.myLockers(tok(req))));
phrRouter.get('/lockers/:id', send((req) => phr.lockerSettings(tok(req), req.params.id)));
phrRouter.post('/lockers/setup', send((req) => phr.setupLocker(tok(req), pid(req), rid(req)), 201));
