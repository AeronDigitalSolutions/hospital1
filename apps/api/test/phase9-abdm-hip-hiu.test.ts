/**
 * ABDM milestones 2 (HIP) and 3 (HIU) against the mock gateway. In the HIU tests the mock
 * relays our own consent and health-information requests back to our HIP endpoints, so the
 * whole exchange — consent, encrypted push, decryption — runs end to end.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import http, { type Server } from 'node:http';
import { randomUUID, randomInt } from 'node:crypto';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { runOnce } from '../src/modules/integrations/outbox.js';
import { resetAbdmClientCache } from '../src/modules/integrations/abdm/client.js';
import { setDataPushUrlForTests, eraseExpiredHealthData } from '../src/modules/integrations/abdm/hiu.service.js';
import * as fidelius from '../src/modules/integrations/abdm/fidelius.js';
import { consoleSmsProvider } from '../src/services/sms/sms.service.js';
import { startAbdmMock, type AbdmMock } from './mocks/abdm-mock.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function drain(rounds = 15) {
  for (let i = 0; i < rounds; i++) {
    await prisma.integrationMessage.updateMany({ where: { status: { in: ['PENDING', 'FAILED'] } }, data: { nextAttemptAt: new Date() } });
    const n = await runOnce(50);
    await new Promise((r) => setTimeout(r, 150));
    const waiting = await prisma.integrationMessage.count({ where: { status: { in: ['PENDING', 'FAILED', 'IN_PROGRESS', 'AWAITING_CALLBACK'] } } });
    if (!n && !waiting) return;
  }
}

describe('Phase 9: ABDM HIP (M2) and HIU (M3)', () => {
  let desk = '', doctor = '', cashier = '';
  let server: Server;
  let abdm: AbdmMock;
  const tag = randomUUID().slice(0, 6);
  const mobile = `9${String(randomInt(100000000, 999999999))}`;
  const last = `Q${tag.replace(/[^a-z]/g, 'x')}`;
  const abhaAddress = `kavita.${tag}@sbx`;
  let patientId = '';
  let encounterId = '';
  let ccRef = '';

  /** Last gateway reply on `suffix` that answers `requestId`. */
  const reply = (suffix: string, requestId: string) =>
    [...abdm.received].reverse().find((r) => r.path.endsWith(suffix) && (r.body?.response?.requestId === requestId));
  const discover = async (patient: Record<string, unknown>) => {
    const rid = randomUUID();
    const transactionId = randomUUID();
    expect(await abdm.gatewayCall('/api/v3/hip/patient/care-context/discover', { transactionId, patient }, { requestId: rid })).toBe(202);
    await drain();
    return { rid, transactionId, body: reply('/care-context/on-discover', rid)?.body };
  };

  beforeAll(async () => {
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p9_desk' });
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: 'usr_doctor_sharma', username: 'dr.sharma' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p9_cashier' });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as { port: number }).port;
    abdm = await startAbdmMock({ port: 4620, bridgeUrl: `http://127.0.0.1:${port}/api/v1/abdm` });
    setDataPushUrlForTests(`http://127.0.0.1:${port}/api/v1/abdm/hiu/data-push`);
    resetAbdmClientCache();

    // A patient with no ABHA on file and one finished OPD visit.
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({ firstName: 'Kavita', lastName: last, gender: 'FEMALE', dateOfBirth: '1988-03-09', contacts: [{ type: 'PHONE', value: mobile, isPrimary: true }], identifiers: [] });
    expect(p.status).toBe(201);
    patientId = p.body.data.id;
    const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Cough and fever' });
    encounterId = enc.body.data.id;
    await request(app).post(`/api/v1/opd/encounters/${encounterId}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'J06.9', name: 'Upper respiratory infection' });
    expect((await request(app).post(`/api/v1/opd/encounters/${encounterId}/complete`).set(auth(doctor)).send({ advice: 'Fluids' })).status).toBe(200);
    ccRef = `consultation:${encounterId}`;
    await drain();
  });

  afterAll(async () => {
    setDataPushUrlForTests(null);
    await abdm?.close();
    await new Promise((r) => server?.close(r));
  });

  describe('M2: discovery and user-initiated linking', () => {
    let transactionId = '';

    it('finds the patient by verified mobile and demographics, offering records grouped by type', async () => {
      const d = await discover({ id: abhaAddress, name: `Kavita ${last}`, gender: 'F', yearOfBirth: 1988, verifiedIdentifiers: [{ type: 'MOBILE', value: mobile }], unverifiedIdentifiers: [] });
      expect(d.body?.error).toBeUndefined();
      expect(d.body.transactionId).toBe(d.transactionId);
      expect(d.body.matchedBy).toEqual(['MOBILE']);
      const group = d.body.patient.find((g: any) => g.hiType === 'OPConsultation');
      expect(group.referenceNumber).toBe(patientId);
      expect(group.careContexts.map((c: any) => c.referenceNumber)).toContain(ccRef);
      expect(group.count).toBe(group.careContexts.length);
      transactionId = d.transactionId;
    });

    it('a name that does not match is not found (no guessing)', async () => {
      const d = await discover({ id: `other.${tag}@sbx`, name: 'Somebody Else', gender: 'F', yearOfBirth: 1988, verifiedIdentifiers: [{ type: 'MOBILE', value: mobile }] });
      expect(d.body.error.code).toBe('ABDM-1010');
    });

    it('age within five years still matches; further apart does not', async () => {
      const near = await discover({ id: abhaAddress, name: `Kavita ${last}`, gender: 'F', yearOfBirth: 1992, verifiedIdentifiers: [{ type: 'MOBILE', value: mobile }] });
      expect(near.body?.error).toBeUndefined();
      const far = await discover({ id: abhaAddress, name: `Kavita ${last}`, gender: 'F', yearOfBirth: 1995, verifiedIdentifiers: [{ type: 'MOBILE', value: mobile }] });
      expect(far.body.error.code).toBe('ABDM-1010');
    });

    it('a new record for a patient without ABHA sends the deep-link SMS automatically, once a day', async () => {
      const msgs = await prisma.integrationMessage.findMany({ where: { patientId, kind: 'ABDM_DEEPLINK_SMS' } });
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.status).toBe('SUCCEEDED');
      expect(abdm.received.some((x) => x.path.endsWith('/links/sms/notify2') && x.body.notification.phoneNo === mobile)).toBe(true);
    });

    it('init refuses records that were not offered', async () => {
      const rid = randomUUID();
      await abdm.gatewayCall('/api/v3/hip/link/care-context/init', { transactionId, abhaAddress, patient: [{ referenceNumber: patientId, careContexts: [{ referenceNumber: 'consultation:not-yours' }], hiType: 'OPConsultation', count: 1 }] }, { requestId: rid });
      await drain();
      expect(reply('/link/care-context/on-init', rid)?.body.error.code).toBe('ABDM-1012');
    });

    let linkRef = '';
    let otp = '';
    it('init sends an OTP to the registered mobile and answers with a link reference', async () => {
      const d = await discover({ id: abhaAddress, name: `Kavita ${last}`, gender: 'F', yearOfBirth: 1988, verifiedIdentifiers: [{ type: 'MOBILE', value: mobile }] });
      transactionId = d.transactionId;
      const before = consoleSmsProvider.sent.length;
      const rid = randomUUID();
      await abdm.gatewayCall('/api/v3/hip/link/care-context/init', { transactionId, abhaAddress, patient: [{ referenceNumber: patientId, careContexts: [{ referenceNumber: ccRef }], hiType: 'OPConsultation', count: 1 }] }, { requestId: rid });
      await drain();
      const b = reply('/link/care-context/on-init', rid)?.body;
      expect(b.error).toBeUndefined();
      expect(b.transactionId).toBe(transactionId);
      expect(b.link.authenticationType).toBe('DIRECT');
      expect(b.link.meta.communicationMedium).toBe('MOBILE');
      expect(b.link.meta.communicationHint).toBe(`******${mobile.slice(-4)}`);
      linkRef = b.link.referenceNumber;
      const sms = consoleSmsProvider.sent.slice(before).find((s) => s.phone === mobile);
      expect(sms?.code).toMatch(/^\d{6}$/);
      otp = sms!.code;
      // The OTP is stored only as a hash.
      const lr = await prisma.abdmLinkRequest.findUnique({ where: { transactionId } });
      expect(lr?.otpHash).not.toContain(otp);
    });

    it('a wrong OTP is refused; the right one links the records and remembers the ABHA address', async () => {
      const bad = randomUUID();
      await abdm.gatewayCall('/api/v3/hip/link/care-context/confirm', { confirmation: { linkRefNumber: linkRef, token: otp === '000000' ? '111111' : '000000' } }, { requestId: bad });
      await drain();
      expect(reply('/link/care-context/on-confirm', bad)?.body.error.code).toBe('ABDM-1017');

      const rid = randomUUID();
      await abdm.gatewayCall('/api/v3/hip/link/care-context/confirm', { confirmation: { linkRefNumber: linkRef, token: otp } }, { requestId: rid });
      await drain();
      const b = reply('/link/care-context/on-confirm', rid)?.body;
      expect(b.error).toBeUndefined();
      expect(b.patient[0].careContexts.map((c: any) => c.referenceNumber)).toEqual([ccRef]);
      const cc = await prisma.abdmCareContext.findUnique({ where: { referenceNumber: ccRef } });
      expect(cc?.status).toBe('LINKED');
      expect(cc?.abhaAddress).toBe(abhaAddress);
      const ident = await prisma.patientIdentifier.findFirst({ where: { patientId, type: 'ABHA_ADDRESS' } });
      expect(ident?.value).toBe(abhaAddress);
    });

    it('the link reference cannot be replayed, and linked records are not offered again', async () => {
      const rid = randomUUID();
      await abdm.gatewayCall('/api/v3/hip/link/care-context/confirm', { confirmation: { linkRefNumber: linkRef, token: otp } }, { requestId: rid });
      await drain();
      expect(reply('/link/care-context/on-confirm', rid)?.body.error).toBeTruthy();
      const d = await discover({ id: abhaAddress, name: `Kavita ${last}`, gender: 'F', yearOfBirth: 1988 });
      expect(d.body.error?.message ?? '').toMatch(/no new records/i);
    });
  });

  describe('M2: consent and encrypted data transfer', () => {
    const consentId = randomUUID();
    let pushes: any[] = [];
    let sink: Server;
    let sinkUrl = '';
    const hiu = fidelius.generateKeyMaterial();

    beforeAll(async () => {
      sink = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => (raw += c));
        req.on('end', () => {
          pushes.push(JSON.parse(raw));
          res.writeHead(202).end();
        });
      });
      await new Promise<void>((r) => sink.listen(0, '127.0.0.1', () => r()));
      sinkUrl = `http://127.0.0.1:${(sink.address() as { port: number }).port}/push`;
    });
    afterAll(async () => {
      await new Promise((r) => sink.close(r));
    });

    const hiRequest = async (keyValue = hiu.x509PublicKey, id = consentId) => {
      const rid = randomUUID();
      const transactionId = randomUUID();
      await abdm.gatewayCall(
        '/api/v3/hip/health-information/request',
        {
          transactionId,
          hiRequest: {
            consent: { id },
            dateRange: { from: '2020-01-01T00:00:00.000Z', to: new Date(Date.now() + 86_400_000).toISOString() },
            dataPushUrl: sinkUrl,
            keyMaterial: { cryptoAlg: 'ECDH', curve: 'Curve25519', dhPublicKey: { expiry: new Date(Date.now() + 86_400_000).toISOString(), parameters: 'Curve25519/32byte random key', keyValue }, nonce: hiu.nonce },
          },
        },
        { requestId: rid }
      );
      await drain();
      return { rid, transactionId, ack: reply('/health-information/hip/on-request', rid)?.body };
    };

    it('stores a granted consent and acknowledges it', async () => {
      const rid = randomUUID();
      await abdm.gatewayCall(
        '/api/v3/consent/request/hip/notify',
        {
          notification: {
            status: 'GRANTED',
            consentId,
            signature: 'sig',
            consentDetail: {
              consentId,
              patient: { id: abhaAddress },
              hip: { id: 'UPUMS-TEST-HIP' },
              hiu: { id: 'OTHER-HIU' },
              careContexts: [{ patientReference: patientId, careContextReference: ccRef }, { patientReference: patientId, careContextReference: 'lab:not-linked' }],
              hiTypes: ['OPConsultation'],
              purpose: { code: 'CAREMGT', text: 'Care Management' },
              permission: { accessMode: 'VIEW', dateRange: { from: '2020-01-01T00:00:00.000Z', to: new Date().toISOString() }, dataEraseAt: new Date(Date.now() + 7 * 86_400_000).toISOString() },
            },
          },
        },
        { requestId: rid }
      );
      await drain();
      expect(reply('/consent/v3/request/hip/on-notify', rid)?.body.acknowledgement).toEqual({ status: 'OK', consentId });
      const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIP', consentId } } });
      expect(c?.status).toBe('GRANTED');
      expect(c?.patientId).toBe(patientId);
    });

    it('refuses a request with a key that is not on the curve', async () => {
      const raw = Buffer.from(hiu.publicKey, 'base64');
      raw[64] ^= 1;
      const r = await hiRequest(raw.toString('base64'));
      expect(r.ack.error.message).toMatch(/Curve25519/);
    });

    it('acknowledges, pushes encrypted FHIR documents and reports per record', async () => {
      pushes = [];
      const r = await hiRequest();
      expect(r.ack.hiRequest).toEqual({ transactionId: r.transactionId, sessionStatus: 'ACKNOWLEDGED' });
      expect(pushes).toHaveLength(1);
      const push = pushes[0];
      expect(push.transactionId).toBe(r.transactionId);
      expect(push.keyMaterial.curve).toBe('Curve25519');
      expect(push.entries).toHaveLength(1);
      const e = push.entries[0];
      expect(e.careContextReference).toBe(ccRef);
      expect(e.media).toBe('application/fhir+json');
      expect(e.content).not.toContain('Kavita');
      const plain = fidelius.decrypt({ encryptedData: e.content, requesterNonce: hiu.nonce, senderNonce: push.keyMaterial.nonce, requesterPrivateKey: hiu.privateKey, senderPublicKey: push.keyMaterial.dhPublicKey.keyValue });
      const bundle = JSON.parse(plain);
      expect(bundle.resourceType).toBe('Bundle');
      expect(bundle.type).toBe('document');
      expect(bundle.entry[0].resource.resourceType).toBe('Composition');
      const notify = [...abdm.received].reverse().find((x) => x.path.endsWith('/data-flow/v3/health-information/notify') && x.body.notification.transactionId === r.transactionId);
      const sn = notify!.body.notification.statusNotification;
      expect(sn.sessionStatus).toBe('TRANSFERRED');
      expect(sn.statusResponses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ careContextReference: ccRef, hiStatus: 'DELIVERED' }),
          expect.objectContaining({ careContextReference: 'lab:not-linked', hiStatus: 'ERRORED' }),
        ])
      );
    });

    it('an unknown or revoked consent gets nothing', async () => {
      expect((await hiRequest(hiu.x509PublicKey, randomUUID())).ack.error.message).toMatch(/not found/);
      await abdm.gatewayCall('/api/v3/consent/request/hip/notify', { notification: { status: 'REVOKED', consentId } });
      await drain();
      pushes = [];
      const r = await hiRequest();
      expect(r.ack.error.message).toMatch(/revoked/);
      expect(pushes).toHaveLength(0);
    });

    it('the desk can send the ABHA deep-link SMS', async () => {
      expect((await request(app).post(`/api/v1/abdm/patients/${patientId}/deep-link`).set(auth(cashier))).status).toBe(403);
      const r = await request(app).post(`/api/v1/abdm/patients/${patientId}/deep-link`).set(auth(desk));
      expect(r.status).toBe(202);
      await drain();
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/links/sms/notify2'));
      expect(sent?.body.notification.phoneNo).toBe(mobile);
      const m = await prisma.integrationMessage.findUnique({ where: { id: r.body.data.messageId } });
      expect(m?.status).toBe('SUCCEEDED');
    });
  });

  describe('M3: requesting records from other facilities', () => {
    let crId = '';
    let consentRequestId = '';
    let artefactId = '';

    it('checks the request and needs clinical access', async () => {
      const base = { patientId, hiTypes: ['OPConsultation'], from: '2020-01-01', to: new Date().toISOString().slice(0, 10) };
      expect((await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(cashier)).send(base)).status).toBe(403);
      expect((await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ ...base, hiTypes: [] })).status).toBe(400);
      expect((await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ ...base, to: '2099-01-01' })).status).toBe(400);
      expect((await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ ...base, purpose: 'NOPE' })).status).toBe(400);
    });

    it('sends the consent request as the HIU and records the consent request id', async () => {
      const r = await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ patientId, hiTypes: ['OPConsultation', 'Prescription'], from: '2020-01-01', to: new Date().toISOString().slice(0, 10), purpose: 'CAREMGT', expiryDays: 7 });
      expect(r.status).toBe(201);
      crId = r.body.data.id;
      await drain();
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/consent/v3/request/init'))!;
      expect(sent.headers['x-hiu-id']).toBe('UPUMS-TEST-HIP');
      expect(sent.body.consent.patient.id).toBe(abhaAddress);
      expect(sent.body.consent.permission.accessMode).toBe('VIEW');
      expect(sent.body.consent.hiTypes).toEqual(['OPConsultation', 'Prescription']);
      const row = await prisma.abdmConsentRequest.findUnique({ where: { id: crId } });
      expect(row?.status).toBe('REQUESTED');
      consentRequestId = row!.consentRequestId!;
      expect(consentRequestId).toBeTruthy();
    });

    it('status can be refreshed from the consent manager', async () => {
      expect((await request(app).post(`/api/v1/abdm/hiu/consent-requests/${crId}/refresh`).set(auth(doctor))).status).toBe(200);
      await drain();
      expect(abdm.received.some((x) => x.path.endsWith('/consent/v3/request/status') && x.body.consentRequestId === consentRequestId)).toBe(true);
    });

    it('when the patient grants it, fetches the artefact, requests data, and decrypts what the HIP pushes', async () => {
      artefactId = await abdm.grant(consentRequestId, [{ patientReference: patientId, careContextReference: ccRef }]);
      await drain(25);
      const req = await prisma.abdmConsentRequest.findUnique({ where: { id: crId } });
      expect(req?.status).toBe('GRANTED');
      const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIU', consentId: artefactId } }, include: { records: true } });
      expect(c?.status).toBe('GRANTED');
      expect(c?.transferStatus).toBe('TRANSFERRED');
      expect(c?.keyPrivate).toBeNull(); // the transfer key is thrown away
      expect(c?.records).toHaveLength(1);
      expect(c?.records[0].checksumOk).toBe(true);
      expect((c?.records[0].content as any).resourceType).toBe('Bundle');
      // HIU acknowledged the notification and reported the transfer.
      expect(abdm.received.some((x) => x.path.endsWith('/consent/v3/request/hiu/on-notify') && x.body.acknowledgement[0].consentId === artefactId)).toBe(true);
      const t = abdm.transfers.find((x) => x.consentId === artefactId)!;
      const hiuNotify = abdm.received.find((x) => x.path.endsWith('/health-information/notify') && x.body.notification.transactionId === t.transactionId && x.body.notification.notifier.type === 'HIU');
      expect(hiuNotify?.body.notification.statusNotification.sessionStatus).toBe('TRANSFERRED');
    });

    it('the doctor sees a readable summary and can open the full document', async () => {
      const r = await request(app).get(`/api/v1/abdm/hiu/patients/${patientId}`).set(auth(doctor));
      expect(r.status).toBe(200);
      expect(r.body.data.requests[0].status).toBe('GRANTED');
      const rec = r.body.data.records[0];
      expect(rec.summary.title).toMatch(/consultation/i);
      expect(JSON.stringify(rec.summary.sections)).toMatch(/respiratory/i);
      const one = await request(app).get(`/api/v1/abdm/hiu/records/${rec.id}`).set(auth(doctor));
      expect(one.body.data.bundle.type).toBe('document');
      expect((await request(app).get(`/api/v1/abdm/hiu/records/${rec.id}`).set(auth(cashier))).status).toBe(403);
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'ABDM_EXTERNAL_RECORD_OPENED', resourceId: patientId } });
      expect(audit).toBeTruthy();
    });

    it('pushes for unknown transactions, or that do not decrypt, store nothing', async () => {
      const bad = await request(app).post('/api/v1/abdm/hiu/data-push').send({ transactionId: randomUUID(), entries: [], keyMaterial: {} });
      expect(bad.status).toBe(404);
      const before = await prisma.abdmHealthRecord.count();
      // A transaction we started, but content encrypted for someone else's key.
      const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIU', consentId: artefactId } } });
      const k = fidelius.generateKeyMaterial();
      const stranger = fidelius.generateKeyMaterial();
      await prisma.abdmConsent.update({ where: { id: c!.id }, data: { keyPrivate: k.privateKey, keyNonce: k.nonce, transactionId: `t-${tag}` } });
      const content = fidelius.encrypt({ plaintext: '{"resourceType":"Bundle"}', senderNonce: stranger.nonce, requesterNonce: stranger.nonce, senderPrivateKey: stranger.privateKey, requesterPublicKey: stranger.publicKey });
      const r = await request(app).post('/api/v1/abdm/hiu/data-push').send({ transactionId: `t-${tag}`, pageNumber: 1, pageCount: 1, entries: [{ content, careContextReference: 'x', media: 'application/fhir+json', checksum: '0' }], keyMaterial: { dhPublicKey: { keyValue: stranger.publicKey }, nonce: stranger.nonce } });
      expect(r.status).toBe(202);
      expect(r.body.stored).toBe(0);
      expect(await prisma.abdmHealthRecord.count()).toBe(before);
    });

    it('revoking the consent erases the received records', async () => {
      await abdm.revoke(artefactId);
      await drain();
      const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIU', consentId: artefactId } }, include: { records: true } });
      expect(c?.status).toBe('REVOKED');
      expect(c?.records).toHaveLength(0);
      const hip = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIP', consentId: artefactId } } });
      expect(hip?.status).toBe('REVOKED');
    });

    it('a denied request is shown as denied', async () => {
      const r = await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ patientId, hiTypes: ['DiagnosticReport'], from: '2020-01-01', to: new Date().toISOString().slice(0, 10) });
      await drain();
      const row = await prisma.abdmConsentRequest.findUnique({ where: { id: r.body.data.id } });
      await abdm.deny(row!.consentRequestId!);
      await drain();
      expect((await prisma.abdmConsentRequest.findUnique({ where: { id: r.body.data.id } }))?.status).toBe('DENIED');
    });

    it('accepts all eight health-information types and a short (2-minute) consent expiry', async () => {
      const opts = await request(app).get('/api/v1/abdm/hiu/options').set(auth(doctor));
      expect(opts.body.data.hiTypes).toHaveLength(8);
      expect(opts.body.data.hiTypes).toContain('Invoice');
      const r = await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ patientId, hiTypes: opts.body.data.hiTypes, from: '2020-01-01', to: new Date().toISOString().slice(0, 10), expiryMinutes: 2 });
      expect(r.status).toBe(201);
      const left = new Date(r.body.data.dataEraseAt).getTime() - Date.now();
      expect(left).toBeGreaterThan(60_000);
      expect(left).toBeLessThanOrEqual(120_000);
      await drain();
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/consent/v3/request/init'))!;
      expect(sent.body.consent.hiTypes).toContain('Invoice');
    });

    it('records are erased once the consent’s data-erase time passes', async () => {
      const r = await request(app).post('/api/v1/abdm/hiu/consent-requests').set(auth(doctor)).send({ patientId, hiTypes: ['OPConsultation'], from: '2020-01-01', to: new Date().toISOString().slice(0, 10) });
      await drain();
      const row = await prisma.abdmConsentRequest.findUnique({ where: { id: r.body.data.id } });
      const id = await abdm.grant(row!.consentRequestId!, [{ patientReference: patientId, careContextReference: ccRef }]);
      await drain(25);
      const c = await prisma.abdmConsent.findUnique({ where: { role_consentId: { role: 'HIU', consentId: id } }, include: { records: true } });
      expect(c?.records).toHaveLength(1);
      await prisma.abdmConsent.update({ where: { id: c!.id }, data: { dataEraseAt: new Date(Date.now() - 1000) } });
      expect(await eraseExpiredHealthData()).toBeGreaterThanOrEqual(1);
      expect(await prisma.abdmHealthRecord.count({ where: { consentRowId: c!.id } })).toBe(0);
    });
  });
});
