/**
 * ABDM milestone 3 — this hospital as a Health Information User (HIU): a doctor asks a
 * patient (through their consent manager) for records held at other facilities.
 *
 *   consent request init -> on-init (consent request id)
 *   patient approves in their PHR app -> hiu/notify (GRANTED + artefact ids) -> on-notify
 *   fetch each artefact -> on-fetch (details) -> health-information request with our
 *   Fidelius key -> on-request (transaction id) -> the HIP pushes encrypted documents to our
 *   data-push URL -> we decrypt, store and notify the gateway.
 * Received data is erased when the consent's dataEraseAt passes or the consent is revoked.
 */
import { createHash, randomUUID } from 'node:crypto';
import { prisma, Prisma, runWithHospital, runAsSystem } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, NotFoundError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { IntegrationError } from '../http.js';
import { completeByCorrelation, enqueue, registerHandler, registerMaintenance, setCorrelation } from '../outbox.js';
import { abdmEnabled, gatewayPost, hiuId } from './client.js';
import { replyToGateway, storeConsent, type ConsentDetail } from './hip.service.js';
import * as fidelius from './fidelius.js';

export const HI_TYPES = ['OPConsultation', 'Prescription', 'DiagnosticReport', 'DischargeSummary', 'ImmunizationRecord', 'HealthDocumentRecord', 'WellnessRecord', 'Invoice'] as const;
/** ABDM purpose of use codes. */
export const PURPOSES: Record<string, string> = {
  CAREMGT: 'Care Management',
  BTG: 'Break the Glass',
  PUBHLTH: 'Public Health',
  HPAYMT: 'Healthcare Payment',
  DSRCH: 'Disease Specific Healthcare Research',
  PATRQT: 'Self Requested',
};
const HIU_HEADERS = () => ({ 'X-HIU-ID': hiuId() });
const iso = (d: Date) => d.toISOString();
const actor = (auth: AuthContext) => ({ id: auth.userId, type: 'USER' as const, department: auth.department || undefined });

function requireOn() {
  if (!abdmEnabled()) throw new ConflictError('ABDM is not switched on for this hospital');
}

let pushUrlOverride: string | null = null;
/** Tests only: the API listens on a random port there. */
export function setDataPushUrlForTests(url: string | null) {
  pushUrlOverride = url;
}
export function dataPushUrl() {
  if (pushUrlOverride) return pushUrlOverride;
  const base = (env.PUBLIC_BASE_URL ?? env.API_URL).replace(/\/$/, '');
  return `${base}/api/v1/abdm/hiu/data-push`;
}

// ---------------------------------------------------------------------------
// Consent request (doctor)
// ---------------------------------------------------------------------------

export async function createConsentRequest(
  auth: AuthContext,
  input: { patientId: string; purpose?: string; hiTypes: string[]; from: string; to: string; expiryDays?: number; expiryMinutes?: number },
  requestId?: string
) {
  requireOn();
  const purpose = input.purpose ?? 'CAREMGT';
  if (!PURPOSES[purpose]) throw new ValidationError('Unknown purpose of use');
  const types = [...new Set(input.hiTypes ?? [])];
  if (!types.length || types.some((t) => !(HI_TYPES as readonly string[]).includes(t))) throw new ValidationError(`hiTypes must be some of ${HI_TYPES.join(', ')}`);
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new ValidationError('Give a valid date range (from before to)');
  if (to > new Date(Date.now() + 86_400_000)) throw new ValidationError('The date range cannot end in the future');
  // Minutes are for short-lived consents (the ABDM sandbox checks expiry with a 2-minute consent).
  const minutes = input.expiryMinutes != null && Number.isFinite(Number(input.expiryMinutes))
    ? Math.min(Math.max(Math.round(Number(input.expiryMinutes)), 2), 90 * 1440)
    : Math.min(Math.max(Number(input.expiryDays ?? 7), 1), 90) * 1440;
  const dataEraseAt = new Date(Date.now() + minutes * 60_000);

  const p = await prisma.patient.findUnique({ where: { id: input.patientId }, include: { identifiers: true } });
  if (!p || p.deletedAt) throw new NotFoundError('Patient not found');
  const abhaAddress = p.identifiers.find((i) => i.type === 'ABHA_ADDRESS')?.value;
  if (!abhaAddress) throw new ConflictError('Link the patient’s ABHA address first; consent is asked through it');
  const user = await prisma.user.findUnique({ where: { id: auth.userId }, select: { fullName: true, username: true } });
  const requesterName = user?.fullName || user?.username || 'Doctor';

  const gwRequestId = randomUUID();
  const row = await prisma.abdmConsentRequest.create({
    data: { requestId: gwRequestId, patientId: p.id, abhaAddress, purposeCode: purpose, hiTypes: types, dateFrom: from, dateTo: to, dataEraseAt, requesterName, requestedById: auth.userId },
  });
  await enqueue({ target: 'ABDM', kind: 'ABDM_CONSENT_INIT', payload: { consentRequestRowId: row.id }, dedupeKey: `abdm-cinit:${row.id}`, patientId: p.id, createdById: auth.userId, maxAttempts: 5 });
  await auditService.logEvent({ actor: actor(auth), action: 'ABDM_CONSENT_REQUESTED', resource: 'Patient', resourceId: p.id, requestId: requestId || 'abdm', metadata: { purpose, hiTypes: types, from: iso(from), to: iso(to) } });
  return publicConsentRequest(row);
}

