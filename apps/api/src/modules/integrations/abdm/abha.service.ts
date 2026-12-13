/**
 * ABDM milestone 1 at the desk: create an ABHA with Aadhaar OTP, find a patient's ABHA by
 * mobile, and log in with an Aadhaar number or ABHA address. Each flow is a short-lived
 * AbhaSession; once verified, the profile can fill a new registration or be linked to an
 * existing patient, and the ABHA card can be viewed or downloaded.
 *
 * Aadhaar numbers are never stored: the session keeps only the value encrypted with ABDM's
 * public key (needed to resend the OTP), which this server cannot read back.
 */
import { createHash } from 'node:crypto';
import { attachAbhaNumber } from '../../persons/persons.service.js';
import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { IntegrationError } from '../http.js';
import { registerMaintenance } from '../outbox.js';
import {
  abdmEnabled,
  abhaCard,
  abhaRawProfile,
  encryptForAbdm,
  enrolAddressSuggestions,
  enrolByAadhaar,
  enrolRequestAadhaarOtp,
  enrolRequestMobileOtp,
  enrolSetAbhaAddress,
  enrolVerifyMobileOtp,
  loginRequestOtp,
  loginVerifyOtp,
  phrRawProfile,
  phrRequestOtp,
  phrVerifyOtp,
  searchAbhaByMobile,
  toAbhaProfile,
  type FoundAccount,
  type LoginKind,
  type OtpMethod,
} from './client.js';
import { demographicMismatches, linkExistingRecords, normaliseAbhaNumber } from './abdm.service.js';

/** Shown verbatim to the patient before ABHA creation (ABDM consent, version 1.4). */
export const ABHA_CONSENT_TEXT =
  'I, hereby declare that I am voluntarily sharing my Aadhaar number and demographic information issued by UIDAI, with National Health Authority (NHA) for the sole purpose of creation of ABHA number. I understand that my ABHA number can be used and shared for purposes as may be notified by ABDM from time to time including provision of healthcare services. Further, I am aware that my personal identifiable information (Name, Address, Age, Date of Birth, Gender and Photograph) may be made available to the entities working in the National Digital Health Ecosystem (NDHE) which inter alia includes stakeholders and entities such as healthcare professionals (e.g. doctors), facilities (e.g. hospitals, laboratories) and data fiduciaries (e.g. health programmes), which are registered with or linked to the Ayushman Bharat Digital Mission (ABDM), and various processes there under. I authorize NHA to use my Aadhaar number for performing Aadhaar based authentication with UIDAI as per the provisions of the Aadhaar (Targeted Delivery of Financial and other Subsidies, Benefits and Services) Act, 2016 for the aforesaid purpose. I understand that UIDAI will share my e-KYC details, or response of “Yes” with NHA upon successful authentication. I have been duly informed about the option of using other IDs apart from Aadhaar; however, I consciously choose to use Aadhaar number for the purpose of availing benefits across the NDHE. I am aware that my personal identifiable information excluding Aadhaar number / VID number can be used and shared for purposes as mentioned above. I reserve the right to revoke the given consent at any point of time as per provisions of Aadhaar Act and Regulations.';
export const ABHA_CONSENT_VERSION = '1.4';
const CONSENT_HASH = createHash('sha256').update(ABHA_CONSENT_TEXT).digest('hex');

const SESSION_TTL_MS = 30 * 60_000;
const RESEND_AFTER_MS = 60_000;
const MAX_RESENDS = 2;
const MAX_TRIES = 3;
const MAX_SESSIONS_PER_HOUR = 20;

type Flow = 'CREATE' | 'FIND_MOBILE' | 'LOGIN_AADHAAR' | 'LOGIN_ADDRESS';
type Step = 'OTP_SENT' | 'SELECT_ACCOUNT' | 'MOBILE_OTP_SENT' | 'NEEDS_ADDRESS' | 'VERIFIED' | 'LINKED' | 'FAILED' | 'EXPIRED';
type Profile = ReturnType<typeof toAbhaProfile>;
interface SessionData {
  /** CREATE: enrolment transaction (suggestions and address use it). */
  enrolTxnId?: string;
  /** Communication mobile given at creation. */
  mobile?: string;
  mobileVerified?: boolean;
  isNew?: boolean;
  /** FIND_MOBILE */
  searchTxnId?: string;
  accounts?: FoundAccount[];
  selectedIndex?: number;
  loginKind?: LoginKind;
  /** LOGIN_ADDRESS */
  method?: OtpMethod;
  profile?: Profile;
  message?: string | null;
}
type Row = Prisma.AbhaSessionGetPayload<object>;

