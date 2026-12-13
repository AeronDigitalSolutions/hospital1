/**
 * ABDM milestone 2 — this hospital as a Health Information Provider (HIP):
 *   - discovery: a patient's PHR app asks "what records do you hold for me?"
 *   - user-initiated linking: the patient picks records and confirms with an OTP we send
 *   - consent notification: the consent manager tells us what a patient agreed to share
 *   - health information request: we build the FHIR documents, encrypt them (Fidelius) and
 *     push them to the requester's data-push URL, then tell the gateway how it went.
 * Payload shapes follow ABDM v3 (cross-checked with NHA's ABDM wrapper).
 * Every reply to the gateway goes through the outbox, so a gateway outage is retried.
 */
import { createHash, randomInt, timingSafeEqual, randomUUID } from 'node:crypto';
import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, NotFoundError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { smsProvider } from '../../../services/sms/sms.service.js';
import { IntegrationError, httpJson } from '../http.js';
import { enqueue, registerHandler, setCorrelation, completeByCorrelation } from '../outbox.js';
import { KIND_HI_TYPE, listDocuments, type DocumentRef } from '../fhir/mapper.js';
import { conformingDocument } from '../fhir/fhir.routes.js';
import { abdmEnabled, gatewayPost, hipId } from './client.js';
import { demographicMismatches } from './abdm.service.js';
import * as fidelius from './fidelius.js';

const OTP_TTL_MS = 10 * 60_000;
const MAX_OTP_TRIES = 3;
const PAGE_SIZE = 7;

type GwError = { code: string; message: string };
const fullName = (p: { firstName: string; middleName: string | null; lastName: string }) => [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ');
const digits10 = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '').slice(-10);
const otpHash = (linkRef: string, otp: string) => createHash('sha256').update(`${linkRef}:${otp}`).digest();
const KINDS = new Set<DocumentRef['kind']>(['consultation', 'prescription', 'lab', 'imaging', 'discharge']);

export function parseCareContextRef(ref: string): { kind: DocumentRef['kind']; id: string } | null {
  const i = ref.indexOf(':');
  if (i < 0) return null;
  const kind = ref.slice(0, i) as DocumentRef['kind'];
  return KINDS.has(kind) ? { kind, id: ref.slice(i + 1) } : null;
}

// ---------------------------------------------------------------------------
// Replies to the gateway (reliable, through the outbox)
// ---------------------------------------------------------------------------

export async function replyToGateway(path: string, body: Prisma.InputJsonValue, opts: { dedupeKey: string; patientId?: string | null; headers?: Record<string, string> }) {
  return enqueue({ target: 'ABDM', kind: 'ABDM_GATEWAY_REPLY', payload: { path, body, headers: opts.headers ?? {} }, dedupeKey: opts.dedupeKey, patientId: opts.patientId ?? null, maxAttempts: 6 });
}

registerHandler('ABDM_GATEWAY_REPLY', async (payload: { path: string; body: unknown; headers?: Record<string, string> }) => {
  await gatewayPost(payload.path, payload.body, payload.headers ?? {});
  return { status: 'SUCCEEDED' };
});

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

interface DiscoverBody {
  transactionId?: string;
  patient?: {
    id?: string;
    name?: string;
    gender?: string;
    yearOfBirth?: number | string;
    verifiedIdentifiers?: { type?: string; value?: string }[];
    unverifiedIdentifiers?: { type?: string; value?: string }[];
  };
}

