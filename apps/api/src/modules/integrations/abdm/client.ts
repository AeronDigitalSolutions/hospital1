import { constants, createPublicKey, createVerify, publicEncrypt, randomUUID, type KeyObject } from 'node:crypto';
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
    ...('X-HIU-ID' in extra ? {} : { 'X-HIP-ID': env.ABDM_HIP_ID ?? '' }),
    ...extra,
  };
  return { requestId, headers };
}

export const hiuId = () => env.ABDM_HIU_ID || env.ABDM_HIP_ID || '';
export const hipId = () => env.ABDM_HIP_ID || '';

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
