import { describe, it, expect } from 'vitest';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import * as F from '../src/modules/integrations/abdm/fidelius.js';

// Published key material and ciphertext from the reference implementation
// (mgrmtech/fidelius-cli README) — proves byte-for-byte compatibility.
const requester = {
  privateKey: 'DMxHPri8d7IT23KgLk281zZenMfVHSdeamq0RhwlIBk=',
  publicKey: 'BAheD5rUqTy4V5xR4/6HWmYpopu5CO+KO8BECS0udNqUTSNo91TIqIIy1A4Vh+F94c+n9vAcwXU2bGcfsI5f69Y=',
  nonce: '6uj1RdDUbcpI3lVMZvijkMC8Te20O4Bcyz0SyivX8Eg=',
};
const sender = {
  privateKey: 'AYhVZpbVeX4KS5Qm/W0+9Ye2q3rnVVGmqRICmseWni4=',
  publicKey: 'BABVt+mpRLMXiQpIfEq6bj8hlXsdtXIxLsspmMgLNI1SR5mHgDVbjHO2A+U4QlMddGzqyEidzm1AkhtSxSO2Ahg=',
  x509PublicKey:
    'MIIBMTCB6gYHKoZIzj0CATCB3gIBATArBgcqhkjOPQEBAiB/////////////////////////////////////////7TBEBCAqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqYSRShRAQge0Je0Je0Je0Je0Je0Je0Je0Je0Je0Je0JgtenHcQyGQEQQQqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq0kWiCuGaG4oIa04B7dLHdI0UySPU1+bXxhsinpxaJ+ztPZAiAQAAAAAAAAAAAAAAAAAAAAFN753qL3nNZYEmMaXPXT7QIBCANCAAQAVbfpqUSzF4kKSHxKum4/IZV7HbVyMS7LKZjICzSNUkeZh4A1W4xztgPlOEJTHXRs6shInc5tQJIbUsUjtgIY',
  nonce: 'lmXgblZwotx+DfBgKJF0lZXtAXgBEYr5khh79Zytr2Y=',
};
const plaintext = "Wormtail should never have been Potter cottage's secret keeper.";
const refCipher =
  'pzMvVZNNVtJzqPkkxcCbBUWgDEBy/mBXIeT2dJWI16ZAQnnXUb9lI+S4k8XK6mgZSKKSRIHkcNvJpllnBg548wUgavBa0vCRRwdL6kY6Yw==';

const enc = (pt: any) =>
  Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pt.x.toString(16).padStart(64, '0'), 'hex'),
    Buffer.from(pt.y.toString(16).padStart(64, '0'), 'hex'),
  ]).toString('base64');

describe('Fidelius (ABDM health-data encryption)', () => {
  it('curve constants are self-consistent', () => {
    expect(F.onCurve(F.G)).toBe(true);
    expect(F.mul(F.N, F.G)).toBeNull();
  });

  it('derives the reference public keys from the reference private keys', () => {
    expect(enc(F.publicFromPrivate(requester.privateKey))).toBe(requester.publicKey);
    expect(enc(F.publicFromPrivate(sender.privateKey))).toBe(sender.publicKey);
  });

  it('reproduces the reference ciphertext exactly', () => {
    const out = F.encrypt({
      plaintext,
      senderNonce: sender.nonce,
      requesterNonce: requester.nonce,
      senderPrivateKey: sender.privateKey,
      requesterPublicKey: requester.publicKey,
    });
    expect(out).toBe(refCipher);
  });

  it('decrypts the reference ciphertext with an X.509 sender key', () => {
    const out = F.decrypt({
      encryptedData: refCipher,
      requesterNonce: requester.nonce,
      senderNonce: sender.nonce,
      requesterPrivateKey: requester.privateKey,
      senderPublicKey: sender.x509PublicKey,
    });
    expect(out).toBe(plaintext);
  });

  it('round-trips generated key material (raw and X.509) and rejects tampering', () => {
    const hiu = F.generateKeyMaterial();
    const hip = F.generateKeyMaterial();
    expect(hiu.x509PublicKey.length).toBe(412);
    expect(hiu.publicKey.length).toBe(88);
    const body = JSON.stringify({ resourceType: 'Bundle', note: 'रोगी — ✓' });
    const ct = F.encrypt({
      plaintext: body,
      senderNonce: hip.nonce,
      requesterNonce: hiu.nonce,
      senderPrivateKey: hip.privateKey,
      requesterPublicKey: hiu.x509PublicKey,
    });
    const args = {
      encryptedData: ct,
      requesterNonce: hiu.nonce,
      senderNonce: hip.nonce,
      requesterPrivateKey: hiu.privateKey,
      senderPublicKey: hip.publicKey,
    };
    expect(F.decrypt(args)).toBe(body);
    const bad = Buffer.from(ct, 'base64');
    bad[3] ^= 1;
    expect(() => F.decrypt({ ...args, encryptedData: bad.toString('base64') })).toThrow(F.FideliusError);
  });

  it('rejects a point that is not on the curve', () => {
    const raw = Buffer.from(requester.publicKey, 'base64');
    raw[64] ^= 1;
    expect(() => F.parsePublicKey(raw.toString('base64'))).toThrow(F.FideliusError);
  });

  it('agrees with X25519 via the Montgomery/Weierstrass map', () => {
    const k = (BigInt('0x' + randomBytes(32).toString('hex')) & ((1n << 254n) - 8n)) | (1n << 254n);
    const kle = Buffer.from(k.toString(16).padStart(64, '0'), 'hex').reverse();
    const priv = createPrivateKey({
      key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), kle]),
      format: 'der',
      type: 'pkcs8',
    });
    const spki = createPublicKey(priv).export({ format: 'der', type: 'spki' }) as Buffer;
    const u = BigInt('0x' + Buffer.from(spki.subarray(-32)).reverse().toString('hex'));
    const { P } = F.CURVE;
    let inv3 = 1n, b = 3n, e = P - 2n;
    while (e > 0n) { if (e & 1n) inv3 = (inv3 * b) % P; b = (b * b) % P; e >>= 1n; }
    expect((u + 486662n * inv3) % P).toBe(F.mul(k % F.N, F.G)!.x);
  });
});