async function findPatientForDiscovery(pt: NonNullable<DiscoverBody['patient']>) {
  const abhaAddress = String(pt.id ?? '').trim();
  const byAbha = abhaAddress
    ? await prisma.patientIdentifier.findUnique({ where: { type_value: { type: 'ABHA_ADDRESS', value: abhaAddress } }, select: { patientId: true } })
    : null;
  if (byAbha) return { patientId: byAbha.patientId, matchedBy: 'ABHA_ADDRESS' };

  const ids = [...(pt.verifiedIdentifiers ?? []), ...(pt.unverifiedIdentifiers ?? [])];
  const abhaNumber = ids.find((i) => /ABHA_NUMBER|NDHM_HEALTH_NUMBER|HEALTH_NUMBER/i.test(i.type ?? ''))?.value;
  if (abhaNumber) {
    const d = abhaNumber.replace(/\D/g, '');
    if (d.length === 14) {
      const v = `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}-${d.slice(10)}`;
      const hit = await prisma.patientIdentifier.findUnique({ where: { type_value: { type: 'ABHA_NUMBER', value: v } }, select: { patientId: true } });
      if (hit) return { patientId: hit.patientId, matchedBy: 'ABHA_NUMBER' };
    }
  }

  // No ABHA on file: a verified mobile plus matching demographics (name, gender, year of birth).
  const mobile = digits10((pt.verifiedIdentifiers ?? []).find((i) => /MOBILE/i.test(i.type ?? ''))?.value);
  const mr = (pt.unverifiedIdentifiers ?? []).find((i) => /^(MR|MRN|UHID)$/i.test(i.type ?? ''))?.value?.trim();
  if (!pt.name || (!mobile && !mr)) return null;
  const candidates = await prisma.patient.findMany({
    where: {
      deletedAt: null,
      OR: [...(mobile.length === 10 ? [{ contacts: { some: { type: 'PHONE' as const, value: { endsWith: mobile } } } }] : []), ...(mr ? [{ uhid: mr }] : [])],
    },
    select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true, isEstimatedDob: true },
    take: 20,
  });
  const g = String(pt.gender ?? '').slice(0, 1).toUpperCase();
  const fits = candidates.filter((c) => !demographicMismatches(c, { name: pt.name!, gender: g, yearOfBirth: Number(pt.yearOfBirth) || null }, 5).length);
  // More than one plausible record: refuse rather than risk showing someone else's records.
  if (fits.length !== 1) return null;
  return { patientId: fits[0]!.id, matchedBy: mr && fits[0]!.uhid === mr ? 'MR' : 'MOBILE' };
}

function groupByHiType(patient: { id: string; name: string }, items: { referenceNumber: string; display: string; hiType: string }[]) {
  const groups = new Map<string, { referenceNumber: string; display: string }[]>();
  for (const i of items) groups.set(i.hiType, [...(groups.get(i.hiType) ?? []), { referenceNumber: i.referenceNumber, display: i.display }]);
  return [...groups.entries()].map(([hiType, careContexts]) => ({ referenceNumber: patient.id, display: patient.name, careContexts, hiType, count: careContexts.length }));
}

export async function onDiscover(requestId: string | undefined, body: DiscoverBody) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  if (!body.transactionId || !body.patient) throw new ValidationError('transactionId and patient are required');
  const transactionId = body.transactionId;
  const abhaAddress = String(body.patient.id ?? '').trim();
  const fail = async (error: GwError) => {
    await prisma.abdmLinkRequest.upsert({ where: { transactionId }, update: { status: 'NOT_FOUND', lastError: error.message }, create: { transactionId, abhaAddress, status: 'NOT_FOUND', lastError: error.message } });
    await replyToGateway('/user-initiated-linking/v3/patient/care-context/on-discover', { transactionId, error, response: { requestId } }, { dedupeKey: `abdm-disc:${requestId}` });
  };

  const match = await findPatientForDiscovery(body.patient);
  if (!match) return fail({ code: 'ABDM-1010', message: 'No patient record matches these details at this facility' });
  const p = await prisma.patient.findUnique({ where: { id: match.patientId }, select: { id: true, firstName: true, middleName: true, lastName: true } });
  if (!p) return fail({ code: 'ABDM-1010', message: 'No patient record matches these details at this facility' });

  const linked = new Set(
    (await prisma.abdmCareContext.findMany({ where: { patientId: p.id, abhaAddress, status: 'LINKED' }, select: { referenceNumber: true } })).map((c) => c.referenceNumber)
  );
  const docs = (await listDocuments(p.id))
    .map((d) => ({ referenceNumber: `${d.kind}:${d.ref}`, display: d.display.slice(0, 120), hiType: d.hiType }))
    .filter((d) => !linked.has(d.referenceNumber));
  if (!docs.length) return fail({ code: 'ABDM-1010', message: 'There are no new records to link for this patient' });

  await prisma.abdmLinkRequest.upsert({
    where: { transactionId },
    update: { abhaAddress, patientId: p.id, offered: docs.map((d) => d.referenceNumber), status: 'DISCOVERED', lastError: null },
    create: { transactionId, abhaAddress, patientId: p.id, offered: docs.map((d) => d.referenceNumber) },
  });
  await replyToGateway(
    '/user-initiated-linking/v3/patient/care-context/on-discover',
    { transactionId, patient: groupByHiType({ id: p.id, name: fullName(p) }, docs), matchedBy: [match.matchedBy], response: { requestId } },
    { dedupeKey: `abdm-disc:${requestId}`, patientId: p.id }
  );
  await auditService.logEvent({ actor: { id: 'abdm-gateway', type: 'SYSTEM' }, action: 'ABDM_DISCOVERY', resource: 'Patient', resourceId: p.id, requestId, metadata: { matchedBy: match.matchedBy, offered: docs.length } });
}