/**
 * A consent request raised for the patient themselves (PHR app "pull records", or a
 * subscription / health-locker event). Purpose "Self Requested"; data kept 30 days in the app.
 */
export async function createPatientConsentRequest(
  input: { patientId: string; abhaAddress: string; source: 'PATIENT' | 'SUBSCRIPTION'; hiTypes: string[]; from: string; to: string; hipId?: string | null; careContexts?: { patientReference: string; careContextReference: string }[]; requesterName: string },
  dedupeKey?: string
) {
  requireOn();
  const types = [...new Set(input.hiTypes)].filter((t) => (HI_TYPES as readonly string[]).includes(t));
  if (!types.length) throw new ValidationError('Choose record types');
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new ValidationError('Give a valid date range (from before to)');
  const row = await prisma.abdmConsentRequest.create({
    data: {
      requestId: randomUUID(),
      patientId: input.patientId,
      abhaAddress: input.abhaAddress,
      purposeCode: 'PATRQT',
      hiTypes: types,
      dateFrom: from,
      dateTo: to,
      dataEraseAt: new Date(Date.now() + 30 * 86_400_000),
      requesterName: input.requesterName.slice(0, 100) || 'Self',
      requestedById: `patient:${input.patientId}`,
      source: input.source,
      hipId: input.hipId ?? null,
      careContexts: input.careContexts?.length ? (input.careContexts as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });
  await enqueue({ target: 'ABDM', kind: 'ABDM_CONSENT_INIT', payload: { consentRequestRowId: row.id }, dedupeKey: dedupeKey ?? `abdm-cinit:${row.id}`, patientId: input.patientId, maxAttempts: 5 });
  return publicConsentRequest(row);
}

registerHandler('ABDM_CONSENT_INIT', async (payload: { consentRequestRowId: string }, message) => {
  const r = await prisma.abdmConsentRequest.findUnique({ where: { id: payload.consentRequestRowId } });
  if (!r) throw new IntegrationError('Consent request no longer exists', false);
  // The on-init callback quotes this request id; it stays the same across retries.
  await setCorrelation(message.id, r.requestId);
  await gatewayPost(
    '/consent/v3/request/init',
    {
      consent: {
        purpose: { text: PURPOSES[r.purposeCode], code: r.purposeCode, refUri: 'www.abdm.gov.in' },
        patient: { id: r.abhaAddress },
        hiu: { id: hiuId() },
        ...(r.hipId ? { hip: { id: r.hipId } } : {}),
        ...(Array.isArray(r.careContexts) && r.careContexts.length ? { careContexts: r.careContexts } : {}),
        requester:
          r.source === 'STAFF'
            ? { name: r.requesterName, identifier: { type: 'REGNO', value: r.requestedById, system: 'https://www.mciindia.org' } }
            : { name: r.requesterName, identifier: { type: 'ABHA_ADDRESS', value: r.abhaAddress, system: 'https://abdm.gov.in' } },
        hiTypes: r.hiTypes,
        permission: {
          accessMode: 'VIEW',
          dateRange: { from: iso(r.dateFrom), to: iso(r.dateTo) },
          dataEraseAt: iso(r.dataEraseAt),
          frequency: { unit: 'HOUR', value: 1, repeats: 0 },
        },
      },
    },
    HIU_HEADERS(),
    r.requestId
  );
  return { status: 'AWAITING_CALLBACK', correlationId: r.requestId };
});

type GwErr = { code?: string | number; message?: string } | null | undefined;
const errText = (e: GwErr) => (e ? `ABDM error${e.code ? ` ${e.code}` : ''}: ${e.message ?? 'unknown'}` : '');

export async function onConsentInit(body: { consentRequest?: { id?: string }; error?: GwErr; response?: { requestId?: string } }) {
  const rid = body.response?.requestId;
  if (!rid) throw new ValidationError('response.requestId is required');
  const r = await prisma.abdmConsentRequest.findUnique({ where: { requestId: rid } });
  if (!r) return;
  if (body.error || !body.consentRequest?.id) {
    const text = errText(body.error) || 'No consent request id in the answer';
    await prisma.abdmConsentRequest.update({ where: { id: r.id }, data: { status: 'ERROR', lastError: text.slice(0, 300) } });
    await completeByCorrelation(rid, { ok: false, error: text, retryable: false });
    return;
  }
  await prisma.abdmConsentRequest.update({ where: { id: r.id }, data: { consentRequestId: body.consentRequest.id, status: 'REQUESTED', lastError: null } });
  await completeByCorrelation(rid, { ok: true, result: { consentRequestId: body.consentRequest.id } });
}

/** Doctor's "check status" button. */
export async function refreshConsentStatus(auth: AuthContext, id: string) {
  requireOn();
  const r = await prisma.abdmConsentRequest.findUnique({ where: { id } });
  if (!r) throw new NotFoundError('Consent request not found');
  if (!r.consentRequestId) throw new ConflictError('ABDM has not acknowledged this request yet');
  await enqueue({ target: 'ABDM', kind: 'ABDM_CONSENT_STATUS', payload: { consentRequestId: r.consentRequestId }, patientId: r.patientId, createdById: auth.userId, maxAttempts: 3 });
  return publicConsentRequest(r);
}

registerHandler('ABDM_CONSENT_STATUS', async (payload: { consentRequestId: string }, message) => {
  const requestId = randomUUID();
  await setCorrelation(message.id, requestId);
  await gatewayPost('/consent/v3/request/status', { consentRequestId: payload.consentRequestId }, HIU_HEADERS(), requestId);
  return { status: 'AWAITING_CALLBACK', correlationId: requestId };
});

const FINAL = new Set(['DENIED', 'EXPIRED', 'REVOKED']);

async function applyConsentRequestStatus(consentRequestId: string, status: string, artefacts: { id?: string }[]) {
  const r = await prisma.abdmConsentRequest.findUnique({ where: { consentRequestId } });
  if (!r) return null;
  await prisma.abdmConsentRequest.update({ where: { id: r.id }, data: { status } });
  if (status === 'GRANTED') {
    for (const a of artefacts) {
      if (!a.id) continue;
      await prisma.abdmConsent.upsert({
        where: { role_consentId: { role: 'HIU', consentId: a.id } },
        update: {},
        create: { role: 'HIU', consentId: a.id, consentRequestId, patientId: r.patientId, abhaAddress: r.abhaAddress, status: 'GRANTED', hiTypes: r.hiTypes, dataEraseAt: r.dataEraseAt },
      });
      await enqueue({ target: 'ABDM', kind: 'ABDM_CONSENT_FETCH', payload: { consentId: a.id }, dedupeKey: `abdm-cfetch:${a.id}`, patientId: r.patientId, maxAttempts: 5 });
    }
  }
  if (FINAL.has(status)) await eraseForConsentRequest(consentRequestId, status);
  return r;
}

export async function onConsentStatus(body: { consentRequest?: { id?: string; status?: string; consentArtefacts?: { id?: string }[] }; error?: GwErr; response?: { requestId?: string } }) {
  const rid = body.response?.requestId;
  if (!rid) throw new ValidationError('response.requestId is required');
  if (body.error || !body.consentRequest?.id || !body.consentRequest.status) {
    await completeByCorrelation(rid, { ok: false, error: errText(body.error) || 'Incomplete status answer', retryable: false });
    return;
  }
  await applyConsentRequestStatus(body.consentRequest.id, body.consentRequest.status, body.consentRequest.consentArtefacts ?? []);
  await completeByCorrelation(rid, { ok: true, result: { status: body.consentRequest.status } });
}

/** The consent manager tells us the patient decided (or later revoked / it expired). */
export async function onHiuConsentNotify(
  requestId: string | undefined,
  body: { notification?: { consentRequestId?: string; status?: string; consentArtefacts?: { id?: string }[] } }
) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const n = body.notification;
  if (!n?.status) throw new ValidationError('notification.status is required');
  const artefacts = n.consentArtefacts ?? [];
  let patientId: string | null = null;
  if (n.consentRequestId) {
    patientId = (await applyConsentRequestStatus(n.consentRequestId, n.status, artefacts))?.patientId ?? null;
  }
  if (n.status !== 'GRANTED') {
    // Revocation or expiry of individual artefacts: erase what we received under them.
    for (const a of artefacts) if (a.id) await eraseConsent('HIU', a.id, n.status);
  }
  await auditService.logEvent({ actor: { id: 'abdm-gateway', type: 'SYSTEM' }, action: 'ABDM_CONSENT_NOTIFIED', resource: 'Patient', resourceId: patientId ?? 'unknown', requestId, metadata: { role: 'HIU', status: n.status, artefacts: artefacts.length } });
  if (artefacts.length) {
    await replyToGateway(
      '/consent/v3/request/hiu/on-notify',
      { acknowledgement: artefacts.filter((a) => a.id).map((a) => ({ consentId: a.id!, status: 'OK' })), response: { requestId } },
      { dedupeKey: `abdm-hiucn:${requestId}`, patientId, headers: HIU_HEADERS() }
    );
  }
}

registerHandler('ABDM_CONSENT_FETCH', async (payload: { consentId: string }, message) => {
  const requestId = randomUUID();
  await setCorrelation(message.id, requestId);
  await gatewayPost('/consent/v3/fetch', { consentId: payload.consentId }, HIU_HEADERS(), requestId);
  return { status: 'AWAITING_CALLBACK', correlationId: requestId };
});

export async function onConsentFetch(body: { consent?: { status?: string; consentDetail?: ConsentDetail; signature?: string }; error?: GwErr; response?: { requestId?: string } }) {
  const rid = body.response?.requestId;
  if (!rid) throw new ValidationError('response.requestId is required');
  const d = body.consent?.consentDetail;
  if (body.error || !d?.consentId) {
    await completeByCorrelation(rid, { ok: false, error: errText(body.error) || 'No consent detail in the answer', retryable: true });
    return;
  }
  const existing = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIU', consentId: d.consentId } } });
  if (!existing) return; // not an artefact we were told about
  const status = body.consent?.status ?? 'GRANTED';
  const c = await storeConsent('HIU', status, d.consentId, d, body.consent?.signature, { patientId: existing.patientId });
  await completeByCorrelation(rid, { ok: true, result: { status } });
  if (status === 'GRANTED') {
    await enqueue({ target: 'ABDM', kind: 'ABDM_HI_REQUEST', payload: { consentRowId: c.id }, dedupeKey: `abdm-hireqout:${c.id}:1`, patientId: c.patientId, maxAttempts: 5 });
  }
}

// ---------------------------------------------------------------------------
// Health information request (HIU -> gateway -> HIP)
// ---------------------------------------------------------------------------

registerHandler('ABDM_HI_REQUEST', async (payload: { consentRowId: string }, message) => {
  const c = await prisma.abdmConsent.findUnique({ where: { id: payload.consentRowId } });
  if (!c || c.role !== 'HIU') throw new IntegrationError('Consent no longer exists', false);
  if (c.status !== 'GRANTED') throw new IntegrationError(`Consent is ${c.status.toLowerCase()}`, false);
  if (c.dataEraseAt && c.dataEraseAt < new Date()) throw new IntegrationError('Consent has expired', false);
  const keys = fidelius.generateKeyMaterial();
  const requestId = randomUUID();
  const { _received, _pages, ...detail } = ((c.detail as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
  void _received;
  void _pages;
  await prisma.abdmConsent.update({
    where: { id: c.id },
    data: { keyPrivate: keys.privateKey, keyNonce: keys.nonce, transferStatus: 'REQUESTED', transferError: null, transactionId: null, detail: detail as Prisma.InputJsonValue },
  });
  await setCorrelation(message.id, requestId);
  await gatewayPost(
    '/data-flow/v3/health-information/request',
    {
      hiRequest: {
        consent: { id: c.consentId },
        dateRange: { from: (c.dateFrom ?? new Date(0)).toISOString(), to: (c.dateTo ?? new Date()).toISOString() },
        dataPushUrl: dataPushUrl(),
        keyMaterial: {
          cryptoAlg: 'ECDH',
          curve: 'Curve25519',
          dhPublicKey: { expiry: (c.dataEraseAt ?? new Date(Date.now() + 86_400_000)).toISOString(), parameters: 'Curve25519/32byte random key', keyValue: keys.x509PublicKey },
          nonce: keys.nonce,
        },
      },
    },
    HIU_HEADERS(),
    requestId
  );
  return { status: 'AWAITING_CALLBACK', correlationId: requestId, result: { consentId: c.consentId } };
});

export async function onHiRequestAck(body: { hiRequest?: { transactionId?: string; sessionStatus?: string }; error?: GwErr; response?: { requestId?: string } }) {
  const rid = body.response?.requestId;
  if (!rid) throw new ValidationError('response.requestId is required');
  const msg = await prisma.integrationMessage.findUnique({ where: { correlationId: rid } });
  if (!msg || msg.kind !== 'ABDM_HI_REQUEST') return;
  const consentRowId = (msg.payload as { consentRowId: string }).consentRowId;
  if (body.error || !body.hiRequest?.transactionId) {
    const text = errText(body.error) || 'No transaction id in the answer';
    await prisma.abdmConsent.update({ where: { id: consentRowId }, data: { transferStatus: 'FAILED', transferError: text.slice(0, 300) } });
    await completeByCorrelation(rid, { ok: false, error: text, retryable: false });
    return;
  }
  await prisma.abdmConsent.update({ where: { id: consentRowId }, data: { transactionId: body.hiRequest.transactionId, transferStatus: 'ACKNOWLEDGED' } });
  await completeByCorrelation(rid, { ok: true, result: { transactionId: body.hiRequest.transactionId } });
}

// ---------------------------------------------------------------------------
// Data push from the HIP: decrypt, store, notify
// ---------------------------------------------------------------------------

interface PushBody {
  pageNumber?: number;
  pageCount?: number;
  transactionId?: string;
  entries?: { content?: string; media?: string; checksum?: string; careContextReference?: string; link?: string }[];
  keyMaterial?: { dhPublicKey?: { keyValue?: string }; nonce?: string };
}

/**
 * Receives one page of encrypted records. Not authenticated by a token (ABDM does not sign
 * pushes); it is safe because it only accepts a transaction we started and data that decrypts
 * with the key we generated for it.
 */
/** Records pushed for one of our consents are stored in the hospital that asked for them. */
export async function receiveDataPush(body: PushBody) {
  const owner = body?.transactionId
    ? await runAsSystem(() => prisma.abdmConsent.findUnique({ where: { transactionId: body.transactionId }, select: { hospitalId: true } }))
    : null;
  return owner ? runWithHospital(owner.hospitalId, () => receiveDataPushIn(body)) : receiveDataPushIn(body);
}

async function receiveDataPushIn(body: PushBody) {
  if (!body.transactionId || !Array.isArray(body.entries)) throw new ValidationError('transactionId and entries are required');
  const c = await prisma.abdmConsent.findUnique({ where: { transactionId: body.transactionId } });
  if (!c || c.role !== 'HIU' || !c.keyPrivate || !c.keyNonce) throw new NotFoundError('Unknown transaction');
  if (c.status !== 'GRANTED') throw new ConflictError('Consent is no longer granted');
  const senderKey = body.keyMaterial?.dhPublicKey?.keyValue;
  const senderNonce = body.keyMaterial?.nonce;
  if (!senderKey || !senderNonce) throw new ValidationError('keyMaterial is required');

  const statuses: { careContextReference: string; hiStatus: string; description: string }[] = [];
  let stored = 0;
  for (const e of body.entries) {
    const ref = String(e.careContextReference ?? '');
    if (!e.content) {
      statuses.push({ careContextReference: ref, hiStatus: 'ERRORED', description: e.link ? 'Linked content is not supported' : 'Empty entry' });
      continue;
    }
    let plain: string;
    let content: Prisma.InputJsonValue;
    try {
      plain = fidelius.decrypt({ encryptedData: e.content, requesterNonce: c.keyNonce, senderNonce, requesterPrivateKey: c.keyPrivate, senderPublicKey: senderKey });
      content = JSON.parse(plain);
    } catch {
      statuses.push({ careContextReference: ref, hiStatus: 'ERRORED', description: 'Could not decrypt' });
      continue;
    }
    const sum = createHash('md5').update(plain).digest();
    const checksumOk = !!e.checksum && (e.checksum.toLowerCase() === sum.toString('hex') || e.checksum === sum.toString('base64'));
    await prisma.abdmHealthRecord.upsert({
      where: { transactionId_careContextReference: { transactionId: body.transactionId, careContextReference: ref } },
      update: { content, checksumOk, media: e.media ?? 'application/fhir+json' },
      create: { consentRowId: c.id, transactionId: body.transactionId, careContextReference: ref, hipId: c.hipId, media: e.media ?? 'application/fhir+json', content, checksumOk },
    });
    stored++;
    statuses.push({ careContextReference: ref, hiStatus: 'OK', description: 'Received' });
  }
  // Pages may be numbered from 0 or 1; the transfer is complete once every page has arrived.
  const pages = Math.max(1, Number(body.pageCount ?? 1));
  const meta = ((c.detail as { _received?: typeof statuses; _pages?: number[] } | null) ?? {}) as { _received?: typeof statuses; _pages?: number[] };
  const seenPages = [...new Set([...(meta._pages ?? []), Number(body.pageNumber ?? 0)])];
  const last = seenPages.length >= pages;
  const prev = meta._received ?? [];
  const all = [...prev.filter((p) => !statuses.some((s) => s.careContextReference === p.careContextReference)), ...statuses];
  await prisma.abdmConsent.update({
    where: { id: c.id },
    data: {
      detail: { ...((c.detail as object | null) ?? {}), _received: all, _pages: seenPages } as Prisma.InputJsonValue,
      ...(last ? { transferStatus: 'TRANSFERRED', keyPrivate: null, keyNonce: null } : {}),
    },
  });
  if (last) {
    const ok = all.some((s) => s.hiStatus === 'OK');
    await replyToGateway(
      '/data-flow/v3/health-information/notify',
      {
        notification: {
          consentId: c.consentId,
          transactionId: body.transactionId,
          doneAt: new Date().toISOString(),
          notifier: { type: 'HIU', id: hiuId() },
          statusNotification: {
            sessionStatus: ok ? 'TRANSFERRED' : 'FAILED',
            hipId: c.hipId ?? '',
            statusResponses: all.map((s) => ({ careContextReference: s.careContextReference, hiStatus: s.hiStatus === 'OK' ? 'OK' : 'ERRORED', description: s.description })),
          },
        },
      },
      { dedupeKey: `abdm-hiunotify:${body.transactionId}`, patientId: c.patientId, headers: HIU_HEADERS() }
    );
    await auditService.logEvent({ actor: { id: 'abdm-gateway', type: 'SYSTEM' }, action: 'ABDM_RECORDS_RECEIVED', resource: 'Patient', resourceId: c.patientId ?? 'unknown', requestId: body.transactionId, metadata: { consentId: c.consentId, hipId: c.hipId, received: all.filter((s) => s.hiStatus === 'OK').length } });
  }
  return { stored, errored: statuses.length - stored };
}

// ---------------------------------------------------------------------------
// Erasure
// ---------------------------------------------------------------------------

async function eraseConsent(role: 'HIU', consentId: string, status: string) {
  const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role, consentId } } });
  if (!c) return 0;
  const { count } = await prisma.abdmHealthRecord.deleteMany({ where: { consentRowId: c.id } });
  await prisma.abdmConsent.update({ where: { id: c.id }, data: { status, keyPrivate: null, keyNonce: null } });
  return count;
}

