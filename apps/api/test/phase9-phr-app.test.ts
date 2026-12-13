/**
 * ABDM PHR milestones P1-P4 (the patient app) against the mock sandbox. Records are fetched
 * end to end: the app's consent request goes out as our HIU, the patient approves it in the
 * app, the mock relays the health-information request to our own HIP, and the encrypted
 * documents come back to our data-push endpoint.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Server } from 'node:http';
import { randomUUID, randomInt } from 'node:crypto';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { runOnce } from '../src/modules/integrations/outbox.js';
import { resetAbdmClientCache } from '../src/modules/integrations/abdm/client.js';
import { setDataPushUrlForTests } from '../src/modules/integrations/abdm/hiu.service.js';
import { checkNewAddress, parseShareCode, passwordProblem } from '../src/modules/integrations/abdm/phr.service.js';
import { startAbdmMock, type AbdmMock } from './mocks/abdm-mock.js';
import { MOCK_PHR_PASSWORD, OTHER_HIP, OTHER_HIU } from './mocks/abdm-phr-mock.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function drain(rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    await prisma.integrationMessage.updateMany({ where: { status: { in: ['PENDING', 'FAILED'] } }, data: { nextAttemptAt: new Date() } });
    const n = await runOnce(50);
    await new Promise((r) => setTimeout(r, 150));
    const waiting = await prisma.integrationMessage.count({ where: { status: { in: ['PENDING', 'FAILED', 'IN_PROGRESS', 'AWAITING_CALLBACK'] } } });
    if (!n && !waiting) return;
  }
}

describe('Phase 9: ABDM PHR app (P1-P4)', () => {
  let server: Server;
  let abdm: AbdmMock;
  let app1 = '', app2 = '', doctor = '', desk = '';
  let patientId = '';
  let otherPatientId = '';
  let ccRef = '';
  const tag = randomUUID().replace(/[^a-z]/g, '').slice(0, 5).padEnd(5, 'k');
  const newMobile = `8${String(randomInt(100000000, 999999999))}`;
  const newPart = `kiran.${tag}${randomInt(10, 99)}`;
  const newAddress = `${newPart}@sbx`;
  const goodPassword = 'Kiran#Health7x';
  let xToken = '';
  let rameshToken = '';

  const me = (t = app1) => ({ ...auth(t), 'X-ABHA-Token': xToken });
  const asRamesh = () => ({ ...auth(app1), 'X-ABHA-Token': rameshToken });
  const poll = async (id: string, headers = me()) => {
    for (let i = 0; i < 40; i++) {
      const r = await request(app).get(`/api/v1/me/abha/requests/${id}`).set(headers);
      if (r.body.data?.status !== 'PENDING') return r.body.data;
      await new Promise((res) => setTimeout(res, 50));
    }
    throw new Error('no answer');
  };

  beforeAll(async () => {
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: 'usr_doctor_sharma', username: 'dr.sharma' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p9phr_desk' });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as { port: number }).port;
    abdm = await startAbdmMock({ port: 4620, bridgeUrl: `http://127.0.0.1:${port}/api/v1/abdm` });
    setDataPushUrlForTests(`http://127.0.0.1:${port}/api/v1/abdm/hiu/data-push`);
    resetAbdmClientCache();

    // A hospital patient (the app account) with one finished OPD visit.
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({ firstName: 'Kiran', lastName: `P${tag}`, gender: 'FEMALE', dateOfBirth: '1991-04-12', contacts: [{ type: 'PHONE', value: newMobile, isPrimary: true }], identifiers: [] });
    expect(p.status).toBe(201);
    patientId = p.body.data.id;
    const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Headache' });
    await request(app).post(`/api/v1/opd/encounters/${enc.body.data.id}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'R51', name: 'Headache' });
    expect((await request(app).post(`/api/v1/opd/encounters/${enc.body.data.id}/complete`).set(auth(doctor)).send({ advice: 'Rest' })).status).toBe(200);
    ccRef = `consultation:${enc.body.data.id}`;
    const o = await request(app).post('/api/v1/patients').set(auth(desk)).send({ firstName: 'Other', lastName: `P${tag}`, gender: 'MALE', dateOfBirth: '1970-01-01', contacts: [{ type: 'PHONE', value: `7${String(randomInt(100000000, 999999999))}`, isPrimary: true }], identifiers: [] });
    otherPatientId = o.body.data.id;
    app1 = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: `p9phr_app1_${tag}`, patientId });
    app2 = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: `p9phr_app2_${tag}`, patientId: otherPatientId });
    await drain();
  });

  afterAll(async () => {
    setDataPushUrlForTests(null);
    await abdm?.close();
    await new Promise((r) => server?.close(() => r(null)));
  });

  describe('rules', () => {
    it('ABHA address policy', () => {
      expect(checkNewAddress('ramesh.k80')).toBe('ramesh.k80');
      expect(() => checkNewAddress('1ramesh80')).toThrow(/start with a number/);
      expect(() => checkNewAddress('short')).toThrow(/8 to 18/);
      expect(() => checkNewAddress('.ramesh80')).toThrow();
      expect(() => checkNewAddress('ramesh80.')).toThrow();
      expect(() => checkNewAddress('ram.esh.k80')).toThrow(/one dot/);
    });
    it('password policy', () => {
      expect(passwordProblem(goodPassword)).toBeNull();
      expect(passwordProblem('Short#1')).toMatch(/8 characters/);
      expect(passwordProblem('nouppercase#9x')).toMatch(/uppercase/);
      expect(passwordProblem('NoDigits#here')).toMatch(/number/);
      expect(passwordProblem('NoSymbol9here')).toMatch(/special/);
      expect(passwordProblem('Has Space#9x')).toMatch(/Spaces/);
      expect(passwordProblem('Aaaa#9xyzKp')).toMatch(/repeat/);
      expect(passwordProblem('Kabc#9xyPq')).toMatch(/sequences/);
      expect(passwordProblem('Kqwe#9xvPm')).toMatch(/sequences/);
    });
    it('Scan & Share codes', () => {
      expect(parseShareCode('https://phrsbx.abdm.gov.in/share-profile?hip-id=HIP_1&counter-id=OPD-2')).toEqual({ hipId: 'HIP_1', counterId: 'OPD-2' });
      expect(parseShareCode('chikitsaalye://share?hip-id=UPUMS&counter-id=1')).toEqual({ hipId: 'UPUMS', counterId: '1' });
      expect(() => parseShareCode('https://example.org/?x=1')).toThrow();
    });
  });

  describe('P1: registration and login', () => {
    let txnId = '';
    it('only patient accounts reach the PHR routes', async () => {
      expect((await request(app).get('/api/v1/me/abha/info').set(auth(doctor))).status).toBe(403);
      const r = await request(app).get('/api/v1/me/abha/info').set(auth(app1));
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ enabled: true, addressSuffix: '@sbx', resendAfterSeconds: 60 });
    });
    it('verifies the mobile by OTP; a new mobile has no addresses yet', async () => {
      const o = await request(app).post('/api/v1/me/abha/register/otp').set(auth(app1)).send({ mobile: newMobile });
      expect(o.status).toBe(200);
      expect(o.body.data.resendAfterSeconds).toBe(60);
      const bad = await request(app).post('/api/v1/me/abha/register/verify').set(auth(app1)).send({ txnId: o.body.data.txnId, otp: '000000' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.message).toMatch(/OTP is incorrect/);
      const v = await request(app).post('/api/v1/me/abha/register/verify').set(auth(app1)).send({ txnId: o.body.data.txnId, otp: '123456' });
      expect(v.status).toBe(200);
      expect(v.body.data.existing).toEqual([]);
      txnId = v.body.data.txnId;
    });
    it('Ramesh’s mobile already has addresses (shown so he can sign in instead)', async () => {
      const o = await request(app).post('/api/v1/me/abha/register/otp').set(auth(app1)).send({ mobile: '9000000001' });
      const v = await request(app).post('/api/v1/me/abha/register/verify').set(auth(app1)).send({ txnId: o.body.data.txnId, otp: '123456' });
      expect(v.body.data.existing.map((u: any) => u.abhaAddress).sort()).toEqual(['ramesh.v80@sbx', 'test.ramesh@sbx']);
    });
    it('suggests addresses and checks availability', async () => {
      const s = await request(app).post('/api/v1/me/abha/register/suggestions').set(auth(app1)).send({ txnId, firstName: 'Kiran', lastName: 'Pal', dateOfBirth: '1991-04-12' });
      expect(s.status).toBe(200);
      expect(s.body.data.suggestions.length).toBeGreaterThan(0);
      const taken = await request(app).get('/api/v1/me/abha/register/available?abhaAddress=ramesh').set(auth(app1));
      expect(taken.status).toBe(400); // too short for a new address
      const taken2 = await request(app).get('/api/v1/me/abha/register/available?abhaAddress=ramesh.v80').set(auth(app1));
      expect(taken2.body.data.available).toBe(false);
      const free = await request(app).get(`/api/v1/me/abha/register/available?abhaAddress=${newPart}`).set(auth(app1));
      expect(free.body.data).toEqual({ abhaAddress: newAddress, available: true });
    });
    const details = () => ({ txnId, mobile: newMobile, firstName: 'Kiran', lastName: 'Pal', dateOfBirth: '1991-04-12', gender: 'F', address: 'House 4, Saifai', stateName: 'Uttar Pradesh', stateCode: '9', districtName: 'Etawah', districtCode: '157', pinCode: '206130', abhaAddress: newPart, password: goodPassword, agreed: true });
    it('refuses without the agreement, a weak password or a bad address', async () => {
      expect((await request(app).post('/api/v1/me/abha/register').set(auth(app1)).send({ ...details(), agreed: false })).body.error.message).toMatch(/User Information Agreement/);
      expect((await request(app).post('/api/v1/me/abha/register').set(auth(app1)).send({ ...details(), password: 'password1' })).body.error.message).toMatch(/Password/);
      expect((await request(app).post('/api/v1/me/abha/register').set(auth(app1)).send({ ...details(), abhaAddress: '9kiran.pal' })).body.error.message).toMatch(/number/);
    });
    it('creates the ABHA address and signs in', async () => {
      const r = await request(app).post('/api/v1/me/abha/register').set(auth(app1)).send(details());
      expect(r.status).toBe(201);
      expect(r.body.data.abhaAddress).toBe(newAddress);
      expect(r.body.data.session).toMatchObject({ abhaAddress: newAddress });
      xToken = r.body.data.session.token;
      expect(abdm.phr.users.find((u) => u.abhaAddress === newAddress)?.password).toBe(goodPassword);
      // The mobile and password went to ABDM encrypted, never in clear.
      const enrol = abdm.received.find((x) => x.path.endsWith('/phr/app/enrollment/enrol'))!;
      expect(JSON.stringify(enrol.body)).not.toContain(goodPassword);
      expect(JSON.stringify(enrol.body)).not.toContain(newMobile);
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'PHR_ABHA_ADDRESS_CREATED', resourceId: patientId } });
      expect(JSON.stringify(audit)).not.toContain(goodPassword);
    });
    it('the address cannot be taken twice', async () => {
      const o = await request(app).post('/api/v1/me/abha/register/otp').set(auth(app1)).send({ mobile: newMobile });
      const v = await request(app).post('/api/v1/me/abha/register/verify').set(auth(app1)).send({ txnId: o.body.data.txnId, otp: '123456' });
      expect(v.body.data.existing.map((u: any) => u.abhaAddress)).toEqual([newAddress]);
      const again = await request(app).post('/api/v1/me/abha/register').set(auth(app1)).send({ ...details(), txnId: v.body.data.txnId });
      expect(again.status).toBe(400);
      expect(again.body.error.message).toMatch(/already taken/);
    });
    it('reads the sign-in methods an address supports', async () => {
      const r = await request(app).post('/api/v1/me/abha/login/search').set(auth(app1)).send({ value: 'x', abhaAddress: 'test.ramesh' });
      expect(r.body.data.authMethods).toEqual(expect.arrayContaining(['PASSWORD', 'MOBILE_OTP']));
      const s = await request(app).post('/api/v1/me/abha/login/search').set(auth(app1)).send({ abhaAddress: 'ramesh.v80@sbx' });
      expect(s.body.data.authMethods).not.toContain('PASSWORD');
    });
    it('ABHA address + password', async () => {
      const bad = await request(app).post('/api/v1/me/abha/login/verify').set(auth(app1)).send({ via: 'password', abhaAddress: 'test.ramesh@sbx', password: 'Wrong#Pass9x' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.message).toMatch(/Password did not match/);
      const ok = await request(app).post('/api/v1/me/abha/login/verify').set(auth(app1)).send({ via: 'password', abhaAddress: 'test.ramesh', password: MOCK_PHR_PASSWORD });
      expect(ok.status).toBe(200);
      expect(ok.body.data.session.abhaAddress).toBe('test.ramesh@sbx');
      rameshToken = ok.body.data.session.token;
    });
    it('mobile OTP lists every address on the mobile; the chosen one is confirmed', async () => {
      const o = await request(app).post('/api/v1/me/abha/login/otp').set(auth(app1)).send({ via: 'mobile', value: '9000000001' });
      expect(o.status).toBe(200);
      const wrong = await request(app).post('/api/v1/me/abha/login/verify').set(auth(app1)).send({ via: 'mobile', txnId: o.body.data.txnId, otp: '111111' });
      expect(wrong.status).toBe(400);
      const v = await request(app).post('/api/v1/me/abha/login/verify').set(auth(app1)).send({ via: 'mobile', txnId: o.body.data.txnId, otp: '123456' });
      expect(v.body.data.users).toHaveLength(2);
      expect(v.body.data.session).toBeNull();
      const notOnIt = await request(app).post('/api/v1/me/abha/login/user').set(auth(app1)).send({ abhaAddress: 'test.sunita@sbx', txnId: v.body.data.txnId, tToken: v.body.data.tToken });
      expect(notOnIt.status).toBe(400);
      const u = await request(app).post('/api/v1/me/abha/login/user').set(auth(app1)).send({ abhaAddress: 'ramesh.v80@sbx', txnId: v.body.data.txnId, tToken: v.body.data.tToken });
      expect(u.status).toBe(200);
      expect(u.body.data).toMatchObject({ abhaAddress: 'ramesh.v80@sbx' });
      expect(u.body.data.refreshToken).toBeTruthy();
    });
    it('ABHA number with Aadhaar OTP, and the Aadhaar number', async () => {
      const o = await request(app).post('/api/v1/me/abha/login/otp').set(auth(app1)).send({ via: 'abha-number', value: '91-4444-5555-6666', otpSystem: 'aadhaar' });
      expect(o.body.data.otpSystem).toBe('aadhaar');
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/phr/app/login/request/otp'))!;
      expect(sent.body).toMatchObject({ scope: ['abha-login', 'aadhaar-verify'], loginHint: 'abha-number', otpSystem: 'aadhaar' });
      const v = await request(app).post('/api/v1/me/abha/login/verify').set(auth(app1)).send({ via: 'abha-number', otpSystem: 'aadhaar', txnId: o.body.data.txnId, otp: '123456' });
      expect(v.body.data.users[0].abhaAddress).toBe('test.sunita@sbx');
      const a = await request(app).post('/api/v1/me/abha/login/otp').set(auth(app1)).send({ via: 'aadhaar', value: '3456 3456 3456' });
      expect(a.status).toBe(200);
      const aSent = [...abdm.received].reverse().find((x) => x.path.endsWith('/phr/app/login/request/otp'))!;
      expect(aSent.body.scope).toEqual(['abha-login', 'aadhaar-verify', 'aadhaar-otp-verify']);
      expect((await request(app).post('/api/v1/me/abha/login/otp').set(auth(app1)).send({ via: 'aadhaar', value: '1234' })).status).toBe(400);
    });
    it('refreshes the session and signs out', async () => {
      const l = await request(app).post('/api/v1/me/abha/login/verify').set(auth(app1)).send({ via: 'password', abhaAddress: 'test.ramesh@sbx', password: MOCK_PHR_PASSWORD });
      const r = await request(app).post('/api/v1/me/abha/session/refresh').set(auth(app1)).send({ refreshToken: l.body.data.session.refreshToken });
      expect(r.status).toBe(200);
      const t = r.body.data.token;
      expect((await request(app).get('/api/v1/me/abha/profile').set({ ...auth(app1), 'X-ABHA-Token': t })).status).toBe(200);
      expect((await request(app).post('/api/v1/me/abha/session/logout').set({ ...auth(app1), 'X-ABHA-Token': t })).status).toBe(200);
      const after = await request(app).get('/api/v1/me/abha/profile').set({ ...auth(app1), 'X-ABHA-Token': t });
      expect(after.status).toBe(401);
      expect(after.body.error.code).toBe('ABHA_SIGN_IN');
      expect((await request(app).get('/api/v1/me/abha/profile').set(auth(app1))).body.error.code).toBe('ABHA_SIGN_IN');
    });
  });

  describe('P2: profile', () => {
    it('shows the profile with its KYC status', async () => {
      const r = await request(app).get('/api/v1/me/abha/profile').set(me());
      expect(r.body.data).toMatchObject({ abhaAddress: newAddress, firstName: 'Kiran', kycVerified: false, dateOfBirth: '1991-04-12', gender: 'F' });
      const k = await request(app).get('/api/v1/me/abha/profile').set(asRamesh());
      expect(k.body.data.kycVerified).toBe(true);
    });
    it('a self-declared profile can change its name; a KYC one only its address', async () => {
      const r = await request(app).patch('/api/v1/me/abha/profile').set(me()).send({ middleName: 'Devi', pinCode: '206301' });
      expect(r.status).toBe(200);
      expect(r.body.data.fullName).toBe('Kiran Devi Pal');
      const k = await request(app).patch('/api/v1/me/abha/profile').set(asRamesh()).send({ firstName: 'Rakesh' });
      expect(k.status).toBe(400);
      expect(k.body.error.message).toMatch(/only the address/);
      expect((await request(app).patch('/api/v1/me/abha/profile').set(asRamesh()).send({ address: 'New Lane 2' })).body.data.address).toBe('New Lane 2');
    });
    it('changes the mobile with an OTP', async () => {
      const m2 = `7${String(randomInt(100000000, 999999999))}`;
      const o = await request(app).post('/api/v1/me/abha/profile/otp').set(me()).send({ purpose: 'mobile', value: m2 });
      const v = await request(app).post('/api/v1/me/abha/profile/verify').set(me()).send({ purpose: 'mobile', txnId: o.body.data.txnId, otp: '123456' });
      expect(v.status).toBe(200);
      expect(v.body.data.profile.mobile).toBe(`******${m2.slice(-4)}`);
    });
    it('links an ABHA number to the address (becomes KYC verified)', async () => {
      const o = await request(app).post('/api/v1/me/abha/profile/otp').set(me()).send({ purpose: 'link-abha-number', value: '91-7777-8888-9999', otpSystem: 'aadhaar' });
      expect(o.status).toBe(200);
      const v = await request(app).post('/api/v1/me/abha/profile/verify').set(me()).send({ purpose: 'link-abha-number', otpSystem: 'aadhaar', txnId: o.body.data.txnId, otp: '123456' });
      expect(v.status).toBe(200);
      expect(v.body.data.message).toMatch(/linked/);
      expect(v.body.data.profile).toMatchObject({ abhaNumber: '91-7777-8888-9999', kycVerified: true });
    });
    it('resets the password only to a strong one', async () => {
      expect((await request(app).post('/api/v1/me/abha/profile/password').set(me()).send({ password: 'abc12345' })).status).toBe(400);
      const ok = await request(app).post('/api/v1/me/abha/profile/password').set(me()).send({ password: 'Kiran#Saifai8z' });
      expect(ok.status).toBe(200);
      expect(abdm.phr.users.find((u) => u.abhaAddress === newAddress)?.password).toBe('Kiran#Saifai8z');
    });
    it('gives the ABHA address card and QR as images', async () => {
      const c = await request(app).get('/api/v1/me/abha/profile/card').set(me());
      expect(c.body.data.contentType).toBe('image/png');
      expect(Buffer.from(c.body.data.base64, 'base64').subarray(1, 4).toString()).toBe('PNG');
      expect((await request(app).get('/api/v1/me/abha/profile/qr').set(me())).status).toBe(200);
    });
  });

  describe('P2: link records held at a facility', () => {
    let discoveryId = '';
    it('searches participating hospitals (HIPs only) and health programmes', async () => {
      expect((await request(app).get('/api/v1/me/abha/providers?name=ab').set(me())).status).toBe(400);
      const r = await request(app).get('/api/v1/me/abha/providers?name=clinic').set(me());
      expect(r.body.data.map((p: any) => p.id)).toEqual([OTHER_HIP.id]);
      const hiu = await request(app).get('/api/v1/me/abha/providers?name=careapp').set(me());
      expect(hiu.body.data).toEqual([]);
      const g = await request(app).get('/api/v1/me/abha/programs').set(me());
      expect(g.body.data.length).toBe(2);
    });
    it('shows already-linked facilities', async () => {
      const r = await request(app).get('/api/v1/me/abha/links').set(asRamesh());
      expect(r.body.data[0]).toMatchObject({ hipId: OTHER_HIP.id, careContexts: [{ referenceNumber: 'SC-OPD-2025-07' }] });
    });
    it('discovers new records (already-linked ones are not offered again)', async () => {
      const d = await request(app).post('/api/v1/me/abha/discover').set(asRamesh()).send({ hipId: OTHER_HIP.id, patientId: 'SC-1001' });
      expect(d.status).toBe(202);
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/patient/care-context/discover'))!;
      expect(sent.headers['x-hiu-id']).toBeTruthy();
      expect(sent.headers['x-auth-token']).toBe(rameshToken);
      expect(sent.body.unverifiedIdentifiers).toEqual(expect.arrayContaining([{ type: 'MR', value: 'SC-1001' }, { type: 'ABHA_ADDRESS', value: 'test.ramesh@sbx' }]));
      const res = await poll(d.body.data.id, asRamesh());
      expect(res.status).toBe('DONE');
      const refs = res.result.patient.flatMap((g: any) => g.careContexts.map((c: any) => c.referenceNumber));
      expect(refs.sort()).toEqual(['SC-LAB-CBC-01', 'SC-OPD-2026-02']);
      discoveryId = d.body.data.id;
    });
    it('another patient cannot see the discovery', async () => {
      expect((await request(app).get(`/api/v1/me/abha/requests/${discoveryId}`).set({ ...auth(app2), 'X-ABHA-Token': rameshToken })).status).toBe(404);
    });
    it('links the selected records after the OTP', async () => {
      const i = await request(app).post('/api/v1/me/abha/link/init').set(asRamesh()).send({ discoveryId, select: ['SC-OPD-2026-02'] });
      expect(i.status).toBe(202);
      const init = await poll(i.body.data.id, asRamesh());
      expect(init.result.link.referenceNumber).toBeTruthy();
      const wrong = await request(app).post('/api/v1/me/abha/link/confirm').set(asRamesh()).send({ initId: i.body.data.id, otp: '999999' });
      expect((await poll(wrong.body.data.id, asRamesh())).status).toBe('FAILED');
      // The mock forgets nothing on a wrong OTP here; start again for a clean confirm.
      const i2 = await request(app).post('/api/v1/me/abha/link/init').set(asRamesh()).send({ discoveryId, select: ['SC-OPD-2026-02'] });
      await poll(i2.body.data.id, asRamesh());
      const c = await request(app).post('/api/v1/me/abha/link/confirm').set(asRamesh()).send({ initId: i2.body.data.id, otp: '123456' });
      const done = await poll(c.body.data.id, asRamesh());
      expect(done.status).toBe('DONE');
      const l = await request(app).get('/api/v1/me/abha/links').set(asRamesh());
      expect(l.body.data[0].careContexts.map((x: any) => x.referenceNumber)).toContain('SC-OPD-2026-02');
    });
    it('a facility with no records says so; one that never answers is reported unreachable', async () => {
      const d = await request(app).post('/api/v1/me/abha/discover').set(me()).send({ hipId: OTHER_HIP.id });
      const res = await poll(d.body.data.id);
      expect(res.status).toBe('FAILED');
      expect(res.error).toMatch(/No health records found/);
      const off = await request(app).post('/api/v1/me/abha/discover').set(me()).send({ hipId: 'OFFLINE-HIP' });
      await prisma.phrGatewayRequest.update({ where: { id: off.body.data.id }, data: { createdAt: new Date(Date.now() - 120_000) } });
      const late = await request(app).get(`/api/v1/me/abha/requests/${off.body.data.id}`).set(me());
      expect(late.body.data).toMatchObject({ status: 'FAILED', error: 'UNREACHABLE' });
    });
  });

  describe('P2: Scan & Share', () => {
    it('needs the person’s agreement, then returns the token number', async () => {
      const code = 'https://phrsbx.abdm.gov.in/share-profile?hip-id=UPUMS-TEST-HIP&counter-id=OPD-2';
      expect((await request(app).post('/api/v1/me/abha/share').set(me()).send({ code, consent: false })).status).toBe(400);
      const s = await request(app).post('/api/v1/me/abha/share').set(me()).send({ code, consent: true });
      expect(s.status).toBe(202);
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/patient-share/v3/share'))!;
      expect(sent.body).toMatchObject({ intent: 'PROFILE_SHARE', metaData: { hipId: 'UPUMS-TEST-HIP', context: 'OPD-2' }, profile: { patient: { abhaAddress: newAddress, gender: 'F', yearOfBirth: '1991' } } });
      const res = await poll(s.body.data.id);
      expect(res.status).toBe('DONE');
      expect(res.result.tokenNumber).toMatch(/^\d+$/);
      const h = await request(app).get('/api/v1/me/abha/share/history').set(me());
      expect(h.body.data[0].tokenNumber).toBe(res.result.tokenNumber);
    });
  });

  describe('P2/P3: consents and fetching records', () => {
    let consentRequestId = '';
    let artefactId = '';
    beforeAll(async () => {
      // Our hospital linked today's visit to the new address (HIP-initiated linking).
      await prisma.abdmCareContext.create({ data: { patientId, abhaAddress: newAddress, referenceNumber: ccRef, display: 'OPD visit', hiType: 'OPConsultation', status: 'LINKED', linkedAt: new Date() } });
      abdm.linkedCareContexts.push({ abhaAddress: newAddress, patientReference: patientId, referenceNumber: ccRef, display: 'OPD visit', hiType: 'OPConsultation' });
    });
    it('HIP-initiated links appear in the linked facilities', async () => {
      const l = await request(app).get('/api/v1/me/abha/links').set(me());
      expect(l.body.data.find((x: any) => x.hipId === 'UPUMS-TEST-HIP').careContexts[0].referenceNumber).toBe(ccRef);
    });
    it('“Pull records” raises a self-requested consent request as HIU', async () => {
      const r = await request(app).post('/api/v1/me/abha/records/pull').set(me()).send({ hipId: 'UPUMS-TEST-HIP', careContexts: [{ patientReference: patientId, careContextReference: ccRef }] });
      expect(r.status).toBe(202);
      await drain();
      const row = await prisma.abdmConsentRequest.findUnique({ where: { id: r.body.data.id } });
      expect(row).toMatchObject({ source: 'PATIENT', purposeCode: 'PATRQT', status: 'REQUESTED', hipId: 'UPUMS-TEST-HIP' });
      const init = [...abdm.received].reverse().find((x) => x.path.endsWith('/consent/v3/request/init'))!;
      expect(init.body.consent).toMatchObject({ purpose: { code: 'PATRQT' }, patient: { id: newAddress }, hip: { id: 'UPUMS-TEST-HIP' }, careContexts: [{ careContextReference: ccRef }] });
      consentRequestId = row!.consentRequestId!;
    });
    it('lists the request under Requests, with its details', async () => {
      const l = await request(app).get('/api/v1/me/abha/consents/requests').set(me());
      const mine = l.body.data.find((x: any) => x.id === consentRequestId);
      expect(mine).toMatchObject({ status: 'REQUESTED', purposeCode: 'PATRQT', hiu: { id: 'UPUMS-TEST-HIP' } });
      const one = await request(app).get(`/api/v1/me/abha/consents/requests/${consentRequestId}`).set(me());
      expect(one.body.data.hiTypes.length).toBeGreaterThan(0);
      // Another ABHA address cannot read it.
      expect((await request(app).get(`/api/v1/me/abha/consents/requests/${consentRequestId}`).set(asRamesh())).status).toBe(400);
    });
    it('approval needs a record to share and a future expiry', async () => {
      const base = { hiTypes: ['OPConsultation'], dateFrom: '2020-01-01T00:00:00.000Z', dateTo: new Date(Date.now() + 60_000).toISOString(), dataEraseAt: new Date(Date.now() + 86_400_000).toISOString() };
      expect((await request(app).post(`/api/v1/me/abha/consents/requests/${consentRequestId}/approve`).set(me()).send({ ...base, sources: [] })).status).toBe(400);
      expect((await request(app).post(`/api/v1/me/abha/consents/requests/${consentRequestId}/approve`).set(me()).send({ ...base, dataEraseAt: '2020-01-01', sources: [{ hipId: 'UPUMS-TEST-HIP', careContexts: [{ patientReference: patientId, careContextReference: ccRef }] }] })).status).toBe(400);
      expect((await request(app).post(`/api/v1/me/abha/consents/requests/${consentRequestId}/approve`).set(me()).send({ ...base, hiTypes: ['Nope'], sources: [] })).status).toBe(400);
    });
    it('approving (narrowed to OP consultations) brings the records into the app', async () => {
      const r = await request(app)
        .post(`/api/v1/me/abha/consents/requests/${consentRequestId}/approve`)
        .set(me())
        .send({ hiTypes: ['OPConsultation'], dateFrom: '2020-01-01T00:00:00.000Z', dateTo: new Date(Date.now() + 60_000).toISOString(), dataEraseAt: new Date(Date.now() + 86_400_000).toISOString(), sources: [{ hipId: 'UPUMS-TEST-HIP', careContexts: [{ patientReference: patientId, careContextReference: ccRef }] }] });
      expect(r.status).toBe(200);
      await abdm.waitFor(() => [...abdm.consentRequests.values()].some((c) => c.id === consentRequestId && c.status === 'GRANTED'));
      for (let i = 0; i < 4; i++) {
        await new Promise((res) => setTimeout(res, 250));
        await drain();
      }
      expect(abdm.transfers.length).toBeGreaterThan(0);
      const recs = await request(app).get('/api/v1/me/abha/records').set(me());
      expect(recs.status).toBe(200);
      expect(recs.body.data.records).toHaveLength(1);
      expect(recs.body.data.records[0].summary.title).toBeTruthy();
      const one = await request(app).get(`/api/v1/me/abha/records/${recs.body.data.records[0].id}`).set(me());
      expect(one.body.data.bundle.resourceType).toBe('Bundle');
      expect((await request(app).get(`/api/v1/me/abha/records/${recs.body.data.records[0].id}`).set({ ...auth(app2), 'X-ABHA-Token': xToken })).status).toBe(404);
      const a = await request(app).get('/api/v1/me/abha/consents/artefacts?status=GRANTED').set(me());
      artefactId = a.body.data[0].id;
      expect(a.body.data[0]).toMatchObject({ status: 'GRANTED', hiTypes: ['OPConsultation'] });
      const withArt = await request(app).get(`/api/v1/me/abha/consents/requests/${consentRequestId}`).set(me());
      expect(withArt.body.data.artefacts[0].id).toBe(artefactId);
    });
    it('revoking the consent removes the records from the app', async () => {
      expect((await request(app).post('/api/v1/me/abha/consents/revoke').set(asRamesh()).send({ consentIds: [artefactId] })).status).toBe(400);
      const r = await request(app).post('/api/v1/me/abha/consents/revoke').set(me()).send({ consentIds: [artefactId] });
      expect(r.status).toBe(200);
      await abdm.waitFor(() => abdm.artefacts.get(artefactId)?.status === 'REVOKED');
      await new Promise((res) => setTimeout(res, 300));
      await drain();
      const recs = await request(app).get('/api/v1/me/abha/records').set(me());
      expect(recs.body.data.records).toHaveLength(0);
      const a = await request(app).get('/api/v1/me/abha/consents/artefacts').set(me());
      expect(a.body.data.find((x: any) => x.id === artefactId).status).toBe('REVOKED');
    });
    it('a denied request is shown as denied', async () => {
      const r = await request(app).post('/api/v1/me/abha/records/pull').set(me()).send({ hipId: 'UPUMS-TEST-HIP', hiTypes: ['Prescription'] });
      await drain();
      const row = await prisma.abdmConsentRequest.findUnique({ where: { id: r.body.data.id } });
      const d = await request(app).post(`/api/v1/me/abha/consents/requests/${row!.consentRequestId}/deny`).set(me()).send({ reason: 'Not now' });
      expect(d.status).toBe(200);
      await new Promise((res) => setTimeout(res, 300));
      await drain();
      expect((await prisma.abdmConsentRequest.findUnique({ where: { id: r.body.data.id } }))?.status).toBe('DENIED');
      const l = await request(app).get('/api/v1/me/abha/consents/requests?status=DENIED').set(me());
      expect(l.body.data.some((x: any) => x.id === row!.consentRequestId)).toBe(true);
    });
  });

  describe('P3: subscriptions and auto-approval', () => {
    let subRequestId = '';
    let subscriptionId = '';
    it('lists a subscription request from another HIU', async () => {
      const r = await request(app).get('/api/v1/me/abha/subscriptions/requests').set(asRamesh());
      const s = r.body.data.find((x: any) => x.hiu.id === OTHER_HIU.id);
      expect(s).toMatchObject({ status: 'REQUESTED', categories: ['LINK', 'DATA'] });
      subRequestId = s.id;
    });
    it('grants it for chosen record types, with auto-approval', async () => {
      const bad = await request(app).post(`/api/v1/me/abha/subscriptions/requests/${subRequestId}/approve`).set(asRamesh()).send({ hiTypes: ['OPConsultation'], categories: [], dateFrom: '2020-01-01', dateTo: '2030-01-01' });
      expect(bad.status).toBe(400);
      const r = await request(app)
        .post(`/api/v1/me/abha/subscriptions/requests/${subRequestId}/approve`)
        .set(asRamesh())
        .send({ allHips: true, hiTypes: ['OPConsultation', 'Prescription'], categories: ['LINK', 'DATA'], dateFrom: '2020-01-01T00:00:00.000Z', dateTo: '2030-12-31T00:00:00.000Z', autoApprove: true });
      expect(r.status).toBe(200);
      subscriptionId = r.body.data.subscriptionId;
      expect(r.body.data.autoApprovalId).toBeTruthy();
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith(`/subscription-requests/v3/${subRequestId}/approve`))!;
      expect(sent.body).toMatchObject({ isApplicableForAllHIPs: true, includedSources: [{ hiTypes: ['OPConsultation', 'Prescription'], categories: ['LINK', 'DATA'] }] });
      const aa = [...abdm.phr.autoApprovals.values()].find((a) => a.id === r.body.data.autoApprovalId)!;
      expect(aa).toMatchObject({ hiuId: OTHER_HIU.id, active: true });
      const dis = await request(app).post(`/api/v1/me/abha/auto-approvals/${aa.id}/disable`).set(asRamesh());
      expect(dis.status).toBe(200);
      expect(aa.active).toBe(false);
    });
    it('edits, disables and re-enables the subscription', async () => {
      const e = await request(app).put(`/api/v1/me/abha/subscriptions/${subscriptionId}`).set(asRamesh()).send({ allHips: false, hipIds: [OTHER_HIP.id], hiTypes: ['DiagnosticReport'], categories: ['DATA'], dateFrom: '2022-01-01T00:00:00.000Z', dateTo: '2028-01-01T00:00:00.000Z' });
      expect(e.status).toBe(200);
      expect(e.body.data.sources[0]).toMatchObject({ hip: { id: OTHER_HIP.id }, hiTypes: ['DiagnosticReport'], categories: ['DATA'] });
      expect((await request(app).post(`/api/v1/me/abha/subscriptions/${subscriptionId}/disable`).set(asRamesh())).status).toBe(200);
      expect((await request(app).get(`/api/v1/me/abha/subscriptions/${subscriptionId}`).set(asRamesh())).body.data.status).toBe('DISABLED');
      expect((await request(app).post(`/api/v1/me/abha/subscriptions/${subscriptionId}/enable`).set(asRamesh())).status).toBe(200);
    });
  });

  describe('P4: health locker', () => {
    it('lists the lockers and sets this hospital up as the person’s locker', async () => {
      const av = await request(app).get('/api/v1/me/abha/lockers/available').set(me());
      expect(av.body.data[0]).toMatchObject({ id: 'UPUMS-TEST-HIP', ours: true });
      const s = await request(app).post('/api/v1/me/abha/lockers/setup').set(me());
      expect(s.status).toBe(201);
      expect(s.body.data.consentAutoApprovalId).toBeTruthy();
      expect(s.body.data.subscription.status).toBe('SENDING');
      await drain();
      await new Promise((res) => setTimeout(res, 300));
      await drain();
      const sub = await prisma.abdmSubscription.findFirst({ where: { patientId, abhaAddress: newAddress } });
      expect(sub).toMatchObject({ status: 'GRANTED' });
      expect(sub!.subscriptionId).toBeTruthy();
      const mine = await request(app).get('/api/v1/me/abha/lockers').set(me());
      expect(mine.body.data[0]).toMatchObject({ lockerId: 'UPUMS-TEST-HIP', active: true });
      const set = await request(app).get('/api/v1/me/abha/lockers/UPUMS-TEST-HIP').set(me());
      expect(set.body.data.subscriptions[0].status).toBe('GRANTED');
      expect(set.body.data.autoApprovals[0].active).toBe(true);
    });
    it('a LINK notification is fetched and stored without the person doing anything', async () => {
      const before = (await request(app).get('/api/v1/me/abha/records').set(me())).body.data.records.length;
      const n = await abdm.phr.event(newAddress, 'LINK', [{ patientReference: patientId, careContextReference: ccRef }], 'OPConsultation');
      expect(n).toBe(1);
      await drain();
      await new Promise((res) => setTimeout(res, 400));
      await drain();
      await new Promise((res) => setTimeout(res, 300));
      await drain();
      const sub = await prisma.abdmSubscription.findFirst({ where: { patientId, abhaAddress: newAddress } });
      expect(sub?.events).toBe(1);
      expect(abdm.received.some((r) => r.path.endsWith('/subscription-requests/v3/hiu/care-context/on-notify'))).toBe(true);
      const req = await prisma.abdmConsentRequest.findFirst({ where: { patientId, source: 'SUBSCRIPTION' } });
      expect(req?.status).toBe('GRANTED');
      const recs = (await request(app).get('/api/v1/me/abha/records').set(me())).body.data.records;
      expect(recs.length).toBe(before + 1);
    });
    it('a DATA notification reuses the granted consent', async () => {
      const consents = await prisma.abdmConsentRequest.count({ where: { patientId } });
      await abdm.phr.event(newAddress, 'DATA', [{ patientReference: patientId, careContextReference: ccRef }], 'OPConsultation');
      await drain();
      expect(await prisma.abdmConsentRequest.count({ where: { patientId } })).toBe(consents);
      expect(await prisma.integrationMessage.count({ where: { dedupeKey: { startsWith: 'abdm-hireq-sub:' } } })).toBeGreaterThan(0);
    });
  });
});