// ---------------------------------------------------------------------------
// User-initiated linking: init (send OTP) and confirm
// ---------------------------------------------------------------------------

interface LinkInitBody {
  transactionId?: string;
  abhaAddress?: string;
  patient?: { referenceNumber?: string; careContexts?: { referenceNumber?: string }[]; hiType?: string }[];
}

export async function onLinkInit(requestId: string | undefined, body: LinkInitBody) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  if (!body.transactionId) throw new ValidationError('transactionId is required');
  const transactionId = body.transactionId;
  const reply = (extra: Record<string, unknown>, patientId?: string | null) =>
    replyToGateway('/user-initiated-linking/v3/link/care-context/on-init', { transactionId, ...extra, response: { requestId } } as Prisma.InputJsonValue, { dedupeKey: `abdm-linit:${requestId}`, patientId });

  const lr = await prisma.abdmLinkRequest.findUnique({ where: { transactionId } });
  if (!lr || !lr.patientId || lr.status === 'NOT_FOUND') return reply({ error: { code: 'ABDM-1011', message: 'Unknown discovery transaction' } });
  if (body.abhaAddress && body.abhaAddress !== lr.abhaAddress) return reply({ error: { code: 'ABDM-1011', message: 'ABHA address does not match the discovery' } }, lr.patientId);
  const requested = (body.patient ?? []).flatMap((g) => {
    if (g.referenceNumber && g.referenceNumber !== lr.patientId) return ['__wrong_patient__'];
    return (g.careContexts ?? []).map((c) => String(c.referenceNumber ?? ''));
  });
  const offered = new Set(lr.offered);
  if (!requested.length || requested.some((r) => !offered.has(r))) {
    await prisma.abdmLinkRequest.update({ where: { id: lr.id }, data: { status: 'FAILED', lastError: 'Requested records were not offered' } });
    return reply({ error: { code: 'ABDM-1012', message: 'One or more care contexts were not offered in discovery' } }, lr.patientId);
  }
  const phone = await prisma.patientContact.findFirst({ where: { patientId: lr.patientId, type: 'PHONE' }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
  const mobile = digits10(phone?.value);
  if (mobile.length !== 10) return reply({ error: { code: 'ABDM-1013', message: 'No mobile number on record to send the linking OTP to' } }, lr.patientId);

  const linkRefNumber = randomUUID();
  const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expires = new Date(Date.now() + OTP_TTL_MS);
  await prisma.abdmLinkRequest.update({
    where: { id: lr.id },
    data: { requested: [...new Set(requested)], linkRefNumber, otpHash: otpHash(linkRefNumber, otp).toString('hex'), otpExpiresAt: expires, attempts: 0, status: 'OTP_SENT', lastError: null },
  });
  try {
    await smsProvider.sendOtp(mobile, otp);
  } catch (e) {
    await prisma.abdmLinkRequest.update({ where: { id: lr.id }, data: { status: 'FAILED', lastError: (e as Error).message.slice(0, 300) } });
    return reply({ error: { code: 'ABDM-1014', message: 'Could not send the OTP; please try again' } }, lr.patientId);
  }
  return reply(
    { link: { referenceNumber: linkRefNumber, authenticationType: 'DIRECT', meta: { communicationMedium: 'MOBILE', communicationHint: `******${mobile.slice(-4)}`, communicationExpiry: expires.toISOString() } } },
    lr.patientId
  );
}

export async function onLinkConfirm(requestId: string | undefined, body: { confirmation?: { linkRefNumber?: string; token?: string } }) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const ref = String(body.confirmation?.linkRefNumber ?? '');
  const token = String(body.confirmation?.token ?? '');
  const reply = (extra: Record<string, unknown>, patientId?: string | null) =>
    replyToGateway('/user-initiated-linking/v3/link/care-context/on-confirm', { ...extra, response: { requestId } } as Prisma.InputJsonValue, { dedupeKey: `abdm-lconf:${requestId}`, patientId });

  const lr = ref ? await prisma.abdmLinkRequest.findUnique({ where: { linkRefNumber: ref } }) : null;
  if (!lr || !lr.patientId || lr.status !== 'OTP_SENT' || !lr.otpHash) return reply({ error: { code: 'ABDM-1015', message: 'Unknown or finished link request' } });
  if (!lr.otpExpiresAt || lr.otpExpiresAt < new Date()) {
    await prisma.abdmLinkRequest.update({ where: { id: lr.id }, data: { status: 'FAILED', lastError: 'OTP expired' } });
    return reply({ error: { code: 'ABDM-1016', message: 'The OTP has expired' } }, lr.patientId);
  }
  const ok = /^\d{6}$/.test(token) && timingSafeEqual(Buffer.from(lr.otpHash, 'hex'), otpHash(ref, token));
  if (!ok) {
    const attempts = lr.attempts + 1;
    await prisma.abdmLinkRequest.update({ where: { id: lr.id }, data: { attempts, ...(attempts >= MAX_OTP_TRIES ? { status: 'FAILED', lastError: 'Too many wrong OTPs' } : {}) } });
    return reply({ error: { code: 'ABDM-1017', message: attempts >= MAX_OTP_TRIES ? 'Too many wrong OTPs; start again' : 'Invalid OTP' } }, lr.patientId);
  }

  const p = await prisma.patient.findUnique({ where: { id: lr.patientId }, select: { id: true, firstName: true, middleName: true, lastName: true } });
  if (!p) return reply({ error: { code: 'ABDM-1015', message: 'Patient record no longer exists' } });
  const docs = new Map((await listDocuments(p.id)).map((d) => [`${d.kind}:${d.ref}`, d]));
  const items = lr.requested.filter((r) => docs.has(r)).map((r) => ({ referenceNumber: r, display: docs.get(r)!.display.slice(0, 120), hiType: docs.get(r)!.hiType }));

  await prisma.$transaction(async (tx) => {
    for (const i of items) {
      await tx.abdmCareContext.upsert({
        where: { referenceNumber: i.referenceNumber },
        update: { abhaAddress: lr.abhaAddress, status: 'LINKED', linkedAt: new Date(), lastError: null },
        create: { patientId: p.id, abhaAddress: lr.abhaAddress, referenceNumber: i.referenceNumber, display: i.display, hiType: i.hiType, status: 'LINKED', linkedAt: new Date() },
      });
    }
    // The patient proved control of the registered mobile and ABDM vouches for the ABHA
    // address: remember it, unless it already belongs to another record.
    const taken = await tx.patientIdentifier.findUnique({ where: { type_value: { type: 'ABHA_ADDRESS', value: lr.abhaAddress } } });
    const mine = await tx.patientIdentifier.findFirst({ where: { patientId: p.id, type: 'ABHA_ADDRESS' } });
    if (!taken && !mine) await tx.patientIdentifier.create({ data: { patientId: p.id, type: 'ABHA_ADDRESS', value: lr.abhaAddress, issuingAuthority: 'ABDM', isPrimary: false } });
    await tx.abdmLinkRequest.update({ where: { id: lr.id }, data: { status: 'LINKED', otpHash: null } });
  });
  await auditService.logEvent({ actor: { id: 'abdm-gateway', type: 'SYSTEM' }, action: 'ABDM_USER_LINKED', resource: 'Patient', resourceId: p.id, requestId, metadata: { careContexts: items.length } });
  return reply({ patient: groupByHiType({ id: p.id, name: fullName(p) }, items) }, p.id);
}

