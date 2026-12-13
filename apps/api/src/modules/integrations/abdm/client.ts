import { constants, createPublicKey, createVerify, publicEncrypt, randomUUID, type KeyObject } from 'node:crypto';
import { abdmIds } from '../../../services/hospital-settings.js';
import { env } from '@chikitsaalye/config';
import { IntegrationError, httpJson } from '../http.js';

/**
 * ABDM (Ayushman Bharat Digital Mission) v3 client: gateway session, ABHA profile APIs and
 * verification of the gateway's signed callbacks. URLs come from settings (sandbox by default);
 * nothing here talks to production unless ABDM_MODE=production is set deliberately.
 */

export const abdmEnabled = () => env.ABDM_MODE !== 'off';
const gw = () => env.ABDM_GATEWAY_URL.replace(/\/$/, '');
const abha = () => env.ABDM_ABHA_URL.replace(/\/$/, '');

export function requireAbdm() {
  if (!abdmEnabled()) throw new IntegrationError('ABDM is switched off (ABDM_MODE=off)', false);
}

// ---------------------------------------------------------------------------
// Gateway session
// ---------------------------------------------------------------------------

let session: { token: string; expiresAt: number } | null = null;

export async function gatewayToken(): Promise<string> {
  requireAbdm();
  if (session && session.expiresAt > Date.now() + 60_000) return session.token;
  const res = await httpJson<{ accessToken: string; expiresIn?: number }>(`${gw()}/gateway/v3/sessions`, {
    headers: { 'REQUEST-ID': randomUUID(), TIMESTAMP: new Date().toISOString(), 'X-CM-ID': env.ABDM_CM_ID },
    body: { clientId: env.ABDM_CLIENT_ID, clientSecret: env.ABDM_CLIENT_SECRET, grantType: 'client_credentials' },
  });
  if (!res.body?.accessToken) throw new IntegrationError('ABDM gateway session: no access token in the answer', true);
  session = { token: res.body.accessToken, expiresAt: Date.now() + Math.max(60, res.body.expiresIn ?? 600) * 1000 };
  return session.token;
}