async function eraseForConsentRequest(consentRequestId: string, status: string) {
  const rows = await prisma.abdmConsent.findMany({ where: { role: 'HIU', consentRequestId }, select: { consentId: true } });
  for (const r of rows) await eraseConsent('HIU', r.consentId, status);
}

/** Deletes received records whose consent allowed keeping them only until dataEraseAt. */
export async function eraseExpiredHealthData() {
  const due = await prisma.abdmConsent.findMany({ where: { role: 'HIU', dataEraseAt: { lt: new Date() }, status: { not: 'EXPIRED' } }, select: { consentId: true } });
  let n = 0;
  for (const c of due) n += await eraseConsent('HIU', c.consentId, 'EXPIRED');
  return n;
}
registerMaintenance('abdm-erase-expired', 10 * 60_000, eraseExpiredHealthData);

// ---------------------------------------------------------------------------
// Reading (doctor)
// ---------------------------------------------------------------------------

const publicConsentRequest = (r: { id: string; status: string; purposeCode: string; hiTypes: string[]; dateFrom: Date; dateTo: Date; dataEraseAt: Date; requesterName: string; lastError: string | null; createdAt: Date; consentRequestId: string | null }) => ({
  id: r.id,
  status: r.status,
  purpose: r.purposeCode,
  purposeText: PURPOSES[r.purposeCode] ?? r.purposeCode,
  hiTypes: r.hiTypes,
  from: iso(r.dateFrom),
  to: iso(r.dateTo),
  dataEraseAt: iso(r.dataEraseAt),
  requesterName: r.requesterName,
  consentRequestId: r.consentRequestId,
  lastError: r.lastError,
  createdAt: iso(r.createdAt),
});

