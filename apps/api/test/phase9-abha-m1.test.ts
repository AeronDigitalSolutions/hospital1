/**
 * ABDM milestone 1 at the desk, against the mock ABHA service: create an ABHA with Aadhaar OTP
 * (consent, communication-mobile check, ABHA address), find an ABHA by mobile, log in with an
 * Aadhaar number or ABHA address, view the ABHA card, fill a registration and link.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { resetAbdmClientCache } from '../src/modules/integrations/abdm/client.js';
import { ABHA_CONSENT_VERSION, purgeAbhaSessions } from '../src/modules/integrations/abdm/abha.service.js';
import { MOCK_AADHAAR, MOCK_ACCOUNTS, MOCK_OTP, startAbdmMock, type AbdmMock } from './mocks/abdm-mock.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const NEW_PERSON = MOCK_AADHAAR[0]!; // Meena: no ABHA yet
const RAMESH = MOCK_ACCOUNTS[0]!;

describe('Phase 9: ABHA creation and lookup at the desk (M1)', () => {
  let desk = '', desk2 = '', cashier = '';
  let abdm: AbdmMock;
  const post = (path: string, body: unknown = {}, token = desk) => request(app).post(`/api/v1/abdm${path}`).set(auth(token)).send(body as object);
  const get = (path: string, token = desk) => request(app).get(`/api/v1/abdm${path}`).set(auth(token));
  /** Lets the resend timer pass without waiting a minute. */
  const ageOtp = (id: string) => prisma.abhaSession.update({ where: { id }, data: { otpSentAt: new Date(Date.now() - 61_000) } });

  beforeAll(async () => {
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'm1_desk' });
    desk2 = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'm1_desk2' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'm1_cashier' });
    abdm = await startAbdmMock({ port: 4620 });
    resetAbdmClientCache();
  });
  afterAll(async () => {
    await abdm?.close();
  });

  /** Meena's record, registered and linked below; the ABHA address login reuses it. */
  let newPatientId = '';

  describe('create ABHA with Aadhaar OTP', () => {
    let sid = '';
    let abhaNumber = '';

    it('shows the ABDM consent text and needs the patient to agree', async () => {
      const info = await get('/abha-sessions/info');
      expect(info.status).toBe(200);
      expect(info.body.data.consentText).toMatch(/^I, hereby declare that I am voluntarily sharing my Aadhaar number/);
      expect(info.body.data.consentVersion).toBe(ABHA_CONSENT_VERSION);
      expect(info.body.data.resendAfterSeconds).toBe(60);
      expect((await post('/abha-sessions/create', { aadhaar: NEW_PERSON.aadhaar, consentAgreed: true }, cashier)).status).toBe(403);
      expect((await post('/abha-sessions/create', { aadhaar: NEW_PERSON.aadhaar })).status).toBe(400);
    });

    it('accepts only a 12-digit Aadhaar number', async () => {
      for (const aadhaar of ['12345', '1234567890123', '123412341234', 'abcd12341234', '2341 2341 23']) {
        const r = await post('/abha-sessions/create', { aadhaar, consentAgreed: true });
        expect(r.status, aadhaar).toBe(400);
      }
    });

    it('sends the Aadhaar OTP and records who agreed and when, without storing the Aadhaar number', async () => {
      const r = await post('/abha-sessions/create', { aadhaar: NEW_PERSON.aadhaar, consentAgreed: true, consentVersion: ABHA_CONSENT_VERSION });
      expect(r.status).toBe(201);
      sid = r.body.data.id;
      expect(r.body.data.step).toBe('OTP_SENT');
      expect(r.body.data.maskedId).toBe(`XXXX-XXXX-${NEW_PERSON.aadhaar.slice(-4)}`);
      expect(r.body.data.message).toMatch(/OTP sent/);
      expect(r.body.data.otp.resendsLeft).toBe(2);
      const row = await prisma.abhaSession.findUnique({ where: { id: sid } });
      expect(row?.consentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row?.consentAt).toBeTruthy();
      expect(JSON.stringify(row)).not.toContain(NEW_PERSON.aadhaar);
      const ev = await prisma.auditEvent.findFirst({ where: { action: 'ABHA_CREATE_CONSENT', resourceId: sid } });
      expect(ev).toBeTruthy();
    });

    it('resend is allowed only after 60 seconds and at most twice', async () => {
      const early = await post(`/abha-sessions/${sid}/resend`);
      expect(early.status).toBe(409);
      expect(early.body.error.message).toMatch(/seconds/);
      await ageOtp(sid);
      expect((await post(`/abha-sessions/${sid}/resend`)).body.data.otp.resendsLeft).toBe(1);
      await ageOtp(sid);
      expect((await post(`/abha-sessions/${sid}/resend`)).body.data.otp.resendsLeft).toBe(0);
      await ageOtp(sid);
      const third = await post(`/abha-sessions/${sid}/resend`);
      expect(third.status).toBe(409);
      expect(third.body.error.message).toMatch(/twice/);
    });

    it('only the user who started the session can use it', async () => {
      expect((await get(`/abha-sessions/${sid}`, desk2)).status).toBe(403);
    });

    it('needs a communication mobile; a wrong OTP leaves tries', async () => {
      expect((await post(`/abha-sessions/${sid}/verify`, { otp: MOCK_OTP })).status).toBe(400);
      const bad = await post(`/abha-sessions/${sid}/verify`, { otp: '000000', mobile: '9876543210' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.message).toMatch(/2 tries left/);
    });

    it('creates the ABHA; a mobile different from Aadhaar’s is verified with its own OTP', async () => {
      const r = await post(`/abha-sessions/${sid}/verify`, { otp: MOCK_OTP, mobile: '9876543210' });
      expect(r.status).toBe(200);
      expect(r.body.data.isNew).toBe(true);
      expect(r.body.data.step).toBe('MOBILE_OTP_SENT');
      expect(r.body.data.mobileVerified).toBe(false);
      expect(r.body.data.profile.firstName).toBe('Meena');
      expect(r.body.data.profile.dateOfBirth).toBe('1990-07-15');
      abhaNumber = r.body.data.profile.abhaNumber;
      expect(abhaNumber).toMatch(/^91-\d{4}-\d{4}-\d{4}$/);
      expect(abdm.received.some((x) => x.path === '/abha/v3/enrollment/request/otp' && x.body.scope.includes('mobile-verify'))).toBe(true);

      const m = await post(`/abha-sessions/${sid}/verify`, { otp: MOCK_OTP });
      expect(m.status).toBe(200);
      expect(m.body.data.mobileVerified).toBe(true);
      expect(m.body.data.step).toBe('NEEDS_ADDRESS');
    });

    it('offers ABHA address suggestions and accepts a custom one', async () => {
      const s = await get(`/abha-sessions/${sid}/suggestions`);
      expect(s.status).toBe(200);
      expect(s.body.data.suggestions.length).toBeGreaterThan(0);
      expect(s.body.data.suffix).toBe('@sbx');
      for (const bad of ['short', '.meena1990x', 'meena..1990', 'meena.kumari.1990', 'way-too-long-address-here']) {
        expect((await post(`/abha-sessions/${sid}/address`, { abhaAddress: bad })).status, bad).toBe(400);
      }
      const a = await post(`/abha-sessions/${sid}/address`, { abhaAddress: 'meena_k.1990' });
      expect(a.status).toBe(200);
      expect(a.body.data.step).toBe('VERIFIED');
      expect(a.body.data.profile.abhaAddress).toBe('meena_k.1990@sbx');
    });

    it('shows the ABHA card', async () => {
      const c = await get(`/abha-sessions/${sid}/card`).buffer(true);
      expect(c.status).toBe(200);
      expect(c.headers['content-type']).toBe('image/png');
      expect(c.headers['cache-control']).toBe('no-store');
      const d = await get(`/abha-sessions/${sid}/card?download=1`);
      expect(d.headers['content-disposition']).toMatch(/^attachment/);
    });

    it('fills a new registration from the ABHA profile, then links it', async () => {
      const s = await get(`/abha-sessions/${sid}`);
      const pf = s.body.data.prefill;
      expect(pf).toMatchObject({ firstName: 'Meena', lastName: 'Kumari', gender: 'FEMALE', dateOfBirth: '1990-07-15', phone: '9876543210' });
      expect(s.body.data.alreadyLinkedTo).toBeNull();
      const p = await request(app)
        .post('/api/v1/patients')
        .set(auth(desk))
        .send({ firstName: pf.firstName, lastName: pf.lastName, gender: pf.gender, dateOfBirth: pf.dateOfBirth, contacts: [{ type: 'PHONE', value: pf.phone, isPrimary: true }], identifiers: [] });
      expect(p.status).toBe(201);
      newPatientId = p.body.data.id;
      const l = await post(`/abha-sessions/${sid}/link`, { patientId: newPatientId });
      expect(l.status).toBe(200);
      expect(l.body.data.abhaNumber).toBe(abhaNumber);
      const ids = await prisma.patientIdentifier.findMany({ where: { patientId: newPatientId, issuingAuthority: 'ABDM' } });
      expect(ids.map((i) => i.value).sort()).toEqual([abhaNumber, 'meena_k.1990@sbx'].sort());
      expect((await post(`/abha-sessions/${sid}/link`, { patientId: newPatientId })).status).toBe(409);
    });

    it('logging in with the same Aadhaar shows that the ABHA is already linked here', async () => {
      const r = await post('/abha-sessions/login', { kind: 'aadhaar', value: NEW_PERSON.aadhaar });
      expect(r.status).toBe(201);
      expect(r.body.data.flow).toBe('LOGIN_AADHAAR');
      const v = await post(`/abha-sessions/${r.body.data.id}/verify`, { otp: MOCK_OTP });
      expect(v.status).toBe(200);
      expect(v.body.data.profile.abhaNumber).toBe(abhaNumber);
      expect(v.body.data.alreadyLinkedTo.patientId).toBe(newPatientId);
    });
  });

  it('creation for an Aadhaar that already has an ABHA returns it; same mobile needs no second OTP', async () => {
    const ad = MOCK_AADHAAR[1]!;
    const r = await post('/abha-sessions/create', { aadhaar: ad.aadhaar, consentAgreed: true });
    const v = await post(`/abha-sessions/${r.body.data.id}/verify`, { otp: MOCK_OTP, mobile: ad.mobile });
    expect(v.status).toBe(200);
    expect(v.body.data.isNew).toBe(false);
    expect(v.body.data.mobileVerified).toBe(true);
    expect(v.body.data.step).toBe('VERIFIED');
    expect(v.body.data.profile.abhaNumber).toBe(RAMESH.abhaNumber);
    expect(v.body.data.profile.abhaAddress).toBe(RAMESH.abhaAddress);
  });

  describe('find ABHA by mobile', () => {
    it('lists the ABHAs on the mobile (masked), then logs in to the chosen one', async () => {
      const r = await post('/abha-sessions/find', { mobile: RAMESH.mobile });
      expect(r.status).toBe(201);
      expect(r.body.data.step).toBe('SELECT_ACCOUNT');
      expect(r.body.data.accounts).toHaveLength(1);
      const acct = r.body.data.accounts[0];
      expect(acct.abhaNumber).toBe(`xx-xxxx-xxxx-${RAMESH.abhaNumber.slice(-4)}`);
      expect(acct.name).toBe('Ramesh Kumar Verma');
      expect((await post(`/abha-sessions/${r.body.data.id}/select`, { index: 9 })).status).toBe(400);
      const sel = await post(`/abha-sessions/${r.body.data.id}/select`, { index: acct.index });
      expect(sel.body.data.step).toBe('OTP_SENT');
      const sent = [...abdm.received].reverse().find((x) => x.path === '/abha/v3/profile/login/request/otp')!;
      expect(sent.body.loginHint).toBe('index');
      expect(sent.body.scope).toEqual(['abha-login', 'search-abha', 'mobile-verify']);
      const v = await post(`/abha-sessions/${r.body.data.id}/verify`, { otp: MOCK_OTP });
      expect(v.status).toBe(200);
      expect(v.body.data.profile.abhaNumber).toBe(RAMESH.abhaNumber);
      expect(v.body.data.prefill).toMatchObject({ firstName: 'Ramesh', middleName: 'Kumar', lastName: 'Verma', gender: 'MALE', dateOfBirth: '1980-05-14' });
    });

    it('a mobile with no ABHA says so', async () => {
      const r = await post('/abha-sessions/find', { mobile: '9123456789' });
      expect(r.body.data.accounts).toEqual([]);
      expect(r.body.data.message).toMatch(/No ABHA/);
    });

    it('rejects a mobile that is not 10 digits', async () => {
      expect((await post('/abha-sessions/find', { mobile: '12345' })).status).toBe(400);
    });
  });

  describe('log in with ABHA address', () => {
    it('verifies by mobile OTP, shows the profile and the PHR card, and links to the patient', async () => {
      const r = await post('/abha-sessions/login', { kind: 'abha-address', value: 'meena_k.1990', method: 'mobile', patientId: newPatientId });
      expect(r.status).toBe(201);
      expect(r.body.data.maskedId).toBe('meena_k.1990@sbx');
      const sent = [...abdm.received].reverse().find((x) => x.path === '/abha/v3/phr/web/login/abha/request/otp')!;
      expect(sent.body.scope).toEqual(['abha-address-login', 'mobile-verify']);
      expect(sent.body.loginHint).toBe('abha-address');
      const v = await post(`/abha-sessions/${r.body.data.id}/verify`, { otp: MOCK_OTP });
      expect(v.status).toBe(200);
      expect(v.body.data.profile.abhaAddress).toBe('meena_k.1990@sbx');
      expect(v.body.data.cardAvailable).toBe(true);
      expect(v.body.data.alreadyLinkedTo.patientId).toBe(newPatientId);
      const c = await get(`/abha-sessions/${r.body.data.id}/card`);
      expect(c.status).toBe(200);
      expect(abdm.received.some((x) => x.path === '/abha/v3/phr/web/login/profile/abha/phr-card')).toBe(true);
      const l = await post(`/abha-sessions/${r.body.data.id}/link`, {});
      expect(l.status).toBe(200);
      expect(l.body.data.patientId).toBe(newPatientId);
    });

    it('refuses to link an ABHA that belongs to another patient record', async () => {
      const other = await request(app).post('/api/v1/patients').set(auth(desk)).send({ firstName: 'Meena', lastName: 'Kumari', gender: 'FEMALE', dateOfBirth: '1990-07-15', contacts: [{ type: 'PHONE', value: '9000000099', isPrimary: true }], identifiers: [] });
      const r = await post('/abha-sessions/login', { kind: 'abha-address', value: 'meena_k.1990@sbx', patientId: other.body.data.id });
      await post(`/abha-sessions/${r.body.data.id}/verify`, { otp: MOCK_OTP });
      const l = await post(`/abha-sessions/${r.body.data.id}/link`, {});
      expect(l.status).toBe(409);
      expect(l.body.error.message).toMatch(/already linked to another patient/);
    });

    it('three wrong OTPs end the session', async () => {
      const r = await post('/abha-sessions/login', { kind: 'abha-address', value: MOCK_ACCOUNTS[1]!.abhaAddress });
      const id = r.body.data.id;
      for (let i = 0; i < 3; i++) expect((await post(`/abha-sessions/${id}/verify`, { otp: '111111' })).status).toBe(400);
      expect((await prisma.abhaSession.findUnique({ where: { id } }))?.step).toBe('FAILED');
      expect((await post(`/abha-sessions/${id}/verify`, { otp: MOCK_OTP })).status).toBe(409);
    });
  });

  it('expired sessions lose their tokens and profiles', async () => {
    const r = await post('/abha-sessions/find', { mobile: RAMESH.mobile });
    await prisma.abhaSession.update({ where: { id: r.body.data.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await purgeAbhaSessions()).toBeGreaterThanOrEqual(1);
    const row = await prisma.abhaSession.findUnique({ where: { id: r.body.data.id } });
    expect(row?.step).toBe('EXPIRED');
    expect(row?.data).toBeNull();
    expect((await get(`/abha-sessions/${r.body.data.id}`)).status).toBe(409);
  });
});
