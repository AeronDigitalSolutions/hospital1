/**
 * ABDM PHR milestones P1-P4 — the patient app as a Personal Health Record application.
 *
 * The app talks only to this API; this API adds the gateway session, encrypts identifiers,
 * OTPs and passwords with ABDM's public key, and relays to the ABHA PHR-app APIs and the
 * HIE-CM gateway. The patient's ABHA tokens are kept on the phone (secure storage) and sent with
 * each call; nothing here stores them.
 *
 *   P1  registration and login (mobile, email, ABHA address + password/OTP, ABHA number, Aadhaar)
 *   P2  profile, linking records held at facilities, consents, Scan & Share
 *   P3  subscriptions and auto-approval; fetching records under a consent (HIU)
 *   P4  health lockers
 */
import { randomUUID } from 'node:crypto';
import { abdmIds } from '../../../services/hospital-settings.js';
import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { IntegrationError } from '../http.js';
import { completeByCorrelation, enqueue, registerHandler, setCorrelation } from '../outbox.js';
import { abdmEnabled, encryptForAbdm, gatewayPost, gatewayUserCall, hiuId, phrAppBinary, phrAppCall } from './client.js';
import { checkAadhaar } from './abha.service.js';
import { replyToGateway } from './hip.service.js';
import { HI_TYPES, PURPOSES, createPatientConsentRequest, summariseBundle } from './hiu.service.js';

const HIU_HEADERS = () => ({ 'X-HIU-ID': hiuId() });
const iso = (d: Date) => d.toISOString();
const sys = (patientId: string) => ({ id: `patient:${patientId}`, type: 'PATIENT' as const });
const suffix = () => (env.ABDM_CM_ID === 'sbx' ? '@sbx' : '@abdm');
const bearer = (t: string) => `Bearer ${t}`;