const actor = (auth: AuthContext) => ({ id: auth.userId, type: 'USER' as const, department: auth.department || undefined });
const dataOf = (r: Row) => (r.data ?? {}) as SessionData;
const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');

function requireOn() {
  if (!abdmEnabled()) throw new ConflictError('ABDM is not switched on for this hospital');
}

/** Partner failures in words the desk can act on (same style as the ABHA verify flow). */
function deskError(e: unknown): never {
  if (e instanceof IntegrationError) {
    if (!e.retryable) {
      const m = /answered \d+: (.*)$/s.exec(e.message);
      let detail = m ? m[1] : e.message;
      try {
        const j = JSON.parse(detail!);
        detail = j.message ?? j.error?.message ?? detail;
      } catch {
        /* not JSON */
      }
      throw new ValidationError(`ABDM refused: ${String(detail).slice(0, 200)}`);
    }
    throw new ConflictError('ABDM could not be reached just now; please try again in a minute');
  }
  throw e;
}

/** Aadhaar: 12 digits, never starting with 0 or 1 (UIDAI). */
export function checkAadhaar(input: unknown) {
  const a = digits(input);
  if (!/^[2-9]\d{11}$/.test(a) || String(input ?? '').replace(/[\s-]/g, '') !== a) throw new ValidationError('Enter the 12-digit Aadhaar number');
  return a;
}
function checkMobile(input: unknown) {
  const m = digits(input).replace(/^(91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(m)) throw new ValidationError('Enter a 10-digit mobile number');
  return m;
}
const ADDRESS_SUFFIX = () => (env.ABDM_MODE === 'production' ? '@abdm' : '@sbx');
/** ABHA address user part: 8–18 letters/digits, at most one dot and one underscore, not at either end. */
export function checkAbhaAddressPart(input: unknown) {
  const part = String(input ?? '').trim().toLowerCase().replace(/@(sbx|abdm)$/, '');
  const ok = /^[a-z0-9][a-z0-9._]{6,16}[a-z0-9]$/.test(part) && (part.match(/\./g) ?? []).length <= 1 && (part.match(/_/g) ?? []).length <= 1 && !/[._]{2}/.test(part);
  if (!ok) throw new ValidationError('An ABHA address has 8–18 letters or digits, and may use one dot and one underscore (not at the start or end)');
  return part;
}
function fullAbhaAddress(input: unknown) {
  const v = String(input ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._]{3,40}(@(sbx|abdm))?$/.test(v)) throw new ValidationError('Enter the ABHA address, for example name.1990@sbx');
  return v.includes('@') ? v : `${v}${ADDRESS_SUFFIX()}`;
}

