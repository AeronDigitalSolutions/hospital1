/**
 * A stand-in for the ABDM sandbox (gateway + ABHA APIs), for tests and local development only.
 * It follows the v3 request/response shapes the adapter uses, signs its callbacks with an RS256
 * key published on a JWKS endpoint, and decrypts the RSA-OAEP fields like ABDM does.
 * Test identities only; OTP is always 123456.
 */
import http from 'node:http';
import { constants, createSign, generateKeyPairSync, privateDecrypt, randomUUID } from 'node:crypto';

export interface MockAccount {
  abhaNumber: string;
  abhaAddress: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  gender: 'M' | 'F' | 'O';
  dob: string; // YYYY-MM-DD
  mobile: string;
}

export const MOCK_ACCOUNTS: MockAccount[] = [
  { abhaNumber: '91-1111-2222-3333', abhaAddress: 'test.ramesh@sbx', firstName: 'Ramesh', middleName: 'Kumar', lastName: 'Verma', gender: 'M', dob: '1980-05-14', mobile: '9000000001' },
  { abhaNumber: '91-4444-5555-6666', abhaAddress: 'test.sunita@sbx', firstName: 'Sunita', lastName: 'Devi', gender: 'F', dob: '1975-01-20', mobile: '9000000002' },
  { abhaNumber: '91-7777-8888-9999', abhaAddress: 'test.arjun@sbx', firstName: 'Arjun', lastName: 'Yadav', gender: 'M', dob: '1992-11-02', mobile: '9000000003' },
];
export const MOCK_OTP = '123456';
export const MOCK_CLIENT = { id: 'test-client', secret: 'test-secret-do-not-use' };

interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

