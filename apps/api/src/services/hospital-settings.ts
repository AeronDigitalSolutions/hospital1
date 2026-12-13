import crypto from 'crypto';
import { prisma, currentHospitalId, getDefaultHospitalId, runAsSystem } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';

/**
 * Each hospital's own settings, read from the database (hospital_organizations).
 *
 * The home hospital (HOSPITAL_CODE) falls back to the server's environment for anything not yet
 * set in the database, so a single-hospital install keeps working unchanged. Other hospitals never
 * inherit the home hospital's ABDM ids or payment/SMS keys: theirs must be entered in Admin > Hospitals.
 *
 * Secrets (payment and SMS keys) are stored encrypted with AES-256-GCM under SETTINGS_ENCRYPTION_KEY
 * and are never returned by the API; only whether one is set.
 */

// ---------------------------------------------------------------------------
// Encryption of stored secrets
// ---------------------------------------------------------------------------

const PREFIX = 'v1';

function settingsKey(): Buffer {
  const raw = env.SETTINGS_ENCRYPTION_KEY?.trim();
  if (raw) {
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (key.length !== 32) throw new Error('SETTINGS_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64)');
    return key;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('SETTINGS_ENCRYPTION_KEY is not set: hospital payment/SMS keys cannot be stored or read');
  }
  // Development and tests only: a key derived from the access-token secret.
  return crypto.createHash('sha256').update(`chikitsaalye-settings:${env.JWT_ACCESS_SECRET}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', settingsKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [PREFIX, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const [v, iv, tag, body] = stored.split(':');
  if (v !== PREFIX || !iv || !tag || body === undefined) throw new Error('Unrecognised stored secret format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', settingsKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------------------
// Resolved settings
// ---------------------------------------------------------------------------

export type PaymentProviderName = 'none' | 'mock' | 'razorpay';

export interface HospitalSettings {
  id: string;
  code: string;
  name: string;
  shortName: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  logoUrl: string | null;
  isHome: boolean;
  uhidPrefix: string;
  abdm: { hipId: string | null; hipName: string; hiuId: string | null; hfrId: string | null; lockerId: string | null };
  payment: { provider: PaymentProviderName; keyId: string | null; keySecret: string | null; webhookSecret: string | null };
  sms: { provider: 'console' | 'msg91'; senderId: string | null; authKey: string | null; otpTemplateId: string | null };
}

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: HospitalSettings }>();

/** Call after editing a hospital so the next read sees the change. */
export function invalidateHospitalSettings(hospitalId?: string) {
  if (hospitalId) cache.delete(hospitalId);
  else cache.clear();
}

function orEnv<T>(isHome: boolean, dbValue: T | null | undefined, envValue: T | undefined): T | null {
  if (dbValue !== null && dbValue !== undefined && dbValue !== '') return dbValue;
  return isHome && envValue !== undefined && envValue !== '' ? envValue : null;
}

export async function getHospitalSettings(hospitalId: string): Promise<HospitalSettings> {
  const hit = cache.get(hospitalId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const h = await runAsSystem(() => prisma.hospitalOrganization.findUnique({ where: { id: hospitalId } }));
  if (!h) throw new Error(`Unknown hospital ${hospitalId}`);
  const isHome = h.id === getDefaultHospitalId();
  const paymentProvider = (orEnv(isHome, h.paymentProvider, env.PAYMENT_PROVIDER) ?? 'none') as PaymentProviderName;
  const smsProvider = (orEnv(isHome, h.smsProvider, env.SMS_PROVIDER) ?? 'console') as 'console' | 'msg91';
  const value: HospitalSettings = {
    id: h.id,
    code: h.code,
    name: h.name,
    shortName: h.shortName,
    address: h.address,
    city: h.city,
    district: h.district,
    state: h.state,
    pincode: h.pincode,
    phone: h.phone,
    email: h.email,
    logoUrl: h.logoUrl,
    isHome,
    uhidPrefix: orEnv(isHome, h.uhidPrefix, env.UHID_PREFIX) ?? h.code.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8),
    abdm: {
      hipId: orEnv(isHome, h.abdmHipId, env.ABDM_HIP_ID),
      hipName: orEnv(isHome, h.abdmHipName, env.ABDM_HIP_NAME) ?? h.name,
      hiuId: orEnv(isHome, h.abdmHiuId, env.ABDM_HIU_ID),
      hfrId: h.abdmHfrId,
      lockerId: orEnv(isHome, h.abdmLockerId, env.ABDM_LOCKER_ID),
    },
    payment: {
      provider: paymentProvider,
      keyId: orEnv(isHome, h.razorpayKeyId, env.RAZORPAY_KEY_ID),
      keySecret: decryptSecret(h.razorpayKeySecretEnc) ?? (isHome ? env.RAZORPAY_KEY_SECRET ?? null : null),
      webhookSecret: decryptSecret(h.razorpayWebhookSecretEnc) ?? (isHome ? env.RAZORPAY_WEBHOOK_SECRET ?? null : null),
    },
    sms: {
      provider: smsProvider,
      senderId: h.smsSenderId,
      authKey: decryptSecret(h.smsAuthKeyEnc) ?? (isHome ? env.MSG91_AUTH_KEY ?? null : null),
      otpTemplateId: isHome ? env.MSG91_OTP_TEMPLATE_ID ?? null : null,
    },
  };
  cache.set(hospitalId, { at: Date.now(), value });
  return value;
}

/** Settings of the hospital the current request works in (the home hospital outside a request). */
export function currentHospitalSettings(): Promise<HospitalSettings> {
  return getHospitalSettings(currentHospitalId() ?? getDefaultHospitalId());
}

/** The hospital an ABDM gateway message is for, from the HIP/HIU id it names. Null when not ours. */
export async function hospitalIdForAbdmId(id: string | null | undefined): Promise<string | null> {
  const v = String(id ?? '').trim();
  if (!v) return null;
  const h = await runAsSystem(() =>
    prisma.hospitalOrganization.findFirst({ where: { OR: [{ abdmHipId: v }, { abdmHiuId: v }] }, select: { id: true } })
  );
  if (h) return h.id;
  // The home hospital may still be configured only through the environment.
  if (v === env.ABDM_HIP_ID || v === env.ABDM_HIU_ID) return getDefaultHospitalId();
  return null;
}

/**
 * First start after the multi-hospital upgrade: copy the environment's values into the home
 * hospital's empty fields, so they can be seen and edited in Admin > Hospitals. Never overwrites.
 */
export async function importEnvSettings(): Promise<void> {
  const id = getDefaultHospitalId();
  const h = await runAsSystem(() => prisma.hospitalOrganization.findUnique({ where: { id } }));
  if (!h) return;
  const data: Record<string, string> = {};
  const fill = (field: keyof typeof h, value: string | undefined) => {
    if ((h[field] === null || h[field] === '') && value) data[field as string] = value;
  };
  fill('uhidPrefix', env.UHID_PREFIX);
  fill('abdmHipId', env.ABDM_HIP_ID);
  fill('abdmHipName', env.ABDM_HIP_NAME);
  fill('abdmHiuId', env.ABDM_HIU_ID);
  fill('abdmLockerId', env.ABDM_LOCKER_ID);
  fill('paymentProvider', env.PAYMENT_PROVIDER === 'none' ? undefined : env.PAYMENT_PROVIDER);
  fill('razorpayKeyId', env.RAZORPAY_KEY_ID);
  fill('smsProvider', env.SMS_PROVIDER === 'console' ? undefined : env.SMS_PROVIDER);
  try {
    if (!h.razorpayKeySecretEnc && env.RAZORPAY_KEY_SECRET) data.razorpayKeySecretEnc = encryptSecret(env.RAZORPAY_KEY_SECRET);
    if (!h.razorpayWebhookSecretEnc && env.RAZORPAY_WEBHOOK_SECRET) data.razorpayWebhookSecretEnc = encryptSecret(env.RAZORPAY_WEBHOOK_SECRET);
    if (!h.smsAuthKeyEnc && env.MSG91_AUTH_KEY) data.smsAuthKeyEnc = encryptSecret(env.MSG91_AUTH_KEY);
  } catch (err) {
    // No encryption key in production: leave secrets in the environment (still used as fallback).
    console.warn('[settings] secrets not copied to the database:', err instanceof Error ? err.message : err);
  }
  if (!Object.keys(data).length) return;
  // A value another hospital already uses (unique ids) is left out rather than failing startup.
  for (const unique of ['uhidPrefix', 'abdmHipId', 'abdmHiuId'] as const) {
    if (!data[unique]) continue;
    const clash = await runAsSystem(() => prisma.hospitalOrganization.findFirst({ where: { [unique]: data[unique], NOT: { id } }, select: { id: true } }));
    if (clash) delete data[unique];
  }
  await runAsSystem(() => prisma.hospitalOrganization.update({ where: { id }, data }));
  invalidateHospitalSettings(id);
}

// ---------------------------------------------------------------------------
// ABDM ids, synchronously (gateway calls build headers in many places)
// ---------------------------------------------------------------------------

type AbdmIds = { hipId: string | null; hipName: string | null; hiuId: string | null; lockerId: string | null; name: string; code: string };
const abdmDirectory = new Map<string, AbdmIds>();

/** Loads every hospital's ABDM ids into memory. Run at startup, after edits, and periodically. */
export async function refreshAbdmDirectory(): Promise<void> {
  const rows = await runAsSystem(() =>
    prisma.hospitalOrganization.findMany({ select: { id: true, code: true, name: true, abdmHipId: true, abdmHipName: true, abdmHiuId: true, abdmLockerId: true } })
  );
  abdmDirectory.clear();
  for (const r of rows) abdmDirectory.set(r.id, { hipId: r.abdmHipId, hipName: r.abdmHipName, hiuId: r.abdmHiuId, lockerId: r.abdmLockerId, name: r.name, code: r.code });
}

/** ABDM ids of the hospital the current request (or outbox message, or callback) works in. */
export function abdmIds(): { hipId: string; hiuId: string; hipName: string; lockerId: string } {
  const id = currentHospitalId() ?? getDefaultHospitalId();
  const isHome = id === getDefaultHospitalId();
  const d = abdmDirectory.get(id);
  const hipId = d?.hipId || (isHome ? env.ABDM_HIP_ID ?? '' : '');
  const hiuId = d?.hiuId || (isHome ? env.ABDM_HIU_ID ?? '' : '') || hipId;
  return {
    hipId,
    hiuId,
    hipName: d?.hipName || (isHome ? env.ABDM_HIP_NAME ?? '' : '') || d?.name || '',
    lockerId: d?.lockerId || (isHome ? env.ABDM_LOCKER_ID ?? '' : '') || hiuId,
  };
}

/** Code and name of the current hospital, synchronously (document identifiers, FHIR Organization). */
export function currentHospitalBrief(): { id: string; code: string; name: string } {
  const id = currentHospitalId() ?? getDefaultHospitalId();
  const d = abdmDirectory.get(id);
  if (d) return { id, code: d.code, name: d.name };
  return id === getDefaultHospitalId() ? { id, code: env.HOSPITAL_CODE, name: env.HOSPITAL_NAME } : { id, code: id, name: id };
}