// ---------------------------------------------------------------------------
// Consent notification (HIP side)
// ---------------------------------------------------------------------------

export interface ConsentDetail {
  consentId?: string;
  purpose?: { code?: string; text?: string };
  patient?: { id?: string };
  hip?: { id?: string; name?: string };
  hiu?: { id?: string; name?: string };
  careContexts?: { patientReference?: string; careContextReference?: string }[];
  hiTypes?: string[];
  permission?: { accessMode?: string; dateRange?: { from?: string; to?: string }; dataEraseAt?: string; frequency?: unknown };
}
const asDate = (v: string | undefined) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

export async function storeConsent(role: 'HIP' | 'HIU', status: string, consentId: string, detail: ConsentDetail | undefined, signature: string | undefined, extra: Partial<Prisma.AbdmConsentUncheckedCreateInput> = {}) {
  const abhaAddress = detail?.patient?.id ?? '';
  const ident = abhaAddress ? await prisma.patientIdentifier.findUnique({ where: { type_value: { type: 'ABHA_ADDRESS', value: abhaAddress } }, select: { patientId: true } }) : null;
  const fields = detail
    ? {
        abhaAddress,
        patientId: ident?.patientId ?? extra.patientId ?? null,
        hipId: detail.hip?.id ?? null,
        hiuId: detail.hiu?.id ?? null,
        hiTypes: detail.hiTypes ?? [],
        careContexts: (detail.careContexts ?? []) as Prisma.InputJsonValue,
        dateFrom: asDate(detail.permission?.dateRange?.from),
        dateTo: asDate(detail.permission?.dateRange?.to),
        dataEraseAt: asDate(detail.permission?.dataEraseAt),
        purposeCode: detail.purpose?.code ?? null,
        detail: detail as Prisma.InputJsonValue,
        signature: signature ?? null,
      }
    : {};
  return prisma.abdmConsent.upsert({
    where: { role_consentId: { role, consentId } },
    update: { status, ...fields, ...extra },
    create: { role, consentId, status, abhaAddress, ...fields, ...extra },
  });
}