async function guardRate(auth: AuthContext) {
  const n = await prisma.abhaSession.count({ where: { userId: auth.userId, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
  if (n >= MAX_SESSIONS_PER_HOUR) throw new ConflictError('Too many ABHA requests from this desk in the last hour; try again later');
}

async function patientIfAny(id: unknown) {
  if (!id) return null;
  const p = await prisma.patient.findUnique({ where: { id: String(id) } });
  if (!p || p.deletedAt) throw new NotFoundError('Patient not found');
  return p.id;
}

async function open(auth: AuthContext, id: string) {
  const r = await prisma.abhaSession.findUnique({ where: { id } });
  if (!r) throw new NotFoundError('ABHA session not found');
  if (r.userId !== auth.userId) throw new ForbiddenError('This ABHA session was started by another user');
  if (r.expiresAt < new Date() && !['LINKED', 'FAILED', 'EXPIRED'].includes(r.step)) {
    await expire(r.id);
    throw new ConflictError('This ABHA session has expired; start again');
  }
  if (r.step === 'EXPIRED') throw new ConflictError('This ABHA session has expired; start again');
  return r;
}

async function expire(id: string) {
  await prisma.abhaSession.update({ where: { id }, data: { step: 'EXPIRED', data: Prisma.DbNull, xToken: null, loginRef: null } });
}

function save(id: string, patch: Partial<{ step: Step; txnId: string; data: SessionData; xToken: string | null; tokenExpiresAt: Date | null; otpSentAt: Date; resends: number; attempts: number; loginRef: string | null; otpSystem: string; maskedId: string }>) {
  const { data, ...rest } = patch;
  return prisma.abhaSession.update({
    where: { id },
    data: { ...rest, ...(data ? { data: data as unknown as Prisma.InputJsonValue } : {}), expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });
}

async function create(auth: AuthContext, v: { flow: Flow; step: Step; txnId: string; otpSystem: string; maskedId: string; loginRef?: string | null; patientId: string | null; data: SessionData; consent?: boolean }) {
  return prisma.abhaSession.create({
    data: {
      flow: v.flow,
      step: v.step,
      userId: auth.userId,
      patientId: v.patientId,
      txnId: v.txnId,
      otpSystem: v.otpSystem,
      maskedId: v.maskedId,
      loginRef: v.loginRef ?? null,
      otpSentAt: new Date(),
      data: v.data as unknown as Prisma.InputJsonValue,
      consentHash: v.consent ? CONSENT_HASH : null,
      consentAt: v.consent ? new Date() : null,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
}

const GENDER_IN: Record<string, 'MALE' | 'FEMALE' | 'OTHER'> = { M: 'MALE', F: 'FEMALE', O: 'OTHER', T: 'OTHER' };

/** Registration form values taken from the ABHA profile (the desk reviews them before saving). */
function prefillOf(p: Profile, mobile: string | undefined) {
  const parts = p.name.trim().split(/\s+/);
  const firstName = p.firstName || parts[0] || '';
  const lastName = p.lastName || (parts.length > 1 ? parts[parts.length - 1] : '') || '';
  const middleName = p.middleName || (!p.firstName && parts.length > 2 ? parts.slice(1, -1).join(' ') : '') || '';
  const phone = mobile ?? (/^\d{10}$/.test(digits(p.mobile)) ? digits(p.mobile) : '');
  return {
    firstName,
    middleName,
    lastName,
    gender: GENDER_IN[String(p.gender).toUpperCase()] ?? 'UNKNOWN',
    dateOfBirth: p.dateOfBirth ?? (p.yearOfBirth ? `${p.yearOfBirth}-01-01` : ''),
    isEstimatedDob: !p.dateOfBirth && !!p.yearOfBirth,
    phone,
    address: p.address ? { addressLine1: p.address, district: p.district ?? '', state: p.state ?? '', postalCode: p.pincode ?? '' } : null,
  };
}

async function present(r: Row) {
  const d = dataOf(r);
  const p = d.profile ?? null;
  let alreadyLinkedTo: { patientId: string; uhid: string; name: string } | null = null;
  if (p?.abhaNumber) {
    let num = '';
    try {
      num = normaliseAbhaNumber(p.abhaNumber);
    } catch {
      /* masked or missing */
    }
    const idRow = num ? await prisma.patientIdentifier.findFirst({ where: { type: 'ABHA_NUMBER', value: num }, include: { patient: true } }) : null;
    if (idRow && !idRow.patient.deletedAt) alreadyLinkedTo = { patientId: idRow.patientId, uhid: idRow.patient.uhid, name: [idRow.patient.firstName, idRow.patient.lastName].join(' ') };
  }
  const resendAt = r.otpSentAt.getTime() + RESEND_AFTER_MS;
  return {
    id: r.id,
    flow: r.flow,
    step: r.step,
    patientId: r.patientId,
    maskedId: r.maskedId,
    message: d.message ?? null,
    expiresAt: r.expiresAt.toISOString(),
    otp: ['OTP_SENT', 'MOBILE_OTP_SENT'].includes(r.step)
      ? { resendAvailableAt: new Date(resendAt).toISOString(), resendsLeft: Math.max(0, MAX_RESENDS - r.resends), triesLeft: Math.max(0, MAX_TRIES - r.attempts), method: r.otpSystem === 'aadhaar' ? 'aadhaar' : 'mobile' }
      : null,
    accounts: r.step === 'SELECT_ACCOUNT' ? d.accounts ?? [] : undefined,
    isNew: d.isNew ?? null,
    mobileVerified: r.flow === 'CREATE' ? d.mobileVerified ?? false : null,
    profile: p,
    cardAvailable: !!r.xToken && !!r.tokenExpiresAt && r.tokenExpiresAt > new Date(),
    alreadyLinkedTo,
    prefill: p ? prefillOf(p, d.mobile) : null,
  };
}

export async function getSession(auth: AuthContext, id: string) {
  return present(await open(auth, id));
}

async function audit(auth: AuthContext, action: string, r: { id: string; patientId: string | null }, requestId: string | undefined, metadata: Record<string, unknown>) {
  await auditService.logEvent({ actor: actor(auth), action, resource: r.patientId ? 'Patient' : 'AbhaSession', resourceId: r.patientId ?? r.id, requestId: requestId || 'abdm', metadata: { session: r.id, ...metadata } });
}

// ---------------------------------------------------------------------------
// Starting a flow
// ---------------------------------------------------------------------------

export async function startCreate(auth: AuthContext, input: { aadhaar: string; consentAgreed: boolean; consentVersion?: string; patientId?: string }, requestId?: string) {
  requireOn();
  if (input.consentAgreed !== true) throw new ValidationError('The patient must agree to the ABHA consent before an ABHA is created');
  if (input.consentVersion && input.consentVersion !== ABHA_CONSENT_VERSION) throw new ValidationError('The consent text has changed; reload the page');
  const aadhaar = checkAadhaar(input.aadhaar);
  const patientId = await patientIfAny(input.patientId);
  await guardRate(auth);
  let enc: string;
  let res: { txnId: string; message?: string };
  try {
    enc = await encryptForAbdm(aadhaar);
    res = await enrolRequestAadhaarOtp(enc);
  } catch (e) {
    deskError(e);
  }
  const r = await create(auth, { flow: 'CREATE', step: 'OTP_SENT', txnId: res.txnId, otpSystem: 'aadhaar', maskedId: `XXXX-XXXX-${aadhaar.slice(-4)}`, loginRef: enc, patientId, data: { message: res.message ?? null }, consent: true });
  await audit(auth, 'ABHA_CREATE_CONSENT', r, requestId, { consentVersion: ABHA_CONSENT_VERSION, consentHash: CONSENT_HASH, aadhaar: r.maskedId });
  return present(r);
}

export async function startFindByMobile(auth: AuthContext, input: { mobile: string; patientId?: string }, requestId?: string) {
  requireOn();
  const mobile = checkMobile(input.mobile);
  const patientId = await patientIfAny(input.patientId);
  await guardRate(auth);
  let found: Awaited<ReturnType<typeof searchAbhaByMobile>>;
  try {
    found = await searchAbhaByMobile(mobile);
  } catch (e) {
    deskError(e);
  }
  const r = await create(auth, {
    flow: 'FIND_MOBILE',
    step: 'SELECT_ACCOUNT',
    txnId: found.txnId,
    otpSystem: 'abdm',
    maskedId: `******${mobile.slice(-4)}`,
    patientId,
    data: { searchTxnId: found.txnId, accounts: found.accounts, mobile, message: found.accounts.length ? null : 'No ABHA is registered with this mobile number' },
  });
  await audit(auth, 'ABHA_SEARCHED', r, requestId, { by: 'mobile', found: found.accounts.length });
  return present(r);
}

export async function startLogin(auth: AuthContext, input: { kind: 'aadhaar' | 'abha-address'; value: string; method?: OtpMethod; patientId?: string }, requestId?: string) {
  requireOn();
  const patientId = await patientIfAny(input.patientId);
  await guardRate(auth);
  if (input.kind === 'aadhaar') {
    const aadhaar = checkAadhaar(input.value);
    let enc: string;
    let res: { txnId: string; message?: string };
    try {
      enc = await encryptForAbdm(aadhaar);
      res = await loginRequestOtp('aadhaar', enc);
    } catch (e) {
      deskError(e);
    }
    const r = await create(auth, { flow: 'LOGIN_AADHAAR', step: 'OTP_SENT', txnId: res.txnId, otpSystem: 'aadhaar', maskedId: `XXXX-XXXX-${aadhaar.slice(-4)}`, loginRef: enc, patientId, data: { loginKind: 'aadhaar', message: res.message ?? null } });
    await audit(auth, 'ABHA_OTP_REQUESTED', r, requestId, { by: 'aadhaar', id: r.maskedId });
    return present(r);
  }
  if (input.kind !== 'abha-address') throw new ValidationError('Log in with an Aadhaar number or an ABHA address');
  const method: OtpMethod = input.method === 'aadhaar' ? 'aadhaar' : 'mobile';
  const address = fullAbhaAddress(input.value);
  let enc: string;
  let res: { txnId: string; message?: string };
  try {
    enc = await encryptForAbdm(address);
    res = await phrRequestOtp(enc, method);
  } catch (e) {
    deskError(e);
  }
  const r = await create(auth, { flow: 'LOGIN_ADDRESS', step: 'OTP_SENT', txnId: res.txnId, otpSystem: method === 'aadhaar' ? 'aadhaar' : 'abdm', maskedId: address, loginRef: enc, patientId, data: { method, message: res.message ?? null } });
  await audit(auth, 'ABHA_OTP_REQUESTED', r, requestId, { by: 'abha-address', method });
  return present(r);
}

/** Find by mobile: the patient picks their ABHA from the list; an OTP goes to them. */
export async function selectAccount(auth: AuthContext, id: string, input: { index: number; method?: OtpMethod }, requestId?: string) {
  requireOn();
  const r = await open(auth, id);
  if (r.flow !== 'FIND_MOBILE' || r.step !== 'SELECT_ACCOUNT') throw new ConflictError('Nothing to choose in this session');
  const d = dataOf(r);
  const acct = (d.accounts ?? []).find((a) => a.index === Number(input.index));
  if (!acct) throw new ValidationError('Choose one of the ABHA accounts listed');
  const kind: LoginKind = input.method === 'aadhaar' ? 'index-aadhaar' : 'index-mobile';
  let enc: string;
  let res: { txnId: string; message?: string };
  try {
    enc = await encryptForAbdm(String(acct.index));
    res = await loginRequestOtp(kind, enc, d.searchTxnId);
  } catch (e) {
    deskError(e);
  }
  const out = await save(r.id, { step: 'OTP_SENT', txnId: res.txnId, loginRef: enc, otpSentAt: new Date(), resends: 0, attempts: 0, otpSystem: kind === 'index-aadhaar' ? 'aadhaar' : 'abdm', maskedId: acct.abhaNumber, data: { ...d, selectedIndex: acct.index, loginKind: kind, message: res.message ?? null } });
  await audit(auth, 'ABHA_OTP_REQUESTED', out, requestId, { by: 'mobile-search', account: acct.abhaNumber });
  return present(out);
}

// ---------------------------------------------------------------------------
// OTP
// ---------------------------------------------------------------------------

export async function resendOtp(auth: AuthContext, id: string, requestId?: string) {
  requireOn();
  const r = await open(auth, id);
  if (r.step !== 'OTP_SENT' && r.step !== 'MOBILE_OTP_SENT') throw new ConflictError('No OTP is waiting in this session');
  const wait = Math.ceil((r.otpSentAt.getTime() + RESEND_AFTER_MS - Date.now()) / 1000);
  if (wait > 0) throw new ConflictError(`You can resend the OTP in ${wait} seconds`);
  if (r.resends >= MAX_RESENDS) throw new ConflictError('The OTP has been resent twice already; start again');
  const d = dataOf(r);
  let res: { txnId: string; message?: string };
  try {
    if (r.step === 'MOBILE_OTP_SENT') res = await enrolRequestMobileOtp(d.enrolTxnId ?? r.txnId, d.mobile!);
    else if (r.flow === 'CREATE') res = await enrolRequestAadhaarOtp(r.loginRef!);
    else if (r.flow === 'LOGIN_ADDRESS') res = await phrRequestOtp(r.loginRef!, d.method ?? 'mobile');
    else res = await loginRequestOtp(d.loginKind ?? 'aadhaar', r.loginRef!, d.searchTxnId);
  } catch (e) {
    deskError(e);
  }
  const out = await save(r.id, { txnId: res.txnId, otpSentAt: new Date(), resends: r.resends + 1, attempts: 0, data: { ...d, message: res.message ?? null } });
  await audit(auth, 'ABHA_OTP_RESENT', out, requestId, { flow: r.flow, step: r.step });
  return present(out);
}

async function wrongOtp(r: Row, e: unknown): Promise<never> {
  if (e instanceof IntegrationError && !e.retryable) {
    const left = MAX_TRIES - (r.attempts + 1);
    if (left <= 0) await prisma.abhaSession.update({ where: { id: r.id }, data: { step: 'FAILED', data: Prisma.DbNull, xToken: null, loginRef: null } });
    throw new ValidationError(left > 0 ? `The OTP was not accepted; ${left} ${left === 1 ? 'try' : 'tries'} left` : 'The OTP was not accepted three times; start again');
  }
  deskError(e);
}

export async function verifySessionOtp(auth: AuthContext, id: string, input: { otp: string; mobile?: string }, requestId?: string) {
  requireOn();
  if (!/^\d{6}$/.test(String(input.otp ?? ''))) throw new ValidationError('The OTP has 6 digits');
  const r = await open(auth, id);
  if (r.step !== 'OTP_SENT' && r.step !== 'MOBILE_OTP_SENT') throw new ConflictError('No OTP is waiting in this session');
  if (r.attempts >= MAX_TRIES) throw new ConflictError('Too many wrong OTPs; start again');
  const mobile = r.flow === 'CREATE' && r.step === 'OTP_SENT' ? checkMobile(input.mobile) : undefined;
  await prisma.abhaSession.update({ where: { id: r.id }, data: { attempts: { increment: 1 } } });
  const d = dataOf(r);

  // --- ABHA creation: Aadhaar OTP ---
  if (r.flow === 'CREATE' && r.step === 'OTP_SENT') {
    let out: Awaited<ReturnType<typeof enrolByAadhaar>>;
    try {
      out = await enrolByAadhaar(r.txnId, input.otp, mobile!);
    } catch (e) {
      return wrongOtp(r, e);
    }
    const profile = toAbhaProfile(out.profile);
    // ABDM returns the mobile only when it matches Aadhaar's; otherwise verify it with an OTP.
    const sameAsAadhaar = digits(profile.mobile).slice(-10) === mobile;
    const next: SessionData = { ...d, enrolTxnId: out.txnId, mobile, mobileVerified: sameAsAadhaar, isNew: out.isNew, profile, message: out.message };
    let step: Step = sameAsAadhaar ? (profile.abhaAddress ? 'VERIFIED' : 'NEEDS_ADDRESS') : 'MOBILE_OTP_SENT';
    let txnId = out.txnId;
    if (!sameAsAadhaar) {
      try {
        const m = await enrolRequestMobileOtp(out.txnId, mobile!);
        txnId = m.txnId;
        next.message = m.message ?? `OTP sent to ******${mobile!.slice(-4)} to verify the communication mobile`;
      } catch (e) {
        // The ABHA exists already; the mobile can be verified later from the ABHA app.
        step = profile.abhaAddress ? 'VERIFIED' : 'NEEDS_ADDRESS';
        next.message = 'ABHA created; the communication mobile could not be verified just now';
        console.error('[ABHA] mobile OTP request failed:', (e as Error).message);
      }
    }
    const saved = await save(r.id, { step, txnId, xToken: out.token, tokenExpiresAt: new Date(Date.now() + out.expiresIn * 1000), otpSentAt: new Date(), resends: 0, attempts: 0, maskedId: profile.abhaNumber || r.maskedId, data: next });
    await audit(auth, out.isNew ? 'ABHA_CREATED' : 'ABHA_EXISTING_FOUND', saved, requestId, { abha: profile.abhaNumber ? `XX-XXXX-XXXX-${profile.abhaNumber.slice(-4)}` : null, mobileSameAsAadhaar: sameAsAadhaar });
    return present(saved);
  }

  // --- ABHA creation: communication mobile OTP ---
  if (r.step === 'MOBILE_OTP_SENT') {
    let out: { txnId: string };
    try {
      out = await enrolVerifyMobileOtp(r.txnId, input.otp);
    } catch (e) {
      return wrongOtp(r, e);
    }
    const profile = { ...d.profile!, mobile: d.mobile ?? d.profile!.mobile };
    const saved = await save(r.id, { step: profile.abhaAddress ? 'VERIFIED' : 'NEEDS_ADDRESS', txnId: out.txnId, attempts: 0, data: { ...d, enrolTxnId: out.txnId ?? d.enrolTxnId, mobileVerified: true, profile, message: 'Communication mobile verified' } });
    await audit(auth, 'ABHA_MOBILE_VERIFIED', saved, requestId, {});
    return present(saved);
  }

  // --- Logins (find by mobile, Aadhaar number, ABHA address) ---
  let token: string;
  let expiresIn: number;
  let raw: Record<string, unknown>;
  try {
    if (r.flow === 'LOGIN_ADDRESS') {
      ({ token, expiresIn } = await phrVerifyOtp(r.txnId, input.otp, d.method ?? 'mobile'));
    } else {
      ({ token, expiresIn } = await loginVerifyOtp(d.loginKind ?? 'aadhaar', r.txnId, input.otp));
    }
  } catch (e) {
    return wrongOtp(r, e);
  }
  try {
    raw = r.flow === 'LOGIN_ADDRESS' ? await phrRawProfile(token) : await abhaRawProfile(token);
  } catch (e) {
    deskError(e);
  }
  const profile = toAbhaProfile(raw);
  const saved = await save(r.id, { step: 'VERIFIED', xToken: token, tokenExpiresAt: new Date(Date.now() + expiresIn * 1000), attempts: 0, data: { ...d, profile, message: null } });
  await audit(auth, 'ABHA_VERIFIED', saved, requestId, { flow: r.flow, abha: profile.abhaNumber ? `XX-XXXX-XXXX-${profile.abhaNumber.slice(-4)}` : null });
  return present(saved);
}

// ---------------------------------------------------------------------------
// ABHA address (creation)
// ---------------------------------------------------------------------------

export async function addressSuggestions(auth: AuthContext, id: string) {
  requireOn();
  const r = await open(auth, id);
  if (r.step !== 'NEEDS_ADDRESS') throw new ConflictError('This session is not choosing an ABHA address');
  try {
    return { suffix: ADDRESS_SUFFIX(), suggestions: (await enrolAddressSuggestions(dataOf(r).enrolTxnId ?? r.txnId)).slice(0, 20) };
  } catch (e) {
    deskError(e);
  }
}

export async function chooseAddress(auth: AuthContext, id: string, input: { abhaAddress: string }, requestId?: string) {
  requireOn();
  const r = await open(auth, id);
  if (r.step !== 'NEEDS_ADDRESS') throw new ConflictError('This session is not choosing an ABHA address');
  const part = checkAbhaAddressPart(input.abhaAddress);
  const d = dataOf(r);
  let out: { abhaNumber: string | null; abhaAddress: string };
  try {
    out = await enrolSetAbhaAddress(d.enrolTxnId ?? r.txnId, part);
  } catch (e) {
    deskError(e);
  }
  const profile = { ...d.profile!, abhaAddress: out.abhaAddress };
  const saved = await save(r.id, { step: 'VERIFIED', data: { ...d, profile, message: null } });
  await audit(auth, 'ABHA_ADDRESS_CREATED', saved, requestId, { abhaAddress: out.abhaAddress });
  return present(saved);
}

// ---------------------------------------------------------------------------
// Card, linking, ending
// ---------------------------------------------------------------------------

export async function sessionCard(auth: AuthContext, id: string, requestId?: string) {
  requireOn();
  const r = await open(auth, id);
  if (!['VERIFIED', 'NEEDS_ADDRESS', 'LINKED'].includes(r.step) || !r.xToken || !r.tokenExpiresAt || r.tokenExpiresAt < new Date()) {
    throw new ConflictError('The ABHA login has ended; verify again to get the card');
  }
  try {
    const card = await abhaCard(r.xToken, r.flow === 'LOGIN_ADDRESS' ? 'phr' : 'abha');
    await audit(auth, 'ABHA_CARD_VIEWED', r, requestId, {});
    return card;
  } catch (e) {
    deskError(e);
  }
}

/** Links the verified ABHA to a patient (the one the session started from, or one just registered). */
export async function linkSession(auth: AuthContext, id: string, input: { patientId?: string; confirmMismatch?: boolean; reason?: string }, requestId?: string) {
  requireOn();
  const r = await open(auth, id);
  if (r.step !== 'VERIFIED') throw new ConflictError(r.step === 'LINKED' ? 'This ABHA is already linked' : 'Finish verification before linking');
  const patientId = String(input.patientId ?? r.patientId ?? '');
  if (!patientId) throw new ValidationError('Choose the patient to link');
  const p = await prisma.patient.findUnique({ where: { id: patientId }, include: { identifiers: true } });
  if (!p || p.deletedAt) throw new NotFoundError('Patient not found');
  const prof = dataOf(r).profile!;
  let abhaNumber: string;
  try {
    abhaNumber = normaliseAbhaNumber(prof.abhaNumber);
  } catch {
    throw new ConflictError('ABDM did not return the ABHA number; verify again');
  }
  const mismatches = demographicMismatches(p, prof);
  if (mismatches.length && !input.confirmMismatch) throw new ConflictError(`The ABHA details differ from the patient record (${mismatches.join(', ')}); confirm after checking an ID document`);
  if (mismatches.length && !String(input.reason ?? '').trim()) throw new ValidationError('Say how the identity was checked');

  await prisma.$transaction(async (tx) => {
    for (const [type, value] of [['ABHA_NUMBER', abhaNumber], ['ABHA_ADDRESS', prof.abhaAddress]] as const) {
      if (!value) continue;
      const taken = await tx.patientIdentifier.findFirst({ where: { type, value } });
      if (taken && taken.patientId !== p.id) throw new ConflictError('This ABHA is already linked to another patient record');
      const mine = p.identifiers.find((i) => i.type === type);
      if (mine && mine.value !== value) await tx.patientIdentifier.delete({ where: { id: mine.id } });
      if (!taken) await tx.patientIdentifier.create({ data: { patientId: p.id, type, value, issuingAuthority: 'ABDM', isPrimary: false } });
    }
    // The verified ABHA number identifies the human: record it on the Person shared across hospitals.
    await attachAbhaNumber(tx, p.id, abhaNumber, prof.abhaAddress);
    await tx.abhaSession.update({ where: { id: r.id }, data: { step: 'LINKED', patientId: p.id } });
  });
  await auditService.logEvent({ actor: actor(auth), action: 'ABHA_LINKED', resource: 'Patient', resourceId: p.id, requestId: requestId || 'abdm', metadata: { session: r.id, flow: r.flow, abha: `XX-XXXX-XXXX-${abhaNumber.slice(-4)}`, mismatchesConfirmed: mismatches, reason: input.reason ?? null } });
  const queued = await linkExistingRecords(p.id, auth.userId);
  return { patientId: p.id, abhaNumber, abhaAddress: prof.abhaAddress, careContextsQueued: queued };
}

export async function endSession(auth: AuthContext, id: string) {
  const r = await prisma.abhaSession.findUnique({ where: { id } });
  if (!r) throw new NotFoundError('ABHA session not found');
  if (r.userId !== auth.userId) throw new ForbiddenError('This ABHA session was started by another user');
  await prisma.abhaSession.update({ where: { id }, data: { step: r.step === 'LINKED' ? 'LINKED' : 'EXPIRED', data: Prisma.DbNull, xToken: null, loginRef: null } });
  return { ended: true };
}

/** Clears profiles and tokens of finished or abandoned sessions. */
export async function purgeAbhaSessions() {
  const now = new Date();
  const clear = { data: Prisma.DbNull, xToken: null, loginRef: null };
  const a = await prisma.abhaSession.updateMany({ where: { expiresAt: { lt: now }, step: { notIn: ['LINKED', 'FAILED', 'EXPIRED'] } }, data: { step: 'EXPIRED', ...clear } });
  const b = await prisma.abhaSession.updateMany({ where: { expiresAt: { lt: now }, OR: [{ xToken: { not: null } }, { loginRef: { not: null } }] }, data: clear });
  return a.count + b.count;
}
registerMaintenance('abha-session-purge', 10 * 60_000, purgeAbhaSessions);

export const abhaInfo = () => ({ consentText: ABHA_CONSENT_TEXT, consentVersion: ABHA_CONSENT_VERSION, addressSuffix: ADDRESS_SUFFIX(), resendAfterSeconds: RESEND_AFTER_MS / 1000, maxResends: MAX_RESENDS });