/** Short readable summary of a FHIR document bundle for the list view. */
export function summariseBundle(b: any) {
  const entries: any[] = Array.isArray(b?.entry) ? b.entry.map((e: any) => e.resource).filter(Boolean) : [];
  const comp = entries.find((r) => r.resourceType === 'Composition');
  const org = entries.find((r) => r.resourceType === 'Organization');
  const sections = Array.isArray(comp?.section)
    ? comp.section.map((s: any) => ({
        title: String(s.title ?? 'Section'),
        items: (Array.isArray(s.entry) ? s.entry : [])
          .map((e: any) => entries.find((r) => r.id && String(e.reference ?? '').endsWith(r.id)))
          .filter(Boolean)
          .map(describeResource)
          .filter(Boolean)
          .slice(0, 50),
      }))
    : [];
  // Unstructured content (scanned reports, PDFs) arrives as attachments; the full document has them.
  const attachments = entries.reduce((n, r) => n + (r.resourceType === 'Binary' ? 1 : r.resourceType === 'DocumentReference' ? (Array.isArray(r.content) ? r.content.filter((c: any) => c?.attachment?.data || c?.attachment?.url).length : 0) : 0), 0);
  return { title: String(comp?.title ?? comp?.type?.text ?? 'Health record'), date: comp?.date ?? b?.timestamp ?? null, facility: org?.name ?? null, sections, attachments };
}

