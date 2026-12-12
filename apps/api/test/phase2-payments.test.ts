import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { addDays, localDate, dayOfWeek } from '../src/lib/facility-time.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const sign = (secret: string, data: string) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function opdDate(from: number) {
  let d = addDays(localDate(), from);
  while (dayOfWeek(d) === 0) d = addDays(d, 1);
  return d;
}

describe('Phase 2: online payment of consultation fee', () => {
  let patientToken = '';
  let otherToken = '';
  let apptId = '';
  let linkId = '';

  beforeAll(async () => {
    const desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'pay_desk' });
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
      firstName: 'Gopal', lastName: 'Das', gender: 'MALE', dateOfBirth: '1966-01-01',
      contacts: [{ type: 'PHONE', value: '9415077001', isPrimary: true }], identifiers: [],
    });
    patientToken = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'pay_patient', patientId: p.body.data.id });
    otherToken = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'pay_other', patientId: 'patient_priya_id' });
    const d = opdDate(4);
    const slots = await request(app).get(`/api/v1/me/availability?doctorId=doc-sharma&date=${d}`).set(auth(patientToken));
    const slot = slots.body.data.slots.find((s: any) => s.available);
    const b = await request(app).post('/api/v1/me/appointments').set(auth(patientToken)).send({ doctorId: 'doc-sharma', date: d, time: slot.time, reason: 'Checkup' });
    apptId = b.body.data.id;
  });

  it('shows the fee as unpaid', async () => {
    const res = await request(app).get(`/api/v1/me/appointments/${apptId}/payment`).set(auth(patientToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ required: true, status: 'UNPAID', currency: 'INR', onlinePaymentEnabled: true });
    expect(res.body.data.amount).toBeGreaterThan(0);
  });

  it('creates one invoice and reuses the payment link on repeat taps', async () => {
    const a = await request(app).post(`/api/v1/me/appointments/${apptId}/payment`).set(auth(patientToken));
    const b = await request(app).post(`/api/v1/me/appointments/${apptId}/payment`).set(auth(patientToken));
    expect(a.status).toBe(201);
    expect(a.body.data.invoiceNumber).toMatch(/^INV-\d{4}-\d{6}$/);
    expect(b.body.data.paymentUrl).toBe(a.body.data.paymentUrl);
    expect(await prisma.invoice.count({ where: { appointmentId: apptId } })).toBe(1);
    linkId = a.body.data.paymentUrl.split('/').pop();
  });

  it("another patient cannot pay or view this appointment's payment", async () => {
    expect((await request(app).get(`/api/v1/me/appointments/${apptId}/payment`).set(auth(otherToken))).status).toBe(404);
    expect((await request(app).post(`/api/v1/me/appointments/${apptId}/payment`).set(auth(otherToken))).status).toBe(404);
  });

  it('rejects a webhook with a forged signature', async () => {
    const body = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: linkId } }, payment: { entity: { id: 'pay_forged', amount: 10000 } } } });
    const res = await request(app).post('/api/v1/payments/razorpay/webhook').set('content-type', 'application/json').set('x-razorpay-signature', sign('wrong', body)).send(body);
    expect(res.status).toBe(401);
    expect(await prisma.paymentTransaction.count({ where: { transactionReference: 'pay_forged' } })).toBe(0);
  });

  it('rejects a correctly signed webhook with the wrong amount', async () => {
    const body = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: linkId } }, payment: { entity: { id: 'pay_short', amount: 1 } } } });
    const res = await request(app).post('/api/v1/payments/razorpay/webhook').set('content-type', 'application/json').set('x-razorpay-signature', sign('test_webhook_secret_do_not_use', body)).send(body);
    expect(res.status).toBe(400);
    const status = await request(app).get(`/api/v1/me/appointments/${apptId}/payment`).set(auth(patientToken));
    expect(status.body.data.status).toBe('UNPAID');
  });

  it('a signed webhook records the payment once, even if delivered twice', async () => {
    const inv = await prisma.invoice.findUnique({ where: { appointmentId: apptId } });
    const paise = Math.round(Number(inv!.payableAmount) * 100);
    const body = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: linkId } }, payment: { entity: { id: 'pay_real_1', amount: paise, method: 'upi' } } } });
    const sig = sign('test_webhook_secret_do_not_use', body);
    for (let i = 0; i < 2; i++) {
      const res = await request(app).post('/api/v1/payments/razorpay/webhook').set('content-type', 'application/json').set('x-razorpay-signature', sig).send(body);
      expect(res.status).toBe(200);
    }
    expect(await prisma.paymentTransaction.count({ where: { invoiceId: inv!.id } })).toBe(1);
    const status = await request(app).get(`/api/v1/me/appointments/${apptId}/payment`).set(auth(patientToken));
    expect(status.body.data).toMatchObject({ status: 'PAID' });
    expect(status.body.data.receiptNumber).toMatch(/^REC-\d{4}-\d{6}$/);
    const tx = await prisma.paymentTransaction.findFirst({ where: { invoiceId: inv!.id } });
    expect(tx!.paymentMethod).toBe('ONLINE_UPI');
  });

  it('cannot pay twice; appointment shows paid to staff', async () => {
    const again = await request(app).post(`/api/v1/me/appointments/${apptId}/payment`).set(auth(patientToken));
    expect(again.status).toBe(409);
    const doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: 'pay_doc' });
    const a = await request(app).get(`/api/v1/appointments/${apptId}`).set(auth(doctor));
    expect(a.body.data.payment.status).toBe('PAID');
  });

  it('browser callback with a bad signature is not recorded', async () => {
    const res = await request(app).get('/api/v1/payments/razorpay/callback').query({
      razorpay_payment_id: 'pay_x', razorpay_payment_link_id: linkId, razorpay_payment_link_reference_id: 'x',
      razorpay_payment_link_status: 'paid', razorpay_signature: 'deadbeef',
    });
    expect(res.status).toBe(200);
    expect(res.text).toContain('status=failed');
    expect(await prisma.paymentTransaction.count({ where: { transactionReference: 'pay_x' } })).toBe(0);
  });

  it('mock gateway page pays a new appointment (development/test only)', async () => {
    const d = opdDate(5);
    const slots = await request(app).get(`/api/v1/me/availability?doctorId=doc-gupta&date=${d}`).set(auth(patientToken));
    const b = await request(app).post('/api/v1/me/appointments').set(auth(patientToken)).send({ doctorId: 'doc-gupta', date: d, time: slots.body.data.slots.find((s: any) => s.available).time, reason: 'Review' });
    const start = await request(app).post(`/api/v1/me/appointments/${b.body.data.id}/payment`).set(auth(patientToken));
    const path = new URL(start.body.data.paymentUrl).pathname;
    const page = await request(app).get(path);
    expect(page.text).toContain('chikitsaalye://payment-result?status=paid');
    const st = await request(app).get(`/api/v1/me/appointments/${b.body.data.id}/payment`).set(auth(patientToken));
    expect(st.body.data.status).toBe('PAID');
  });
});