export async function onHipConsentNotify(requestId: string | undefined, body: { notification?: { status?: string; consentId?: string; consentDetail?: ConsentDetail; signature?: string } }) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const n = body.notification;
  const consentId = n?.consentId ?? n?.consentDetail?.consentId;
  if (!n?.status || !consentId) throw new ValidationError('notification.status and consentId are required');
  let ackStatus = 'OK';
  if (n.status === 'GRANTED') {
    if (n.consentDetail?.hip?.id && n.consentDetail.hip.id !== hipId()) ackStatus = 'UNKNOWN';
    else await storeConsent('HIP', 'GRANTED', consentId, n.consentDetail, n.signature);
  } else {
    // REVOKED / EXPIRED / DENIED: stop serving it.
    await prisma.abdmConsent.updateMany({ where: { role: 'HIP', consentId }, data: { status: n.status } });
  }
  const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIP', consentId } } });
  await auditService.logEvent({ actor: { id: 'abdm-gateway', type: 'SYSTEM' }, action: 'ABDM_CONSENT_NOTIFIED', resource: 'Patient', resourceId: c?.patientId ?? 'unknown', requestId, metadata: { role: 'HIP', consentId, status: n.status } });
  await replyToGateway('/consent/v3/request/hip/on-notify', { acknowledgement: { status: ackStatus, consentId }, response: { requestId } }, { dedupeKey: `abdm-hipcn:${requestId}`, patientId: c?.patientId });
}

// ---------------------------------------------------------------------------
// Health information request -> encrypted push -> notify
// ---------------------------------------------------------------------------