function describeResource(r: any): string | null {
  const cc = (c: any) => c?.text ?? c?.coding?.[0]?.display ?? c?.coding?.[0]?.code ?? '';
  switch (r.resourceType) {
    case 'Condition':
      return `Condition: ${cc(r.code)}`;
    case 'Observation': {
      const v = r.valueQuantity ? `${r.valueQuantity.value} ${r.valueQuantity.unit ?? ''}`.trim() : r.valueString ?? cc(r.valueCodeableConcept);
      return `${cc(r.code)}: ${v ?? ''}`.trim();
    }
    case 'MedicationRequest':
      return `Medicine: ${cc(r.medicationCodeableConcept)}${r.dosageInstruction?.[0]?.text ? ` — ${r.dosageInstruction[0].text}` : ''}`;
    case 'DiagnosticReport':
      return `Report: ${cc(r.code)}${r.conclusion ? ` — ${r.conclusion}` : ''}`;
    case 'AllergyIntolerance':
      return `Allergy: ${cc(r.code)}`;
    case 'Procedure':
      return `Procedure: ${cc(r.code)}`;
    case 'CarePlan':
      return `Plan: ${r.description ?? r.title ?? ''}`;
    case 'DocumentReference':
      return `Document: ${r.description ?? cc(r.type)}`;
    default:
      return r.resourceType ? `${r.resourceType}` : null;
  }
}

