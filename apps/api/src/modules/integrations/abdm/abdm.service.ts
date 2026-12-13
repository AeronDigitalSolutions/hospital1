import { prisma, Prisma } from '@chikitsaalye/database';
import { abdmIds } from '../../../services/hospital-settings.js';
import { attachAbhaNumber } from '../../persons/persons.service.js';
import { env } from '@chikitsaalye/config';
import { createPatientSchema } from '@chikitsaalye/validation';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { localDate } from '../../../lib/facility-time.js';
import { patientsService } from '../../patients/patients.service.js';
import { IntegrationError } from '../http.js';
import { randomUUID } from 'node:crypto';
import { completeByCorrelation, enqueue, registerHandler, setCorrelation, wake } from '../outbox.js';
import { KIND_HI_TYPE, listDocuments, type DocumentRef } from '../fhir/mapper.js';
import { abdmEnabled, abhaProfile, gatewayPost, requestAbhaOtp, verifyAbhaOtp, type AbhaProfile, type OtpMethod } from './client.js';

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_TRIES = 3;
const MAX_OTP_SENDS_PER_HOUR = 5;
const LINK_TOKEN_TTL_MS = 180 * 24 * 3600_000;

const actor = (auth: AuthContext) => ({ id: auth.userId, type: 'USER' as const, department: auth.department || undefined });