function requireOn() {
  if (!abdmEnabled()) throw new ConflictError('ABHA services are not switched on for this hospital');
}
function token(t: string | undefined | null) {
  if (!t || t.length < 8) throw new AppError('Sign in to your ABHA address again', 401, 'ABHA_SIGN_IN');
  return t;
}
/** ABDM answers a bad OTP or password with 200 + authResult failed; surface its message. */
function authOk<T extends { authResult?: string; message?: string }>(b: T | null, fallback: string): T {
  if (!b || (b.authResult && b.authResult !== 'success')) throw new ValidationError(b?.message || fallback);
  return b;
}
/** Turns ABDM's 401 on a patient token into "sign in again" for the app. */
async function relay<T>(fn: () => Promise<T>): Promise<T> {
  requireOn();
  try {
    return await fn();
  } catch (e) {
    if (e instanceof IntegrationError && e.httpStatus === 401) throw new AppError('Your ABHA session has ended. Sign in again.', 401, 'ABHA_SIGN_IN');
    if (e instanceof IntegrationError && e.httpStatus && e.httpStatus >= 400 && e.httpStatus < 500) {
      const m = /"message"\s*:\s*"([^"]{1,200})"/.exec(e.message)?.[1];
      throw new ValidationError(m || 'ABDM did not accept the request');
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Input checks
// ---------------------------------------------------------------------------

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
export function checkMobile(v: unknown) {
  const m = digits(v).replace(/^(91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(m)) throw new ValidationError('Enter a 10-digit mobile number');
  return m;
}
function checkEmail(v: unknown) {
  const e = String(v ?? '').trim().toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/.test(e)) throw new ValidationError('Enter a valid email address');
  return e;
}
function checkAbhaNumber(v: unknown) {
  const d = digits(v);
  if (d.length !== 14) throw new ValidationError('Enter the 14-digit ABHA number');
  return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}-${d.slice(10)}`;
}
/** A full ABHA address (adds the @sbx / @abdm suffix when it is missing). */
export function fullAddress(v: unknown) {
  const s = String(v ?? '').trim().toLowerCase();
  const withSuffix = /@/.test(s) ? s : `${s}${suffix()}`;
  if (!/^[a-z0-9][a-z0-9._]{2,31}@(sbx|abdm)$/.test(withSuffix)) throw new ValidationError('Enter your ABHA address, for example name.1990@sbx');
  return withSuffix;
}
/**
 * ABHA address policy (NHA test cases): 8-18 characters, letters and digits with at most one
 * dot and one underscore, starting with a letter, not ending with a dot or underscore.
 */
export function checkNewAddress(v: unknown) {
  const part = String(v ?? '').trim().toLowerCase().replace(/@(sbx|abdm)$/, '');
  if (part.length < 8 || part.length > 18) throw new ValidationError('An ABHA address has 8 to 18 characters');
  if (/^[0-9]/.test(part)) throw new ValidationError('An ABHA address cannot start with a number');
  if (!/^[a-z][a-z0-9._]*[a-z0-9]$/.test(part)) throw new ValidationError('Use letters and numbers, with at most one dot and one underscore, not at the start or end');
  if ((part.match(/\./g) ?? []).length > 1 || (part.match(/_/g) ?? []).length > 1 || /[._]{2}/.test(part)) throw new ValidationError('Use at most one dot and one underscore');
  return part;
}
const KEYBOARD_ROWS = ['abcdefghijklmnopqrstuvwxyz', '0123456789', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890'];
/** Password policy (NHA test cases). Returns null when the password is acceptable. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'Use at least 8 characters';
  if (/\s/.test(pw)) return 'Spaces are not allowed';
  if (!/[A-Z]/.test(pw)) return 'Add an uppercase letter';
  if (!/[a-z]/.test(pw)) return 'Add a lowercase letter';
  if (!/[0-9]/.test(pw)) return 'Add a number';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Add a special character, such as @ # $ !';
  if (/(.)\1\1/.test(pw)) return 'Do not repeat a character more than twice in a row';
  const low = pw.toLowerCase();
  for (let i = 0; i + 3 <= low.length; i++) {
    const tri = low.slice(i, i + 3);
    if (KEYBOARD_ROWS.some((row) => row.includes(tri) || [...row].reverse().join('').includes(tri))) return 'Avoid sequences such as abc, 123 or qwe';
  }
  if (pw.length > 64) return 'Use at most 64 characters';
  return null;
}
function checkOtp(v: unknown) {
  const o = digits(v);
  if (!/^\d{6}$/.test(o)) throw new ValidationError('Enter the 6-digit OTP');
  return o;
}
function checkTxn(v: unknown) {
  const t = String(v ?? '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(t)) throw new ValidationError('The OTP session is not valid; request a new OTP');
  return t;
}
function checkDate(v: unknown, what: string) {
  const d = new Date(String(v ?? ''));
  if (Number.isNaN(d.getTime())) throw new ValidationError(`Give a valid ${what}`);
  return d;
}
const checkHiTypes = (v: unknown) => {
  const list = [...new Set((Array.isArray(v) ? v : []).map(String))];
  if (!list.length || list.some((t) => !(HI_TYPES as readonly string[]).includes(t))) throw new ValidationError(`Choose record types from ${HI_TYPES.join(', ')}`);
  return list;
};
const id = (v: unknown, what = 'id') => {
  const s = String(v ?? '');
  if (!/^[A-Za-z0-9._@:-]{1,100}$/.test(s)) throw new ValidationError(`Invalid ${what}`);
  return s;
};

// ---------------------------------------------------------------------------
// P1 — login
// ---------------------------------------------------------------------------

export type LoginVia = 'mobile' | 'email' | 'abha-address' | 'abha-number' | 'aadhaar';
type OtpSystem = 'abdm' | 'aadhaar';

function loginScope(via: LoginVia, otpSystem: OtpSystem) {
  switch (via) {
    case 'mobile':
      return { scope: ['abha-address-login', 'mobile-verify'], loginHint: 'mobile-number', otpSystem: 'abdm' };
    case 'email':
      return { scope: ['abha-address-login', 'email-verify'], loginHint: 'email', otpSystem: 'abdm' };
    case 'abha-address':
      return otpSystem === 'aadhaar'
        ? { scope: ['abha-address-login', 'aadhaar-verify'], loginHint: 'abha-address', otpSystem: 'aadhaar' }
        : { scope: ['abha-address-login', 'mobile-verify'], loginHint: 'abha-address', otpSystem: 'abdm' };
    case 'abha-number':
      return otpSystem === 'aadhaar'
        ? { scope: ['abha-login', 'aadhaar-verify'], loginHint: 'abha-number', otpSystem: 'aadhaar' }
        : { scope: ['abha-login', 'mobile-verify'], loginHint: 'abha-number', otpSystem: 'abdm' };
    case 'aadhaar':
      return { scope: ['abha-login', 'aadhaar-verify', 'aadhaar-otp-verify'], loginHint: 'aadhaar', otpSystem: 'aadhaar' };
    default:
      throw new ValidationError('Choose how to sign in');
  }
}
const VIAS: LoginVia[] = ['mobile', 'email', 'abha-address', 'abha-number', 'aadhaar'];
function checkVia(v: unknown): LoginVia {
  if (!VIAS.includes(v as LoginVia)) throw new ValidationError('Choose how to sign in');
  return v as LoginVia;
}
function loginValue(via: LoginVia, value: unknown) {
  switch (via) {
    case 'mobile':
      return checkMobile(value);
    case 'email':
      return checkEmail(value);
    case 'abha-address':
      return fullAddress(value);
    case 'abha-number':
      return checkAbhaNumber(value);
    case 'aadhaar':
      return checkAadhaar(value);
  }
}

interface RawUser { abhaAddress?: string; fullName?: string; abhaNumber?: string; status?: string; kycStatus?: string }
interface RawTokens { token?: string; expiresIn?: number; refreshToken?: string | null; refreshExpiresIn?: number | null }
const users = (list: RawUser[] | undefined) =>
  (list ?? []).filter((u) => u.abhaAddress).map((u) => ({ abhaAddress: u.abhaAddress!, name: u.fullName ?? '', abhaNumber: u.abhaNumber ?? null, status: u.status ?? 'ACTIVE', kycVerified: u.kycStatus === 'VERIFIED' }));
const session = (t: RawTokens | undefined, abhaAddress?: string | null) =>
  t?.token && t.refreshToken
    ? { token: t.token, expiresIn: t.expiresIn ?? 1800, refreshToken: t.refreshToken, refreshExpiresIn: t.refreshExpiresIn ?? 1296000, abhaAddress: abhaAddress ?? null }
    : null;

/** Which ways can this ABHA address sign in (password, mobile OTP, email OTP)? */
export async function searchAddress(input: { abhaAddress: unknown }) {
  const abhaAddress = fullAddress(input.abhaAddress);
  const b = await relay(() => phrAppCall<{ healthIdNumber?: string; abhaAddress?: string; authMethods?: string[]; blockedAuthMethods?: string[]; status?: string }>('/v3/phr/app/login/search', { body: { abhaAddress } }));
  return { abhaAddress: b?.abhaAddress ?? abhaAddress, authMethods: b?.authMethods ?? [], blockedAuthMethods: b?.blockedAuthMethods ?? [], hasAbhaNumber: Boolean(b?.healthIdNumber), status: b?.status ?? null };
}

export async function loginRequestOtp(input: { via: unknown; value: unknown; otpSystem?: unknown }) {
  const via = checkVia(input.via);
  const s = loginScope(via, input.otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm');
  const value = loginValue(via, input.value)!;
  const b = await relay(async () => phrAppCall<{ txnId?: string; message?: string }>('/v3/phr/app/login/request/otp', { body: { ...s, loginId: await encryptForAbdm(value) } }));
  if (!b?.txnId) throw new IntegrationError('ABHA: the OTP request returned no transaction id', true);
  return { txnId: b.txnId, message: b.message ?? 'OTP sent', otpSystem: s.otpSystem, resendAfterSeconds: 60 };
}

/**
 * Checks the OTP (or password). Returns the ABHA addresses on that identifier; the app lets the
 * person choose one and confirms it with verifyUser. A password login answers with a session.
 */
export async function loginVerify(input: { via: unknown; otpSystem?: unknown; txnId?: unknown; otp?: unknown; abhaAddress?: unknown; password?: unknown }) {
  if (input.via === 'password') {
    const abhaAddress = fullAddress(input.abhaAddress);
    const pw = String(input.password ?? '');
    if (!pw) throw new ValidationError('Enter your password');
    const b = authOk(
      await relay(async () =>
        phrAppCall<{ authResult?: string; message?: string; users?: RawUser[]; tokens?: RawTokens; txnId?: string }>('/v3/phr/app/login/verify', {
          body: { scope: ['abha-address-login', 'password-verify'], authData: { authMethods: ['password'], password: { abhaAddress, password: await encryptForAbdm(pw) } } },
        })
      ),
      'Password did not match, please try again'
    );
    return { txnId: b.txnId ?? null, users: users(b.users), tToken: b.tokens?.token ?? null, session: session(b.tokens, abhaAddress) };
  }
  const via = checkVia(input.via);
  const s = loginScope(via, input.otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm');
  const txnId = checkTxn(input.txnId);
  const otp = checkOtp(input.otp);
  const b = authOk(
    await relay(async () =>
      phrAppCall<{ authResult?: string; message?: string; users?: RawUser[]; tokens?: RawTokens; txnId?: string }>('/v3/phr/app/login/verify', {
        body: { scope: s.scope, authData: { authMethods: ['otp'], otp: { txnId, otpValue: await encryptForAbdm(otp) } } },
      })
    ),
    'Entered OTP is incorrect. Kindly re-enter valid OTP.'
  );
  const list = users(b.users);
  return { txnId: b.txnId ?? txnId, users: list, tToken: b.tokens?.token ?? null, session: session(b.tokens, list.length === 1 ? list[0]!.abhaAddress : null) };
}

/** Confirms the ABHA address the person chose after an OTP login. */
export async function verifyUser(input: { abhaAddress: unknown; txnId: unknown; tToken: unknown }) {
  const abhaAddress = fullAddress(input.abhaAddress);
  const txnId = checkTxn(input.txnId);
  const t = token(String(input.tToken ?? ''));
  const b = await relay(() => phrAppCall<RawTokens & { tokens?: RawTokens }>('/v3/phr/app/login/verify/user', { body: { abhaAddress, txnId }, headers: { 'T-token': bearer(t) } }));
  const s = session(b?.tokens ?? b ?? undefined, abhaAddress);
  if (!s) throw new IntegrationError('ABHA: no session in the answer', true);
  return s;
}

export async function refreshSession(input: { refreshToken: unknown }) {
  const rt = token(String(input.refreshToken ?? ''));
  const b = await relay(() => phrAppCall<{ tokens?: RawTokens }>('/v3/phr/app/login/profile/request/token', { method: 'GET', headers: { 'R-token': bearer(rt) } }));
  const t = b?.tokens;
  if (!t?.token) throw new AppError('Sign in to your ABHA address again', 401, 'ABHA_SIGN_IN');
  return { token: t.token, expiresIn: t.expiresIn ?? 1800, refreshToken: t.refreshToken ?? rt, refreshExpiresIn: t.refreshExpiresIn ?? null };
}

export async function logout(xToken: string | undefined) {
  try {
    await relay(() => phrAppCall('/v3/phr/app/login/profile/request/logout', { method: 'GET', headers: { 'X-token': bearer(token(xToken)) } }));
  } catch {
    /* the app forgets the session regardless */
  }
  return { signedOut: true };
}

// ---------------------------------------------------------------------------
// P1 — registration (self-declared ABHA address on a verified mobile)
// ---------------------------------------------------------------------------

export async function enrolRequestOtp(input: { mobile: unknown }) {
  const mobile = checkMobile(input.mobile);
  const b = await relay(async () =>
    phrAppCall<{ txnId?: string; message?: string }>('/v3/phr/app/enrollment/request/otp', {
      body: { scope: ['abha-address-enroll', 'mobile-verify'], loginHint: 'mobile-number', loginId: await encryptForAbdm(mobile), otpSystem: 'abdm' },
    })
  );
  if (!b?.txnId) throw new IntegrationError('ABHA: the OTP request returned no transaction id', true);
  return { txnId: b.txnId, message: b.message ?? 'OTP sent', resendAfterSeconds: 60 };
}

/** Verifies the mobile; lists ABHA addresses already on it so the person can sign in instead. */
export async function enrolVerifyOtp(input: { txnId: unknown; otp: unknown }) {
  const txnId = checkTxn(input.txnId);
  const otp = checkOtp(input.otp);
  const b = authOk(
    await relay(async () =>
      phrAppCall<{ txnId?: string; authResult?: string; message?: string; users?: RawUser[] }>('/v3/phr/app/enrollment/verify', {
        body: { scope: ['abha-address-enroll', 'mobile-verify'], authData: { authMethods: ['otp'], otp: { txnId, otpValue: await encryptForAbdm(otp) } } },
      })
    ),
    'Entered OTP is incorrect. Kindly re-enter valid OTP.'
  );
  return { txnId: b.txnId ?? txnId, existing: users(b.users) };
}

function splitDob(v: unknown) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? ''));
  const d = m ? new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) : null;
  if (!m || !d || Number.isNaN(d.getTime()) || d > new Date() || Number(m[1]) < 1900) throw new ValidationError('Enter a valid date of birth');
  return { yearOfBirth: m[1]!, monthOfBirth: m[2]!, dayOfBirth: m[3]! };
}
const name = (v: unknown, what: string, required = true) => {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (required && !s) throw new ValidationError(`Enter the ${what}`);
  if (s && !/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(s)) throw new ValidationError(`The ${what} can only use letters`);
  return s;
};

export async function enrolSuggestions(input: { txnId: unknown; firstName: unknown; lastName?: unknown; dateOfBirth: unknown }) {
  const txnId = checkTxn(input.txnId);
  const dob = splitDob(input.dateOfBirth);
  const b = await relay(() =>
    phrAppCall<{ abhaAddressList?: string[]; txnId?: string }>('/v3/phr/app/enrollment/suggestion', {
      body: { txnId, firstName: name(input.firstName, 'first name'), lastName: name(input.lastName, 'last name', false), ...dob, email: '' },
    })
  );
  return { txnId: b?.txnId ?? txnId, suggestions: (b?.abhaAddressList ?? []).slice(0, 10) };
}

export async function addressAvailable(input: { abhaAddress: unknown }) {
  const part = checkNewAddress(input.abhaAddress);
  const b = await relay(() => phrAppCall<boolean | { exists?: boolean }>(`/v3/phr/app/enrollment/isExists?abhaAddress=${encodeURIComponent(part + suffix())}`, { method: 'GET' }));
  const exists = typeof b === 'boolean' ? b : String(b) === 'true' || Boolean((b as { exists?: boolean } | null)?.exists);
  return { abhaAddress: part + suffix(), available: !exists };
}

export const GENDERS = ['M', 'F', 'O'];

export async function enrol(
  patientId: string,
  input: {
    txnId: unknown; mobile: unknown; firstName: unknown; middleName?: unknown; lastName?: unknown; dateOfBirth: unknown; gender: unknown;
    email?: unknown; address: unknown; stateName: unknown; stateCode: unknown; districtName: unknown; districtCode: unknown; pinCode: unknown;
    abhaAddress: unknown; password: unknown; agreed: unknown;
  },
  requestId?: string
) {
  if (input.agreed !== true) throw new ValidationError('Please read and accept the User Information Agreement');
  const txnId = checkTxn(input.txnId);
  const mobile = checkMobile(input.mobile);
  const part = checkNewAddress(input.abhaAddress);
  const pw = String(input.password ?? '');
  const problem = passwordProblem(pw);
  if (problem) throw new ValidationError(`Password: ${problem}`);
  const gender = String(input.gender ?? '');
  if (!GENDERS.includes(gender)) throw new ValidationError('Choose a gender');
  const pin = digits(input.pinCode);
  if (!/^[1-9]\d{5}$/.test(pin)) throw new ValidationError('Enter the 6-digit PIN code');
  const address = String(input.address ?? '').trim();
  if (address.length < 3 || address.length > 200) throw new ValidationError('Enter your address');
  if (!String(input.stateCode ?? '') || !String(input.districtCode ?? '')) throw new ValidationError('Choose your state and district');
  const email = input.email ? checkEmail(input.email) : '';

  const b = await relay(async () =>
    phrAppCall<{ txnId?: string; message?: string; phrDetails?: Record<string, unknown>; tokens?: RawTokens }>('/v3/phr/app/enrollment/enrol', {
      body: {
        txnId,
        phrDetails: {
          mobile: await encryptForAbdm(mobile),
          firstName: name(input.firstName, 'first name'),
          middleName: name(input.middleName, 'middle name', false),
          lastName: name(input.lastName, 'last name', false),
          ...splitDob(input.dateOfBirth),
          gender,
          email: email ? await encryptForAbdm(email) : '',
          profilePhoto: '',
          address,
          stateName: String(input.stateName ?? ''),
          stateCode: String(input.stateCode ?? ''),
          districtName: String(input.districtName ?? ''),
          districtCode: String(input.districtCode ?? ''),
          pinCode: pin,
          abhaAddress: part,
          password: await encryptForAbdm(pw),
        },
      },
    })
  );
  const abhaAddress = part + suffix();
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_ABHA_ADDRESS_CREATED', resource: 'Patient', resourceId: patientId, requestId: requestId || 'phr', metadata: { abhaAddress } });
  return { message: b?.message ?? 'ABHA Address Created Successfully', abhaAddress, session: session(b?.tokens, abhaAddress) };
}

// ---------------------------------------------------------------------------
// P2 — profile
// ---------------------------------------------------------------------------

export interface PhrProfile {
  abhaAddress: string; fullName: string; firstName: string; middleName: string; lastName: string; dateOfBirth: string | null;
  yearOfBirth: string | null; gender: string; email: string | null; mobile: string | null; abhaNumber: string | null; address: string | null;
  stateName: string | null; stateCode: string | null; districtName: string | null; districtCode: string | null; pinCode: string | null;
  kycVerified: boolean; authMethods: string[]; photo: string | null; status: string | null;
}
const pad2 = (v: unknown) => (v ? String(v).padStart(2, '0') : '');
function toProfile(p: Record<string, any>): PhrProfile {
  const y = p.yearOfBirth ? String(p.yearOfBirth) : null;
  return {
    abhaAddress: String(p.abhaAddress ?? ''),
    fullName: String(p.fullName ?? [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ')),
    firstName: String(p.firstName ?? ''),
    middleName: String(p.middleName ?? ''),
    lastName: String(p.lastName ?? ''),
    dateOfBirth: y && pad2(p.monthOfBirth) && pad2(p.dayOfBirth) ? `${y}-${pad2(p.monthOfBirth)}-${pad2(p.dayOfBirth)}` : null,
    yearOfBirth: y,
    gender: String(p.gender ?? ''),
    email: p.email || null,
    mobile: p.mobile || null,
    abhaNumber: p.abhaNumber || p.healthIdNumber || null,
    address: p.address || null,
    stateName: p.stateName || null,
    stateCode: p.stateCode ? String(p.stateCode) : null,
    districtName: p.districtName || null,
    districtCode: p.districtCode ? String(p.districtCode) : null,
    pinCode: p.pinCode || p.pincode || null,
    kycVerified: p.kycStatus === 'VERIFIED' || p.kycVerified === true || p.kycVerified === 'true',
    authMethods: Array.isArray(p.authMethods) ? p.authMethods.map(String) : [],
    photo: typeof p.profilePhoto === 'string' && p.profilePhoto.length > 20 ? p.profilePhoto : null,
    status: p.status ?? null,
  };
}

export async function profile(xToken: string | undefined) {
  const t = token(xToken);
  const p = await relay(() => phrAppCall<Record<string, any>>('/v3/phr/app/login/profile', { method: 'GET', headers: { 'X-token': bearer(t) } }));
  return toProfile(p ?? {});
}

/**
 * Edit the profile. A KYC-verified (Aadhaar) profile may only change its address; a
 * self-declared one may also change name, gender, date of birth and photo. Mobile and email
 * change through an OTP (profileRequestOtp / profileVerifyOtp).
 */
export async function updateProfile(xToken: string | undefined, input: Record<string, unknown>) {
  const t = token(xToken);
  const cur = await profile(t);
  const kycLocked = cur.kycVerified && ['firstName', 'middleName', 'lastName', 'dateOfBirth', 'gender', 'photo'].some((k) => input[k] !== undefined);
  if (kycLocked) throw new ValidationError('Your profile is verified with Aadhaar; only the address can be changed here');
  const dob = input.dateOfBirth !== undefined ? splitDob(input.dateOfBirth) : cur.dateOfBirth ? splitDob(cur.dateOfBirth) : { yearOfBirth: cur.yearOfBirth ?? '', monthOfBirth: '', dayOfBirth: '' };
  const gender = input.gender !== undefined ? String(input.gender) : cur.gender;
  if (!GENDERS.includes(gender)) throw new ValidationError('Choose a gender');
  const pin = input.pinCode !== undefined ? digits(input.pinCode) : cur.pinCode ?? '';
  if (pin && !/^[1-9]\d{5}$/.test(pin)) throw new ValidationError('Enter the 6-digit PIN code');
  let photo = cur.photo ?? '';
  if (input.photo !== undefined) {
    photo = String(input.photo ?? '');
    if (photo && (!/^[A-Za-z0-9+/=]+$/.test(photo) || photo.length > 300_000)) throw new ValidationError('The photo must be a JPEG or PNG under 200 KB');
  }
  const body = {
    profilePhoto: photo,
    firstName: input.firstName !== undefined ? name(input.firstName, 'first name') : cur.firstName,
    middleName: input.middleName !== undefined ? name(input.middleName, 'middle name', false) : cur.middleName,
    lastName: input.lastName !== undefined ? name(input.lastName, 'last name', false) : cur.lastName,
    ...dob,
    gender,
    email: cur.email ?? '',
    mobile: cur.mobile ?? '',
    address: input.address !== undefined ? String(input.address).trim().slice(0, 200) : cur.address ?? '',
    stateName: input.stateName !== undefined ? String(input.stateName) : cur.stateName ?? '',
    districtName: input.districtName !== undefined ? String(input.districtName) : cur.districtName ?? '',
    pinCode: pin,
    stateCode: input.stateCode !== undefined ? String(input.stateCode) : cur.stateCode ?? '',
    districtCode: input.districtCode !== undefined ? String(input.districtCode) : cur.districtCode ?? '',
  };
  const p = await relay(() => phrAppCall<Record<string, any>>('/v3/phr/app/login/profile/updateProfile', { body, headers: { 'X-token': bearer(t) } }));
  return p && p.abhaAddress ? toProfile(p) : profile(t);
}

type ProfilePurpose = 'mobile' | 'email' | 'link-abha-number';
function profileScope(purpose: ProfilePurpose, otpSystem: OtpSystem) {
  if (purpose === 'mobile') return { scope: ['abha-address-profile', 'mobile-verify'], loginHint: 'mobile-number', otpSystem: 'abdm' };
  if (purpose === 'email') return { scope: ['abha-address-profile', 'email-verify'], loginHint: 'email', otpSystem: 'abdm' };
  if (purpose === 'link-abha-number')
    return otpSystem === 'aadhaar'
      ? { scope: ['abha-login', 'aadhaar-verify'], loginHint: 'abha-number', otpSystem: 'aadhaar' }
      : { scope: ['abha-login', 'mobile-verify'], loginHint: 'abha-number', otpSystem: 'abdm' };
  throw new ValidationError('Unknown change');
}
const PURPOSES_P: ProfilePurpose[] = ['mobile', 'email', 'link-abha-number'];

/** OTP to change mobile or email, or to link an ABHA number to this address. */
export async function profileRequestOtp(xToken: string | undefined, input: { purpose: unknown; value: unknown; otpSystem?: unknown }) {
  const t = token(xToken);
  if (!PURPOSES_P.includes(input.purpose as ProfilePurpose)) throw new ValidationError('Unknown change');
  const purpose = input.purpose as ProfilePurpose;
  const s = profileScope(purpose, input.otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm');
  const value = purpose === 'mobile' ? checkMobile(input.value) : purpose === 'email' ? checkEmail(input.value) : checkAbhaNumber(input.value);
  const b = await relay(async () => phrAppCall<{ txnId?: string; message?: string }>('/v3/phr/app/login/profile/request/otp', { body: { ...s, loginId: await encryptForAbdm(value) }, headers: { 'X-token': bearer(t) } }));
  if (!b?.txnId) throw new IntegrationError('ABHA: the OTP request returned no transaction id', true);
  return { txnId: b.txnId, message: b.message ?? 'OTP sent', otpSystem: s.otpSystem, resendAfterSeconds: 60 };
}

export async function profileVerifyOtp(xToken: string | undefined, input: { purpose: unknown; otpSystem?: unknown; txnId: unknown; otp: unknown }, patientId: string, requestId?: string) {
  const t = token(xToken);
  if (!PURPOSES_P.includes(input.purpose as ProfilePurpose)) throw new ValidationError('Unknown change');
  const purpose = input.purpose as ProfilePurpose;
  const s = profileScope(purpose, input.otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm');
  const txnId = checkTxn(input.txnId);
  const otp = checkOtp(input.otp);
  const b = authOk(
    await relay(async () =>
      phrAppCall<{ txnId?: string; authResult?: string; message?: string }>('/v3/phr/app/login/profile/verify', {
        body: { scope: s.scope, authData: { authMethods: ['otp'], otp: { txnId, otpValue: await encryptForAbdm(otp) } } },
        headers: { 'X-token': bearer(t) },
      })
    ),
    'Entered OTP is incorrect. Kindly re-enter valid OTP.'
  );
  let message = b.message ?? 'Verified';
  if (purpose === 'link-abha-number') {
    const l = authOk(
      await relay(() => phrAppCall<{ message?: string; authResult?: string }>('/v3/phr/app/login/profile/link', { body: { action: 'LINK', transactionId: b.txnId ?? txnId }, headers: { 'X-token': bearer(t) } })),
      'The ABHA number could not be linked'
    );
    message = l.message ?? 'ABHA number is securely linked to ABHA address';
  }
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_PROFILE_CHANGED', resource: 'Patient', resourceId: patientId, requestId: requestId || 'phr', metadata: { change: purpose } });
  return { message, profile: await profile(t) };
}

/** Set or change the password ("reset password" in settings; the person is signed in). */
export async function changePassword(xToken: string | undefined, input: { password: unknown }, patientId: string, requestId?: string) {
  const t = token(xToken);
  const pw = String(input.password ?? '');
  const problem = passwordProblem(pw);
  if (problem) throw new ValidationError(`Password: ${problem}`);
  const p = await profile(t);
  const b = authOk(
    await relay(async () =>
      phrAppCall<{ authResult?: string; message?: string }>('/v3/phr/app/login/profile/verify', {
        body: { scope: ['abha-address-profile', 'password-verify'], authData: { authMethods: ['password'], password: { abhaAddress: p.abhaAddress, password: await encryptForAbdm(pw) } } },
        headers: { 'X-token': bearer(t) },
      })
    ),
    'The password could not be changed'
  );
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_PASSWORD_CHANGED', resource: 'Patient', resourceId: patientId, requestId: requestId || 'phr', metadata: {} });
  return { message: b.message ?? 'Password updated successfully' };
}

export async function emailVerificationLink(xToken: string | undefined, input: { email: unknown }) {
  const t = token(xToken);
  const email = checkEmail(input.email);
  const b = await relay(async () =>
    phrAppCall<{ message?: string }>('/v3/profile/account/request/emailVerificationLink', {
      body: { scope: ['abha-profile', 'email-link-verify'], loginHint: 'email', loginId: await encryptForAbdm(email), otpSystem: 'abdm' },
      headers: { 'X-token': bearer(t) },
    })
  );
  return { message: b?.message ?? 'A verification link was sent to your email' };
}

/** ABHA address card or QR code, as base64 so the app can show and save it. */
export async function card(xToken: string | undefined, kind: 'card' | 'qr') {
  const t = token(xToken);
  const f = await relay(() => phrAppBinary(kind === 'qr' ? '/v3/phr/app/login/profile/qrCode' : '/v3/phr/app/login/profile/phrCard', t));
  return { contentType: f.contentType, base64: f.bytes.toString('base64') };
}

// ---------------------------------------------------------------------------
// P2 — facilities, linked records, discovery and linking
// ---------------------------------------------------------------------------

interface RawProvider { identifier?: { id?: string; name?: string }; facilityType?: string[]; isHIP?: boolean; isHip?: boolean; isHealthLocker?: boolean; isGovtEntity?: boolean; address?: { city?: string; district?: string; state?: string } }
const toProvider = (p: RawProvider) => ({
  id: p.identifier?.id ?? '',
  name: p.identifier?.name ?? '',
  types: p.facilityType ?? [],
  isHip: Boolean(p.isHIP ?? p.isHip ?? p.facilityType?.includes('HIP')),
  isGovt: Boolean(p.isGovtEntity),
  city: p.address?.city ?? p.address?.district ?? null,
});

export async function searchProviders(input: { name: unknown; stateCode?: unknown; districtCode?: unknown }) {
  const q = String(input.name ?? '').trim();
  if (q.length < 3) throw new ValidationError('Type at least 3 letters of the hospital name');
  const params = new URLSearchParams({ name: q.slice(0, 60) });
  if (input.stateCode) params.set('stateCode', String(input.stateCode));
  if (input.districtCode) params.set('districtCode', String(input.districtCode));
  const { body } = await relay(() => gatewayUserCall<RawProvider[]>(`/gateway/v3/providers?${params}`, null, { method: 'GET' }));
  return (Array.isArray(body) ? body : []).map(toProvider).filter((p) => p.id && p.isHip).slice(0, 30);
}

export async function governmentPrograms() {
  const { body } = await relay(() => gatewayUserCall<RawProvider[]>('/gateway/v3/govt-programs', null, { method: 'GET' }));
  return (Array.isArray(body) ? body : []).map(toProvider).filter((p) => p.id);
}

interface RawLink { hip?: { id?: string; name?: string }; referenceNumber?: string; display?: string; hiType?: string; careContexts?: { referenceNumber?: string; display?: string }[] }
/** Facilities and care contexts already linked to this ABHA address. */
export async function linkedFacilities(xToken: string | undefined) {
  const t = token(xToken);
  const { body } = await relay(() => gatewayUserCall<{ patient?: { links?: RawLink[] }; Patient?: { links?: RawLink[] } }>('/hip/v3/link/patient/links?limit=100', t, { method: 'GET' }));
  const links = body?.patient?.links ?? body?.Patient?.links ?? [];
  const byHip = new Map<string, { hipId: string; hipName: string; patientReference: string | null; careContexts: { referenceNumber: string; display: string; hiType: string | null }[] }>();
  for (const l of links) {
    const hipId = l.hip?.id ?? '';
    if (!hipId) continue;
    const entry = byHip.get(hipId) ?? { hipId, hipName: l.hip?.name ?? hipId, patientReference: l.referenceNumber ?? null, careContexts: [] };
    for (const c of l.careContexts ?? []) {
      if (c.referenceNumber && !entry.careContexts.some((x) => x.referenceNumber === c.referenceNumber)) entry.careContexts.push({ referenceNumber: c.referenceNumber, display: c.display ?? c.referenceNumber, hiType: l.hiType ?? null });
    }
    byHip.set(hipId, entry);
  }
  return [...byHip.values()];
}

async function trackRequest(kind: string, requestId: string, patientId: string, abhaAddress: string, hipId?: string | null) {
  return prisma.phrGatewayRequest.create({ data: { requestId, kind, patientId, abhaAddress, hipId: hipId ?? null } });
}
const publicRequest = (r: { id: string; kind: string; status: string; hipId: string | null; result: Prisma.JsonValue; error: string | null; createdAt: Date }) => ({
  id: r.id, kind: r.kind, status: r.status, hipId: r.hipId, result: r.result, error: r.error, createdAt: iso(r.createdAt),
});

/** Ask a facility (HIP) for this person's records. The answer arrives by callback; poll gatewayRequest. */
export async function discover(xToken: string | undefined, patientId: string, input: { hipId: unknown; patientId?: unknown; mobile?: unknown }) {
  const t = token(xToken);
  const hip = id(input.hipId, 'hospital');
  const p = await profile(t);
  const identifiers: { type: string; value: string }[] = [];
  const mr = String(input.patientId ?? '').trim();
  if (mr) {
    if (!/^[A-Za-z0-9/_.-]{1,40}$/.test(mr)) throw new ValidationError('Enter the patient ID as printed on your hospital card');
    identifiers.push({ type: 'MR', value: mr });
  }
  if (input.mobile) identifiers.push({ type: 'MOBILE', value: checkMobile(input.mobile) });
  if (p.abhaNumber && /^\d{2}-?\d{4}-?\d{4}-?\d{4}$/.test(p.abhaNumber)) identifiers.push({ type: 'ABHA_NUMBER', value: p.abhaNumber });
  identifiers.push({ type: 'ABHA_ADDRESS', value: p.abhaAddress });
  const requestId = randomUUID();
  const row = await trackRequest('DISCOVER', requestId, patientId, p.abhaAddress, hip);
  try {
    await relay(() => gatewayUserCall('/user-initiated-linking/v3/patient/care-context/discover', t, { body: { hip: { id: hip }, unverifiedIdentifiers: identifiers }, headers: HIU_HEADERS(), requestId }));
  } catch (e) {
    await prisma.phrGatewayRequest.update({ where: { id: row.id }, data: { status: 'FAILED', error: 'UNREACHABLE' } });
    throw e;
  }
  return publicRequest(await prisma.phrGatewayRequest.findUniqueOrThrow({ where: { id: row.id } }));
}

interface DiscoveredGroup { referenceNumber?: string; display?: string; careContexts?: { referenceNumber?: string; display?: string }[]; hiType?: string; count?: number }

export async function linkInit(xToken: string | undefined, patientId: string, input: { discoveryId: unknown; select: unknown }) {
  const t = token(xToken);
  const d = await prisma.phrGatewayRequest.findUnique({ where: { id: String(input.discoveryId ?? '') } });
  if (!d || d.patientId !== patientId || d.kind !== 'DISCOVER') throw new NotFoundError('Search the hospital again');
  if (d.status !== 'DONE') throw new ConflictError('The hospital has not answered yet');
  const res = d.result as { transactionId?: string; patient?: DiscoveredGroup[] } | null;
  const wanted = new Set((Array.isArray(input.select) ? input.select : []).map(String));
  if (!wanted.size) throw new ValidationError('Select the records to link');
  const patient = (res?.patient ?? [])
    .map((g) => ({ ...g, careContexts: (g.careContexts ?? []).filter((c) => c.referenceNumber && wanted.has(c.referenceNumber)) }))
    .filter((g) => g.careContexts.length)
    .map((g) => ({ referenceNumber: g.referenceNumber, display: g.display, careContexts: g.careContexts, hiType: g.hiType, count: g.careContexts.length }));
  if (!patient.length) throw new ValidationError('Select the records to link');
  const requestId = randomUUID();
  const row = await trackRequest('LINK_INIT', requestId, patientId, d.abhaAddress, d.hipId);
  await prisma.phrGatewayRequest.update({ where: { id: row.id }, data: { result: { selected: patient } as unknown as Prisma.InputJsonValue } });
  await relay(() => gatewayUserCall('/user-initiated-linking/v3/link/care-context/init', t, { body: { transactionId: res?.transactionId, patient }, headers: HIU_HEADERS(), requestId }));
  return publicRequest(await prisma.phrGatewayRequest.findUniqueOrThrow({ where: { id: row.id } }));
}

export async function linkConfirm(xToken: string | undefined, patientId: string, input: { initId: unknown; otp: unknown }, requestIdForAudit?: string) {
  const t = token(xToken);
  const i = await prisma.phrGatewayRequest.findUnique({ where: { id: String(input.initId ?? '') } });
  if (!i || i.patientId !== patientId || i.kind !== 'LINK_INIT') throw new NotFoundError('Start linking again');
  const link = (i.result as { link?: { referenceNumber?: string } } | null)?.link;
  if (i.status !== 'DONE' || !link?.referenceNumber) throw new ConflictError('The hospital has not sent the OTP yet');
  const otp = checkOtp(input.otp);
  const requestId = randomUUID();
  const row = await trackRequest('LINK_CONFIRM', requestId, patientId, i.abhaAddress, i.hipId);
  await relay(() => gatewayUserCall('/user-initiated-linking/v3/link/care-context/confirm', t, { body: { token: otp, linkRefNumber: link.referenceNumber }, headers: HIU_HEADERS(), requestId }));
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_LINK_CONFIRMED', resource: 'Patient', resourceId: patientId, requestId: requestIdForAudit || 'phr', metadata: { hipId: i.hipId } });
  return publicRequest(await prisma.phrGatewayRequest.findUniqueOrThrow({ where: { id: row.id } }));
}

export async function gatewayRequest(patientId: string, rowId: string) {
  const r = await prisma.phrGatewayRequest.findUnique({ where: { id: rowId } });
  if (!r || r.patientId !== patientId) throw new NotFoundError('Request not found');
  // No answer within 60 s: the facility is not reachable.
  if (r.status === 'PENDING' && Date.now() - r.createdAt.getTime() > 60_000) {
    return publicRequest(await prisma.phrGatewayRequest.update({ where: { id: r.id }, data: { status: 'FAILED', error: 'UNREACHABLE' } }));
  }
  return publicRequest(r);
}

type GwErr = { code?: string | number; message?: string } | null | undefined;
async function completeRequest(requestId: string | undefined, kind: string, error: GwErr, result: unknown) {
  if (!requestId) throw new ValidationError('response.requestId is required');
  const r = await prisma.phrGatewayRequest.findUnique({ where: { requestId } });
  if (!r || r.kind !== kind) return;
  const prev = (r.result as Record<string, unknown> | null) ?? {};
  await prisma.phrGatewayRequest.update({
    where: { id: r.id },
    data: error
      ? { status: 'FAILED', error: `${error.code ?? ''} ${error.message ?? 'The hospital could not answer'}`.trim().slice(0, 300) }
      : { status: 'DONE', error: null, result: { ...prev, ...(result as object) } as Prisma.InputJsonValue },
  });
}

/** Gateway callbacks for the PHR app as HIU (user-initiated linking, profile share). */
export async function onPhrDiscover(body: { transactionId?: string; patient?: DiscoveredGroup[]; matchedBy?: string[]; error?: GwErr; response?: { requestId?: string } }) {
  await completeRequest(body.response?.requestId, 'DISCOVER', body.error, { transactionId: body.transactionId ?? null, patient: body.patient ?? [], matchedBy: body.matchedBy ?? [] });
}
export async function onPhrLinkInit(body: { transactionId?: string; link?: Record<string, unknown>; error?: GwErr; response?: { requestId?: string } }) {
  await completeRequest(body.response?.requestId, 'LINK_INIT', body.error, { transactionId: body.transactionId ?? null, link: body.link ?? null });
}
export async function onPhrLinkConfirm(body: { patient?: unknown; error?: GwErr; response?: { requestId?: string } }) {
  await completeRequest(body.response?.requestId, 'LINK_CONFIRM', body.error, { patient: Array.isArray(body.patient) ? body.patient : body.patient ? [body.patient] : [] });
}
export async function onPhrShare(body: { acknowledgement?: { status?: string; abhaAddress?: string; profile?: { context?: string; tokenNumber?: string | number; expiry?: string | number } }; error?: GwErr; response?: { requestId?: string } }) {
  const ack = body.acknowledgement;
  const err = body.error ?? (ack && ack.status && ack.status !== 'SUCCESS' ? { message: `The hospital answered ${ack.status}` } : null);
  await completeRequest(body.response?.requestId, 'SHARE', err, { tokenNumber: ack?.profile?.tokenNumber != null ? String(ack.profile.tokenNumber) : null, expiry: ack?.profile?.expiry ?? null, context: ack?.profile?.context ?? null });
}

// ---------------------------------------------------------------------------
// P2 — Scan & Share
// ---------------------------------------------------------------------------

/**
 * Reads a facility's Scan & Share QR: the ABDM link (…/share-profile?hip-id=X&counter-id=Y) or
 * our own app link (chikitsaalye://share?hip-id=X&counter-id=Y).
 */
export function parseShareCode(raw: unknown) {
  const s = String(raw ?? '').trim();
  let hipId = '';
  let counter = '';
  try {
    const u = new URL(s);
    hipId = u.searchParams.get('hip-id') ?? u.searchParams.get('hipId') ?? '';
    counter = u.searchParams.get('counter-id') ?? u.searchParams.get('counterId') ?? u.searchParams.get('context') ?? '';
  } catch {
    const m = /^([A-Za-z0-9._-]{2,60})(?:[:/ ]([A-Za-z0-9._-]{1,40}))?$/.exec(s);
    if (m) {
      hipId = m[1]!;
      counter = m[2] ?? '';
    }
  }
  if (!/^[A-Za-z0-9._-]{2,60}$/.test(hipId)) throw new ValidationError('This is not a hospital Scan & Share code');
  if (counter && !/^[A-Za-z0-9._-]{1,40}$/.test(counter)) throw new ValidationError('This is not a hospital Scan & Share code');
  return { hipId, counterId: counter || null };
}

export async function share(xToken: string | undefined, patientId: string, input: { code?: unknown; hipId?: unknown; counterId?: unknown; consent: unknown; latitude?: unknown; longitude?: unknown }, auditId?: string) {
  if (input.consent !== true) throw new ValidationError('Agree to share your profile with the hospital');
  const t = token(xToken);
  const target = input.code ? parseShareCode(input.code) : parseShareCode(`${String(input.hipId ?? '')}${input.counterId ? `:${String(input.counterId)}` : ''}`);
  const p = await profile(t);
  const [y, m, d] = (p.dateOfBirth ?? `${p.yearOfBirth ?? ''}--`).split('-');
  const lat = Number(input.latitude);
  const lon = Number(input.longitude);
  const requestId = randomUUID();
  const row = await trackRequest('SHARE', requestId, patientId, p.abhaAddress, target.hipId);
  const { body } = await relay(() =>
    gatewayUserCall<{ acknowledgement?: { status?: string; profile?: { tokenNumber?: string | number; expiry?: string | number } } } | null>('/patient-share/v3/share', t, {
      body: {
        intent: 'PROFILE_SHARE',
        metaData: { hipId: target.hipId, context: target.counterId ?? '', hprId: '', latitude: Number.isFinite(lat) ? lat : '', longitude: Number.isFinite(lon) ? lon : '' },
        profile: {
          patient: {
            abhaNumber: p.abhaNumber ?? '',
            abhaAddress: p.abhaAddress,
            name: p.fullName,
            gender: p.gender,
            dayOfBirth: d ?? '',
            monthOfBirth: m ?? '',
            yearOfBirth: y ?? '',
            address: { line: p.address ?? '', district: p.districtName ?? '', state: p.stateName ?? '', pincode: p.pinCode ?? '' },
            phoneNumber: p.mobile ?? '',
          },
        },
      },
      headers: HIU_HEADERS(),
      requestId,
    })
  );
  // Some deployments answer synchronously with the token.
  if (body?.acknowledgement?.profile?.tokenNumber != null) await onPhrShare({ ...body, response: { requestId } });
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_PROFILE_SHARED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { hipId: target.hipId, counter: target.counterId } });
  return publicRequest(await prisma.phrGatewayRequest.findUniqueOrThrow({ where: { id: row.id } }));
}

export async function shareHistory(xToken: string | undefined) {
  const t = token(xToken);
  const { body } = await relay(() => gatewayUserCall<unknown>('/patient-share/v3/profile/getTokenDetails?limit=20', t, { method: 'GET' }));
  const list = Array.isArray(body) ? body : ((body as { tokens?: unknown[]; data?: unknown[] } | null)?.tokens ?? (body as { data?: unknown[] } | null)?.data ?? []);
  return (list as Record<string, unknown>[]).slice(0, 20).map((x) => ({
    hipId: String(x.hipId ?? x.hip_id ?? ''),
    hipName: String(x.hipName ?? x.facilityName ?? x.hipId ?? ''),
    tokenNumber: x.tokenNumber != null ? String(x.tokenNumber) : x.token != null ? String(x.token) : null,
    createdAt: x.createdAt ?? x.dateCreated ?? null,
    expiry: x.expiry ?? x.expiresAt ?? null,
  }));
}

// ---------------------------------------------------------------------------
// P2 — consents (requests and artefacts) for the signed-in ABHA address
// ---------------------------------------------------------------------------

interface RawConsentRequest {
  requestId?: string; id?: string; status?: string; createdAt?: string; lastUpdated?: string;
  purpose?: { text?: string; code?: string }; hiu?: { id?: string; name?: string }; hip?: { id?: string; name?: string };
  requester?: { name?: string }; hiType?: string[]; hiTypes?: string[]; careContexts?: { patientReference?: string; careContextReference?: string }[];
  permission?: { accessMode?: string; dateRange?: { from?: string; to?: string }; dataEraseAt?: string; frequency?: { unit?: string; value?: number; repeats?: number } };
}
const toConsentRequest = (r: RawConsentRequest) => ({
  id: r.requestId ?? r.id ?? '',
  status: (r.status ?? 'REQUESTED').toUpperCase(),
  createdAt: r.createdAt ?? null,
  updatedAt: r.lastUpdated ?? null,
  purpose: r.purpose?.text ?? PURPOSES[r.purpose?.code ?? ''] ?? r.purpose?.code ?? '',
  purposeCode: r.purpose?.code ?? null,
  hiu: { id: r.hiu?.id ?? '', name: r.hiu?.name ?? r.hiu?.id ?? '' },
  hip: r.hip?.id ? { id: r.hip.id, name: r.hip.name ?? r.hip.id } : null,
  requester: r.requester?.name ?? null,
  hiTypes: r.hiTypes ?? r.hiType ?? [],
  careContexts: r.careContexts ?? [],
  dateFrom: r.permission?.dateRange?.from ?? null,
  dateTo: r.permission?.dateRange?.to ?? null,
  dataEraseAt: r.permission?.dataEraseAt ?? null,
  accessMode: r.permission?.accessMode ?? 'VIEW',
  frequency: r.permission?.frequency ?? null,
});
const STATUSES = ['REQUESTED', 'GRANTED', 'DENIED', 'EXPIRED', 'REVOKED'];
const statusQuery = (s: unknown) => (s && STATUSES.includes(String(s).toUpperCase()) ? `&status=${String(s).toUpperCase()}` : '');

export async function consentRequests(xToken: string | undefined, status?: unknown) {
  const t = token(xToken);
  const { body } = await relay(() => gatewayUserCall<{ requests?: RawConsentRequest[] }>(`/consent/v3/request?limit=50&offset=0${statusQuery(status)}`, t, { method: 'GET' }));
  return (body?.requests ?? []).map(toConsentRequest).map((r) => ({ ...r, status: r.status === 'REQUESTED' && r.dataEraseAt && new Date(r.dataEraseAt) < new Date() ? 'EXPIRED' : r.status }));
}

export async function consentRequest(xToken: string | undefined, requestId: unknown) {
  const t = token(xToken);
  const rid = id(requestId, 'consent request');
  const { body } = await relay(() => gatewayUserCall<RawConsentRequest & { consentRequest?: RawConsentRequest }>(`/consent/v3/request/${encodeURIComponent(rid)}`, t, { method: 'GET' }));
  const r = toConsentRequest(body?.consentRequest ?? body ?? {});
  let artefacts: ReturnType<typeof toArtefact>[] = [];
  if (r.status === 'GRANTED' || r.status === 'REVOKED' || r.status === 'EXPIRED') {
    const a = await relay(() => gatewayUserCall<{ consentArtefacts?: RawArtefact[] } | RawArtefact[]>(`/consent/v3/artefact/request/${encodeURIComponent(rid)}`, t, { method: 'GET' })).catch(() => null);
    const list = Array.isArray(a?.body) ? a!.body : (a?.body as { consentArtefacts?: RawArtefact[] } | undefined)?.consentArtefacts ?? [];
    artefacts = list.map(toArtefact);
  }
  return { ...r, id: r.id || rid, artefacts };
}

/**
 * Approve, after the person optionally narrowed it: fewer record types, a shorter date range,
 * an earlier expiry, and which linked facilities / visits to include.
 */
export async function approveConsent(
  xToken: string | undefined,
  patientId: string,
  requestIdRaw: unknown,
  input: { hiTypes: unknown; dateFrom: unknown; dateTo: unknown; dataEraseAt: unknown; sources: unknown },
  auditId?: string
) {
  const t = token(xToken);
  const rid = id(requestIdRaw, 'consent request');
  const hiTypes = checkHiTypes(input.hiTypes);
  const from = checkDate(input.dateFrom, 'start date');
  const to = checkDate(input.dateTo, 'end date');
  const erase = checkDate(input.dataEraseAt, 'expiry date');
  if (from > to) throw new ValidationError('The start date must be before the end date');
  if (erase <= new Date()) throw new ValidationError('The expiry must be in the future');
  const sources = (Array.isArray(input.sources) ? input.sources : []) as { hipId?: unknown; careContexts?: { patientReference?: unknown; careContextReference?: unknown }[] }[];
  const consents = sources
    .map((s) => ({
      hip: { id: id(s.hipId, 'hospital') },
      careContexts: (s.careContexts ?? [])
        .filter((c) => c.patientReference && c.careContextReference)
        .map((c) => ({ patientReference: String(c.patientReference), careContextReference: String(c.careContextReference) })),
    }))
    .filter((s) => s.careContexts.length)
    .map((s) => ({ hiTypes, ...s, permission: { accessMode: 'VIEW', dateRange: { from: iso(from), to: iso(to) }, dataEraseAt: iso(erase), frequency: { unit: 'HOUR', value: 1, repeats: 0 } } }));
  if (!consents.length) throw new ValidationError('Choose at least one linked hospital record to share');
  await relay(() => gatewayUserCall(`/consent/v3/request/${encodeURIComponent(rid)}/approve`, t, { body: { consents } }));
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_CONSENT_APPROVED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { consentRequestId: rid, hiTypes, hips: consents.map((c) => c.hip.id) } });
  return { approved: true };
}

export async function denyConsent(xToken: string | undefined, patientId: string, requestIdRaw: unknown, input: { reason?: unknown }, auditId?: string) {
  const t = token(xToken);
  const rid = id(requestIdRaw, 'consent request');
  const reason = String(input.reason ?? 'Not required').slice(0, 200) || 'Not required';
  await relay(() => gatewayUserCall(`/consent/v3/request/${encodeURIComponent(rid)}/deny`, t, { body: { reason } }));
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_CONSENT_DENIED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { consentRequestId: rid } });
  return { denied: true };
}

interface RawArtefact { status?: string; consentDetail?: RawConsentRequest & { consentId?: string }; consentId?: string }
function toArtefact(a: RawArtefact) {
  const d = a.consentDetail ?? (a as RawConsentRequest & { consentId?: string });
  const base = toConsentRequest(d);
  return { ...base, id: d.consentId ?? a.consentId ?? base.id, status: (a.status ?? 'GRANTED').toUpperCase() };
}

export async function consentArtefacts(xToken: string | undefined, status?: unknown) {
  const t = token(xToken);
  const { body } = await relay(() => gatewayUserCall<{ consentArtefacts?: RawArtefact[] }>(`/consent/v3/artefact?limit=50&offset=0${statusQuery(status)}`, t, { method: 'GET' }));
  return (body?.consentArtefacts ?? []).map(toArtefact);
}

export async function consentArtefact(xToken: string | undefined, artefactId: unknown) {
  const t = token(xToken);
  const aid = id(artefactId, 'consent');
  const { body } = await relay(() => gatewayUserCall<RawArtefact>(`/consent/v3/artefact/${encodeURIComponent(aid)}`, t, { method: 'GET' }));
  return toArtefact(body ?? {});
}

export async function revokeConsents(xToken: string | undefined, patientId: string, input: { consentIds: unknown }, auditId?: string) {
  const t = token(xToken);
  const ids = [...new Set((Array.isArray(input.consentIds) ? input.consentIds : []).map((x) => id(x, 'consent')))];
  if (!ids.length) throw new ValidationError('Choose the consent to revoke');
  await relay(() => gatewayUserCall('/consent/v3/revoke', t, { body: { consents: ids } }));
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_CONSENT_REVOKED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { consents: ids } });
  return { revoked: ids.length };
}

// ---------------------------------------------------------------------------
// P3 — subscriptions and auto-approval (patient side)
// ---------------------------------------------------------------------------

interface RawSubRequest {
  requestId?: string; subscriptionId?: string; id?: string; status?: string; createdAt?: string; lastUpdated?: string;
  purpose?: { text?: string; code?: string; refUri?: string }; hiu?: { id?: string; name?: string; type?: string };
  hips?: { id?: string; name?: string }[]; categories?: string[]; period?: { from?: string; to?: string }; requestType?: string;
}
const toSubRequest = (r: RawSubRequest) => ({
  id: r.requestId ?? r.id ?? '',
  subscriptionId: r.subscriptionId ?? null,
  status: (r.status ?? 'REQUESTED').toUpperCase(),
  createdAt: r.createdAt ?? null,
  purpose: r.purpose?.text ?? PURPOSES[r.purpose?.code ?? ''] ?? '',
  purposeCode: r.purpose?.code ?? 'CAREMGT',
  hiu: { id: r.hiu?.id ?? '', name: r.hiu?.name ?? r.hiu?.id ?? '', type: r.hiu?.type ?? r.requestType ?? 'HIU' },
  hips: (r.hips ?? []).filter((h) => h.id).map((h) => ({ id: h.id!, name: h.name ?? h.id! })),
  categories: r.categories ?? [],
  dateFrom: r.period?.from ?? null,
  dateTo: r.period?.to ?? null,
  requestType: r.requestType ?? 'HIU',
});

export async function subscriptionRequests(xToken: string | undefined, status?: unknown) {
  const t = token(xToken);
  const { body } = await relay(() => gatewayUserCall<{ requests?: RawSubRequest[] }>(`/subscription-requests/v3/requests?limit=50&offset=0${statusQuery(status)}`, t, { method: 'GET' }));
  return (body?.requests ?? []).map(toSubRequest);
}

export async function subscriptionRequest(xToken: string | undefined, requestIdRaw: unknown) {
  const t = token(xToken);
  const rid = id(requestIdRaw, 'subscription request');
  const { body } = await relay(() => gatewayUserCall<RawSubRequest & { subscriptionRequest?: RawSubRequest }>(`/subscription-requests/v3/request/${encodeURIComponent(rid)}`, t, { method: 'GET' }));
  const r = toSubRequest(body?.subscriptionRequest ?? body ?? {});
  return { ...r, id: r.id || rid };
}

interface RawSubscription {
  subscriptionId?: string; status?: string; dateCreated?: string; dateGranted?: string; purpose?: { text?: string; code?: string };
  requester?: { id?: string; name?: string; type?: string };
  includedSources?: { hip?: { id?: string; name?: string }; categories?: string[]; hiTypes?: string[]; period?: { from?: string; to?: string }; status?: string }[];
}
export async function subscription(xToken: string | undefined, subscriptionIdRaw: unknown) {
  const t = token(xToken);
  const sid = id(subscriptionIdRaw, 'subscription');
  const { body } = await relay(() => gatewayUserCall<RawSubscription>(`/subscription-requests/v3/${encodeURIComponent(sid)}`, t, { method: 'GET' }));
  const s = body ?? {};
  return {
    id: s.subscriptionId ?? sid,
    status: (s.status ?? 'GRANTED').toUpperCase(),
    createdAt: s.dateCreated ?? null,
    grantedAt: s.dateGranted ?? null,
    purpose: s.purpose?.text ?? '',
    purposeCode: s.purpose?.code ?? 'CAREMGT',
    requester: { id: s.requester?.id ?? '', name: s.requester?.name ?? s.requester?.id ?? '', type: s.requester?.type ?? 'HIU' },
    sources: (s.includedSources ?? []).map((x) => ({ hip: x.hip?.id ? { id: x.hip.id, name: x.hip.name ?? x.hip.id } : null, categories: x.categories ?? [], hiTypes: x.hiTypes ?? [], dateFrom: x.period?.from ?? null, dateTo: x.period?.to ?? null, status: x.status ?? null })),
  };
}

const CATEGORIES = ['LINK', 'DATA'];
function sourcesBody(input: { allHips?: unknown; hipIds?: unknown; hiTypes: unknown; categories: unknown; dateFrom: unknown; dateTo: unknown }, purpose: { text: string; code: string }) {
  const hiTypes = checkHiTypes(input.hiTypes);
  const categories = [...new Set((Array.isArray(input.categories) ? input.categories : []).map(String))];
  if (!categories.length || categories.some((c) => !CATEGORIES.includes(c))) throw new ValidationError('Choose what to be told about: new visits (LINK) and/or new data (DATA)');
  const from = checkDate(input.dateFrom, 'start date');
  const to = checkDate(input.dateTo, 'end date');
  if (from > to) throw new ValidationError('The start date must be before the end date');
  const all = input.allHips !== false;
  const hipIds = all ? [] : [...new Set((Array.isArray(input.hipIds) ? input.hipIds : []).map((h) => id(h, 'hospital')))];
  if (!all && !hipIds.length) throw new ValidationError('Choose the hospitals, or allow all');
  const base = { hiTypes, purpose: { ...purpose, refUri: 'https://www.abdm.gov.in' }, categories, period: { from: iso(from), to: iso(to) } };
  return {
    isApplicableForAllHIPs: all,
    includedSources: all ? [base] : hipIds.map((h) => ({ ...base, hip: { id: h } })),
    excludedSources: [],
    _summary: { hiTypes, categories, from: iso(from), to: iso(to), hips: hipIds },
  };
}

async function createAutoApproval(t: string, hiuIdValue: string, s: ReturnType<typeof sourcesBody>, purpose: { text: string; code: string }) {
  const { body } = await relay(() =>
    gatewayUserCall<{ autoApprovalId?: string; id?: string }>('/consent/v3/auto/approve', t, {
      body: {
        isApplicableForAllHIPs: s.isApplicableForAllHIPs,
        hiu: { id: hiuIdValue },
        includedSources: s.includedSources.map((x) => ({ hiTypes: x.hiTypes, purpose: { ...purpose, refUri: 'https://www.abdm.gov.in' }, period: x.period, ...('hip' in x ? { hip: (x as { hip: { id: string } }).hip } : {}) })),
        excludedSources: [],
      },
    })
  );
  return body?.autoApprovalId ?? body?.id ?? null;
}

export async function approveSubscription(
  xToken: string | undefined,
  patientId: string,
  requestIdRaw: unknown,
  input: { allHips?: unknown; hipIds?: unknown; hiTypes: unknown; categories: unknown; dateFrom: unknown; dateTo: unknown; autoApprove?: unknown },
  auditId?: string
) {
  const t = token(xToken);
  const rid = id(requestIdRaw, 'subscription request');
  const req = await subscriptionRequest(t, rid);
  const purpose = { text: req.purpose || PURPOSES[req.purposeCode] || 'Care Management', code: req.purposeCode || 'CAREMGT' };
  const s = sourcesBody(input, purpose);
  const { _summary, ...body } = s;
  const { body: out } = await relay(() => gatewayUserCall<{ subscriptionId?: string; message?: string }>(`/subscription-requests/v3/${encodeURIComponent(rid)}/approve`, t, { body }));
  let autoApprovalId: string | null = null;
  if (input.autoApprove === true && req.hiu.id) autoApprovalId = await createAutoApproval(t, req.hiu.id, s, purpose);
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_SUBSCRIPTION_APPROVED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { subscriptionRequestId: rid, hiu: req.hiu.id, ..._summary, autoApproval: Boolean(autoApprovalId) } });
  return { subscriptionId: out?.subscriptionId ?? null, autoApprovalId, message: out?.message ?? 'Subscription approved' };
}

export async function denySubscription(xToken: string | undefined, patientId: string, requestIdRaw: unknown, input: { reason?: unknown }, auditId?: string) {
  const t = token(xToken);
  const rid = id(requestIdRaw, 'subscription request');
  await relay(() => gatewayUserCall(`/subscription-requests/v3/${encodeURIComponent(rid)}/deny`, t, { body: { reason: String(input.reason ?? 'Not required').slice(0, 200) || 'Not required' } }));
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_SUBSCRIPTION_DENIED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { subscriptionRequestId: rid } });
  return { denied: true };
}

/** Edit a granted subscription (record types, hospitals, period). */
export async function editSubscription(
  xToken: string | undefined,
  patientId: string,
  subscriptionIdRaw: unknown,
  input: { hiuId: unknown; allHips?: unknown; hipIds?: unknown; hiTypes: unknown; categories: unknown; dateFrom: unknown; dateTo: unknown },
  auditId?: string
) {
  const t = token(xToken);
  const sid = id(subscriptionIdRaw, 'subscription');
  const cur = await subscription(t, sid);
  const s = sourcesBody(input, { text: cur.purpose || 'Care Management', code: cur.purposeCode || 'CAREMGT' });
  const { _summary, ...approval } = s;
  await relay(() => gatewayUserCall(`/subscription-requests/v3/patients/${encodeURIComponent(sid)}`, t, { method: 'PUT', body: { hiuId: id(input.hiuId ?? cur.requester.id, 'HIU'), subscriptionEditAndApprovalRequest: approval } }));
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_SUBSCRIPTION_EDITED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { subscriptionId: sid, ..._summary } });
  return subscription(t, sid);
}

export async function setSubscriptionActive(xToken: string | undefined, patientId: string, subscriptionIdRaw: unknown, active: boolean, auditId?: string) {
  const t = token(xToken);
  const sid = id(subscriptionIdRaw, 'subscription');
  await relay(() => gatewayUserCall(`/subscription-requests/v3/${active ? 'enable' : 'disable'}/${encodeURIComponent(sid)}`, t, { body: {} }));
  await auditService.logEvent({ actor: sys(patientId), action: active ? 'PHR_SUBSCRIPTION_ENABLED' : 'PHR_SUBSCRIPTION_DISABLED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { subscriptionId: sid } });
  return { subscriptionId: sid, active };
}

export async function addAutoApproval(
  xToken: string | undefined,
  patientId: string,
  input: { hiuId: unknown; allHips?: unknown; hipIds?: unknown; hiTypes: unknown; dateFrom: unknown; dateTo: unknown },
  auditId?: string
) {
  const t = token(xToken);
  const purpose = { text: 'Care Management', code: 'CAREMGT' };
  const s = sourcesBody({ ...input, categories: ['DATA'] }, purpose);
  const autoApprovalId = await createAutoApproval(t, id(input.hiuId, 'HIU'), s, purpose);
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_AUTO_APPROVAL_ADDED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { hiu: String(input.hiuId), hiTypes: s._summary.hiTypes } });
  return { autoApprovalId };
}

export async function setAutoApprovalActive(xToken: string | undefined, patientId: string, autoApprovalIdRaw: unknown, active: boolean, auditId?: string) {
  const t = token(xToken);
  const aid = id(autoApprovalIdRaw, 'auto-approval');
  await relay(() => gatewayUserCall(`/consent/v3/auto/approve/${encodeURIComponent(aid)}/${active ? 'enable' : 'disable'}`, t, { body: {} }));
  await auditService.logEvent({ actor: sys(patientId), action: active ? 'PHR_AUTO_APPROVAL_ENABLED' : 'PHR_AUTO_APPROVAL_DISABLED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { autoApprovalId: aid } });
  return { autoApprovalId: aid, active };
}

// ---------------------------------------------------------------------------
// P4 — health lockers
// ---------------------------------------------------------------------------

export const lockerId = () => abdmIds().lockerId;

export async function availableLockers() {
  const { body } = await relay(() => gatewayUserCall<RawProvider[]>('/gateway/v3/health-lockers', null, { method: 'GET' }));
  return (Array.isArray(body) ? body : []).map(toProvider).filter((p) => p.id).map((p) => ({ ...p, ours: p.id === lockerId() }));
}

export async function myLockers(xToken: string | undefined) {
  const t = token(xToken);
  const { body } = await relay(() => gatewayUserCall<{ lockerId?: string; lockerName?: string; isActive?: boolean; dateCreated?: string }[]>('/subscription-requests/v3/patients/lockers', t, { method: 'GET' }));
  return (Array.isArray(body) ? body : []).map((l) => ({ lockerId: l.lockerId ?? '', name: l.lockerName ?? l.lockerId ?? '', active: Boolean(l.isActive), createdAt: l.dateCreated ?? null, ours: l.lockerId === lockerId() }));
}

export async function lockerSettings(xToken: string | undefined, lockerIdRaw: unknown) {
  const t = token(xToken);
  const lid = id(lockerIdRaw, 'locker');
  const { body } = await relay(() =>
    gatewayUserCall<{ lockerId?: string; lockerName?: string; active?: boolean; subscriptions?: RawSubscription[]; autoApprovals?: { autoApprovalId?: string; isActive?: boolean; hiuId?: string; dateCreated?: string; policy?: { isApplicableForAllHIPs?: boolean; includedSources?: { hiTypes?: string[]; period?: { from?: string; to?: string } }[] } }[] }>(
      `/subscription-requests/v3/patients/lockers/${encodeURIComponent(lid)}`,
      t,
      { method: 'GET' }
    )
  );
  return {
    lockerId: body?.lockerId ?? lid,
    name: body?.lockerName ?? lid,
    active: Boolean(body?.active),
    subscriptions: (body?.subscriptions ?? []).map((s) => ({ id: s.subscriptionId ?? '', status: (s.status ?? '').toUpperCase(), purpose: s.purpose?.text ?? '', grantedAt: s.dateGranted ?? null, sources: (s.includedSources ?? []).map((x) => ({ hip: x.hip?.name ?? x.hip?.id ?? 'All hospitals', hiTypes: x.hiTypes ?? [], categories: x.categories ?? [] })) })),
    autoApprovals: (body?.autoApprovals ?? []).map((a) => ({ id: a.autoApprovalId ?? '', active: Boolean(a.isActive), hiuId: a.hiuId ?? '', createdAt: a.dateCreated ?? null, allHips: Boolean(a.policy?.isApplicableForAllHIPs), hiTypes: [...new Set((a.policy?.includedSources ?? []).flatMap((x) => x.hiTypes ?? []))] })),
  };
}

/**
 * Make this hospital the person's health locker: set up the locker (auto-approval for all
 * hospitals and record types) and subscribe to their ABHA address so new records are fetched
 * and kept for them.
 */
export async function setupLocker(xToken: string | undefined, patientId: string, auditId?: string) {
  const t = token(xToken);
  const p = await profile(t);
  const { body } = await relay(() => gatewayUserCall<{ consentAutoApprovalId?: string }>('/subscription-requests/v3/setup-locker', t, { body: {}, headers: { 'X-LOCKER-ID': lockerId() } }));
  const sub = await subscribe(patientId, p.abhaAddress, { categories: ['LINK', 'DATA'], locker: true });
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_LOCKER_SET_UP', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { lockerId: lockerId(), abhaAddress: p.abhaAddress } });
  return { lockerId: lockerId(), consentAutoApprovalId: body?.consentAutoApprovalId ?? null, subscription: sub };
}

// ---------------------------------------------------------------------------
// P3 (HIU side) — this hospital subscribes to a patient's ABHA address and fetches records
// ---------------------------------------------------------------------------

const publicSubscription = (s: { id: string; status: string; subscriptionId: string | null; abhaAddress: string; categories: string[]; dateFrom: Date; dateTo: Date; events: number; lastEventAt: Date | null; lastError: string | null; createdAt: Date }) => ({
  id: s.id, status: s.status, subscriptionId: s.subscriptionId, abhaAddress: s.abhaAddress, categories: s.categories, dateFrom: iso(s.dateFrom), dateTo: iso(s.dateTo),
  events: s.events, lastEventAt: s.lastEventAt ? iso(s.lastEventAt) : null, lastError: s.lastError, createdAt: iso(s.createdAt),
});

export async function subscribe(patientId: string, abhaAddressRaw: string, input: { categories?: string[]; hipIds?: string[]; years?: number; locker?: boolean }) {
  requireOn();
  const abhaAddress = fullAddress(abhaAddressRaw);
  const categories = (input.categories ?? ['LINK', 'DATA']).filter((c) => CATEGORIES.includes(c));
  const now = new Date();
  const dateFrom = new Date(Date.UTC(now.getUTCFullYear() - (input.years ?? 20), 0, 1));
  const dateTo = new Date(Date.UTC(now.getUTCFullYear() + 5, 11, 31));
  const existing = await prisma.abdmSubscription.findFirst({ where: { patientId, abhaAddress, status: { in: ['SENDING', 'REQUESTED', 'GRANTED'] } } });
  if (existing) return publicSubscription(existing);
  const row = await prisma.abdmSubscription.create({
    data: { requestId: randomUUID(), patientId, abhaAddress, categories, dateFrom, dateTo, sources: { hips: input.hipIds ?? [], locker: Boolean(input.locker) } },
  });
  await enqueue({ target: 'ABDM', kind: 'ABDM_SUBSCRIPTION_INIT', payload: { subscriptionRowId: row.id }, dedupeKey: `abdm-subinit:${row.id}`, patientId, maxAttempts: 5 });
  return publicSubscription(row);
}

export async function mySubscriptions(patientId: string) {
  const rows = await prisma.abdmSubscription.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 20 });
  return rows.map(publicSubscription);
}

registerHandler('ABDM_SUBSCRIPTION_INIT', async (payload: { subscriptionRowId: string }, message) => {
  const s = await prisma.abdmSubscription.findUnique({ where: { id: payload.subscriptionRowId } });
  if (!s) throw new IntegrationError('Subscription no longer exists', false);
  await setCorrelation(message.id, s.requestId);
  const src = (s.sources as { hips?: string[]; locker?: boolean } | null) ?? {};
  await gatewayPost(
    '/subscription-requests/v3/init',
    {
      subscription: {
        purpose: { text: PURPOSES.PATRQT, code: 'PATRQT', refUri: 'https://www.abdm.gov.in' },
        patient: { id: s.abhaAddress },
        hiu: { id: hiuId(), name: abdmIds().hipName || hiuId(), type: src.locker ? 'HEALTH_LOCKER' : 'HIU' },
        ...(src.hips?.length ? { hips: src.hips.map((h) => ({ id: h })) } : {}),
        categories: s.categories,
        period: { from: iso(s.dateFrom), to: iso(s.dateTo) },
      },
    },
    HIU_HEADERS(),
    s.requestId
  );
  return { status: 'AWAITING_CALLBACK', correlationId: s.requestId };
});

export async function onSubscriptionInit(body: { subscriptionRequest?: { id?: string }; error?: GwErr; response?: { requestId?: string } }) {
  const rid = body.response?.requestId;
  if (!rid) throw new ValidationError('response.requestId is required');
  const s = await prisma.abdmSubscription.findUnique({ where: { requestId: rid } });
  if (!s) return;
  if (body.error || !body.subscriptionRequest?.id) {
    const text = `${body.error?.code ?? ''} ${body.error?.message ?? 'No subscription request id in the answer'}`.trim();
    await prisma.abdmSubscription.update({ where: { id: s.id }, data: { status: 'ERROR', lastError: text.slice(0, 300) } });
    await completeByCorrelation(rid, { ok: false, error: text, retryable: false });
    return;
  }
  await prisma.abdmSubscription.update({ where: { id: s.id }, data: { subscriptionRequestId: body.subscriptionRequest.id, status: 'REQUESTED', lastError: null } });
  await completeByCorrelation(rid, { ok: true, result: { subscriptionRequestId: body.subscriptionRequest.id } });
}

/** The patient granted or denied our subscription request. */
export async function onSubscriptionRequestNotify(
  requestId: string | undefined,
  body: { notification?: { subscriptionRequestId?: string; status?: string; subscription?: { id?: string; sources?: { hiTypes?: string[] }[] } } }
) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const n = body.notification;
  if (!n?.subscriptionRequestId || !n.status) throw new ValidationError('notification.subscriptionRequestId and status are required');
  const s = await prisma.abdmSubscription.findUnique({ where: { subscriptionRequestId: n.subscriptionRequestId } });
  if (s) {
    const hiTypes = [...new Set((n.subscription?.sources ?? []).flatMap((x) => x.hiTypes ?? []))];
    await prisma.abdmSubscription.update({
      where: { id: s.id },
      data: { status: n.status.toUpperCase(), subscriptionId: n.subscription?.id ?? s.subscriptionId, hiTypes: hiTypes.length ? hiTypes : s.hiTypes, sources: { ...((s.sources as object) ?? {}), granted: (n.subscription?.sources ?? []) as Prisma.InputJsonValue[] } as Prisma.InputJsonValue },
    });
  }
  await replyToGateway(
    '/subscription-requests/v3/hiu/on-notify',
    { acknowledgement: { status: 'OK', subscriptionRequestId: n.subscriptionRequestId }, response: { requestId } },
    { dedupeKey: `abdm-subnotify:${requestId}`, patientId: s?.patientId ?? null, headers: HIU_HEADERS() }
  );
}

/**
 * A subscription event: LINK (a facility linked new care contexts) or DATA (new data on linked
 * ones). The event carries no records; we raise a consent request (LINK) or reuse a granted
 * consent that covers it (DATA), then fetch through the health information request.
 */
export async function onSubscriptionEvent(
  requestId: string | undefined,
  body: { event?: { id?: string; category?: string; subscriptionId?: string; content?: { patient?: { id?: string }; hip?: { id?: string }; contexts?: { careContexts?: { patientReference?: string; careContextReference?: string }[]; hiType?: string }[] } } }
) {
  if (!requestId) throw new ValidationError('REQUEST-ID header is required');
  const e = body.event;
  if (!e?.id || !e.subscriptionId) throw new ValidationError('event.id and event.subscriptionId are required');
  const s = await prisma.abdmSubscription.findUnique({ where: { subscriptionId: e.subscriptionId } });
  const ack = () =>
    replyToGateway(
      '/subscription-requests/v3/hiu/care-context/on-notify',
      { acknowledgement: { status: 'OK', eventId: e.id! }, response: { requestId } },
      { dedupeKey: `abdm-subevent:${e.id}`, patientId: s?.patientId ?? null, headers: HIU_HEADERS() }
    );
  if (!s || s.status !== 'GRANTED') return ack();
  await prisma.abdmSubscription.update({ where: { id: s.id }, data: { events: { increment: 1 }, lastEventAt: new Date() } });
  const hipId = e.content?.hip?.id ?? null;
  const contexts = e.content?.contexts ?? [];
  const careContexts = contexts.flatMap((c) => c.careContexts ?? []).filter((c) => c.patientReference && c.careContextReference) as { patientReference: string; careContextReference: string }[];
  const types = [...new Set(contexts.map((c) => c.hiType).filter((t): t is string => Boolean(t && (HI_TYPES as readonly string[]).includes(t))))];
  const hiTypes = types.length ? types : s.hiTypes.length ? s.hiTypes : [...HI_TYPES];

  if (e.category === 'DATA' && hipId) {
    const covering = await prisma.abdmConsent.findFirst({
      where: { role: 'HIU', patientId: s.patientId, status: 'GRANTED', hipId, hiTypes: { hasEvery: hiTypes }, OR: [{ dataEraseAt: null }, { dataEraseAt: { gt: new Date() } }] },
      orderBy: { createdAt: 'desc' },
    });
    if (covering) {
      await enqueue({ target: 'ABDM', kind: 'ABDM_HI_REQUEST', payload: { consentRowId: covering.id }, dedupeKey: `abdm-hireq-sub:${e.id}`, patientId: s.patientId, maxAttempts: 5 });
      return ack();
    }
  }
  if (careContexts.length || e.category === 'LINK' || e.category === 'DATA') {
    await createPatientConsentRequest(
      { patientId: s.patientId, abhaAddress: s.abhaAddress, source: 'SUBSCRIPTION', hiTypes, from: iso(s.dateFrom), to: iso(new Date()), hipId, careContexts, requesterName: abdmIds().hipName || 'Health locker' },
      `abdm-subcr:${e.id}`
    );
  }
  return ack();
}

// ---------------------------------------------------------------------------
// P3 — pull records from a linked facility, and the records we hold for the patient
// ---------------------------------------------------------------------------

export async function pullRecords(
  xToken: string | undefined,
  patientId: string,
  input: { hipId: unknown; careContexts?: unknown; hiTypes?: unknown; dateFrom?: unknown; dateTo?: unknown },
  auditId?: string
) {
  const t = token(xToken);
  const hip = id(input.hipId, 'hospital');
  const p = await profile(t);
  const ccs = (Array.isArray(input.careContexts) ? input.careContexts : [])
    .map((c: { patientReference?: unknown; careContextReference?: unknown }) => ({ patientReference: String(c?.patientReference ?? ''), careContextReference: String(c?.careContextReference ?? '') }))
    .filter((c) => c.patientReference && c.careContextReference)
    .slice(0, 100);
  const hiTypes = input.hiTypes ? checkHiTypes(input.hiTypes) : [...HI_TYPES];
  const to = input.dateTo ? checkDate(input.dateTo, 'end date') : new Date();
  const from = input.dateFrom ? checkDate(input.dateFrom, 'start date') : new Date(Date.UTC(to.getUTCFullYear() - 20, 0, 1));
  const r = await createPatientConsentRequest({ patientId, abhaAddress: p.abhaAddress, source: 'PATIENT', hiTypes, from: iso(from), to: iso(to), hipId: hip, careContexts: ccs, requesterName: p.fullName || 'Self' });
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_RECORDS_REQUESTED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { hipId: hip, careContexts: ccs.length } });
  return r;
}

/** Records this hospital fetched for the patient through the app (pull, subscription, locker). */
export async function myRecords(patientId: string, abhaAddress?: string | null) {
  const requests = await prisma.abdmConsentRequest.findMany({
    where: { patientId, source: { in: ['PATIENT', 'SUBSCRIPTION'] }, ...(abhaAddress ? { abhaAddress } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  const crIds = requests.map((r) => r.consentRequestId).filter((x): x is string => Boolean(x));
  const consents = crIds.length
    ? await prisma.abdmConsent.findMany({ where: { role: 'HIU', patientId, consentRequestId: { in: crIds } }, include: { records: { orderBy: { receivedAt: 'desc' } } } })
    : [];
  const records = consents
    .filter((c) => c.status === 'GRANTED')
    .flatMap((c) =>
      c.records.map((r) => {
        const sum = summariseBundle(r.content) as { title?: string; date?: string | null } & Record<string, unknown>;
        return { id: r.id, hipId: r.hipId ?? c.hipId, careContextReference: r.careContextReference, receivedAt: iso(r.receivedAt), date: (sum?.date as string | null) ?? null, availableUntil: c.dataEraseAt ? iso(c.dataEraseAt) : null, summary: sum };
      })
    )
    .sort((a, b) => String(b.date ?? b.receivedAt).localeCompare(String(a.date ?? a.receivedAt)));
  return {
    requests: requests.map((r) => ({ id: r.id, status: r.status, source: r.source, hipId: r.hipId, hiTypes: r.hiTypes, createdAt: iso(r.createdAt), lastError: r.lastError })),
    transfers: consents.map((c) => ({ consentId: c.consentId, hipId: c.hipId, status: c.status, transferStatus: c.transferStatus, records: c.records.length })),
    records,
  };
}

export async function myRecord(patientId: string, recordId: string, auditId?: string) {
  const r = await prisma.abdmHealthRecord.findUnique({ where: { id: recordId }, include: { consent: true } });
  if (!r || r.consent.patientId !== patientId || r.consent.status !== 'GRANTED') throw new NotFoundError('Record not found or no longer available');
  await auditService.logEvent({ actor: sys(patientId), action: 'PHR_RECORD_OPENED', resource: 'Patient', resourceId: patientId, requestId: auditId || 'phr', metadata: { recordId } });
  return { id: r.id, hipId: r.hipId ?? r.consent.hipId, receivedAt: iso(r.receivedAt), availableUntil: r.consent.dataEraseAt ? iso(r.consent.dataEraseAt) : null, summary: summariseBundle(r.content), bundle: r.content };
}

/** The PHR pieces the app shows before sign-in (and the hospital's own ids). */
export function phrInfo() {
  return {
    enabled: abdmEnabled(),
    addressSuffix: suffix(),
    hiuId: abdmEnabled() ? hiuId() : null,
    lockerId: abdmEnabled() ? lockerId() : null,
    hiTypes: HI_TYPES,
    resendAfterSeconds: 60,
  };
}