interface KeyMaterial {
  cryptoAlg?: string;
  curve?: string;
  dhPublicKey?: { expiry?: string; parameters?: string; keyValue?: string };
  nonce?: string;
}
interface HiRequestBody {
  transactionId?: string;
  hiRequest?: { consent?: { id?: string }; dateRange?: { from?: string; to?: string }; dataPushUrl?: string; keyMaterial?: KeyMaterial };
}

function pushUrlAllowed(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    // Plain HTTP only off production (local sandbox mocks and tests).
    return env.ABDM_MODE !== 'production' && u.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function onHealthInformationRequest(requestId: string | undefined, body: HiRequestBody) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const transactionId = body.transactionId;
  const hi = body.hiRequest;
  if (!transactionId || !hi?.consent?.id) throw new ValidationError('transactionId and hiRequest.consent.id are required');
  const consent = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIP', consentId: hi.consent.id } } });
  const reply = (extra: Record<string, unknown>) =>
    replyToGateway('/data-flow/v3/health-information/hip/on-request', { ...extra, response: { requestId } } as Prisma.InputJsonValue, { dedupeKey: `abdm-hireq:${requestId}`, patientId: consent?.patientId });

  let problem: string | null = null;
  if (!consent) problem = 'Consent not found at this facility';
  else if (consent.status !== 'GRANTED') problem = `Consent is ${consent.status.toLowerCase()}`;
  else if (consent.dataEraseAt && consent.dataEraseAt < new Date()) problem = 'Consent has expired';
  else if (!hi.dataPushUrl || !pushUrlAllowed(hi.dataPushUrl)) problem = 'dataPushUrl must be an https URL';
  else if (!hi.keyMaterial?.dhPublicKey?.keyValue || !hi.keyMaterial.nonce) problem = 'keyMaterial is incomplete';
  else {
    try {
      fidelius.parsePublicKey(hi.keyMaterial.dhPublicKey.keyValue);
      if (Buffer.from(hi.keyMaterial.nonce, 'base64').length !== 32) throw new Error('nonce');
    } catch {
      problem = 'keyMaterial is not a Curve25519 key with a 32-byte nonce';
    }
  }
  if (problem) {
    await reply({ error: { code: 'ABDM-1020', message: problem } });
    return;
  }
  await reply({ hiRequest: { transactionId, sessionStatus: 'ACKNOWLEDGED' } });
  await enqueue({
    target: 'ABDM',
    kind: 'ABDM_HIP_DATA_PUSH',
    payload: { transactionId, consentId: hi.consent.id, dataPushUrl: hi.dataPushUrl!, keyMaterial: hi.keyMaterial as Prisma.InputJsonValue, dateRange: (hi.dateRange ?? {}) as Prisma.InputJsonValue },
    dedupeKey: `abdm-push:${transactionId}`,
    patientId: consent!.patientId,
    maxAttempts: 5,
  });
}