export async function patientExternalRecords(auth: AuthContext, patientId: string, requestId?: string) {
  const [requests, consents] = await Promise.all([
    prisma.abdmConsentRequest.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.abdmConsent.findMany({ where: { role: 'HIU', patientId }, include: { records: { orderBy: { receivedAt: 'desc' } } }, orderBy: { createdAt: 'desc' } }),
  ]);
  const records = consents.flatMap((c) =>
    c.records.map((r) => ({
      id: r.id,
      consentId: c.consentId,
      hipId: r.hipId ?? c.hipId,
      careContextReference: r.careContextReference,
      receivedAt: iso(r.receivedAt),
      checksumOk: r.checksumOk,
      availableUntil: c.dataEraseAt ? iso(c.dataEraseAt) : null,
      summary: summariseBundle(r.content),
    }))
  );
  if (records.length) {
    await auditService.logEvent({ actor: actor(auth), action: 'ABDM_EXTERNAL_RECORDS_VIEWED', resource: 'Patient', resourceId: patientId, requestId: requestId || 'abdm', metadata: { records: records.length } });
  }
  return {
    requests: requests.map(publicConsentRequest),
    consents: consents.map((c) => ({ id: c.id, consentId: c.consentId, status: c.status, hipId: c.hipId, hiTypes: c.hiTypes, transferStatus: c.transferStatus, transferError: c.transferError, dataEraseAt: c.dataEraseAt ? iso(c.dataEraseAt) : null, records: c.records.length })),
    records,
  };
}