/** 14 digits, written 91-1234-5678-9012. */
export function normaliseAbhaNumber(input: string) {
  const digits = String(input ?? '').replace(/[\s-]/g, '');
  if (!/^\d{14}$/.test(digits)) throw new ValidationError('An ABHA number has 14 digits');
  return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}-${digits.slice(10)}`;
}
const maskAbha = (n: string) => `XX-XXXX-XXXX-${n.slice(-4)}`;

function requireOn() {
  if (!abdmEnabled()) throw new ConflictError('ABDM is not switched on for this hospital');
}

/** Turns partner failures into answers the desk can act on. */
function deskError(e: unknown): never {
  if (e instanceof IntegrationError) {
    if (!e.retryable) {
      // "host answered 400: {json}" -> the partner's own message, which the desk can act on.
      const m = /answered \d+: (.*)$/s.exec(e.message);
      let detail = m ? m[1] : e.message;
      try {
        detail = JSON.parse(detail).message ?? detail;
      } catch {
        /* not JSON */
      }
      throw new ValidationError(`ABDM refused: ${String(detail).slice(0, 200)}`);
    }
    throw new ConflictError('ABDM could not be reached just now; please try again in a minute');
  }
  throw e;
}

// ---------------------------------------------------------------------------
// Demographic match
// ---------------------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const GENDER: Record<string, string> = { MALE: 'M', FEMALE: 'F', OTHER: 'O' };

export function demographicMismatches(
  p: { firstName: string; middleName: string | null; lastName: string; gender: string; dateOfBirth: Date; isEstimatedDob: boolean },
  a: Pick<AbhaProfile, 'name' | 'gender' | 'yearOfBirth'>,
  /** Years of difference allowed in the year of birth (ABDM discovery allows age within ±5 years). */
  yearTolerance?: number
) {
  const out: string[] = [];
  const ours = norm([p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ')).split(' ');
  const theirs = norm(a.name).split(' ');
  const shared = ours.filter((t) => t.length > 1 && theirs.includes(t)).length;
  // First name must agree; otherwise at least two name parts in common.
  if (!(theirs[0] === ours[0] || shared >= 2)) out.push('name');
  if (a.gender && GENDER[p.gender] && GENDER[p.gender] !== a.gender) out.push('gender');
  const y = p.dateOfBirth.getUTCFullYear();
  if (a.yearOfBirth && Math.abs(a.yearOfBirth - y) > (yearTolerance ?? (p.isEstimatedDob ? 1 : 0))) out.push('yearOfBirth');
  return out;
}

// ---------------------------------------------------------------------------
// ABHA verification and linking (desk flow)
// ---------------------------------------------------------------------------

async function patientOr404(id: string) {
  const p = await prisma.patient.findUnique({ where: { id }, include: { identifiers: true } });
  if (!p || p.deletedAt) throw new NotFoundError('Patient not found');
  return p;
}

const publicVerification = (v: { id: string; status: string; maskedId: string; otpSystem: string; expiresAt: Date; attempts: number; mismatches: string[]; profile: Prisma.JsonValue }) => ({
  id: v.id,
  status: v.status,
  maskedId: v.maskedId,
  method: v.otpSystem === 'aadhaar' ? 'aadhaar' : 'mobile',
  expiresAt: v.expiresAt.toISOString(),
  triesLeft: Math.max(0, MAX_OTP_TRIES - v.attempts),
  mismatches: v.mismatches,
  profile: v.profile ?? null,
});

export async function startVerification(auth: AuthContext, input: { patientId: string; abhaNumber: string; method: OtpMethod }, requestId?: string) {
  requireOn();
  if (input.method !== 'mobile' && input.method !== 'aadhaar') throw new ValidationError('OTP method is mobile or aadhaar');
  const abhaNumber = normaliseAbhaNumber(input.abhaNumber);
  const p = await patientOr404(input.patientId);
  const other = await prisma.patientIdentifier.findFirst({ where: { type: 'ABHA_NUMBER', value: abhaNumber } });
  if (other && other.patientId !== p.id) throw new ConflictError('This ABHA number is already linked to another patient record');
  const recent = await prisma.abhaVerification.count({ where: { patientId: p.id, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
  if (recent >= MAX_OTP_SENDS_PER_HOUR) throw new ConflictError('Too many OTP requests for this patient; try again later');

  let txnId: string;
  try {
    ({ txnId } = await requestAbhaOtp(abhaNumber, input.method));
  } catch (e) {
    deskError(e);
  }
  const v = await prisma.abhaVerification.create({
    data: {
      patientId: p.id,
      loginHint: 'abha-number',
      otpSystem: input.method === 'aadhaar' ? 'aadhaar' : 'abdm',
      maskedId: maskAbha(abhaNumber),
      txnId,
      userId: auth.userId,
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
      // The number itself is kept only until verification ends.
      profile: { pendingAbhaNumber: abhaNumber },
    },
  });
  await auditService.logEvent({ actor: actor(auth), action: 'ABHA_OTP_REQUESTED', resource: 'Patient', resourceId: p.id, requestId: requestId || 'abdm', metadata: { method: input.method, abha: v.maskedId } });
  return publicVerification({ ...v, profile: null });
}

async function openVerification(id: string, auth: AuthContext) {
  const v = await prisma.abhaVerification.findUnique({ where: { id } });
  if (!v) throw new NotFoundError('Verification not found');
  if (v.userId !== auth.userId) throw new ForbiddenError('This verification was started by another user');
  return v;
}

export async function verifyOtp(auth: AuthContext, input: { verificationId: string; otp: string }, requestId?: string) {
  requireOn();
  if (!/^\d{6}$/.test(String(input.otp ?? ''))) throw new ValidationError('The OTP has 6 digits');
  const v = await openVerification(input.verificationId, auth);
  if (v.status !== 'OTP_SENT') throw new ConflictError('This verification is not waiting for an OTP');
  if (v.expiresAt < new Date()) {
    await prisma.abhaVerification.update({ where: { id: v.id }, data: { status: 'EXPIRED', profile: Prisma.DbNull } });
    throw new ConflictError('The OTP has expired; send a new one');
  }
  if (v.attempts >= MAX_OTP_TRIES) throw new ConflictError('Too many wrong OTPs; send a new one');
  await prisma.abhaVerification.update({ where: { id: v.id }, data: { attempts: { increment: 1 } } });

  const method: OtpMethod = v.otpSystem === 'aadhaar' ? 'aadhaar' : 'mobile';
  let profile: AbhaProfile;
  try {
    const token = await verifyAbhaOtp(v.txnId, input.otp, method);
    profile = await abhaProfile(token);
  } catch (e) {
    if (e instanceof IntegrationError && !e.retryable) {
      const left = MAX_OTP_TRIES - (v.attempts + 1);
      if (left <= 0) await prisma.abhaVerification.update({ where: { id: v.id }, data: { status: 'FAILED', profile: Prisma.DbNull } });
      throw new ValidationError(left > 0 ? `The OTP was not accepted; ${left} ${left === 1 ? 'try' : 'tries'} left` : 'The OTP was not accepted; send a new one');
    }
    deskError(e);
  }
  const pending = (v.profile as { pendingAbhaNumber?: string } | null)?.pendingAbhaNumber;
  if (pending && profile.abhaNumber && normaliseAbhaNumber(profile.abhaNumber) !== pending) {
    await prisma.abhaVerification.update({ where: { id: v.id }, data: { status: 'FAILED', profile: Prisma.DbNull } });
    throw new ConflictError('ABDM returned a different ABHA number from the one entered');
  }
  const p = await patientOr404(v.patientId);
  const mismatches = demographicMismatches(p, profile);
  const stored = {
    abhaNumber: normaliseAbhaNumber(profile.abhaNumber || pending || ''),
    abhaAddress: profile.abhaAddress,
    name: profile.name,
    gender: profile.gender,
    yearOfBirth: profile.yearOfBirth,
    dateOfBirth: profile.dateOfBirth,
    mobile: profile.mobile ? `******${String(profile.mobile).slice(-4)}` : null,
    district: profile.district,
    state: profile.state,
  };
  const out = await prisma.abhaVerification.update({ where: { id: v.id }, data: { status: 'VERIFIED', profile: stored, mismatches } });
  await auditService.logEvent({ actor: actor(auth), action: 'ABHA_VERIFIED', resource: 'Patient', resourceId: p.id, requestId: requestId || 'abdm', metadata: { abha: v.maskedId, mismatches } });
  return publicVerification(out);
}

export async function linkAbha(auth: AuthContext, input: { verificationId: string; confirmMismatch?: boolean; reason?: string }, requestId?: string) {
  requireOn();
  const v = await openVerification(input.verificationId, auth);
  if (v.status !== 'VERIFIED') throw new ConflictError('Verify the OTP before linking');
  if (Date.now() - v.updatedAt.getTime() > 30 * 60_000) throw new ConflictError('This verification is too old; verify again');
  if (v.mismatches.length && !input.confirmMismatch) {
    throw new ConflictError(`The ABHA details differ from the patient record (${v.mismatches.join(', ')}); confirm after checking an ID document`);
  }
  if (v.mismatches.length && !String(input.reason ?? '').trim()) throw new ValidationError('Say how the identity was checked');
  const prof = v.profile as { abhaNumber: string; abhaAddress: string | null };
  const p = await patientOr404(v.patientId);

  await prisma.$transaction(async (tx) => {
    for (const [type, value] of [['ABHA_NUMBER', prof.abhaNumber], ['ABHA_ADDRESS', prof.abhaAddress]] as const) {
      if (!value) continue;
      const taken = await tx.patientIdentifier.findFirst({ where: { type, value } });
      if (taken && taken.patientId !== p.id) throw new ConflictError('This ABHA is already linked to another patient record');
      const mine = p.identifiers.find((i) => i.type === type);
      if (mine && mine.value !== value) await tx.patientIdentifier.delete({ where: { id: mine.id } });
      if (!taken) await tx.patientIdentifier.create({ data: { patientId: p.id, type, value, issuingAuthority: 'ABDM', isPrimary: false } });
    }
    // The verified ABHA number identifies the human: record it on the Person shared across hospitals.
    await attachAbhaNumber(tx, p.id, prof.abhaNumber, prof.abhaAddress);
    await tx.abhaVerification.update({ where: { id: v.id }, data: { status: 'LINKED' } });
  });
  await auditService.logEvent({
    actor: actor(auth),
    action: 'ABHA_LINKED',
    resource: 'Patient',
    resourceId: p.id,
    requestId: requestId || 'abdm',
    metadata: { abha: v.maskedId, mismatchesConfirmed: v.mismatches, reason: input.reason ?? null },
  });
  const queued = await linkExistingRecords(p.id, auth.userId);
  return { patientId: p.id, abhaNumber: prof.abhaNumber, abhaAddress: prof.abhaAddress, careContextsQueued: queued };
}

/** Unlinks the ABHA from the record (wrong person linked). Care contexts already sent stay with ABDM. */
export async function unlinkAbha(auth: AuthContext, patientId: string, reason: string, requestId?: string) {
  if (!String(reason ?? '').trim()) throw new ValidationError('A reason is required');
  const p = await patientOr404(patientId);
  const ids = p.identifiers.filter((i) => i.type === 'ABHA_NUMBER' || i.type === 'ABHA_ADDRESS');
  if (!ids.length) throw new ConflictError('No ABHA is linked to this patient');
  await prisma.$transaction([
    prisma.patientIdentifier.deleteMany({ where: { id: { in: ids.map((i) => i.id) } } }),
    prisma.integrationMessage.updateMany({ where: { patientId, target: 'ABDM', status: { in: ['PENDING', 'FAILED'] } }, data: { status: 'CANCELLED', completedAt: new Date(), lastError: 'ABHA unlinked' } }),
    prisma.abdmCareContext.updateMany({ where: { patientId, status: 'PENDING' }, data: { status: 'FAILED', lastError: 'ABHA unlinked before linking finished' } }),
  ]);
  await auditService.logEvent({ actor: actor(auth), action: 'ABHA_UNLINKED', resource: 'Patient', resourceId: patientId, requestId: requestId || 'abdm', metadata: { reason } });
  return { patientId };
}

export async function patientAbdmStatus(patientId: string) {
  const p = await patientOr404(patientId);
  const [contexts, verification] = await Promise.all([
    prisma.abdmCareContext.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.abhaVerification.findFirst({ where: { patientId }, orderBy: { createdAt: 'desc' } }),
  ]);
  const num = p.identifiers.find((i) => i.type === 'ABHA_NUMBER')?.value ?? null;
  return {
    enabled: abdmEnabled(),
    mode: env.ABDM_MODE,
    abhaNumber: num,
    abhaAddress: p.identifiers.find((i) => i.type === 'ABHA_ADDRESS')?.value ?? null,
    lastVerification: verification ? { status: verification.status, at: verification.updatedAt.toISOString(), maskedId: verification.maskedId } : null,
    careContexts: contexts.map((c) => ({
      id: c.id,
      referenceNumber: c.referenceNumber,
      display: c.display,
      hiType: c.hiType,
      status: c.status,
      linkedAt: c.linkedAt?.toISOString() ?? null,
      lastError: c.lastError,
    })),
  };
}

// ---------------------------------------------------------------------------
// Care contexts (HIP-initiated linking)
// ---------------------------------------------------------------------------

async function abhaOf(patientId: string) {
  const ids = await prisma.patientIdentifier.findMany({ where: { patientId, type: { in: ['ABHA_NUMBER', 'ABHA_ADDRESS'] } } });
  const number = ids.find((i) => i.type === 'ABHA_NUMBER')?.value ?? null;
  const address = ids.find((i) => i.type === 'ABHA_ADDRESS')?.value ?? null;
  return address ? { number, address } : null;
}

/**
 * Called when a record is final (visit completed, report verified, discharge signed). Queues it
 * to be linked to the patient's ABHA. Never throws into the clinical flow.
 */
export async function careContextReady(kind: DocumentRef['kind'], ref: string, patientId: string, display: string, userId?: string | null) {
  if (!abdmEnabled()) return null;
  try {
    const abha = await abhaOf(patientId);
    if (!abha) {
      await queueDeepLinkSms(patientId, userId);
      return null;
    }
    const referenceNumber = `${kind}:${ref}`;
    const cc = await prisma.abdmCareContext.upsert({
      where: { referenceNumber },
      update: {},
      create: { patientId, abhaAddress: abha.address, referenceNumber, display: display.slice(0, 120), hiType: KIND_HI_TYPE[kind] },
    });
    if (cc.status === 'LINKED') return cc;
    await enqueue({ target: 'ABDM', kind: 'ABDM_LINK_CARE_CONTEXT', payload: { careContextId: cc.id }, dedupeKey: `abdm-cc:${referenceNumber}`, patientId, createdById: userId ?? null });
    return cc;
  } catch (e) {
    console.error('[ABDM] could not queue care context:', (e as Error).message);
    return null;
  }
}

/**
 * A new record for a patient without ABHA: ABDM expects the hospital to SMS the patient a link
 * (HIP_INIT_NOTIFY) so they can find and link the record from their ABHA app. At most one SMS
 * per patient per day.
 */
async function queueDeepLinkSms(patientId: string, userId?: string | null) {
  const phone = await prisma.patientContact.findFirst({ where: { patientId, type: 'PHONE' }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
  const mobile = phone?.value.replace(/\D/g, '').slice(-10) ?? '';
  if (mobile.length !== 10) return;
  const day = new Date().toISOString().slice(0, 10);
  await enqueue({ target: 'ABDM', kind: 'ABDM_DEEPLINK_SMS', payload: { phone: mobile }, dedupeKey: `abdm-deeplink:${patientId}:${day}`, patientId, createdById: userId ?? null, maxAttempts: 4 });
}

export async function linkExistingRecords(patientId: string, userId: string) {
  const docs = await listDocuments(patientId);
  let n = 0;
  for (const d of docs) if (await careContextReady(d.kind, d.ref, patientId, d.display, userId)) n++;
  return n;
}

const GENDER_ABDM: Record<string, string> = { MALE: 'M', FEMALE: 'F', OTHER: 'O' };

registerHandler('ABDM_LINK_TOKEN', async (payload: { patientId: string; abhaAddress: string }, message) => {
  const p = await prisma.patient.findUnique({ where: { id: payload.patientId } });
  const abha = p ? await abhaOf(p.id) : null;
  if (!p || !abha || abha.address !== payload.abhaAddress) throw new IntegrationError('The patient no longer has this ABHA linked', false);
  const requestId = randomUUID();
  await setCorrelation(message.id, requestId);
  await gatewayPost('/v3/token/generate-token', {
    abhaNumber: abha.number ? abha.number.replace(/-/g, '') : undefined,
    abhaAddress: abha.address,
    name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
    gender: GENDER_ABDM[p.gender] ?? 'O',
    yearOfBirth: p.dateOfBirth.getUTCFullYear(),
  }, {}, requestId);
  return { status: 'AWAITING_CALLBACK', correlationId: requestId };
});

registerHandler('ABDM_LINK_CARE_CONTEXT', async (payload: { careContextId: string }, message) => {
  const cc = await prisma.abdmCareContext.findUnique({ where: { id: payload.careContextId }, include: { patient: true } });
  if (!cc) throw new IntegrationError('Care context no longer exists', false);
  if (cc.status === 'LINKED') return { status: 'SUCCEEDED', result: { alreadyLinked: true } };
  const abha = await abhaOf(cc.patientId);
  if (!abha || abha.address !== cc.abhaAddress) throw new IntegrationError('The patient no longer has this ABHA linked', false);
  const token = await prisma.abdmLinkToken.findFirst({ where: { abhaAddress: abha.address } });
  if (!token || token.expiresAt < new Date(Date.now() + 60_000)) {
    // One token request per ABHA per day; the care context waits for it.
    await enqueue({
      target: 'ABDM',
      kind: 'ABDM_LINK_TOKEN',
      payload: { patientId: cc.patientId, abhaAddress: abha.address },
      dedupeKey: `abdm-lt:${abha.address}:${localDate()}`,
      patientId: cc.patientId,
    });
    return { status: 'DEFER', seconds: 60, reason: 'Waiting for a link token from ABDM' };
  }
  const p = cc.patient;
  const requestId = randomUUID();
  await setCorrelation(message.id, requestId);
  await gatewayPost(
    '/hip/v3/link/carecontext',
    {
      abhaNumber: abha.number ? abha.number.replace(/-/g, '') : undefined,
      abhaAddress: abha.address,
      patient: [
        {
          referenceNumber: p.id,
          display: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
          careContexts: [{ referenceNumber: cc.referenceNumber, display: cc.display }],
          hiType: cc.hiType,
          count: 1,
        },
      ],
    },
    { 'X-LINK-TOKEN': token.token },
    requestId
  );
  return { status: 'AWAITING_CALLBACK', correlationId: requestId };
});

registerHandler('ABDM_SHARE_ACK', async (payload: { requestId: string; abhaAddress: string; context: string | null; tokenNumber: number }) => {
  await gatewayPost('/patient-share/v3/on-share', {
    acknowledgement: { abhaAddress: payload.abhaAddress, status: 'SUCCESS', profile: { context: payload.context ?? '', tokenNumber: String(payload.tokenNumber), expiry: '1800' } },
    response: { requestId: payload.requestId },
  });
  return { status: 'SUCCEEDED', result: { tokenNumber: payload.tokenNumber } };
});

// ---------------------------------------------------------------------------
// Gateway callbacks
// ---------------------------------------------------------------------------

type CallbackError = { code?: string | number; message?: string } | null | undefined;
const errText = (e: CallbackError) => (e ? `ABDM error${e.code ? ` ${e.code}` : ''}: ${e.message ?? 'unknown'}` : '');

export async function onGenerateToken(body: { abhaAddress?: string; linkToken?: string; error?: CallbackError; response?: { requestId?: string } }) {
  const correlation = body.response?.requestId;
  if (!correlation) throw new ValidationError('response.requestId is required');
  if (body.error || !body.linkToken || !body.abhaAddress) {
    await completeByCorrelation(correlation, { ok: false, error: errText(body.error) || 'No link token in the callback', retryable: true });
    return;
  }
  const msg = await prisma.integrationMessage.findUnique({ where: { correlationId: correlation } });
  const expected = (msg?.payload as { abhaAddress?: string } | undefined)?.abhaAddress;
  if (!msg || expected !== body.abhaAddress) return; // not ours, or not for this ABHA: ignore
  await prisma.abdmLinkToken.upsert({
    where: { hospitalId_abhaAddress: { hospitalId: msg.hospitalId, abhaAddress: body.abhaAddress } },
    update: { token: body.linkToken, expiresAt: new Date(Date.now() + LINK_TOKEN_TTL_MS) },
    create: { hospitalId: msg.hospitalId, abhaAddress: body.abhaAddress, token: body.linkToken, expiresAt: new Date(Date.now() + LINK_TOKEN_TTL_MS) },
  });
  await completeByCorrelation(correlation, { ok: true, result: { tokenReceived: true } });
  await wake({ kind: 'ABDM_LINK_CARE_CONTEXT', patientId: msg.patientId });
}

export async function onLinkCareContext(body: { abhaAddress?: string; status?: string; error?: CallbackError; response?: { requestId?: string } }) {
  const correlation = body.response?.requestId;
  if (!correlation) throw new ValidationError('response.requestId is required');
  const msg = await prisma.integrationMessage.findUnique({ where: { correlationId: correlation } });
  if (!msg || msg.kind !== 'ABDM_LINK_CARE_CONTEXT') return;
  const ccId = (msg.payload as { careContextId: string }).careContextId;
  if (body.error) {
    const text = errText(body.error);
    // An invalid or expired link token: drop it so the next attempt asks for a fresh one.
    if (/token/i.test(text)) await prisma.abdmLinkToken.deleteMany({ where: { abhaAddress: body.abhaAddress ?? '' } });
    await prisma.abdmCareContext.update({ where: { id: ccId }, data: { lastError: text.slice(0, 300) } });
    await completeByCorrelation(correlation, { ok: false, error: text, retryable: true });
    const after = await prisma.integrationMessage.findUnique({ where: { id: msg.id } });
    if (after?.status === 'DEAD') await prisma.abdmCareContext.update({ where: { id: ccId }, data: { status: 'FAILED' } });
    return;
  }
  await prisma.abdmCareContext.update({ where: { id: ccId }, data: { status: 'LINKED', linkedAt: new Date(), lastError: null } });
  await completeByCorrelation(correlation, { ok: true, result: { status: body.status ?? 'SUCCESS' } });
}

interface SharePayload {
  intent?: string;
  metaData?: { hipId?: string; context?: string };
  profile?: {
    patient?: {
      abhaNumber?: string;
      abhaAddress?: string;
      name?: string;
      gender?: string;
      yearOfBirth?: number | string;
      dayOfBirth?: number | string;
      monthOfBirth?: number | string;
      phoneNumber?: string;
      address?: { line?: string; district?: string; state?: string; pincode?: string };
    };
  };
}

/** Scan & Share: a patient scanned the hospital's QR in their ABHA app and shared their profile. */
export async function onPatientShare(requestId: string | undefined, body: SharePayload) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const pt = body.profile?.patient;
  if (!pt?.abhaAddress || !pt.name) throw new ValidationError('profile.patient with abhaAddress and name is required');
  if (body.metaData?.hipId && abdmIds().hipId && body.metaData.hipId !== abdmIds().hipId) throw new ValidationError('This share is for a different facility');
  const existing = await prisma.abdmShareRequest.findUnique({ where: { requestId } });
  if (existing) return existing;
  const tokenDate = localDate();
  const yob = Number(pt.yearOfBirth) || null;
  const pad = (v: unknown) => (v ? String(v).padStart(2, '0') : null);
  const dob = yob && pad(pt.monthOfBirth) && pad(pt.dayOfBirth) ? `${yob}-${pad(pt.monthOfBirth)}-${pad(pt.dayOfBirth)}` : null;
  let abhaNumber: string | null = null;
  try {
    abhaNumber = pt.abhaNumber ? normaliseAbhaNumber(pt.abhaNumber) : null;
  } catch {
    abhaNumber = null;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const last = await tx.abdmShareRequest.findFirst({ where: { tokenDate }, orderBy: { tokenNumber: 'desc' }, select: { tokenNumber: true } });
        const tokenNumber = (last?.tokenNumber ?? 0) + 1;
        const row = await tx.abdmShareRequest.create({
          data: {
            requestId,
            counterCode: body.metaData?.context?.slice(0, 60) ?? null,
            abhaNumber,
            abhaAddress: pt.abhaAddress!,
            name: pt.name!.slice(0, 120),
            gender: String(pt.gender ?? 'O').slice(0, 1).toUpperCase(),
            yearOfBirth: yob,
            dateOfBirth: dob,
            mobile: pt.phoneNumber ? String(pt.phoneNumber).replace(/\D/g, '').slice(-10) : null,
            address: pt.address ? [pt.address.line, pt.address.district, pt.address.state, pt.address.pincode].filter(Boolean).join(', ').slice(0, 300) : null,
            tokenNumber,
            tokenDate,
          },
        });
        await enqueue(
          { target: 'ABDM', kind: 'ABDM_SHARE_ACK', payload: { requestId, abhaAddress: row.abhaAddress, context: row.counterCode, tokenNumber }, dedupeKey: `abdm-share:${requestId}`, maxAttempts: 4 },
          tx
        );
        return row;
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002' && attempt < 5) continue;
      throw e;
    }
  }
}

// ---------------------------------------------------------------------------
// Scan & Share queue at the registration desk
// ---------------------------------------------------------------------------

export async function listShareRequests(status: string | undefined, date: string | undefined) {
  const rows = await prisma.abdmShareRequest.findMany({
    where: { ...(status ? { status } : {}), tokenDate: date ?? localDate() },
    orderBy: { tokenNumber: 'asc' },
    take: 300,
  });
  const addresses = rows.map((r) => r.abhaAddress);
  const numbers = rows.map((r) => r.abhaNumber).filter(Boolean) as string[];
  const known = await prisma.patientIdentifier.findMany({
    where: { OR: [{ type: 'ABHA_ADDRESS', value: { in: addresses } }, { type: 'ABHA_NUMBER', value: { in: numbers } }] },
    select: { value: true, patient: { select: { id: true, uhid: true, firstName: true, lastName: true } } },
  });
  const byValue = new Map(known.map((k) => [k.value, k.patient]));
  return rows.map((r) => {
    const match = byValue.get(r.abhaAddress) ?? (r.abhaNumber ? byValue.get(r.abhaNumber) : undefined);
    return {
      id: r.id,
      tokenNumber: r.tokenNumber,
      tokenDate: r.tokenDate,
      counterCode: r.counterCode,
      status: r.status,
      name: r.name,
      gender: r.gender,
      yearOfBirth: r.yearOfBirth,
      dateOfBirth: r.dateOfBirth,
      abhaAddress: r.abhaAddress,
      abhaNumber: r.abhaNumber ? maskAbha(r.abhaNumber) : null,
      mobile: r.mobile ? `******${r.mobile.slice(-4)}` : null,
      address: r.address,
      receivedAt: r.createdAt.toISOString(),
      patientId: r.patientId,
      existingPatient: match ? { id: match.id, uhid: match.uhid, name: `${match.firstName} ${match.lastName}` } : null,
    };
  });
}

/**
 * Registers the shared profile: matches an existing record that has this ABHA, or creates a
 * new patient from the ABHA profile. The ABHA is verified by ABDM, so it is linked directly.
 */
export async function registerShareRequest(
  auth: AuthContext,
  id: string,
  input: { patientId?: string; firstName?: string; lastName?: string; phone?: string; addressLine1?: string; city?: string; district?: string; postalCode?: string },
  requestId?: string
) {
  const r = await prisma.abdmShareRequest.findUnique({ where: { id } });
  if (!r) throw new NotFoundError('Share request not found');
  if (r.status !== 'NEW') throw new ConflictError('This share request has already been handled');

  const ids = [
    { type: 'ABHA_ADDRESS' as const, value: r.abhaAddress },
    ...(r.abhaNumber ? [{ type: 'ABHA_NUMBER' as const, value: r.abhaNumber }] : []),
  ];
  const taken = await prisma.patientIdentifier.findMany({ where: { OR: ids }, select: { patientId: true } });
  const owners = [...new Set(taken.map((t) => t.patientId))];
  if (owners.length > 1) throw new ConflictError('This ABHA is linked to more than one record; merge the records first');

  let patientId = input.patientId || owners[0];
  let created = false;
  if (patientId) {
    if (owners[0] && owners[0] !== patientId) throw new ConflictError('This ABHA is linked to a different patient record');
    const p = await patientOr404(patientId);
    if (!owners[0]) {
      // Linking to an existing record that has no ABHA: the demographics must agree.
      const mism = demographicMismatches(p, { name: r.name, gender: r.gender, yearOfBirth: r.yearOfBirth });
      if (mism.length) throw new ConflictError(`The shared profile differs from this patient (${mism.join(', ')}); use the ABHA verify flow on the record instead`);
      for (const i of ids) await prisma.patientIdentifier.create({ data: { patientId, ...i, issuingAuthority: 'ABDM', isPrimary: false } });
    }
  } else {
    const parts = r.name.trim().split(/\s+/);
    const firstName = (input.firstName ?? parts[0] ?? '').trim();
    const lastName = (input.lastName ?? (parts.length > 1 ? parts[parts.length - 1] : '')).trim();
    if (!lastName) throw new ValidationError('The ABHA profile has a single name; enter the last name as the patient gives it');
    const phone = (input.phone ?? r.mobile ?? '').replace(/\D/g, '');
    if (phone.length < 10) throw new ValidationError('A 10-digit phone number is required');
    const dob = r.dateOfBirth ?? (r.yearOfBirth ? `${r.yearOfBirth}-07-01` : null);
    if (!dob) throw new ValidationError('The ABHA profile has no year of birth');
    const address =
      input.addressLine1 && input.city && input.district && input.postalCode
        ? [{ type: 'CURRENT', addressLine1: input.addressLine1, city: input.city, district: input.district, postalCode: input.postalCode, isPrimary: true }]
        : [];
    const record = createPatientSchema.parse({
      firstName,
      middleName: parts.length > 2 && !input.firstName ? parts.slice(1, -1).join(' ') : undefined,
      lastName,
      gender: r.gender === 'M' ? 'MALE' : r.gender === 'F' ? 'FEMALE' : 'OTHER',
      dateOfBirth: dob,
      isEstimatedDob: !r.dateOfBirth,
      bloodGroup: 'UNKNOWN',
      nationality: 'Indian',
      identifiers: ids.map((i) => ({ ...i, issuingAuthority: 'ABDM', isPrimary: false })),
      contacts: [{ type: 'PHONE', value: phone.slice(-10), isPrimary: true }],
      addresses: address,
      emergencyContacts: [],
      insurances: [],
      allergies: [],
      conditions: [],
      medications: [],
      consents: [],
    });
    const p = await patientsService.createPatient(record, auth);
    patientId = p.id;
    created = true;
  }
  await prisma.abdmShareRequest.update({ where: { id }, data: { status: 'REGISTERED', patientId, handledById: auth.userId, handledAt: new Date() } });
  await auditService.logEvent({
    actor: actor(auth),
    action: 'ABDM_SHARE_REGISTERED',
    resource: 'Patient',
    resourceId: patientId,
    requestId: requestId || 'abdm',
    metadata: { token: r.tokenNumber, created },
  });
  return { patientId, created };
}

export async function dismissShareRequest(auth: AuthContext, id: string) {
  const r = await prisma.abdmShareRequest.findUnique({ where: { id } });
  if (!r) throw new NotFoundError('Share request not found');
  if (r.status !== 'NEW') throw new ConflictError('This share request has already been handled');
  await prisma.abdmShareRequest.update({ where: { id }, data: { status: 'DISMISSED', handledById: auth.userId, handledAt: new Date() } });
  return { id, status: 'DISMISSED' };
}