/** Builds and encrypts the documents a consent covers. Exported for tests. */
export async function buildEncryptedEntries(consentId: string, keyMaterial: KeyMaterial, dateRange: { from?: string; to?: string }) {
  const consent = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIP', consentId } } });
  if (!consent || consent.status !== 'GRANTED') throw new IntegrationError('Consent is no longer granted', false);
  const ours = fidelius.generateKeyMaterial();
  const from = asDate(dateRange.from) ?? consent.dateFrom;
  const to = asDate(dateRange.to) ?? consent.dateTo;
  const allowedTypes = new Set(consent.hiTypes);
  // Clinical date of each record (the document's own timestamp is when it was generated).
  const docDates = new Map(consent.patientId ? (await listDocuments(consent.patientId)).map((d) => [`${d.kind}:${d.ref}`, d.date]) : []);
  const statuses: { careContextReference: string; hiStatus: 'OK' | 'ERRORED'; description: string }[] = [];
  const entries: { content: string; media: string; checksum: string; careContextReference: string }[] = [];
  for (const cc of consent.careContexts as { patientReference?: string; careContextReference?: string }[]) {
    const ref = String(cc.careContextReference ?? '');
    const parsed = parseCareContextRef(ref);
    const linked = await prisma.abdmCareContext.findUnique({ where: { referenceNumber: ref } });
    if (!parsed || !linked || linked.status !== 'LINKED' || (cc.patientReference && cc.patientReference !== linked.patientId) || linked.abhaAddress !== consent.abhaAddress) {
      statuses.push({ careContextReference: ref, hiStatus: 'ERRORED', description: 'Care context not linked to this patient' });
      continue;
    }
    if (allowedTypes.size && !allowedTypes.has(KIND_HI_TYPE[parsed.kind])) {
      statuses.push({ careContextReference: ref, hiStatus: 'ERRORED', description: 'Record type not covered by the consent' });
      continue;
    }
    let doc;
    try {
      doc = await conformingDocument(parsed.kind, parsed.id);
    } catch {
      statuses.push({ careContextReference: ref, hiStatus: 'ERRORED', description: 'Document could not be produced' });
      continue;
    }
    const when = asDate(docDates.get(ref));
    if (when && ((from && when < new Date(from.getTime() - 86_400_000)) || (to && when > to))) {
      statuses.push({ careContextReference: ref, hiStatus: 'ERRORED', description: 'Outside the consented date range' });
      continue;
    }
    const plain = JSON.stringify(doc.bundle);
    entries.push({
      content: fidelius.encrypt({ plaintext: plain, senderNonce: ours.nonce, requesterNonce: keyMaterial.nonce!, senderPrivateKey: ours.privateKey, requesterPublicKey: keyMaterial.dhPublicKey!.keyValue! }),
      media: 'application/fhir+json',
      checksum: createHash('md5').update(plain).digest('hex'),
      careContextReference: ref,
    });
    statuses.push({ careContextReference: ref, hiStatus: 'OK', description: 'Delivered' });
  }
  const outKeyMaterial = {
    cryptoAlg: 'ECDH',
    curve: 'Curve25519',
    dhPublicKey: { expiry: keyMaterial.dhPublicKey?.expiry ?? consent.dataEraseAt?.toISOString() ?? '', parameters: 'Curve25519/32byte random key', keyValue: ours.x509PublicKey },
    nonce: ours.nonce,
  };
  return { consent, entries, statuses, keyMaterial: outKeyMaterial };
}

registerHandler(
  'ABDM_HIP_DATA_PUSH',
  async (payload: { transactionId: string; consentId: string; dataPushUrl: string; keyMaterial: KeyMaterial; dateRange: { from?: string; to?: string } }) => {
    const { consent, entries, statuses, keyMaterial } = await buildEncryptedEntries(payload.consentId, payload.keyMaterial, payload.dateRange);
    const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    let pushed = true;
    let pushError = '';
    for (let page = 0; page < pageCount; page++) {
      try {
        await httpJson(payload.dataPushUrl, {
          body: { pageNumber: page + 1, pageCount, transactionId: payload.transactionId, entries: entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), keyMaterial },
          timeoutMs: 30_000,
        });
      } catch (e) {
        // A temporary failure retries the whole transfer; a refusal is reported as failed.
        if (e instanceof IntegrationError && e.retryable) throw e;
        pushed = false;
        pushError = (e as Error).message;
        break;
      }
    }
    const delivered = pushed && entries.length > 0;
    await replyToGateway(
      '/data-flow/v3/health-information/notify',
      {
        notification: {
          consentId: payload.consentId,
          transactionId: payload.transactionId,
          doneAt: new Date().toISOString(),
          notifier: { type: 'HIP', id: hipId() },
          statusNotification: {
            sessionStatus: delivered ? 'TRANSFERRED' : 'FAILED',
            hipId: hipId(),
            statusResponses: statuses.map((s) => ({
              careContextReference: s.careContextReference,
              hiStatus: s.hiStatus === 'OK' ? (pushed ? 'DELIVERED' : 'ERRORED') : 'ERRORED',
              description: s.hiStatus === 'OK' && !pushed ? 'Push to the requester failed' : s.description,
            })),
          },
        },
      },
      { dedupeKey: `abdm-hinotify:${payload.transactionId}`, patientId: consent.patientId }
    );
    await auditService.logEvent({
      actor: { id: 'abdm-gateway', type: 'SYSTEM' },
      action: 'ABDM_RECORDS_SHARED',
      resource: 'Patient',
      resourceId: consent.patientId ?? 'unknown',
      requestId: payload.transactionId,
      metadata: { consentId: payload.consentId, hiuId: consent.hiuId, documents: entries.length, delivered },
    });
    if (!pushed) throw new IntegrationError(`Data push refused: ${pushError}`, false);
    return { status: 'SUCCEEDED', result: { documents: entries.length, skipped: statuses.filter((s) => s.hiStatus !== 'OK').length } };
  }
);