export async function externalRecord(auth: AuthContext, id: string, requestId?: string) {
  const r = await prisma.abdmHealthRecord.findUnique({ where: { id }, include: { consent: true } });
  if (!r || r.consent.status !== 'GRANTED') throw new NotFoundError('Record not found or no longer available');
  await auditService.logEvent({ actor: actor(auth), action: 'ABDM_EXTERNAL_RECORD_OPENED', resource: 'Patient', resourceId: r.consent.patientId ?? 'unknown', requestId: requestId || 'abdm', metadata: { recordId: id, consentId: r.consent.consentId } });
  return { id: r.id, patientId: r.consent.patientId, consentId: r.consent.consentId, hipId: r.hipId, receivedAt: iso(r.receivedAt), bundle: r.content, summary: summariseBundle(r.content) };
}

/** Ask the HIP again for the data under a granted consent (e.g. after a failed transfer). */
export async function refetchRecords(auth: AuthContext, consentRowId: string) {
  requireOn();
  const c = await prisma.abdmConsent.findUnique({ where: { id: consentRowId } });
  if (!c || c.role !== 'HIU') throw new NotFoundError('Consent not found');
  if (c.status !== 'GRANTED') throw new ConflictError(`Consent is ${c.status.toLowerCase()}`);
  await enqueue({ target: 'ABDM', kind: 'ABDM_HI_REQUEST', payload: { consentRowId: c.id }, patientId: c.patientId, createdById: auth.userId, maxAttempts: 5 });
  return { queued: true };
}
