/**
 * Fidelius — the ECDH + AES-GCM scheme ABDM uses to encrypt health records
 * between HIP and HIU (Health Data Management Policy, "Encryption and
 * Decryption Implementation Guidelines for FHIR data in ABDM").
 *
 * Wire-compatible with the reference implementation (mgrmtech/fidelius-cli,
 * BouncyCastle "curve25519" = Curve25519 in short-Weierstrass form):
 *   - key agreement: ECDH on Wei25519, shared secret = X coordinate (32 bytes)
 *   - xor = senderNonce XOR requesterNonce (32 bytes each, base64)
 *   - salt = xor[0..20), iv = xor[20..32)
 *   - aesKey = HKDF-SHA256(ikm = sharedSecret, salt, info = empty, 32 bytes)
 *   - AES-256-GCM, 128-bit tag appended to the ciphertext, base64
 * Keys:
 *   - private key: base64 of the signed big-endian scalar (Java BigInteger)
 *   - public key: base64 of the uncompressed point (0x04||X||Y, 88 chars) or
 *     an X.509 SubjectPublicKeyInfo with explicit curve parameters, which is
 *     what the ABDM gateway relays in `keyMaterial.dhPublicKey.keyValue`.
 * Verified against the reference library's published test vectors
 * (test/fidelius.test.ts) and against Node's X25519 via the birational map.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const P = (1n << 255n) - 19n;
// Curve parameters exactly as BouncyCastle encodes them in the X.509 key.
const A = BigInt('0x2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa984914a144');
const B = BigInt('0x7b425ed097b425ed097b425ed097b425ed097b425ed097b4260b5e9c7710c864');
const GX = BigInt('0x2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaad245a');
const GY = BigInt('0x20ae19a1b8a086b4e01edd2c7748d14c923d4d7e6d7c61b229e9c5a27eced3d9');
export const N = BigInt('0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3ed');

type Point = { x: bigint; y: bigint } | null; // null = point at infinity

const mod = (a: bigint) => {
  const r = a % P;
  return r < 0n ? r + P : r;
};
function inv(a: bigint): bigint {
  // Fermat: a^(p-2)
  return powMod(mod(a), P - 2n);
}
function powMod(b: bigint, e: bigint): bigint {
  let r = 1n;
  let x = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * x) % P;
    x = (x * x) % P;
    e >>= 1n;
  }
  return r;
}

export function onCurve(pt: Point): boolean {
  if (!pt) return true;
  return mod(pt.y * pt.y - (pt.x * pt.x * pt.x + A * pt.x + B)) === 0n;
}

function add(p1: Point, p2: Point): Point {
  if (!p1) return p2;
  if (!p2) return p1;
  if (p1.x === p2.x) {
    if (mod(p1.y + p2.y) === 0n) return null;
    const l = mod((3n * p1.x * p1.x + A) * inv(2n * p1.y));
    const x = mod(l * l - 2n * p1.x);
    return { x, y: mod(l * (p1.x - x) - p1.y) };
  }
  const l = mod((p2.y - p1.y) * inv(p2.x - p1.x));
  const x = mod(l * l - p1.x - p2.x);
  return { x, y: mod(l * (p1.x - x) - p1.y) };
}

/** Constant-structure Montgomery ladder (BigInt arithmetic is not constant-time;
 *  acceptable here — keys are ephemeral per transfer). */
export function mul(k: bigint, pt: Point): Point {
  let r0: Point = null;
  let r1: Point = pt;
  for (let i = BigInt(k.toString(2).length) - 1n; i >= 0n; i--) {
    if ((k >> i) & 1n) {
      r0 = add(r0, r1);
      r1 = add(r1, r1);
    } else {
      r1 = add(r0, r1);
      r0 = add(r0, r0);
    }
  }
  return r0;
}

export const G: Point = { x: GX, y: GY };

// ---------- encodings ----------

function bigToBytes(v: bigint, len: number): Buffer {
  const hex = v.toString(16).padStart(len * 2, '0');
  if (hex.length > len * 2) throw new Error('integer too large');
  return Buffer.from(hex, 'hex');
}
function bytesToBig(b: Buffer): bigint {
  return b.length ? BigInt('0x' + b.toString('hex')) : 0n;
}