// ---------------------------------------------------------------------------
// Context notify (new record on a linked ABHA) and deep-link SMS
// ---------------------------------------------------------------------------

/** After a care context is linked, tells the patient's PHR app that new data is available. */
export async function queueContextNotify(careContextId: string) {
  return enqueue({ target: 'ABDM', kind: 'ABDM_CONTEXT_NOTIFY', payload: { careContextId }, dedupeKey: `abdm-ctxn:${careContextId}`, maxAttempts: 5 });
}

registerHandler('ABDM_CONTEXT_NOTIFY', async (payload: { careContextId: string }, message) => {
  const cc = await prisma.abdmCareContext.findUnique({ where: { id: payload.careContextId } });
  if (!cc || cc.status !== 'LINKED') throw new IntegrationError('Care context is not linked', false);
  const requestId = randomUUID();
  await setCorrelation(message.id, requestId);
  await gatewayPost(
    '/hip/v3/link/context/notify',
    {
      notification: {
        patient: { id: cc.abhaAddress },
        careContext: { patientReference: cc.patientId, careContextReference: cc.referenceNumber },
        hiTypes: [cc.hiType],
        date: new Date().toISOString(),
        hip: { id: hipId() },
      },
    },
    {},
    requestId
  );
  return { status: 'AWAITING_CALLBACK', correlationId: requestId };
});

registerHandler('ABDM_DEEPLINK_SMS', async (payload: { phone: string }, message) => {
  const requestId = randomUUID();
  await setCorrelation(message.id, requestId);
  await gatewayPost('/hip/v3/link/patient/links/sms/notify2', { notification: { phoneNo: payload.phone, hip: { name: env.ABDM_HIP_NAME ?? 'Hospital', id: hipId() } } }, {}, requestId);
  return { status: 'AWAITING_CALLBACK', correlationId: requestId };
});

/** Desk action: SMS the patient a link to fetch their records here into their ABHA app. */
export async function sendDeepLinkSms(auth: AuthContext, patientId: string, requestId?: string) {
  if (!abdmEnabled()) throw new ConflictError('ABDM is not switched on for this hospital');
  const phone = await prisma.patientContact.findFirst({ where: { patientId, type: 'PHONE' }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
  if (!phone) throw new NotFoundError('The patient has no phone number');
  const mobile = digits10(phone.value);
  if (mobile.length !== 10) throw new ValidationError('The patient phone number is not a 10-digit mobile');
  const m = await enqueue({ target: 'ABDM', kind: 'ABDM_DEEPLINK_SMS', payload: { phone: mobile }, patientId, createdById: auth.userId, maxAttempts: 4 });
  await auditService.logEvent({ actor: { id: auth.userId, type: 'USER' }, action: 'ABDM_DEEPLINK_SMS', resource: 'Patient', resourceId: patientId, requestId: requestId || 'abdm', metadata: {} });
  return { queued: true, messageId: m.id };
}

/** Gateway acknowledgements for context notify and deep-link SMS. */
export async function onSimpleAck(body: { acknowledgement?: { status?: string }; error?: { code?: string; message?: string } | null; response?: { requestId?: string } }) {
  const correlation = body.response?.requestId;
  if (!correlation) throw new ValidationError('response.requestId is required');
  if (body.error) await completeByCorrelation(correlation, { ok: false, error: `ABDM error ${body.error.code ?? ''}: ${body.error.message ?? 'unknown'}`, retryable: false });
  else await completeByCorrelation(correlation, { ok: true, result: body.acknowledgement ?? { status: 'SUCCESS' } });
}