/** Headers every gateway/ABHA call carries. The REQUEST-ID is what the async callback quotes back. */
export async function gatewayHeaders(extra: Record<string, string> = {}, requestId: string = randomUUID()) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${await gatewayToken()}`,
    'REQUEST-ID': requestId,
    TIMESTAMP: new Date().toISOString(),
    'X-CM-ID': env.ABDM_CM_ID,
    // Calls made as a Health Information User carry X-HIU-ID instead.
    ...('X-HIU-ID' in extra ? {} : { 'X-HIP-ID': hipId() }),
    ...extra,
  };
  return { requestId, headers };
}

/** The current hospital's ids: each hospital is its own HIP/HIU, and one bridge serves them all. */
export const hiuId = () => abdmIds().hiuId;
export const hipId = () => abdmIds().hipId;
export const hipName = () => abdmIds().hipName;

export async function gatewayPost(path: string, body: unknown, extra: Record<string, string> = {}, presetRequestId?: string) {
  const { requestId, headers } = await gatewayHeaders(extra, presetRequestId);
  await httpJson(`${gw()}${path}`, { headers, body });
  return requestId;
}

// ---------------------------------------------------------------------------
// ABHA (M1): verify an ABHA number by OTP and read the profile
// ---------------------------------------------------------------------------

let abhaKey: { key: KeyObject; at: number } | null = null;

async function abhaPublicKey() {
  if (abhaKey && Date.now() - abhaKey.at < 6 * 3600_000) return abhaKey.key;
  const { headers } = await gatewayHeaders();
  const res = await httpJson<{ publicKey?: string } | string>(`${abha()}/v3/profile/public/certificate`, { headers });
  const raw = typeof res.body === 'string' ? res.body : res.body?.publicKey;
  if (!raw) throw new IntegrationError('ABHA: no public key in the certificate answer', true);
  const b64 = raw.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
  abhaKey = { key, at: Date.now() };
  return key;
}

/** ABDM requires identifiers and OTPs to be RSA-OAEP (SHA-1, MGF1) encrypted with its public key. */
async function encrypt(value: string) {
  const key = await abhaPublicKey();
  return publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(value, 'utf8')).toString('base64');
}

export type OtpMethod = 'mobile' | 'aadhaar';
const scopeFor = (m: OtpMethod) => ['abha-login', m === 'aadhaar' ? 'aadhaar-verify' : 'mobile-verify'];

export async function requestAbhaOtp(abhaNumber: string, method: OtpMethod) {
  requireAbdm();
  const { headers } = await gatewayHeaders();
  const res = await httpJson<{ txnId?: string; message?: string }>(`${abha()}/v3/profile/login/request/otp`, {
    headers,
    body: { scope: scopeFor(method), loginHint: 'abha-number', loginId: await encrypt(abhaNumber), otpSystem: method === 'aadhaar' ? 'aadhaar' : 'abdm' },
  });
  if (!res.body?.txnId) throw new IntegrationError('ABHA: the OTP request returned no transaction id', true);
  return { txnId: res.body.txnId, message: res.body.message ?? null };
}

export async function verifyAbhaOtp(txnId: string, otp: string, method: OtpMethod) {
  requireAbdm();
  const { headers } = await gatewayHeaders();
  const res = await httpJson<{ authResult?: string; token?: string; message?: string }>(`${abha()}/v3/profile/login/verify`, {
    headers,
    body: { scope: scopeFor(method), authData: { authMethods: ['otp'], otp: { txnId, otpValue: await encrypt(otp) } } },
  });
  if (res.body?.authResult !== 'success' || !res.body.token) {
    throw new IntegrationError(res.body?.message || 'The OTP was not accepted', false, 401);
  }
  return res.body.token;
}

export interface AbhaProfile {
  abhaNumber: string;
  abhaAddress: string | null;
  name: string;
  firstName?: string;
  lastName?: string;
  gender: 'M' | 'F' | 'O' | string;
  yearOfBirth: number | null;
  dateOfBirth: string | null;
  mobile: string | null;
  address: string | null;
  district: string | null;
  state: string | null;
  pincode: string | null;
  status?: string;
}

export async function abhaProfile(xToken: string): Promise<AbhaProfile> {
  const { headers } = await gatewayHeaders({ 'X-token': `Bearer ${xToken}` });
  const res = await httpJson<Record<string, any>>(`${abha()}/v3/profile/account`, { headers });
  const p = res.body ?? {};
  const pad = (v: unknown) => (v ? String(v).padStart(2, '0') : null);
  const yob = Number(p.yearOfBirth) || null;
  return {
    abhaNumber: String(p.ABHANumber ?? p.abhaNumber ?? ''),
    abhaAddress: p.preferredAbhaAddress ?? (Array.isArray(p.phrAddress) ? p.phrAddress[0] : null) ?? null,
    name: String(p.name ?? [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ')),
    firstName: p.firstName ?? undefined,
    lastName: p.lastName ?? undefined,
    gender: String(p.gender ?? ''),
    yearOfBirth: yob,
    dateOfBirth: yob && pad(p.monthOfBirth) && pad(p.dayOfBirth) ? `${yob}-${pad(p.monthOfBirth)}-${pad(p.dayOfBirth)}` : null,
    mobile: p.mobile ?? null,
    address: p.address ?? null,
    district: p.districtName ?? null,
    state: p.stateName ?? null,
    pincode: p.pinCode ?? p.pincode ?? null,
    status: p.status ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// ABHA (M1): creation with Aadhaar OTP, find by mobile, login by Aadhaar / ABHA address
// Request shapes follow the ABDM v3 ABHA APIs (NHA OpenAPI, hiecm-m1).
// ---------------------------------------------------------------------------

/** RSA-OAEP encryption of an identifier for ABDM. Only ABDM can read the result. */
export const encryptForAbdm = (value: string) => encrypt(value);

async function abhaPost<T>(path: string, body: unknown, extra: Record<string, string> = {}) {
  requireAbdm();
  const { headers } = await gatewayHeaders(extra);
  return (await httpJson<T>(`${abha()}${path}`, { headers, body })).body;
}
async function abhaGet<T>(path: string, extra: Record<string, string> = {}) {
  requireAbdm();
  const { headers } = await gatewayHeaders(extra);
  return (await httpJson<T>(`${abha()}${path}`, { headers })).body;
}
const otpAuth = (scope: string[], txnId: string, otpValue: string, extra: Record<string, string> = {}) => ({
  scope,
  authData: { authMethods: ['otp'], otp: { timeStamp: new Date().toISOString(), txnId, otpValue, ...extra } },
});
const needTxn = <T extends { txnId?: string }>(b: T | null, what: string) => {
  if (!b?.txnId) throw new IntegrationError(`ABHA: ${what} returned no transaction id`, true);
  return b as T & { txnId: string };
};

export interface RawAbhaProfile {
  [k: string]: any;
}

/** Enrolment: OTP to the Aadhaar-registered mobile. `encAadhaar` is already encrypted. */
export async function enrolRequestAadhaarOtp(encAadhaar: string) {
  return needTxn(await abhaPost<{ txnId?: string; message?: string }>('/v3/enrollment/request/otp', { txnId: '', scope: ['abha-enrol'], loginHint: 'aadhaar', loginId: encAadhaar, otpSystem: 'aadhaar' }), 'the Aadhaar OTP request');
}

/** Enrolment: verify the Aadhaar OTP; creates the ABHA (or returns the existing one). */
export async function enrolByAadhaar(txnId: string, otp: string, mobile: string) {
  const b = await abhaPost<{ txnId?: string; message?: string; isNew?: boolean; ABHAProfile?: RawAbhaProfile; tokens?: { token?: string; expiresIn?: number } }>('/v3/enrollment/enrol/byAadhaar', {
    authData: { authMethods: ['otp'], otp: { timeStamp: new Date().toISOString(), txnId, otpValue: await encrypt(otp), mobile } },
    consent: { code: 'abha-enrollment', version: '1.4' },
  });
  if (!b?.ABHAProfile || !b.tokens?.token) throw new IntegrationError(b?.message || 'The OTP was not accepted', false, 401);
  return { txnId: b.txnId ?? txnId, isNew: !!b.isNew, message: b.message ?? null, profile: b.ABHAProfile, token: b.tokens.token, expiresIn: b.tokens.expiresIn ?? 1800 };
}

/** Enrolment: the communication mobile differs from Aadhaar's; verify it with an ABDM OTP. */
export async function enrolRequestMobileOtp(txnId: string, mobile: string) {
  return needTxn(await abhaPost<{ txnId?: string; message?: string }>('/v3/enrollment/request/otp', { txnId, scope: ['abha-enrol', 'mobile-verify'], loginHint: 'mobile', loginId: await encrypt(mobile), otpSystem: 'abdm' }), 'the mobile OTP request');
}
export async function enrolVerifyMobileOtp(txnId: string, otp: string) {
  const b = await abhaPost<{ txnId?: string; authResult?: string; message?: string }>('/v3/enrollment/auth/byAbdm', otpAuth(['abha-enrol', 'mobile-verify'], txnId, await encrypt(otp)));
  if (b?.authResult !== 'success') throw new IntegrationError(b?.message || 'The OTP was not accepted', false, 401);
  return { txnId: b.txnId ?? txnId, message: b.message ?? null };
}

export async function enrolAddressSuggestions(txnId: string) {
  const b = await abhaGet<{ abhaAddressList?: string[] }>('/v3/enrollment/enrol/suggestion', { TRANSACTION_ID: txnId });
  return Array.isArray(b?.abhaAddressList) ? b.abhaAddressList.map(String) : [];
}
export async function enrolSetAbhaAddress(txnId: string, abhaAddress: string) {
  const b = await abhaPost<{ healthIdNumber?: string; preferredAbhaAddress?: string }>('/v3/enrollment/enrol/abha-address', { txnId, abhaAddress, preferred: 1 });
  if (!b?.preferredAbhaAddress) throw new IntegrationError('ABHA: the address was not accepted', false);
  return { abhaNumber: b.healthIdNumber ?? null, abhaAddress: b.preferredAbhaAddress };
}

export interface FoundAccount {
  index: number;
  abhaNumber: string;
  name: string;
  gender: string;
  kycVerified: boolean;
  authMethods: string[];
}

/** Find ABHA: every ABHA registered with this mobile (masked). */
export async function searchAbhaByMobile(mobile: string) {
  const raw = await abhaPost<any>('/v3/profile/account/abha/search', { scope: ['search-abha'], mobile: await encrypt(mobile) });
  const b = Array.isArray(raw) ? raw[0] : raw;
  const list: any[] = Array.isArray(b?.ABHA) ? b.ABHA : [];
  return {
    txnId: needTxn(b, 'the ABHA search').txnId,
    accounts: list.map((a): FoundAccount => ({ index: Number(a.index), abhaNumber: String(a.ABHANumber ?? ''), name: String(a.name ?? ''), gender: String(a.gender ?? ''), kycVerified: String(a.kycVerified) === 'true', authMethods: Array.isArray(a.authMethods) ? a.authMethods.map(String) : [] })),
  };
}

export type LoginKind = 'index-mobile' | 'index-aadhaar' | 'aadhaar';

/** Login OTP for an account found by mobile (index) or for an Aadhaar number. */
export async function loginRequestOtp(kind: LoginKind, encLoginId: string, txnId?: string) {
  const body =
    kind === 'aadhaar'
      ? { scope: ['abha-login', 'aadhaar-verify'], loginHint: 'aadhaar', loginId: encLoginId, otpSystem: 'aadhaar' }
      : { scope: ['abha-login', 'search-abha', kind === 'index-aadhaar' ? 'aadhaar-verify' : 'mobile-verify'], loginHint: 'index', loginId: encLoginId, otpSystem: kind === 'index-aadhaar' ? 'aadhaar' : 'abdm', txnId };
  return needTxn(await abhaPost<{ txnId?: string; message?: string }>('/v3/profile/login/request/otp', body), 'the OTP request');
}

export async function loginVerifyOtp(kind: LoginKind, txnId: string, otp: string) {
  const scope = ['abha-login', kind === 'index-mobile' ? 'mobile-verify' : 'aadhaar-verify'];
  const b = await abhaPost<{ authResult?: string; token?: string; expiresIn?: number; message?: string; accounts?: any[] }>('/v3/profile/login/verify', otpAuth(scope, txnId, await encrypt(otp)));
  if (b?.authResult !== 'success' || !b.token) throw new IntegrationError(b?.message || 'The OTP was not accepted', false, 401);
  return { token: b.token, expiresIn: b.expiresIn ?? 1800, accounts: Array.isArray(b.accounts) ? b.accounts : [] };
}

/** Raw profile for the X-token (ABHA number login family). */
export async function abhaRawProfile(xToken: string) {
  return (await abhaGet<RawAbhaProfile>('/v3/profile/account', { 'X-token': `Bearer ${xToken}` })) ?? {};
}

/** ABHA address (PHR) login. */
export async function phrSearch(abhaAddress: string) {
  const b = await abhaPost<{ healthIdNumber?: string; abhaAddress?: string; authMethods?: string[]; fullName?: string; mobile?: string; status?: string }>('/v3/phr/web/login/abha/search', { abhaAddress });
  return { abhaAddress: b?.abhaAddress ?? abhaAddress, authMethods: b?.authMethods ?? [], name: b?.fullName ?? null, mobile: b?.mobile ?? null, status: b?.status ?? null };
}
export async function phrRequestOtp(encAddress: string, method: OtpMethod) {
  return needTxn(
    await abhaPost<{ txnId?: string; message?: string }>('/v3/phr/web/login/abha/request/otp', { scope: ['abha-address-login', method === 'aadhaar' ? 'aadhaar-verify' : 'mobile-verify'], loginHint: 'abha-address', loginId: encAddress, otpSystem: method === 'aadhaar' ? 'aadhaar' : 'abdm' }),
    'the OTP request'
  );
}
export async function phrVerifyOtp(txnId: string, otp: string, method: OtpMethod) {
  const b = await abhaPost<{ authResult?: string; message?: string; tokens?: { token?: string; expiresIn?: number } }>('/v3/phr/web/login/abha/verify', otpAuth(['abha-address-login', method === 'aadhaar' ? 'aadhaar-verify' : 'mobile-verify'], txnId, await encrypt(otp)));
  if (b?.authResult !== 'success' || !b.tokens?.token) throw new IntegrationError(b?.message || 'The OTP was not accepted', false, 401);
  return { token: b.tokens.token, expiresIn: b.tokens.expiresIn ?? 1800 };
}
export async function phrRawProfile(xToken: string) {
  return (await abhaGet<RawAbhaProfile>('/v3/phr/web/login/profile/abha-profile', { 'X-token': `Bearer ${xToken}` })) ?? {};
}

// ---------------------------------------------------------------------------
// PHR app (P1-P4): the patient's own ABHA address session. The patient's token travels with
// each call (X-token for ABHA APIs, X-AUTH-TOKEN for gateway APIs); we never store it.
// ---------------------------------------------------------------------------

/** POST/GET to the ABHA PHR-app APIs (/v3/phr/app/...). */
export async function phrAppCall<T>(path: string, init: { body?: unknown; method?: string; headers?: Record<string, string> } = {}) {
  requireAbdm();
  const { headers } = await gatewayHeaders(init.headers ?? {});
  delete headers['X-HIP-ID'];
  return (await httpJson<T>(`${abha()}${path}`, { headers, body: init.body, method: init.method })).body;
}

/** Binary download from the ABHA PHR-app APIs (PHR card, QR code). */
export async function phrAppBinary(path: string, xToken: string): Promise<{ contentType: string; bytes: Buffer }> {
  requireAbdm();
  const { headers } = await gatewayHeaders({ 'X-token': `Bearer ${xToken}` });
  delete headers['X-HIP-ID'];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${abha()}${path}`, { headers: { ...headers, Accept: 'image/png, image/jpeg, application/pdf, */*' }, signal: controller.signal });
    if (!res.ok) throw new IntegrationError(`ABHA: ABDM answered ${res.status}`, res.status >= 500, res.status);
    const bytes = Buffer.from(await res.arrayBuffer());
    const ct = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const contentType = /^(image\/(png|jpeg)|application\/pdf)$/.test(ct) ? ct : bytes.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : 'image/png';
    return { contentType, bytes };
  } catch (e) {
    if (e instanceof IntegrationError) throw e;
    throw new IntegrationError(`ABHA: ${(e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message}`, true);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A gateway (HIE-CM) call made for the signed-in patient: carries their token as X-AUTH-TOKEN.
 * Returns the parsed body, or the REQUEST-ID for asynchronous calls answered by callback.
 */
export async function gatewayUserCall<T>(
  path: string,
  xAuthToken: string | null,
  init: { body?: unknown; method?: string; headers?: Record<string, string>; requestId?: string } = {}
): Promise<{ requestId: string; body: T }> {
  const extra: Record<string, string> = { ...(init.headers ?? {}) };
  if (xAuthToken) extra['X-AUTH-TOKEN'] = xAuthToken;
  const { requestId, headers } = await gatewayHeaders(extra, init.requestId);
  if (!('X-HIP-ID' in (init.headers ?? {}))) delete headers['X-HIP-ID'];
  const res = await httpJson<T>(`${gw()}${path}`, { headers, body: init.body, method: init.method });
  return { requestId, body: res.body };
}

/** ABHA card (ABHA number login) or PHR card (ABHA address login) as an image or PDF. */
export async function abhaCard(xToken: string, kind: 'abha' | 'phr'): Promise<{ contentType: string; bytes: Buffer }> {
  requireAbdm();
  const { headers } = await gatewayHeaders({ 'X-token': `Bearer ${xToken}` });
  const path = kind === 'phr' ? '/v3/phr/web/login/profile/abha/phr-card' : '/v3/profile/account/abha-card';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${abha()}${path}`, { headers: { ...headers, Accept: 'image/png, application/pdf, */*' }, signal: controller.signal });
    if (!res.ok) throw new IntegrationError(`ABHA card: ABDM answered ${res.status}`, res.status >= 500, res.status);
    const bytes = Buffer.from(await res.arrayBuffer());
    const ct = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const contentType = /^(image\/(png|jpeg)|application\/pdf)$/.test(ct) ? ct : bytes.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : 'image/png';
    return { contentType, bytes };
  } catch (e) {
    if (e instanceof IntegrationError) throw e;
    throw new IntegrationError(`ABHA card: ${(e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message}`, true);
  } finally {
    clearTimeout(timer);
  }
}

/** One profile shape for both ABHA number and ABHA address profiles. */
export function toAbhaProfile(p: RawAbhaProfile): AbhaProfile & { middleName?: string; photo: string | null } {
  const pad = (v: unknown) => (v ? String(v).padStart(2, '0') : null);
  let yob = Number(p.yearOfBirth) || null;
  let dob: string | null = yob && pad(p.monthOfBirth) && pad(p.dayOfBirth) ? `${yob}-${pad(p.monthOfBirth)}-${pad(p.dayOfBirth)}` : null;
  // Enrolment returns dob as DD-MM-YYYY.
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(p.dob ?? p.dateOfBirth ?? ''));
  if (!dob && m) {
    dob = `${m[3]}-${m[2]}-${m[1]}`;
    yob = Number(m[3]);
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(p.dob ?? p.dateOfBirth ?? ''));
  if (!dob && iso) {
    dob = iso[0];
    yob = Number(iso[1]);
  }
  const phr = Array.isArray(p.phrAddress) ? p.phrAddress[0] : null;
  return {
    abhaNumber: String(p.ABHANumber ?? p.abhaNumber ?? p.healthIdNumber ?? ''),
    abhaAddress: p.preferredAbhaAddress ?? p.abhaAddress ?? phr ?? null,
    name: String(p.name ?? p.fullName ?? [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ')),
    firstName: p.firstName ?? undefined,
    middleName: p.middleName || undefined,
    lastName: p.lastName ?? undefined,
    gender: String(p.gender ?? ''),
    yearOfBirth: yob,
    dateOfBirth: dob,
    mobile: p.mobile ?? null,
    address: p.address ?? null,
    district: p.districtName ?? null,
    state: p.stateName ?? null,
    pincode: p.pinCode ?? p.pincode ?? null,
    status: p.status ?? p.abhaStatus ?? undefined,
    photo: typeof (p.photo ?? p.profilePhoto) === 'string' && (p.photo ?? p.profilePhoto).length < 400_000 ? (p.photo ?? p.profilePhoto) : null,
  };
}

// ---------------------------------------------------------------------------
// Callback authentication: the gateway signs each callback with an RS256 JWT.
// ---------------------------------------------------------------------------

let jwks: { keys: Map<string, KeyObject>; at: number } | null = null;

async function loadJwks(force = false) {
  if (!force && jwks && Date.now() - jwks.at < 3600_000) return jwks.keys;
  const res = await httpJson<{ keys?: { kty?: string; kid?: string; [k: string]: unknown }[] }>(`${gw()}/gateway/v3/certs`, {});
  const keys = new Map<string, KeyObject>();
  for (const k of res.body?.keys ?? []) {
    if (k.kty !== 'RSA') continue;
    keys.set(k.kid ?? '', createPublicKey({ key: k as import('node:crypto').JsonWebKey, format: 'jwk' }));
  }
  jwks = { keys, at: Date.now() };
  return keys;
}

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Returns null when the callback carries a valid gateway token, else the reason it does not. */
export async function verifyGatewayJwt(authorization: string | undefined): Promise<string | null> {
  const m = /^Bearer\s+([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(authorization ?? '');
  if (!m) return 'missing or malformed bearer token';
  let header: { alg?: string; kid?: string };
  let claims: { exp?: number; nbf?: number };
  try {
    header = JSON.parse(b64url(m[1]).toString('utf8'));
    claims = JSON.parse(b64url(m[2]).toString('utf8'));
  } catch {
    return 'unreadable token';
  }
  if (header.alg !== 'RS256') return 'unexpected signing algorithm';
  let keys: Map<string, KeyObject>;
  try {
    keys = await loadJwks();
    if (!keys.has(header.kid ?? '')) keys = await loadJwks(true);
  } catch {
    return 'could not fetch the gateway keys';
  }
  const key = keys.get(header.kid ?? '') ?? (keys.size === 1 && !header.kid ? [...keys.values()][0] : undefined);
  if (!key) return 'unknown signing key';
  const ok = createVerify('RSA-SHA256').update(`${m[1]}.${m[2]}`).verify(key, b64url(m[3]));
  if (!ok) return 'bad signature';
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) return 'token expired';
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return 'token not yet valid';
  return null;
}

/** Tests only: forget cached sessions and keys. */
export function resetAbdmClientCache() {
  session = null;
  abhaKey = null;
  jwks = null;
}