export interface AbdmMock {
  url: string;
  received: Received[];
  linkedCareContexts: { abhaAddress: string; patientReference: string; referenceNumber: string; display: string; hiType: string }[];
  /** Consent manager state (HIU flows). */
  consentRequests: Map<string, { id: string; body: any; status: string; artefacts: string[] }>;
  artefacts: Map<string, { id: string; consentRequestId: string; detail: any; status: string }>;
  /** Transactions the gateway relayed from HIU to HIP. */
  transfers: { transactionId: string; consentId: string }[];
  /** Calls the bridge as the gateway would (signed). Returns the HTTP status. */
  gatewayCall(path: string, body: unknown, opts?: { requestId?: string; hipId?: string }): Promise<number>;
  /** The patient approves a consent request in their PHR app. */
  grant(consentRequestId: string, careContexts?: { patientReference: string; careContextReference: string }[]): Promise<string>;
  deny(consentRequestId: string): Promise<void>;
  revoke(artefactId: string): Promise<void>;
  shareAcks: any[];
  /** Fail the next `count` requests whose path ends with `suffix`. */
  failNext(suffix: string, status: number, count?: number, body?: unknown): void;
  /** Stop sending callbacks (to test timeouts) until set back to false. */
  holdCallbacks: boolean;
  /** Deliver the callback before answering the request (a very fast gateway). */
  callbackFirst: boolean;
  /** Next link-carecontext callback reports this error instead of success. */
  callbackError: { code: string; message: string } | null;
  setBridge(url: string): void;
  signJwt(claims?: Record<string, unknown>, opts?: { kid?: string; expSeconds?: number }): string;
  sendShare(account: MockAccount, opts?: { requestId?: string; counter?: string; hipId?: string; token?: string }): Promise<number>;
  waitFor(pred: () => boolean, ms?: number): Promise<void>;
  close(): Promise<void>;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export async function startAbdmMock(opts: { port?: number; bridgeUrl?: string; hipId?: string } = {}): Promise<AbdmMock> {
  const gwKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const abhaKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'mock-gw-1';
  const sessions = new Set<string>();
  const txns = new Map<string, { account: MockAccount; tries: number }>();
  const xTokens = new Map<string, MockAccount>();
  const linkTokens = new Map<string, string>(); // token -> abhaAddress
  const faults: { suffix: string; status: number; count: number; body?: unknown }[] = [];
  let bridge = opts.bridgeUrl ?? '';
  const pending = new Set<Promise<unknown>>();

  const decrypt = (b64: string) =>
    privateDecrypt({ key: abhaKeys.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(b64, 'base64')).toString('utf8');

  const mock: AbdmMock = {
    url: '',
    received: [],
    linkedCareContexts: [],
    consentRequests: new Map(),
    artefacts: new Map(),
    transfers: [],
    shareAcks: [],
    holdCallbacks: false,
    callbackFirst: false,
    callbackError: null,
    failNext(suffix, status, count = 1, body) {
      faults.push({ suffix, status, count, body });
    },
    setBridge(url) {
      bridge = url.replace(/\/$/, '');
    },
    signJwt(claims = {}, o = {}) {
      const now = Math.floor(Date.now() / 1000);
      const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: o.kid ?? kid }));
      const body = b64url(JSON.stringify({ iss: 'mock-abdm-gateway', iat: now, exp: now + (o.expSeconds ?? 300), clientId: 'gateway', ...claims }));
      const sig = createSign('RSA-SHA256').update(`${header}.${body}`).sign(gwKeys.privateKey);
      return `${header}.${body}.${b64url(sig)}`;
    },
    async sendShare(a, o = {}) {
      const [y, m, d] = a.dob.split('-').map(Number);
      const res = await fetch(`${bridge}/api/v3/hip/patient/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.token ?? mock.signJwt()}`, 'REQUEST-ID': o.requestId ?? randomUUID(), TIMESTAMP: new Date().toISOString() },
        body: JSON.stringify({
          intent: 'PROFILE_SHARE',
          metaData: { hipId: o.hipId ?? opts.hipId ?? 'UPUMS-TEST-HIP', context: o.counter ?? 'OPD-1', hprId: '', latitude: '', longitude: '' },
          profile: {
            patient: {
              abhaNumber: a.abhaNumber.replace(/-/g, ''),
              abhaAddress: a.abhaAddress,
              name: [a.firstName, a.middleName, a.lastName].filter(Boolean).join(' '),
              gender: a.gender,
              yearOfBirth: y,
              monthOfBirth: m,
              dayOfBirth: d,
              phoneNumber: a.mobile,
              address: { line: 'Test Lane 1', district: 'Etawah', state: 'Uttar Pradesh', pincode: '206130' },
            },
          },
        }),
      });
      return res.status;
    },
    async gatewayCall(path, body, o = {}) {
      const res = await fetch(`${bridge}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mock.signJwt()}`,
          'REQUEST-ID': o.requestId ?? randomUUID(),
          TIMESTAMP: new Date().toISOString(),
          'X-HIP-ID': o.hipId ?? opts.hipId ?? 'UPUMS-TEST-HIP',
        },
        body: JSON.stringify(body),
      });
      return res.status;
    },
    async grant(consentRequestId, careContexts) {
      const cr = mock.consentRequests.get(consentRequestId);
      if (!cr) throw new Error('unknown consent request');
      const c = cr.body.consent;
      const abha = c.patient.id;
      const ccs =
        careContexts ??
        mock.linkedCareContexts.filter((x) => x.abhaAddress === abha && (!c.hiTypes || c.hiTypes.includes(x.hiType))).map((x) => ({ patientReference: x.patientReference, careContextReference: x.referenceNumber }));
      const id = randomUUID();
      const hip = opts.hipId ?? 'UPUMS-TEST-HIP';
      const detail = {
        schemaVersion: 'v3',
        consentId: id,
        createdAt: new Date().toISOString(),
        patient: { id: abha },
        careContexts: ccs,
        purpose: c.purpose,
        hip: { id: hip, name: 'Test HIP' },
        hiu: c.hiu,
        consentManager: { id: 'sbx' },
        requester: c.requester,
        hiTypes: c.hiTypes,
        permission: c.permission,
      };
      mock.artefacts.set(id, { id, consentRequestId, detail, status: 'GRANTED' });
      cr.status = 'GRANTED';
      cr.artefacts.push(id);
      // The HIP is told what it may share; the HIU is told consent was granted.
      await mock.gatewayCall('/api/v3/consent/request/hip/notify', { notification: { status: 'GRANTED', consentId: id, consentDetail: detail, signature: 'mock-signature' } });
      await mock.gatewayCall('/api/v3/hiu/consent/request/notify', { notification: { consentRequestId, status: 'GRANTED', consentArtefacts: [{ id }] } });
      return id;
    },
    async deny(consentRequestId) {
      const cr = mock.consentRequests.get(consentRequestId);
      if (cr) cr.status = 'DENIED';
      await mock.gatewayCall('/api/v3/hiu/consent/request/notify', { notification: { consentRequestId, status: 'DENIED', consentArtefacts: [] } });
    },
    async revoke(artefactId) {
      const a = mock.artefacts.get(artefactId);
      if (!a) throw new Error('unknown artefact');
      a.status = 'REVOKED';
      await mock.gatewayCall('/api/v3/consent/request/hip/notify', { notification: { status: 'REVOKED', consentId: artefactId } });
      await mock.gatewayCall('/api/v3/hiu/consent/request/notify', { notification: { consentRequestId: a.consentRequestId, status: 'REVOKED', consentArtefacts: [{ id: artefactId }] } });
    },
    async waitFor(pred, ms = 5000) {
      const end = Date.now() + ms;
      while (!pred()) {
        if (Date.now() > end) throw new Error('waitFor timed out');
        await new Promise((r) => setTimeout(r, 25));
      }
    },
    async close() {
      await Promise.allSettled([...pending]);
      await new Promise<void>((r) => server.close(() => r()));
    },
  };

  function callback(path: string, body: unknown): Promise<unknown> | undefined {
    if (mock.holdCallbacks || !bridge) return;
    const p = new Promise((r) => setTimeout(r, mock.callbackFirst ? 0 : 30))
      .then(() =>
        fetch(`${bridge}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mock.signJwt()}`, 'REQUEST-ID': randomUUID(), TIMESTAMP: new Date().toISOString() },
          body: JSON.stringify(body),
        })
      )
      .catch(() => undefined);
    pending.add(p);
    p.finally(() => pending.delete(p));
    return p;
  }
  /** 202 to the request, and the callback (in the configured order). */
  const acceptThen = async (send: (s: number) => void, path: string, body: unknown) => {
    if (mock.callbackFirst) {
      await callback(path, body);
      send(202);
    } else {
      send(202);
      callback(path, body);
    }
  };

  const profileOf = (a: MockAccount) => {
    const [y, m, d] = a.dob.split('-').map(Number);
    return {
      ABHANumber: a.abhaNumber,
      preferredAbhaAddress: a.abhaAddress,
      phrAddress: [a.abhaAddress],
      firstName: a.firstName,
      middleName: a.middleName ?? '',
      lastName: a.lastName,
      name: [a.firstName, a.middleName, a.lastName].filter(Boolean).join(' '),
      gender: a.gender,
      yearOfBirth: String(y),
      monthOfBirth: String(m).padStart(2, '0'),
      dayOfBirth: String(d).padStart(2, '0'),
      mobile: a.mobile,
      address: 'Test Lane 1',
      districtName: 'Etawah',
      stateName: 'Uttar Pradesh',
      pinCode: '206130',
      status: 'ACTIVE',
    };
  };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://mock');
      const path = url.pathname;
      let body: any = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      mock.received.push({ path, headers: req.headers, body });
      const send = (status: number, payload?: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(payload === undefined ? '' : JSON.stringify(payload));
      };
      const f = faults.find((x) => path.endsWith(x.suffix) && x.count > 0);
      if (f) {
        f.count--;
        return send(f.status, f.body ?? { code: 'MOCK-FAULT', message: 'Injected fault' });
      }
      const authed = () => {
        const t = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
        if (!t || !sessions.has(t)) {
          send(401, { code: 'ABDM-1017', message: 'Invalid or expired session token' });
          return false;
        }
        return true;
      };

      // --- Gateway ---
      if (path === '/gateway/gateway/v3/sessions' && req.method === 'POST') {
        if (body?.clientId !== MOCK_CLIENT.id || body?.clientSecret !== MOCK_CLIENT.secret) return send(401, { code: 'ABDM-1001', message: 'Invalid client credentials' });
        const t = `gw-${randomUUID()}`;
        sessions.add(t);
        return send(200, { accessToken: t, expiresIn: 1200, refreshExpiresIn: 1800, tokenType: 'bearer' });
      }
      if (path === '/gateway/gateway/v3/certs' && req.method === 'GET') {
        return send(200, { keys: [{ ...gwKeys.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] });
      }
      if (path === '/gateway/v3/token/generate-token' && req.method === 'POST') {
        if (!authed()) return;
        const a = MOCK_ACCOUNTS.find((x) => x.abhaAddress === body?.abhaAddress);
        const requestId = String(req.headers['request-id'] ?? '');
        if (!a) return acceptThen(send, '/api/v3/hip/token/on-generate-token', { abhaAddress: body?.abhaAddress, error: { code: 'ABDM-1100', message: 'ABHA address not found' }, response: { requestId } });
        const token = `lt-${randomUUID()}`;
        linkTokens.set(token, a.abhaAddress);
        return acceptThen(send, '/api/v3/hip/token/on-generate-token', { abhaAddress: a.abhaAddress, linkToken: token, response: { requestId } });
      }
      if (path === '/gateway/hip/v3/link/carecontext' && req.method === 'POST') {
        if (!authed()) return;
        const requestId = String(req.headers['request-id'] ?? '');
        const lt = String(req.headers['x-link-token'] ?? '');
        if (linkTokens.get(lt) !== body?.abhaAddress) {
          return acceptThen(send, '/api/v3/link/on_carecontext', { abhaAddress: body?.abhaAddress, error: { code: 'ABDM-1092', message: 'Invalid link token' }, response: { requestId } });
        }
        if (mock.callbackError) {
          const e = mock.callbackError;
          mock.callbackError = null;
          return acceptThen(send, '/api/v3/link/on_carecontext', { abhaAddress: body.abhaAddress, error: e, response: { requestId } });
        }
        for (const p of body.patient ?? []) {
          for (const cc of p.careContexts ?? [])
            mock.linkedCareContexts.push({ abhaAddress: body.abhaAddress, patientReference: p.referenceNumber, referenceNumber: cc.referenceNumber, display: cc.display, hiType: p.hiType });
        }
        return acceptThen(send, '/api/v3/link/on_carecontext', { abhaAddress: body.abhaAddress, status: 'Successfully Linked care context', response: { requestId } });
      }
      if (path === '/gateway/patient-share/v3/on-share' && req.method === 'POST') {
        if (!authed()) return;
        mock.shareAcks.push(body);
        return send(202);
      }

      // --- Consent manager (HIU side) ---
      const rid = () => String(req.headers['request-id'] ?? '');
      if (path === '/gateway/consent/v3/request/init' && req.method === 'POST') {
        if (!authed()) return;
        if (!req.headers['x-hiu-id']) return send(400, { code: 'ABDM-1030', message: 'X-HIU-ID header is required' });
        const id = randomUUID();
        mock.consentRequests.set(id, { id, body, status: 'REQUESTED', artefacts: [] });
        return acceptThen(send, '/api/v3/hiu/consent/request/on-init', { consentRequest: { id }, response: { requestId: rid() } });
      }
      if (path === '/gateway/consent/v3/request/status' && req.method === 'POST') {
        if (!authed()) return;
        const cr = mock.consentRequests.get(body?.consentRequestId);
        if (!cr) return acceptThen(send, '/api/v3/hiu/consent/request/on-status', { error: { code: 'ABDM-1031', message: 'Unknown consent request' }, response: { requestId: rid() } });
        return acceptThen(send, '/api/v3/hiu/consent/request/on-status', { consentRequest: { id: cr.id, status: cr.status, consentArtefacts: cr.artefacts.map((id) => ({ id })) }, response: { requestId: rid() } });
      }
      if (path === '/gateway/consent/v3/fetch' && req.method === 'POST') {
        if (!authed()) return;
        const a = mock.artefacts.get(body?.consentId);
        if (!a) return acceptThen(send, '/api/v3/hiu/consent/on-fetch', { error: { code: 'ABDM-1032', message: 'Unknown consent' }, response: { requestId: rid() } });
        return acceptThen(send, '/api/v3/hiu/consent/on-fetch', { consent: { status: a.status, consentDetail: a.detail, signature: 'mock-signature' }, response: { requestId: rid() } });
      }
      if (path === '/gateway/data-flow/v3/health-information/request' && req.method === 'POST') {
        if (!authed()) return;
        const a = mock.artefacts.get(body?.hiRequest?.consent?.id);
        if (!a || a.status !== 'GRANTED') return acceptThen(send, '/api/v3/hiu/health-information/on-request', { error: { code: 'ABDM-1033', message: 'Consent not granted' }, response: { requestId: rid() } });
        const transactionId = randomUUID();
        mock.transfers.push({ transactionId, consentId: a.id });
        send(202);
        // Ack to the HIU, then relay the request to the HIP (here: the same bridge).
        void callback('/api/v3/hiu/health-information/on-request', { hiRequest: { transactionId, sessionStatus: 'REQUESTED' }, response: { requestId: rid() } });
        void callback('/api/v3/hip/health-information/request', { transactionId, hiRequest: body.hiRequest });
        return;
      }
      if (path === '/gateway/hip/v3/link/context/notify' && req.method === 'POST') {
        if (!authed()) return;
        return acceptThen(send, '/api/v3/links/context/on-notify', { acknowledgement: { status: 'SUCCESS' }, response: { requestId: rid() } });
      }
      if (path === '/gateway/hip/v3/link/patient/links/sms/notify2' && req.method === 'POST') {
        if (!authed()) return;
        return acceptThen(send, '/api/v3/patients/sms/on-notify', { acknowledgement: { status: 'SUCCESS' }, response: { requestId: rid() } });
      }
      // Replies the gateway just accepts (on-discover, on-init, on-confirm, on-notify, notify ...).
      if (path.startsWith('/gateway/') && req.method === 'POST' && /\/on-|\/notify$/.test(path)) {
        if (!authed()) return;
        return send(202);
      }

      // --- ABHA ---
      if (path === '/abha/v3/profile/public/certificate' && req.method === 'GET') {
        if (!authed()) return;
        const der = abhaKeys.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
        return send(200, { publicKey: der.toString('base64'), encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding' });
      }
      if (path === '/abha/v3/profile/login/request/otp' && req.method === 'POST') {
        if (!authed()) return;
        let id = '';
        try {
          id = decrypt(body.loginId);
        } catch {
          return send(400, { code: 'ABDM-1204', message: 'Could not decrypt loginId' });
        }
        const a = MOCK_ACCOUNTS.find((x) => x.abhaNumber === id || x.abhaNumber.replace(/-/g, '') === id);
        if (!a) return send(400, { code: 'ABDM-1114', message: 'ABHA number not found' });
        const txnId = randomUUID();
        txns.set(txnId, { account: a, tries: 0 });
        return send(200, { txnId, message: `OTP sent to mobile number ending with ******${a.mobile.slice(-4)}` });
      }
      if (path === '/abha/v3/profile/login/verify' && req.method === 'POST') {
        if (!authed()) return;
        const t = txns.get(body?.authData?.otp?.txnId);
        if (!t) return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' });
        let otp = '';
        try {
          otp = decrypt(body.authData.otp.otpValue);
        } catch {
          return send(400, { code: 'ABDM-1204', message: 'Could not decrypt OTP' });
        }
        if (otp !== MOCK_OTP) {
          t.tries++;
          return send(401, { authResult: 'failed', message: 'Invalid OTP' });
        }
        txns.delete(body.authData.otp.txnId);
        const xt = `xt-${randomUUID()}`;
        xTokens.set(xt, t.account);
        return send(200, { authResult: 'success', token: xt, expiresIn: 1800, message: 'OTP verified' });
      }
      if (path === '/abha/v3/profile/account' && req.method === 'GET') {
        if (!authed()) return;
        const xt = /^Bearer (.+)$/.exec(String(req.headers['x-token'] ?? ''))?.[1] ?? '';
        const a = xTokens.get(xt);
        if (!a) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' });
        return send(200, profileOf(a));
      }
      send(404, { code: 'MOCK-404', message: `No mock for ${req.method} ${path}` });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  mock.url = `http://127.0.0.1:${addr.port}`;
  return mock;
}
