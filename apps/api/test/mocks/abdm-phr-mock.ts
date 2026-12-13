/**
 * PHR-app half of the mock ABDM sandbox (milestones P1-P4): ABHA address login and
 * registration, profile, provider search, user-initiated linking, consents seen from the
 * patient's side, Scan & Share, subscriptions, auto-approval and health lockers.
 * Test identities only; OTP is always 123456. Tokens and passwords are fake.
 */
import type http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AbdmMock, MockAccount } from './abdm-mock.js';

export interface PhrUser {
  abhaAddress: string;
  firstName: string;
  middleName: string;
  lastName: string;
  gender: string;
  dob: string;
  mobile: string;
  email: string;
  abhaNumber: string | null;
  kyc: boolean;
  password: string | null;
  address: string;
  stateName: string;
  stateCode: string;
  districtName: string;
  districtCode: string;
  pinCode: string;
  photo: string;
}
export interface PhrLink { hipId: string; hipName: string; patientReference: string; careContexts: { referenceNumber: string; display: string; hiType: string }[] }

/** Password of the seeded test addresses that have one. */
export const MOCK_PHR_PASSWORD = 'Saifai@Care9';
export const OTHER_HIP = { id: 'OTHER-HIP-1', name: 'Sunrise Clinic (test)' };
export const OTHER_HIU = { id: 'OTHER-HIU-1', name: 'CareApp Wellness (test HIU)' };

interface Ctx {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  path: string;
  url: URL;
  body: any;
  send: (status: number, payload?: unknown) => void;
  authed: () => boolean;
  sendPng: () => void;
  decrypt: (b64: string) => string;
  callback: (path: string, body: unknown) => Promise<unknown> | undefined;
}

