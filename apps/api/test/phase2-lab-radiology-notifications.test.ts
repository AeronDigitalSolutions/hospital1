import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { computeFlag } from '../src/modules/lab/lab.service.js';
import { sentPushes } from '../src/modules/notifications/notifications.service.js';
import { consoleSmsProvider } from '../src/services/sms/sms.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Phase 2: lab, radiology, notifications', () => {
  let doctor = '';
  let desk = '';
  let labTech1 = '';
  let labTech2 = '';
  let radiologist = '';
  let patientToken = '';
  let patientId = '';
  let encounterId = '';
  let labOrderId = '';
  const phone = '+919415099001';

  beforeAll(async () => {
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: 'p2_doctor' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p2_desk' });
    labTech1 = await authService.createTestToken(SYSTEM_ROLES.LAB_TECHNICIAN, { id: 'p2_lab1' });
    labTech2 = await authService.createTestToken(SYSTEM_ROLES.LAB_TECHNICIAN, { id: 'p2_lab2' });
    radiologist = await authService.createTestToken(SYSTEM_ROLES.RADIOLOGIST, { id: 'p2_rad' });

    const p = await request(app)
      .post('/api/v1/patients')
      .set(auth(desk))
      .send({ firstName: 'Rekha', lastName: 'Mishra', gender: 'FEMALE', dateOfBirth: '1975-08-20', contacts: [{ type: 'PHONE', value: phone, isPrimary: true }], identifiers: [] });
    patientId = p.body.data.id;

    // Patient signs in to the app and registers a push token
    await request(app).post('/api/v1/auth/patient/otp/request').send({ phone });
    const code = [...consoleSmsProvider.sent].reverse().find((s) => s.phone === phone)!.code;
    const v = await request(app).post('/api/v1/auth/patient/otp/verify').send({ phone, code });
    const link = await request(app).post('/api/v1/auth/patient/link').send({ registrationToken: v.body.data.registrationToken, patientId, dateOfBirth: '1975-08-20' });
    patientToken = link.body.data.tokens.accessToken;
    const reg = await request(app).post('/api/v1/me/push-tokens').set(auth(patientToken)).send({ token: 'ExponentPushToken[p2-test-device]', platform: 'android' });
    expect(reg.status).toBe(201);

    const enc = await request(app)
      .post('/api/v1/encounters')
      .set(auth(doctor))
      .send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Fatigue' });
    encounterId = enc.body.data.id;
  });

  describe('Result flagging', () => {
    const t = { refLow: 12, refHigh: 17, criticalLow: 7, criticalHigh: 20, refText: null };
    it.each([
      ['13.5', 'NORMAL'],
      ['11.2', 'LOW'],
      ['18', 'HIGH'],
      ['6.1', 'CRITICAL_LOW'],
      ['21', 'CRITICAL_HIGH'],
    ])('%s -> %s', (value, flag) => expect(computeFlag(value, t).flag).toBe(flag));
    it('text results compare with the expected text', () => {
      expect(computeFlag('Nil', { refLow: null, refHigh: null, criticalLow: null, criticalHigh: null, refText: 'Nil' }).flag).toBe('NORMAL');
      expect(computeFlag('++', { refLow: null, refHigh: null, criticalLow: null, criticalHigh: null, refText: 'Nil' }).flag).toBe('ABNORMAL');
    });
  });

  describe('Lab workflow', () => {
    it('doctor sees the test catalogue with reference ranges', async () => {
      const res = await request(app).get('/api/v1/opd/catalogue').set(auth(doctor));
      expect(res.status).toBe(200);
      const cbc = res.body.data.lab.find((t: any) => t.id === 'inv-cbc');
      expect(cbc.parameters[0]).toMatchObject({ name: 'Haemoglobin', unit: 'g/dL', referenceRange: '12 - 17' });
      expect(res.body.data.imaging.some((t: any) => t.id === 'inv-cxr-pa')).toBe(true);
    });

    it('doctor orders CBC and KFT; imaging tests are rejected as lab orders', async () => {
      const bad = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cxr-pa'] });
      expect(bad.status).toBe(400);
      const res = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cbc', 'inv-kft'], urgency: 'URGENT' });
      expect(res.status).toBe(201);
      expect(res.body.data.orderNumber).toMatch(/^LAB-\d{4}-\d{6}$/);
      expect(res.body.data.items).toHaveLength(2);
      labOrderId = res.body.data.id;
    });

    it('nurses and doctors cannot enter lab results', async () => {
      const order = await prisma.labOrderItem.findFirst({ where: { labOrderId } });
      const res = await request(app).put(`/api/v1/lab/items/${order!.id}/results`).set(auth(doctor)).send({ results: [{ parameter: 'Haemoglobin', value: '13' }] });
      expect(res.status).toBe(403);
    });

    it('order appears on the lab worklist; results cannot be entered before collection', async () => {
      const wl = await request(app).get('/api/v1/lab/worklist').set(auth(labTech1));
      expect(wl.body.data.map((o: any) => o.id)).toContain(labOrderId);
      const item = await prisma.labOrderItem.findFirst({ where: { labOrderId } });
      const early = await request(app).put(`/api/v1/lab/items/${item!.id}/results`).set(auth(labTech1)).send({ results: [{ parameter: 'Haemoglobin', value: '13' }] });
      expect(early.status).toBe(409);
    });

    it('sample collection issues unique barcodes', async () => {
      const res = await request(app).post(`/api/v1/lab/orders/${labOrderId}/collect`).set(auth(labTech1)).send({});
      expect(res.status).toBe(200);
      const codes = res.body.data.items.map((i: any) => i.sampleBarcode);
      expect(codes.every((c: string) => /^\d{9}$/.test(c))).toBe(true);
      expect(new Set(codes).size).toBe(2);
      const byBarcode = await request(app).get(`/api/v1/lab/worklist?search=${codes[0]}`).set(auth(labTech1));
      expect(byBarcode.body.data[0].id).toBe(labOrderId);
    });

    it('results are flagged from the template', async () => {
      const cbc = await prisma.labOrderItem.findFirst({ where: { labOrderId, investigationId: 'inv-cbc' } });
      const res = await request(app)
        .put(`/api/v1/lab/items/${cbc!.id}/results`)
        .set(auth(labTech1))
        .send({ results: [
          { parameter: 'haemoglobin', value: '6.4' },
          { parameter: 'Total leucocyte count', value: '8200' },
          { parameter: 'Platelet count', value: '120000' },
        ] });
      expect(res.status).toBe(200);
      const item = res.body.data.items.find((i: any) => i.id === cbc!.id);
      expect(item.status).toBe('RESULTED');
      expect(item.results.find((r: any) => r.parameter === 'Haemoglobin')).toMatchObject({ flag: 'CRITICAL_LOW', unit: 'g/dL' });
      expect(item.results.find((r: any) => r.parameter === 'Platelet count').flag).toBe('LOW');
    });

    it('patients cannot see results that are not verified yet', async () => {
      const res = await request(app).get('/api/v1/me/reports').set(auth(patientToken));
      const order = res.body.data.lab.find((o: any) => o.id === labOrderId);
      expect(order.items.every((i: any) => i.results.length === 0)).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain('6.4');
    });

    it('the person who entered results cannot verify them', async () => {
      const cbc = await prisma.labOrderItem.findFirst({ where: { labOrderId, investigationId: 'inv-cbc' } });
      const res = await request(app).post(`/api/v1/lab/items/${cbc!.id}/verify`).set(auth(labTech1));
      expect(res.status).toBe(403);
    });

    it('verifying a critical result alerts the ordering doctor', async () => {
      const cbc = await prisma.labOrderItem.findFirst({ where: { labOrderId, investigationId: 'inv-cbc' } });
      const res = await request(app).post(`/api/v1/lab/items/${cbc!.id}/verify`).set(auth(labTech2));
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('IN_PROGRESS'); // KFT still pending

      const n = await request(app).get('/api/v1/notifications').set(auth(doctor));
      const alert = n.body.data.find((x: any) => x.kind === 'CRITICAL_LAB_RESULT');
      expect(alert.body).toContain('Haemoglobin 6.4');
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'CRITICAL_LAB_RESULT', resourceId: cbc!.id } });
      expect(audit).toBeTruthy();
    });

    it('verified results cannot be edited', async () => {
      const cbc = await prisma.labOrderItem.findFirst({ where: { labOrderId, investigationId: 'inv-cbc' } });
      const res = await request(app).put(`/api/v1/lab/items/${cbc!.id}/results`).set(auth(labTech1)).send({ results: [{ parameter: 'Haemoglobin', value: '13' }] });
      expect(res.status).toBe(409);
    });

    it('when every test is verified the order completes and the patient is notified (no results in the push)', async () => {
      const kft = await prisma.labOrderItem.findFirst({ where: { labOrderId, investigationId: 'inv-kft' } });
      await request(app)
        .put(`/api/v1/lab/items/${kft!.id}/results`)
        .set(auth(labTech2))
        .send({ results: [{ parameter: 'Urea', value: '32' }, { parameter: 'Creatinine', value: '0.9' }, { parameter: 'Sodium', value: '139' }, { parameter: 'Potassium', value: '4.2' }] });
      const pushesBefore = sentPushes.length;
      const res = await request(app).post(`/api/v1/lab/items/${kft!.id}/verify`).set(auth(labTech1));
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('COMPLETED');

      const push = sentPushes.slice(pushesBefore).find((p) => p.to === 'ExponentPushToken[p2-test-device]');
      expect(push?.title).toBe('Your lab report is ready');
      expect(push?.body).not.toMatch(/\d/); // no values on the lock screen
    });

    it('patient now sees the verified report with flags', async () => {
      const res = await request(app).get(`/api/v1/me/reports/lab/${labOrderId}`).set(auth(patientToken));
      expect(res.status).toBe(200);
      const cbc = res.body.data.items.find((i: any) => i.testName.startsWith('Complete Blood Count'));
      expect(cbc.results.find((r: any) => r.parameter === 'Haemoglobin')).toMatchObject({ value: '6.4', flag: 'CRITICAL_LOW', referenceRange: '12 - 17' });
      expect(cbc.sampleBarcode).toBeUndefined();
    });

    it("another patient cannot open this report", async () => {
      const other = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'p2_other_patient', patientId: 'patient_priya_id' });
      const res = await request(app).get(`/api/v1/me/reports/lab/${labOrderId}`).set(auth(other));
      expect(res.status).toBe(404);
    });
  });

  describe('Radiology workflow', () => {
    let radId = '';
    it('doctor orders a chest X-ray', async () => {
      const res = await request(app)
        .post(`/api/v1/opd/encounters/${encounterId}/radiology-orders`)
        .set(auth(doctor))
        .send({ investigationId: 'inv-cxr-pa', clinicalNotes: 'Cough 3 weeks' });
      expect(res.status).toBe(201);
      expect(res.body.data.modality).toBe('XRAY');
      radId = res.body.data.id;
    });

    it('cannot report before the study is performed', async () => {
      const res = await request(app).post(`/api/v1/radiology/orders/${radId}/report`).set(auth(radiologist)).send({ findings: 'Lungs clear', impression: 'Normal' });
      expect(res.status).toBe(409);
    });

    it('schedule -> start (accession number) -> report -> patient notified', async () => {
      const when = new Date(Date.now() + 3600_000).toISOString();
      expect((await request(app).post(`/api/v1/radiology/orders/${radId}/schedule`).set(auth(radiologist)).send({ scheduledAt: when })).status).toBe(200);
      const start = await request(app).post(`/api/v1/radiology/orders/${radId}/start`).set(auth(radiologist));
      expect(start.body.data.accessionNumber).toMatch(/^ACC\d+$/);

      const before = await request(app).get(`/api/v1/me/reports/imaging/${radId}`).set(auth(patientToken));
      expect(before.body.data.findings).toBeNull();

      const rep = await request(app)
        .post(`/api/v1/radiology/orders/${radId}/report`)
        .set(auth(radiologist))
        .send({ findings: 'Both lung fields are clear. Cardiac size normal.', impression: 'No active lung disease.' });
      expect(rep.status).toBe(200);
      expect(rep.body.data.status).toBe('REPORTED');

      const after = await request(app).get(`/api/v1/me/reports/imaging/${radId}`).set(auth(patientToken));
      expect(after.body.data.impression).toBe('No active lung disease.');
      expect(after.body.data.accessionNumber).toBeUndefined();

      const n = await request(app).get('/api/v1/me/notifications').set(auth(patientToken));
      expect(n.body.data.map((x: any) => x.kind)).toEqual(expect.arrayContaining(['RADIOLOGY_REPORT_READY', 'LAB_REPORT_READY']));
    });

    it('lab technicians cannot report imaging', async () => {
      const res = await request(app).get('/api/v1/radiology/worklist').set(auth(labTech1));
      expect(res.status).toBe(403);
    });

    it('consultation view lists the visit orders', async () => {
      const res = await request(app).get(`/api/v1/opd/encounters/${encounterId}/orders`).set(auth(doctor));
      expect(res.body.data.lab).toHaveLength(1);
      expect(res.body.data.imaging).toHaveLength(1);
    });
  });

  describe('Notifications', () => {
    it('mark all read', async () => {
      await request(app).post('/api/v1/me/notifications/all/read').set(auth(patientToken));
      const n = await request(app).get('/api/v1/me/notifications').set(auth(patientToken));
      expect(n.body.data.every((x: any) => x.read)).toBe(true);
    });
    it('rejects malformed push tokens', async () => {
      const res = await request(app).post('/api/v1/me/push-tokens').set(auth(patientToken)).send({ token: 'not-a-token', platform: 'ios' });
      expect(res.status).toBe(400);
    });
    it('account deletion removes push tokens', async () => {
      await request(app).delete('/api/v1/me/account').set(auth(patientToken)).send({ confirm: 'DELETE' });
      expect(await prisma.devicePushToken.count({ where: { token: 'ExponentPushToken[p2-test-device]' } })).toBe(0);
    });
  });
});