describe('Paid appointments: cancellation and rescheduling', () => {
  it('patient cannot self-cancel a paid appointment; rescheduling keeps the payment; staff cancel flags a refund', async () => {
    const desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'pay2_desk' });
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
      firstName: 'Usha', lastName: 'Rani', gender: 'FEMALE', dateOfBirth: '1972-07-07',
      contacts: [{ type: 'PHONE', value: '9415077002', isPrimary: true }], identifiers: [],
    });
    const pt = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'pay2_patient', patientId: p.body.data.id });
    const d = opdDate(6);
    const slots = (await request(app).get(`/api/v1/me/availability?doctorId=doc-sharma&date=${d}`).set(auth(pt))).body.data.slots.filter((s: any) => s.available);
    const b = await request(app).post('/api/v1/me/appointments').set(auth(pt)).send({ doctorId: 'doc-sharma', date: d, time: slots[0].time, reason: 'Pain' });
    const start = await request(app).post(`/api/v1/me/appointments/${b.body.data.id}/payment`).set(auth(pt));
    await request(app).get(new URL(start.body.data.paymentUrl).pathname);

    const selfCancel = await request(app).post(`/api/v1/me/appointments/${b.body.data.id}/cancel`).set(auth(pt)).send({ reason: 'busy' });
    expect(selfCancel.status).toBe(409);
    expect(selfCancel.body.error.message).toMatch(/refund/);

    const moved = await request(app).post(`/api/v1/me/appointments/${b.body.data.id}/reschedule`).set(auth(pt)).send({ date: d, time: slots[1].time });
    expect(moved.status).toBe(200);
    expect(moved.body.data.payment.status).toBe('PAID');
    const pay = await request(app).get(`/api/v1/me/appointments/${moved.body.data.id}/payment`).set(auth(pt));
    expect(pay.body.data.status).toBe('PAID');

    const staffCancel = await request(app).post(`/api/v1/appointments/${moved.body.data.id}/cancel`).set(auth(desk)).send({ reason: 'Doctor unavailable' });
    expect(staffCancel.status).toBe(200);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'APPOINTMENT_CANCELLED', resourceId: moved.body.data.id } });
    expect((audit!.metadata as any).refundDue).toBe(true);
  });
});