export function createPhrMock(mock: AbdmMock, accounts: MockAccount[], ourHipId: string) {
  const fromAccount = (a: MockAccount): PhrUser => ({
    abhaAddress: a.abhaAddress, firstName: a.firstName, middleName: a.middleName ?? '', lastName: a.lastName, gender: a.gender, dob: a.dob, mobile: a.mobile, email: '',
    abhaNumber: a.abhaNumber, kyc: true, password: MOCK_PHR_PASSWORD, address: 'Test Lane 1', stateName: 'Uttar Pradesh', stateCode: '9', districtName: 'Etawah', districtCode: '157', pinCode: '206130', photo: '',
  });
  const users: PhrUser[] = accounts.map(fromAccount);
  // A second, self-declared address on Ramesh's mobile (so mobile login shows a chooser).
  users.push({ ...fromAccount(accounts[0]!), abhaAddress: 'ramesh.v80@sbx', abhaNumber: null, kyc: false, password: null });

  const otpTxns = new Map<string, { kind: 'login' | 'enrol' | 'profile'; users: PhrUser[]; mobile?: string; scope: string[]; value?: string; for?: PhrUser }>();
  const tTokens = new Map<string, { txnId: string; users: PhrUser[] }>();
  const xTokens = new Map<string, PhrUser>();
  const rTokens = new Map<string, PhrUser>();
  const enrolOk = new Map<string, string>(); // txnId -> verified mobile
  const linkedTxns = new Map<string, string>(); // verified link-abha txn -> abha number
  const links = new Map<string, PhrLink[]>(); // abhaAddress -> links at simulated HIPs
  links.set('test.ramesh@sbx', [{ hipId: OTHER_HIP.id, hipName: OTHER_HIP.name, patientReference: 'SC-1001', careContexts: [{ referenceNumber: 'SC-OPD-2025-07', display: 'OPD visit, 12 Jul 2025', hiType: 'OPConsultation' }] }]);
  const discoveries = new Map<string, { abhaAddress: string; hipId: string; groups: { referenceNumber: string; display: string; careContexts: { referenceNumber: string; display: string }[]; hiType: string; count: number }[] }>();
  const linkInits = new Map<string, { txn: string; abhaAddress: string; hipId: string; patient: any[] }>();
  const shares: { abhaAddress: string; hipId: string; context: string; tokenNumber: string; at: string }[] = [];
  let tokenCounter = 0;

  const subRequests = new Map<string, { id: string; subscription: any; status: string; subscriptionId: string | null; createdAt: string; sources: any[]; ours: boolean; active: boolean; requestType: string }>();
  const autoApprovals = new Map<string, { id: string; abhaAddress: string; hiuId: string; active: boolean; policy: any; createdAt: string }>();
  const lockers = new Map<string, { lockerId: string; abhaAddress: string; createdAt: string; autoApprovalId: string }>(); // key address|locker

  const seedExternalSubscription = (abhaAddress: string) => {
    const id = randomUUID();
    subRequests.set(id, {
      id,
      subscription: { purpose: { text: 'Care Management', code: 'CAREMGT' }, patient: { id: abhaAddress }, hiu: { id: OTHER_HIU.id, name: OTHER_HIU.name, type: 'HIU' }, categories: ['LINK', 'DATA'], period: { from: '2015-01-01T00:00:00.000Z', to: '2030-12-31T00:00:00.000Z' } },
      status: 'REQUESTED', subscriptionId: null, createdAt: new Date().toISOString(), sources: [], ours: false, active: true, requestType: 'HIU',
    });
  };
  seedExternalSubscription('test.ramesh@sbx');

  const phrDetails = (u: PhrUser) => {
    const [y, m, d] = u.dob.split('-');
    return {
      abhaAddress: u.abhaAddress, fullName: [u.firstName, u.middleName, u.lastName].filter(Boolean).join(' '), firstName: u.firstName, middleName: u.middleName, lastName: u.lastName,
      dayOfBirth: d, monthOfBirth: m, yearOfBirth: y, dateOfBirth: `${d}-${m}-${y}`, gender: u.gender, email: u.email, mobile: `******${u.mobile.slice(-4)}`, abhaNumber: u.abhaNumber ?? '',
      address: u.address, stateName: u.stateName, districtName: u.districtName, pinCode: u.pinCode, stateCode: u.stateCode, districtCode: u.districtCode,
      authMethods: [...(u.password ? ['PASSWORD'] : []), 'MOBILE_OTP', ...(u.abhaNumber ? ['AADHAAR_OTP'] : [])], kycStatus: u.kyc ? 'VERIFIED' : 'PENDING', profilePhoto: u.photo, status: 'ACTIVE',
    };
  };
  const userRow = (u: PhrUser) => ({ abhaAddress: u.abhaAddress, fullName: [u.firstName, u.lastName].filter(Boolean).join(' '), abhaNumber: u.abhaNumber ?? undefined, status: 'ACTIVE', kycStatus: u.kyc ? 'VERIFIED' : 'PENDING' });
  const newSession = (u: PhrUser) => {
    const token = `phr-${randomUUID()}`;
    const refreshToken = `phr-rt-${randomUUID()}`;
    xTokens.set(token, u);
    rTokens.set(refreshToken, u);
    return { token, expiresIn: 1800, refreshToken, refreshExpiresIn: 1296000 };
  };
  const bearerOf = (v: unknown) => /^Bearer (.+)$/.exec(String(v ?? ''))?.[1] ?? String(v ?? '');
  const linksFor = (abhaAddress: string): PhrLink[] => {
    const ours = mock.linkedCareContexts.filter((c) => c.abhaAddress === abhaAddress);
    const out: PhrLink[] = [...(links.get(abhaAddress) ?? [])];
    if (ours.length) out.push({ hipId: ourHipId, hipName: 'UPUMS Test HIP', patientReference: ours[0]!.patientReference, careContexts: ours.map((c) => ({ referenceNumber: c.referenceNumber, display: c.display, hiType: c.hiType })) });
    return out;
  };
  const crView = (cr: { id: string; body: any; status: string }) => {
    const c = cr.body.consent;
    return { requestId: cr.id, status: cr.status, createdAt: c._createdAt ?? new Date().toISOString(), lastUpdated: new Date().toISOString(), purpose: c.purpose, patient: c.patient, hip: c.hip, hiu: { id: c.hiu?.id, name: c.hiu?.id === ourHipId ? 'UPUMS Test HIP' : c.hiu?.id }, careContexts: c.careContexts ?? [], requester: c.requester, hiType: c.hiTypes, permission: c.permission };
  };
  const artView = (a: { id: string; detail: any; status: string }) => ({ status: a.status, consentDetail: { ...a.detail, consentId: a.id, hiu: { ...a.detail.hiu, name: a.detail.hiu?.id } } });
  const subView = (s: ReturnType<typeof subRequests.get> & {}) => ({
    requestId: s.id, subscriptionId: s.subscriptionId, createdAt: s.createdAt, lastUpdated: s.createdAt, purpose: s.subscription.purpose, patient: s.subscription.patient,
    hiu: s.subscription.hiu, hips: s.subscription.hips ?? [], categories: s.subscription.categories, period: s.subscription.period, status: s.status, requestType: s.requestType,
  });

  /** Consent requests from an HIU the patient has an active auto-approval for are granted at once. */
  const autoApproveSoon = () =>
    setTimeout(() => {
      for (const cr of mock.consentRequests.values()) {
        if (cr.status !== 'REQUESTED') continue;
        const c = cr.body.consent;
        const rule = [...autoApprovals.values()].find((r) => r.active && r.abhaAddress === c.patient?.id && r.hiuId === c.hiu?.id);
        if (rule) void mock.grant(cr.id, c.careContexts);
      }
    }, 120);

  return {
    users,
    links,
    subRequests,
    autoApprovals,
    lockers,
    shares,
    /** A care context was linked or got new data at a HIP: tell every granted subscriber. */
    async event(abhaAddress: string, category: 'LINK' | 'DATA', careContexts: { patientReference: string; careContextReference: string }[], hiType = 'OPConsultation', hipId = ourHipId) {
      const subs = [...subRequests.values()].filter((s) => s.ours && s.status === 'GRANTED' && s.active && s.subscription.patient.id === abhaAddress && s.subscription.categories.includes(category));
      for (const s of subs) {
        await mock.gatewayCall('/api/v3/hiu/subscription/notify', {
          event: { id: randomUUID(), published: new Date().toISOString(), category, subscriptionId: s.subscriptionId, content: { patient: { id: abhaAddress }, hip: { id: hipId }, contexts: [{ careContexts, hiType }] } },
        });
      }
      return subs.length;
    },

    handle(ctx: Ctx): boolean {
      const { req, path, url, body, send, authed, decrypt, callback } = ctx;
      const m = req.method;
      const xUser = () => xTokens.get(bearerOf(req.headers['x-token']));
      const authUser = () => xTokens.get(bearerOf(req.headers['x-auth-token']));
      const rid = () => String(req.headers['request-id'] ?? '');
      const otpOk = () => {
        try {
          return decrypt(body?.authData?.otp?.otpValue) === '123456';
        } catch {
          return false;
        }
      };
      const dec = (v: unknown) => {
        try {
          return decrypt(String(v));
        } catch {
          return null;
        }
      };
      const needUser = () => {
        const u = authUser();
        if (!u) send(401, { code: 'ABDM-1006', message: 'Invalid X-AUTH-TOKEN' });
        return u;
      };

      // ----- P1: login -----
      if (path === '/abha/v3/phr/app/login/search' && m === 'POST') {
        if (!authed()) return true;
        const u = users.find((x) => x.abhaAddress === body?.abhaAddress);
        if (!u) return send(400, { code: 'ABDM-1114', message: 'ABHA address not found' }), true;
        return send(200, { healthIdNumber: u.abhaNumber, abhaAddress: u.abhaAddress, authMethods: phrDetails(u).authMethods, blockedAuthMethods: [], status: 'ACTIVE', message: null }), true;
      }
      if ((path === '/abha/v3/phr/app/login/request/otp' || path === '/abha/v3/phr/app/enrollment/request/otp' || path === '/abha/v3/phr/app/login/profile/request/otp') && m === 'POST') {
        if (!authed()) return true;
        const id = dec(body?.loginId);
        if (!id) return send(400, { code: 'ABDM-1204', message: 'Could not decrypt loginId' }), true;
        const txnId = randomUUID();
        if (path.includes('/enrollment/')) {
          otpTxns.set(txnId, { kind: 'enrol', users: users.filter((u) => u.mobile === id), mobile: id, scope: body.scope });
          return send(200, { txnId, message: `OTP is sent to Mobile number ending with ******${id.slice(-4)}` }), true;
        }
        if (path.includes('/profile/')) {
          const u = xUser();
          if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
          if (body.loginHint === 'abha-number' && !accounts.some((a) => a.abhaNumber === id)) return send(400, { code: 'ABDM-1114', message: 'ABHA number not found' }), true;
          otpTxns.set(txnId, { kind: 'profile', users: [u], scope: body.scope, value: id, for: u });
          return send(200, { txnId, message: 'OTP is sent' }), true;
        }
        const hint = body.loginHint;
        const found =
          hint === 'mobile-number' ? users.filter((u) => u.mobile === id)
          : hint === 'email' ? users.filter((u) => u.email && u.email === id)
          : hint === 'abha-address' ? users.filter((u) => u.abhaAddress === id)
          : hint === 'abha-number' ? users.filter((u) => u.abhaNumber === id)
          : hint === 'aadhaar' ? (id === '345634563456' ? users.filter((u) => u.abhaNumber === '91-1111-2222-3333') : [])
          : [];
        if (!found.length) return send(400, { code: 'ABDM-1114', message: 'No ABHA address found for these details' }), true;
        otpTxns.set(txnId, { kind: 'login', users: found, scope: body.scope });
        return send(200, { txnId, message: `OTP is sent to Mobile number ending with ******${found[0]!.mobile.slice(-4)}` }), true;
      }
      if (path === '/abha/v3/phr/app/login/verify' && m === 'POST') {
        if (!authed()) return true;
        if (body?.authData?.authMethods?.[0] === 'password') {
          const u = users.find((x) => x.abhaAddress === body.authData.password?.abhaAddress);
          if (!u || !u.password || dec(body.authData.password.password) !== u.password) return send(200, { message: 'Password did not match, please try again', authResult: 'failed', users: [] }), true;
          return send(200, { message: 'Password verified successfully', authResult: 'success', users: [userRow(u)], tokens: newSession(u) }), true;
        }
        const t = otpTxns.get(body?.authData?.otp?.txnId);
        if (!t || t.kind !== 'login') return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' }), true;
        if (!otpOk()) return send(200, { txnId: body.authData.otp.txnId, message: 'Entered OTP is incorrect. Kindly re-enter valid OTP.', authResult: 'failed', users: [] }), true;
        otpTxns.delete(body.authData.otp.txnId);
        const tt = `phr-t-${randomUUID()}`;
        tTokens.set(tt, { txnId: body.authData.otp.txnId, users: t.users });
        return send(200, { txnId: body.authData.otp.txnId, message: 'OTP verified successfully', authResult: 'success', users: t.users.map(userRow), tokens: { token: tt, expiresIn: 1800, refreshToken: null, refreshExpiresIn: null } }), true;
      }
      if (path === '/abha/v3/phr/app/login/verify/user' && m === 'POST') {
        if (!authed()) return true;
        const t = tTokens.get(bearerOf(req.headers['t-token']));
        if (!t || t.txnId !== body?.txnId) return send(401, { code: 'ABDM-1006', message: 'Invalid T-token' }), true;
        const u = t.users.find((x) => x.abhaAddress === body.abhaAddress);
        if (!u) return send(400, { code: 'ABDM-1114', message: 'This ABHA address is not on the verified identifier' }), true;
        tTokens.delete(bearerOf(req.headers['t-token']));
        return send(200, newSession(u)), true;
      }
      if (path === '/abha/v3/phr/app/login/profile/request/token' && m === 'GET') {
        if (!authed()) return true;
        const u = rTokens.get(bearerOf(req.headers['r-token']));
        if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid R-token' }), true;
        rTokens.delete(bearerOf(req.headers['r-token']));
        return send(200, { tokens: newSession(u) }), true;
      }
      if (path === '/abha/v3/phr/app/login/profile/request/logout' && m === 'GET') {
        if (!authed()) return true;
        xTokens.delete(bearerOf(req.headers['x-token']));
        return send(200, { message: 'You have been logged out' }), true;
      }

      // ----- P1: registration -----
      if (path === '/abha/v3/phr/app/enrollment/verify' && m === 'POST') {
        if (!authed()) return true;
        const t = otpTxns.get(body?.authData?.otp?.txnId);
        if (!t || t.kind !== 'enrol') return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' }), true;
        if (!otpOk()) return send(200, { message: 'Entered OTP is incorrect. Kindly re-enter valid OTP.', authResult: 'failed', users: [] }), true;
        otpTxns.delete(body.authData.otp.txnId);
        const txnId = randomUUID();
        enrolOk.set(txnId, t.mobile!);
        return send(200, { txnId, message: 'OTP Verified Successfully', authResult: 'success', users: t.users.map(userRow) }), true;
      }
      if (path === '/abha/v3/phr/app/enrollment/suggestion' && m === 'POST') {
        if (!authed()) return true;
        if (!enrolOk.has(body?.txnId)) return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' }), true;
        const f = String(body.firstName ?? '').toLowerCase().replace(/[^a-z]/g, '') || 'user';
        const l = String(body.lastName ?? '').toLowerCase().replace(/[^a-z]/g, '');
        const y = String(body.yearOfBirth ?? '');
        return send(200, { txnId: body.txnId, abhaAddressList: [`${f}.${l || 'abha'}${y}`, `${f}${y}`.padEnd(8, '0'), `${f}_${l || 'h'}${y.slice(2)}`].map((s) => s.slice(0, 18)) }), true;
      }
      if (path === '/abha/v3/phr/app/enrollment/isExists' && m === 'GET') {
        if (!authed()) return true;
        const a = String(url.searchParams.get('abhaAddress') ?? '');
        return send(200, users.some((u) => u.abhaAddress === a || u.abhaAddress === `${a}@sbx`)), true;
      }
      if (path === '/abha/v3/phr/app/enrollment/enrol' && m === 'POST') {
        if (!authed()) return true;
        const mobile = enrolOk.get(body?.txnId);
        const d = body?.phrDetails;
        if (!mobile || !d) return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' }), true;
        if (dec(d.mobile) !== mobile) return send(400, { code: 'ABDM-1006', message: 'Mobile does not match the verified mobile' }), true;
        const address = `${String(d.abhaAddress).replace(/@sbx$/, '')}@sbx`;
        if (users.some((u) => u.abhaAddress === address)) return send(400, { code: 'ABDM-1115', message: 'This ABHA address is already taken' }), true;
        const u: PhrUser = {
          abhaAddress: address, firstName: d.firstName, middleName: d.middleName ?? '', lastName: d.lastName ?? '', gender: d.gender, dob: `${d.yearOfBirth}-${d.monthOfBirth}-${d.dayOfBirth}`,
          mobile, email: d.email ? (dec(d.email) ?? '') : '', abhaNumber: null, kyc: false, password: dec(d.password), address: d.address, stateName: d.stateName, stateCode: d.stateCode,
          districtName: d.districtName, districtCode: d.districtCode, pinCode: d.pinCode, photo: '',
        };
        users.push(u);
        enrolOk.delete(body.txnId);
        return send(200, { txnId: body.txnId, message: 'ABHA Address Created Successfully', phrDetails: { ...phrDetails(u), abhaAddress: [u.abhaAddress] }, tokens: newSession(u) }), true;
      }

      // ----- P2: profile -----
      if (path === '/abha/v3/phr/app/login/profile' && m === 'GET') {
        if (!authed()) return true;
        const u = xUser();
        if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
        return send(200, phrDetails(u)), true;
      }
      if (path === '/abha/v3/phr/app/login/profile/updateProfile' && m === 'POST') {
        if (!authed()) return true;
        const u = xUser();
        if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
        if (u.kyc && (body.firstName !== u.firstName || body.lastName !== u.lastName || body.gender !== u.gender)) return send(400, { code: 'ABDM-1006', message: 'KYC verified details cannot be changed' }), true;
        Object.assign(u, {
          firstName: body.firstName, middleName: body.middleName ?? '', lastName: body.lastName ?? '', gender: body.gender, address: body.address, stateName: body.stateName, stateCode: body.stateCode,
          districtName: body.districtName, districtCode: body.districtCode, pinCode: body.pinCode, photo: body.profilePhoto ?? '',
          dob: body.yearOfBirth && body.monthOfBirth && body.dayOfBirth ? `${body.yearOfBirth}-${body.monthOfBirth}-${body.dayOfBirth}` : u.dob,
        });
        return send(200, phrDetails(u)), true;
      }
      if (path === '/abha/v3/phr/app/login/profile/verify' && m === 'POST') {
        if (!authed()) return true;
        const u = xUser();
        if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
        if (body?.authData?.authMethods?.[0] === 'password') {
          const pw = dec(body.authData.password?.password);
          if (!pw || body.authData.password?.abhaAddress !== u.abhaAddress) return send(400, { code: 'ABDM-1006', message: 'Invalid Password Request' }), true;
          u.password = pw;
          return send(200, { message: 'Password updated successfully', authResult: 'success', users: [userRow(u)] }), true;
        }
        const t = otpTxns.get(body?.authData?.otp?.txnId);
        if (!t || t.kind !== 'profile' || t.for !== u) return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' }), true;
        if (!otpOk()) return send(200, { message: 'Entered OTP is incorrect. Kindly re-enter valid OTP.', authResult: 'failed', users: [] }), true;
        otpTxns.delete(body.authData.otp.txnId);
        if (t.scope.includes('abha-login')) {
          const txnId = randomUUID();
          linkedTxns.set(txnId, t.value!);
          return send(200, { txnId, message: 'OTP verified successfully', authResult: 'success' }), true;
        }
        if (t.scope.includes('mobile-verify')) u.mobile = t.value!;
        if (t.scope.includes('email-verify')) u.email = t.value!;
        return send(200, { txnId: body.authData.otp.txnId, message: t.scope.includes('email-verify') ? 'Email linked successfully' : 'Mobile Number linked successfully', authResult: 'success', users: [userRow(u)] }), true;
      }
      if (path === '/abha/v3/phr/app/login/profile/link' && m === 'POST') {
        if (!authed()) return true;
        const u = xUser();
        if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
        const num = linkedTxns.get(body?.transactionId);
        if (!num || body.action !== 'LINK') return send(400, { code: 'ABDM-1201', message: 'Invalid transaction' }), true;
        linkedTxns.delete(body.transactionId);
        u.abhaNumber = num;
        u.kyc = true;
        return send(200, { message: 'ABHA number is securely linked to ABHA address', authResult: 'success' }), true;
      }
      if ((path === '/abha/v3/phr/app/login/profile/phrCard' || path === '/abha/v3/phr/app/login/profile/qrCode') && m === 'GET') {
        if (!authed()) return true;
        if (!xUser()) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
        ctx.sendPng();
        return true;
      }
      if (path === '/abha/v3/profile/account/request/emailVerificationLink' && m === 'POST') {
        if (!authed()) return true;
        const u = xUser();
        if (!u) return send(401, { code: 'ABDM-1006', message: 'Invalid X-token' }), true;
        u.email = dec(body?.loginId) ?? u.email;
        return send(200, { txnId: randomUUID(), message: 'Verification link has been sent to your email' }), true;
      }

      // ----- P2: providers and links -----
      if (path === '/gateway/gateway/v3/providers' && m === 'GET') {
        if (!authed()) return true;
        const q = String(url.searchParams.get('name') ?? '').toLowerCase();
        const all = [
          { identifier: { id: ourHipId, name: 'UPUMS Test HIP' }, facilityType: ['HIP', 'HIU', 'HEALTH_LOCKER'], isHIP: true, isGovtEntity: true },
          { identifier: { id: OTHER_HIP.id, name: OTHER_HIP.name }, facilityType: ['HIP'], isHIP: true, isGovtEntity: false },
          { identifier: { id: OTHER_HIU.id, name: OTHER_HIU.name }, facilityType: ['HIU'], isHIP: false, isGovtEntity: false },
        ];
        return send(200, all.filter((p) => p.identifier.name.toLowerCase().includes(q) || p.identifier.id.toLowerCase().includes(q))), true;
      }
      if (path === '/gateway/gateway/v3/govt-programs' && m === 'GET') {
        if (!authed()) return true;
        return send(200, [{ identifier: { id: 'PMJAY-TEST', name: 'AB - PMJAY (test)' }, facilityType: ['HIP'], isHIP: true }, { identifier: { id: 'COWIN-TEST', name: 'CoWIN (test)' }, facilityType: ['HIP'], isHIP: true }]), true;
      }
      if (path === '/gateway/gateway/v3/health-lockers' && m === 'GET') {
        if (!authed()) return true;
        return send(200, [{ identifier: { id: ourHipId, name: 'UPUMS Test HIP' }, facilityType: ['HEALTH_LOCKER'], isHip: true, isGovtEntity: true, endpoints: { healthLockerEndpoints: [] } }]), true;
      }
      if (path === '/gateway/hip/v3/link/patient/links' && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const out = linksFor(u.abhaAddress).flatMap((l) => {
          const byType = new Map<string, typeof l.careContexts>();
          for (const c of l.careContexts) byType.set(c.hiType, [...(byType.get(c.hiType) ?? []), c]);
          return [...byType.entries()].map(([hiType, ccs]) => ({ hip: { id: l.hipId, name: l.hipName, type: 'HIP' }, referenceNumber: l.patientReference, display: u.firstName, hiType, careContexts: ccs.map((c) => ({ referenceNumber: c.referenceNumber, display: c.display })) }));
        });
        return send(200, { patient: { id: u.abhaAddress, links: out } }), true;
      }

      // ----- P2: user-initiated linking (simulated HIPs) -----
      if (path === '/gateway/user-initiated-linking/v3/patient/care-context/discover' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        if (!req.headers['x-hiu-id']) return send(400, { code: 'ABDM-1030', message: 'X-HIU-ID header is required' }), true;
        const hipId = body?.hip?.id;
        const requestId = rid();
        send(202);
        if (hipId === 'OFFLINE-HIP') return true; // never answers
        const transactionId = randomUUID();
        const already = new Set(linksFor(u.abhaAddress).flatMap((l) => l.careContexts.map((c) => c.referenceNumber)));
        const offered = hipId === OTHER_HIP.id && u.abhaAddress.startsWith('test.')
          ? [
              { referenceNumber: 'SC-1001', display: u.firstName, careContexts: [{ referenceNumber: 'SC-OPD-2025-07', display: 'OPD visit, 12 Jul 2025' }, { referenceNumber: 'SC-OPD-2026-02', display: 'OPD visit, 3 Feb 2026' }], hiType: 'OPConsultation', count: 2 },
              { referenceNumber: 'SC-1001', display: u.firstName, careContexts: [{ referenceNumber: 'SC-LAB-CBC-01', display: 'Complete blood count' }], hiType: 'DiagnosticReport', count: 1 },
            ]
          : [];
        const groups = offered.map((g) => ({ ...g, careContexts: g.careContexts.filter((c) => !already.has(c.referenceNumber)) })).filter((g) => g.careContexts.length).map((g) => ({ ...g, count: g.careContexts.length }));
        if (!offered.length) {
          void callback('/api/v3/hiu/patient/care-context/on-discover', { transactionId, error: { code: 'ABDM-1010', message: 'No health records found' }, response: { requestId } });
          return true;
        }
        discoveries.set(transactionId, { abhaAddress: u.abhaAddress, hipId, groups });
        void callback('/api/v3/hiu/patient/care-context/on-discover', { transactionId, patient: groups, matchedBy: ['MOBILE'], response: { requestId } });
        return true;
      }
      if (path === '/gateway/user-initiated-linking/v3/link/care-context/init' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const d = discoveries.get(body?.transactionId);
        const requestId = rid();
        send(202);
        if (!d || d.abhaAddress !== u.abhaAddress) {
          void callback('/api/v3/hiu/patient/care-context/on-init', { transactionId: body?.transactionId, error: { code: 'ABDM-1201', message: 'Unknown transaction' }, response: { requestId } });
          return true;
        }
        const ref = randomUUID();
        linkInits.set(ref, { txn: body.transactionId, abhaAddress: u.abhaAddress, hipId: d.hipId, patient: body.patient ?? [] });
        void callback('/api/v3/hiu/patient/care-context/on-init', {
          transactionId: body.transactionId,
          link: { referenceNumber: ref, authenticationType: 'DIRECT', meta: { communicationMedium: 'MOBILE', communicationHint: `OTP sent to ******${u.mobile.slice(-4)}`, communicationExpiry: new Date(Date.now() + 600_000).toISOString() } },
          response: { requestId },
        });
        return true;
      }
      if (path === '/gateway/user-initiated-linking/v3/link/care-context/confirm' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const i = linkInits.get(body?.linkRefNumber);
        const requestId = rid();
        send(202);
        if (!i || i.abhaAddress !== u.abhaAddress || String(body.token) !== '123456') {
          void callback('/api/v3/hiu/patient/care-context/on-confirm', { error: { code: 'ABDM-1100', message: 'Invalid OTP' }, response: { requestId } });
          return true;
        }
        linkInits.delete(body.linkRefNumber);
        const list = links.get(u.abhaAddress) ?? [];
        let entry = list.find((l) => l.hipId === i.hipId);
        if (!entry) list.push((entry = { hipId: i.hipId, hipName: OTHER_HIP.name, patientReference: i.patient[0]?.referenceNumber ?? 'REF', careContexts: [] }));
        for (const g of i.patient) for (const c of g.careContexts ?? []) entry.careContexts.push({ referenceNumber: c.referenceNumber, display: c.display, hiType: g.hiType });
        links.set(u.abhaAddress, list);
        void callback('/api/v3/hiu/patient/care-context/on-confirm', { patient: i.patient, response: { requestId } });
        return true;
      }

      // ----- P2: Scan & Share (simulated facility answer) -----
      if (path === '/gateway/patient-share/v3/share' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const requestId = rid();
        const hipId = String(body?.metaData?.hipId ?? '');
        send(202);
        const tokenNumber = String(++tokenCounter);
        shares.push({ abhaAddress: u.abhaAddress, hipId, context: String(body?.metaData?.context ?? ''), tokenNumber, at: new Date().toISOString() });
        void callback('/api/v3/hiu/patient/on-share', { acknowledgement: { status: 'SUCCESS', abhaAddress: u.abhaAddress, profile: { context: body?.metaData?.context ?? '', tokenNumber, expiry: '1800' } }, response: { requestId } });
        return true;
      }
      if (path === '/gateway/patient-share/v3/profile/getTokenDetails' && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        return send(200, shares.filter((s) => s.abhaAddress === u.abhaAddress).reverse().map((s) => ({ hipId: s.hipId, hipName: s.hipId, tokenNumber: s.tokenNumber, createdAt: s.at, expiry: 1800 }))), true;
      }

      // ----- P2: consents (patient view of the consent manager) -----
      if (path === '/gateway/consent/v3/request/init' && m === 'POST') {
        autoApproveSoon();
        return false; // the main mock records it
      }
      let mm: RegExpExecArray | null;
      if (path === '/gateway/consent/v3/request' && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const st = url.searchParams.get('status');
        const list = [...mock.consentRequests.values()].filter((c) => c.body.consent.patient?.id === u.abhaAddress && (!st || c.status === st)).map(crView).reverse();
        return send(200, { size: list.length, limit: 50, offset: 0, requests: list }), true;
      }
      if ((mm = /^\/gateway\/consent\/v3\/request\/([^/]+)$/.exec(path)) && m === 'GET' && mm[1] !== 'init' && mm[1] !== 'status') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const cr = mock.consentRequests.get(mm[1]!);
        if (!cr || cr.body.consent.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1031', message: 'Consent request not found' }), true;
        return send(200, crView(cr)), true;
      }
      if ((mm = /^\/gateway\/consent\/v3\/request\/([^/]+)\/(approve|deny)$/.exec(path)) && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const cr = mock.consentRequests.get(mm[1]!);
        if (!cr || cr.body.consent.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1031', message: 'Consent request not found' }), true;
        if (cr.status !== 'REQUESTED') return send(400, { code: 'ABDM-1032', message: `Consent request is ${cr.status}` }), true;
        if (mm[2] === 'deny') {
          send(200, { message: 'Consent request denied' });
          void mock.deny(cr.id);
          return true;
        }
        const consents = body?.consents ?? [];
        const ccs = consents.flatMap((c: any) => c.careContexts ?? []);
        if (consents[0]?.hiTypes) cr.body.consent.hiTypes = consents[0].hiTypes;
        if (consents[0]?.permission) cr.body.consent.permission = { ...cr.body.consent.permission, ...consents[0].permission };
        send(200, { message: 'Consent request approved' });
        void mock.grant(cr.id, ccs);
        return true;
      }
      if (path === '/gateway/consent/v3/artefact' && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const st = url.searchParams.get('status');
        const list = [...mock.artefacts.values()].filter((a) => a.detail.patient?.id === u.abhaAddress && (!st || a.status === st)).map(artView).reverse();
        return send(200, { size: list.length, limit: 50, offset: 0, consentArtefacts: list }), true;
      }
      if ((mm = /^\/gateway\/consent\/v3\/artefact\/request\/([^/]+)$/.exec(path)) && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        return send(200, [...mock.artefacts.values()].filter((a) => a.consentRequestId === mm![1] && a.detail.patient?.id === u.abhaAddress).map(artView)), true;
      }
      if ((mm = /^\/gateway\/consent\/v3\/artefact\/([^/]+)$/.exec(path)) && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const a = mock.artefacts.get(mm[1]!);
        if (!a || a.detail.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1032', message: 'Consent not found' }), true;
        return send(200, artView(a)), true;
      }
      if (path === '/gateway/consent/v3/revoke' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const ids: string[] = body?.consents ?? [];
        if (ids.some((id) => mock.artefacts.get(id)?.detail.patient?.id !== u.abhaAddress)) return send(404, { code: 'ABDM-1032', message: 'Consent not found' }), true;
        send(200, { message: 'Consent revoked' });
        void (async () => {
          for (const id of ids) await mock.revoke(id);
        })();
        return true;
      }
      if (path === '/gateway/consent/v3/auto/approve' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const id = randomUUID();
        autoApprovals.set(id, { id, abhaAddress: u.abhaAddress, hiuId: body?.hiu?.id, active: true, policy: body, createdAt: new Date().toISOString() });
        return send(200, { autoApprovalId: id, message: 'Auto approval policy created' }), true;
      }
      if ((mm = /^\/gateway\/consent\/v3\/auto\/approve\/([^/]+)\/(enable|disable)$/.exec(path)) && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const a = autoApprovals.get(mm[1]!);
        if (!a || a.abhaAddress !== u.abhaAddress) return send(404, { code: 'ABDM-1040', message: 'Auto approval not found' }), true;
        a.active = mm[2] === 'enable';
        return send(200, { message: `Auto approval ${a.active ? 'enabled' : 'disabled'}` }), true;
      }

      // ----- P3: subscriptions -----
      if (path === '/gateway/subscription-requests/v3/init' && m === 'POST') {
        if (!authed()) return true;
        if (!req.headers['x-hiu-id']) return send(400, { code: 'ABDM-1030', message: 'X-HIU-ID header is required' }), true;
        const id = randomUUID();
        const requestType = body?.subscription?.hiu?.type === 'HEALTH_LOCKER' ? 'HEALTH_LOCKER' : 'HIU';
        const s = { id, subscription: body.subscription, status: 'REQUESTED', subscriptionId: null as string | null, createdAt: new Date().toISOString(), sources: [] as any[], ours: true, active: true, requestType };
        subRequests.set(id, s);
        send(202);
        void (async () => {
          await callback('/api/v3/hiu/hiecm/subscription-requests/on-init', { subscriptionRequest: { id }, response: { requestId: rid() } });
          // A locker set up by the patient is approved for all HIPs and record types at once.
          const locker = [...lockers.values()].find((l) => l.abhaAddress === body.subscription?.patient?.id && l.lockerId === body.subscription?.hiu?.id);
          if (requestType === 'HEALTH_LOCKER' && locker) {
            s.status = 'GRANTED';
            s.subscriptionId = randomUUID();
            s.sources = [{ hiTypes: ['OPConsultation', 'Prescription', 'DiagnosticReport', 'DischargeSummary', 'ImmunizationRecord', 'HealthDocumentRecord', 'WellnessRecord', 'Invoice'], purpose: body.subscription.purpose, categories: body.subscription.categories, period: body.subscription.period, status: 'GRANTED' }];
            await mock.gatewayCall('/api/v3/hiu/subscription-requests/hiu/notify', { notification: { subscriptionRequestId: id, status: 'GRANTED', subscription: { id: s.subscriptionId, patient: body.subscription.patient, hiu: body.subscription.hiu, sources: s.sources } } });
          }
        })();
        return true;
      }
      if (path === '/gateway/subscription-requests/v3/requests' && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const st = url.searchParams.get('status');
        const list = [...subRequests.values()].filter((s) => s.subscription.patient?.id === u.abhaAddress && (!st || s.status === st)).map(subView).reverse();
        return send(200, { size: list.length, limit: 50, offset: 0, requests: list }), true;
      }
      if ((mm = /^\/gateway\/subscription-requests\/v3\/request\/([^/]+)$/.exec(path)) && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const s = subRequests.get(mm[1]!);
        if (!s || s.subscription.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1050', message: 'Subscription request not found' }), true;
        return send(200, subView(s)), true;
      }
      if ((mm = /^\/gateway\/subscription-requests\/v3\/([^/]+)\/(approve|deny)$/.exec(path)) && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const s = subRequests.get(mm[1]!);
        if (!s || s.subscription.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1050', message: 'Subscription request not found' }), true;
        if (s.status !== 'REQUESTED') return send(400, { code: 'ABDM-1051', message: `Subscription request is ${s.status}` }), true;
        if (mm[2] === 'deny') {
          s.status = 'DENIED';
          send(200, { message: 'Subscription request denied' });
          if (s.ours) void mock.gatewayCall('/api/v3/hiu/subscription-requests/hiu/notify', { notification: { subscriptionRequestId: s.id, status: 'DENIED', reason: body?.reason ?? '' } });
          return true;
        }
        s.status = 'GRANTED';
        s.subscriptionId = randomUUID();
        s.sources = (body?.includedSources ?? []).map((x: any) => ({ ...x, status: 'GRANTED' }));
        send(200, { subscriptionId: s.subscriptionId, message: 'Subscription request approved' });
        if (s.ours) void mock.gatewayCall('/api/v3/hiu/subscription-requests/hiu/notify', { notification: { subscriptionRequestId: s.id, status: 'GRANTED', subscription: { id: s.subscriptionId, patient: s.subscription.patient, hiu: s.subscription.hiu, sources: s.sources } } });
        return true;
      }
      if ((mm = /^\/gateway\/subscription-requests\/v3\/(enable|disable)\/([^/]+)$/.exec(path)) && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const s = [...subRequests.values()].find((x) => x.subscriptionId === mm![2]);
        if (!s || s.subscription.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1050', message: 'Subscription not found' }), true;
        s.active = mm[1] === 'enable';
        return send(200, { message: `Subscription ${s.active ? 'enabled' : 'disabled'}` }), true;
      }
      if ((mm = /^\/gateway\/subscription-requests\/v3\/patients\/([^/]+)$/.exec(path)) && m === 'PUT' && mm[1] !== 'requests' && mm[1] !== 'lockers') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const s = [...subRequests.values()].find((x) => x.subscriptionId === mm![1]);
        if (!s || s.subscription.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1050', message: 'Subscription not found' }), true;
        s.sources = (body?.subscriptionEditAndApprovalRequest?.includedSources ?? []).map((x: any) => ({ ...x, status: 'GRANTED' }));
        return send(200, { message: 'Subscription updated' }), true;
      }
      if (path === '/gateway/subscription-requests/v3/patients/lockers' && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        return send(200, [...lockers.values()].filter((l) => l.abhaAddress === u.abhaAddress).map((l, i) => ({ id: i + 1, lockerId: l.lockerId, lockerName: 'UPUMS Test HIP', patientId: u.abhaAddress, dateCreated: l.createdAt, dateModified: l.createdAt, isActive: true }))), true;
      }
      if ((mm = /^\/gateway\/subscription-requests\/v3\/patients\/lockers\/([^/]+)$/.exec(path)) && m === 'GET') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const l = lockers.get(`${u.abhaAddress}|${mm[1]}`);
        if (!l) return send(404, { code: 'ABDM-1060', message: 'Locker not found' }), true;
        const subs = [...subRequests.values()].filter((s) => s.subscription.patient?.id === u.abhaAddress && s.subscription.hiu?.id === l.lockerId && s.subscriptionId);
        return send(200, {
          lockerId: l.lockerId, lockerName: 'UPUMS Test HIP', active: true, dateCreated: l.createdAt,
          subscriptions: subs.map((s) => ({ subscriptionId: s.subscriptionId, purpose: s.subscription.purpose, status: s.status, dateCreated: s.createdAt, dateGranted: s.createdAt, patient: s.subscription.patient, requester: s.subscription.hiu, includedSources: s.sources })),
          autoApprovals: [...autoApprovals.values()].filter((a) => a.abhaAddress === u.abhaAddress && a.hiuId === l.lockerId).map((a, i) => ({ id: i + 1, autoApprovalId: a.id, hiuId: a.hiuId, patientId: u.abhaAddress, isActive: a.active, dateCreated: a.createdAt, dateModified: a.createdAt, policy: a.policy })),
        }), true;
      }
      if (path === '/gateway/subscription-requests/v3/setup-locker' && m === 'POST') {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const lockerId = String(req.headers['x-locker-id'] ?? '');
        if (!lockerId) return send(400, { code: 'ABDM-1030', message: 'X-LOCKER-ID header is required' }), true;
        const key = `${u.abhaAddress}|${lockerId}`;
        let l = lockers.get(key);
        if (!l) {
          const aid = randomUUID();
          autoApprovals.set(aid, { id: aid, abhaAddress: u.abhaAddress, hiuId: lockerId, active: true, policy: { isApplicableForAllHIPs: true, hiu: { id: lockerId }, includedSources: [{ hiTypes: ['OPConsultation', 'Prescription', 'DiagnosticReport', 'DischargeSummary', 'ImmunizationRecord', 'HealthDocumentRecord', 'WellnessRecord', 'Invoice'] }] }, createdAt: new Date().toISOString() });
          l = { lockerId, abhaAddress: u.abhaAddress, createdAt: new Date().toISOString(), autoApprovalId: aid };
          lockers.set(key, l);
        }
        return send(200, { consentAutoApprovalId: l.autoApprovalId }), true;
      }
      if ((mm = /^\/gateway\/subscription-requests\/v3\/([^/]+)$/.exec(path)) && m === 'GET' && !['requests', 'init'].includes(mm[1]!)) {
        if (!authed()) return true;
        const u = needUser();
        if (!u) return true;
        const s = [...subRequests.values()].find((x) => x.subscriptionId === mm![1]);
        if (!s || s.subscription.patient?.id !== u.abhaAddress) return send(404, { code: 'ABDM-1050', message: 'Subscription not found' }), true;
        return send(200, { subscriptionId: s.subscriptionId, purpose: s.subscription.purpose, dateCreated: s.createdAt, status: s.active ? s.status : 'DISABLED', dateGranted: s.createdAt, patient: s.subscription.patient, requester: s.subscription.hiu, includedSources: s.sources }), true;
      }
      return false;
    },
  };
}