/** Java BigInteger.toByteArray(): minimal two's-complement big-endian. */
function javaBigIntBytes(v: bigint): Buffer {
  let hex = v.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let buf = Buffer.from(hex, 'hex');
  if (buf[0]! & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return buf;
}

function encodePoint(pt: Point): Buffer {
  if (!pt) throw new Error('cannot encode point at infinity');
  return Buffer.concat([Buffer.from([4]), bigToBytes(pt.x, 32), bigToBytes(pt.y, 32)]);
}

function decodePoint(raw: Buffer): Point {
  if (raw.length !== 65 || raw[0] !== 4) throw new FideliusError('Unsupported EC point encoding');
  const pt = { x: bytesToBig(raw.subarray(1, 33)), y: bytesToBig(raw.subarray(33)) };
  if (pt.x >= P || pt.y >= P || !onCurve(pt)) throw new FideliusError('Public key is not on curve25519');
  return pt;
}

/**
 * X.509 SubjectPublicKeyInfo prefix produced by BouncyCastle for this curve
 * (explicit ECParameters; the only variable part is the trailing 65-byte point).
 * Taken from the reference library's published key material.
 */
const X509_PREFIX = Buffer.from(
  'MIIBMTCB6gYHKoZIzj0CATCB3gIBATArBgcqhkjOPQEBAiB/////////////////////////////////////////7TBEBCAqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqYSRShRAQge0Je0Je0Je0Je0Je0Je0Je0Je0Je0Je0JgtenHcQyGQEQQQqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq0kWiCuGaG4oIa04B7dLHdI0UySPU1+bXxhsinpxaJ+ztPZAiAQAAAAAAAAAAAAAAAAAAAAFN753qL3nNZYEmMaXPXT7QIBCANCAAQIXg+a1Kk8uFecUeP+h1pmKaKbuQjvijvARAktLnTalE0jaPdUyKiCMtQOFYfhfeHPp/bwHMF1NmxnH7COX+vW',
  'base64',
).subarray(0, -65);

export class FideliusError extends Error {}

/** Accepts raw (88-char base64) or X.509 public keys. */
export function parsePublicKey(b64: string): Point {
  const raw = Buffer.from(b64.trim(), 'base64');
  if (raw.length === 65) return decodePoint(raw);
  // X.509: SEQUENCE { AlgorithmIdentifier, BIT STRING (00 || point) }. The
  // point is the trailing 65 bytes; the curve parameters must be Wei25519.
  if (raw.length > 65 && raw[0] === 0x30) {
    const point = raw.subarray(raw.length - 65);
    const prefix = raw.subarray(0, raw.length - 65);
    if (!prefix.equals(X509_PREFIX)) {
      // Tolerate alternative DER layouts as long as the field prime and
      // generator appear verbatim (i.e. the same curve).
      const hasPrime = raw.includes(bigToBytes(P, 32));
      const hasG = raw.includes(Buffer.concat([bigToBytes(GX, 32), bigToBytes(GY, 32)]));
      if (!hasPrime || !hasG) throw new FideliusError('Public key is not on curve25519');
    }
    return decodePoint(point);
  }
  throw new FideliusError('Unrecognised public key encoding');
}

export interface KeyMaterial {
  privateKey: string; // base64 Java BigInteger
  publicKey: string; // base64 uncompressed point
  x509PublicKey: string; // base64 SubjectPublicKeyInfo
  nonce: string; // base64, 32 bytes
}

export function publicFromPrivate(privateKeyB64: string): Point {
  return mul(parsePrivateKey(privateKeyB64), G);
}

function parsePrivateKey(b64: string): bigint {
  const raw = Buffer.from(b64.trim(), 'base64');
  if (!raw.length || raw[0]! & 0x80) throw new FideliusError('Invalid private key');
  const d = bytesToBig(raw);
  if (d <= 0n || d >= N) throw new FideliusError('Invalid private key');
  return d;
}

export function generateKeyMaterial(): KeyMaterial {
  let d = 0n;
  while (d === 0n || d >= N) d = bytesToBig(randomBytes(32)) & ((1n << 253n) - 1n);
  const Q = mul(d, G);
  const raw = encodePoint(Q);
  return {
    privateKey: javaBigIntBytes(d).toString('base64'),
    publicKey: raw.toString('base64'),
    x509PublicKey: Buffer.concat([X509_PREFIX, raw]).toString('base64'),
    nonce: randomBytes(32).toString('base64'),
  };
}

export function sharedSecret(privateKeyB64: string, publicKeyB64: string): Buffer {
  const d = parsePrivateKey(privateKeyB64);
  const S = mul(d, parsePublicKey(publicKeyB64));
  if (!S) throw new FideliusError('Degenerate shared secret');
  return bigToBytes(S.x, 32);
}

function keyAndIv(senderNonce: string, requesterNonce: string, secret: Buffer) {
  const a = Buffer.from(senderNonce, 'base64');
  const b = Buffer.from(requesterNonce, 'base64');
  if (a.length !== 32 || b.length !== 32) throw new FideliusError('Nonces must be 32 bytes');
  const xor = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) xor[i] = a[i]! ^ b[i]!;
  const salt = xor.subarray(0, 20);
  const iv = xor.subarray(20);
  const key = Buffer.from(hkdfSync('sha256', secret, salt, Buffer.alloc(0), 32));
  return { key, iv };
}

export function encrypt(args: {
  plaintext: string;
  senderNonce: string;
  requesterNonce: string;
  senderPrivateKey: string;
  requesterPublicKey: string;
}): string {
  const { key, iv } = keyAndIv(
    args.senderNonce,
    args.requesterNonce,
    sharedSecret(args.senderPrivateKey, args.requesterPublicKey),
  );
  const c = createCipheriv('aes-256-gcm', key, iv);
  const out = Buffer.concat([c.update(args.plaintext, 'utf8'), c.final(), c.getAuthTag()]);
  return out.toString('base64');
}

export function decrypt(args: {
  encryptedData: string;
  requesterNonce: string;
  senderNonce: string;
  requesterPrivateKey: string;
  senderPublicKey: string;
}): string {
  const { key, iv } = keyAndIv(
    args.senderNonce,
    args.requesterNonce,
    sharedSecret(args.requesterPrivateKey, args.senderPublicKey),
  );
  const raw = Buffer.from(args.encryptedData, 'base64');
  if (raw.length < 16) throw new FideliusError('Ciphertext too short');
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(raw.subarray(raw.length - 16));
  try {
    return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8');
  } catch {
    throw new FideliusError('Decryption failed (wrong key, nonce or tampered data)');
  }
}

/** Curve constants exported for self-tests. */
export const CURVE = { P, A, B, GX, GY, N };
