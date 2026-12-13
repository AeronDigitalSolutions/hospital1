import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { addDays, localDate, localDateTimeToInstant } from '../src/lib/facility-time.js';
import { doseTimes, stayDays } from '../src/modules/ipd/ipd.service.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DOCTOR_ID = 'usr_doctor_sharma';

describe('Phase 4: inpatient care (IPD)', () => {
  let doctor = '', nurse = '', desk = '', cashier = '', admin = '', pharmacist = '';
  let patientToken = '', otherPatient = '';
  let ram = '', sita = '', mohan = '';
  let admissionId = '', encounterId = '';

  const newPatient = async (firstName: string, gender: 'MALE' | 'FEMALE', phone: string) => {
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
      firstName, lastName: 'Yadav', gender, dateOfBirth: '1965-02-02', contacts: [{ type: 'PHONE', value: phone, isPrimary: true }], identifiers: [],
    });
    expect(p.status).toBe(201);
    return p.body.data.id as string;
  };
  const admit = (patientId: string, bedId: string, extra: Record<string, unknown> = {}) =>
    request(app).post('/api/v1/ipd/admissions').set(auth(desk)).send({ patientId, bedId, admittingDoctorId: DOCTOR_ID, reason: 'Fever with breathlessness', source: 'OPD', ...extra });
  const summary = (id: string) =>
    request(app).put(`/api/v1/ipd/admissions/${id}/discharge-summary`).set(auth(doctor)).send({
      finalDiagnosis: 'Community acquired pneumonia',
      clinicalCourse: 'Treated with IV antibiotics; improved.',
      dischargeMedications: [{ medicineName: 'Paracetamol 500 mg', dosage: '500 mg', frequency: '1-0-1', durationDays: 3 }],
      conditionAtDischarge: 'IMPROVED',
      followUpDate: addDays(localDate(), 7),
      followUpAdvice: 'Review in medicine OPD',
    });

  beforeAll(async () => {
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: DOCTOR_ID, username: 'dr.sharma' });
    nurse = await authService.createTestToken(SYSTEM_ROLES.NURSE, { id: 'p4_nurse' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p4_desk' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p4_cashier' });
    admin = await authService.createTestToken(SYSTEM_ROLES.HOSPITAL_ADMIN, { id: 'p4_admin' });
    pharmacist = await authService.createTestToken(SYSTEM_ROLES.PHARMACIST, { id: 'p4_pharmacist' });
    ram = await newPatient('Ram', 'MALE', '9415088001');
    sita = await newPatient('Sita', 'FEMALE', '9415088002');
    mohan = await newPatient('Mohan', 'MALE', '9415088003');
    patientToken = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'p4_patient', patientId: ram });
    otherPatient = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'p4_other', patientId: sita });
  });

  describe('rules', () => {
    it.each([
      ['1-0-1', ['08:00', '20:00']],
      ['1-1-1', ['08:00', '14:00', '20:00']],
      ['BD', ['09:00', '21:00']],
      ['OD', ['09:00']],
      ['HS', ['21:00']],
      ['SOS', []],
    ])('%s is given at %j', (f, t) => expect(doseTimes(f as string)).toEqual(t));
    it('bed-days: started days count; a bed left within hours after a transfer is free', () => {
      const t0 = new Date('2026-01-01T10:00:00Z');
      expect(stayDays(t0, new Date('2026-01-01T12:00:00Z'), true)).toBe(1);
      expect(stayDays(t0, new Date('2026-01-01T12:00:00Z'), false)).toBe(0);
      expect(stayDays(t0, new Date('2026-01-02T10:00:00Z'), true)).toBe(1);
      expect(stayDays(t0, new Date('2026-01-02T11:00:00Z'), true)).toBe(2);
    });
  });

  describe('Admission and beds', () => {
    it('bed board shows wards with free beds', async () => {
      const res = await request(app).get('/api/v1/ipd/beds').set(auth(desk));
      expect(res.status).toBe(200);
      const mmw = res.body.data.find((w: any) => w.id === 'ward-mmw-01');
      expect(mmw.beds.find((b: any) => b.id === 'bed-mmw-101-1').status).toBe('AVAILABLE');
    });

    it('nurses cannot admit; the desk can', async () => {
      const n = await request(app).post('/api/v1/ipd/admissions').set(auth(nurse)).send({ patientId: ram, bedId: 'bed-mmw-101-1', admittingDoctorId: DOCTOR_ID, reason: 'x yz' });
      expect(n.status).toBe(403);
    });

    it('ward gender rules are enforced', async () => {
      const res = await admit(sita, 'bed-mmw-101-1');
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/male patients only/i);
    });

    it('admits: number, IPD encounter, bed occupied, patient notified', async () => {
      const res = await admit(ram, 'bed-mmw-101-1', { attendantName: 'Shyam Yadav', attendantPhone: '9415088009' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'ADMITTED', bed: { id: 'bed-mmw-101-1' }, admittingDoctor: { id: DOCTOR_ID } });
      expect(res.body.data.admissionNumber).toMatch(/^ADM-\d{4}-\d{6}$/);
      admissionId = res.body.data.id;
      encounterId = res.body.data.encounterId;
      expect((await prisma.encounter.findUnique({ where: { id: encounterId } }))!.type).toBe('IPD');
      expect((await prisma.bed.findUnique({ where: { id: 'bed-mmw-101-1' } }))!.status).toBe('OCCUPIED');
      expect(await prisma.notification.count({ where: { patientId: ram, kind: 'ADMITTED' } })).toBe(1);
    });

    it('one bed per patient and one patient per bed', async () => {
      expect((await admit(mohan, 'bed-mmw-101-1')).status).toBe(409);
      expect((await admit(ram, 'bed-mmw-101-2')).status).toBe(409);
    });

    it('two desks cannot give the same bed to two patients', async () => {
      const p2 = await newPatient('Kallu', 'MALE', '9415088004');
      const [a, b] = await Promise.all([admit(mohan, 'bed-mmw-101-2'), admit(p2, 'bed-mmw-101-2')]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      // Clean up: cancel the one that got in (nothing charged yet).
      const winner = a.status === 201 ? a : b;
      const c = await request(app).post(`/api/v1/ipd/admissions/${winner.body.data.id}/cancel`).set(auth(desk)).send({ reason: 'Test admission' });
      expect(c.status).toBe(200);
      expect(c.body.data.status).toBe('CANCELLED');
      expect((await prisma.bed.findUnique({ where: { id: 'bed-mmw-101-2' } }))!.status).toBe('AVAILABLE');
    });

    it('transfer moves the patient; the old bed goes for cleaning', async () => {
      const res = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/transfer`).set(auth(nurse)).send({ bedId: 'bed-pvt-201', reason: 'Family requested private room' });
      expect(res.status).toBe(200);
      expect(res.body.data.bed.id).toBe('bed-pvt-201');
      expect(res.body.data.stays).toHaveLength(2);
      expect((await prisma.bed.findUnique({ where: { id: 'bed-mmw-101-1' } }))!.status).toBe('CLEANING');
    });

    it('housekeeping frees a cleaned bed; an occupied bed cannot be freed by hand', async () => {
      const ok = await request(app).post('/api/v1/ipd/beds/bed-mmw-101-1/status').set(auth(nurse)).send({ status: 'AVAILABLE' });
      expect(ok.status).toBe(200);
      const bad = await request(app).post('/api/v1/ipd/beds/bed-pvt-201/status').set(auth(nurse)).send({ status: 'AVAILABLE' });
      expect(bad.status).toBe(409);
    });

    it('cashier takes an advance deposit', async () => {
      const noRef = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/deposits`).set(auth(cashier)).send({ amount: 1000, method: 'UPI' });
      expect(noRef.status).toBe(400);
      const res = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/deposits`).set(auth(cashier)).send({ amount: 5000, method: 'CASH' });
      expect(res.status).toBe(201);
      expect(res.body.data.depositTotal).toBe(5000);
      expect(res.body.data.deposits[0].receiptNumber).toMatch(/^DEP-\d{4}-\d{6}$/);
      const nurseTry = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/deposits`).set(auth(nurse)).send({ amount: 10, method: 'CASH' });
      expect(nurseTry.status).toBe(403);
    });

    it('an admission with a deposit cannot be cancelled', async () => {
      const res = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/cancel`).set(auth(desk)).send({ reason: 'Mistake' });
      expect(res.status).toBe(409);
    });
  });

  describe('Inpatient chart', () => {
    let pcmItem = '', ceftItem = '';

    it('doctor and nurse write their own notes', async () => {
      const p = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/notes`).set(auth(doctor)).send({ type: 'PROGRESS_NOTE', text: 'Day 1: febrile, crackles right base. Continue IV ceftriaxone.' });
      expect(p.status).toBe(201);
      const n = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/notes`).set(auth(nurse)).send({ type: 'NURSING_NOTE', text: 'Patient comfortable, IV line patent.' });
      expect(n.status).toBe(201);
      expect(n.body.data.map((x: any) => x.type)).toEqual(['NURSING_NOTE', 'PROGRESS_NOTE']);
      const bad = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/notes`).set(auth(nurse)).send({ type: 'PROGRESS_NOTE', text: 'I am not a doctor' });
      expect(bad.status).toBe(403);
    });

    it('nurse records vitals on the inpatient encounter', async () => {
      const res = await request(app).post(`/api/v1/opd/encounters/${encounterId}/vitals`).set(auth(nurse)).send({ heartRate: 104, temperature: 38.9, spo2: 93 });
      expect(res.status).toBe(201);
    });

    it('doctor writes medicine orders and lab orders on the stay', async () => {
      const rx = await request(app).post(`/api/v1/opd/encounters/${encounterId}/prescriptions`).set(auth(doctor)).send({
        items: [
          { medicineId: 'med-pant-40', medicineName: 'Pantoprazole 40 mg', dosage: '40 mg', frequency: '1-0-1', durationDays: 5 },
          { medicineId: 'med-ceft-1g', medicineName: 'Ceftriaxone 1 g', dosage: '1 g', frequency: 'BD', durationDays: 5, route: 'IV' },
        ],
      });
      expect(rx.status).toBe(201);
      // The order was written yesterday, so today's full schedule applies.
      const p = await prisma.clinicalPrescription.findFirst({ where: { encounterId }, include: { items: true } });
      await prisma.clinicalPrescription.update({ where: { id: p!.id }, data: { createdAt: localDateTimeToInstant(addDays(localDate(), -1), '07:00') } });
      pcmItem = p!.items.find((i) => i.medicineName.startsWith('Pantoprazole'))!.id;
      ceftItem = p!.items.find((i) => i.medicineName.startsWith('Ceftriaxone'))!.id;
      const lab = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cbc'] });
      expect(lab.status).toBe(201);
    });

    it("MAR shows today's scheduled doses", async () => {
      const res = await request(app).get(`/api/v1/ipd/admissions/${admissionId}/mar`).set(auth(nurse));
      expect(res.status).toBe(200);
      const pcm = res.body.data.items.find((i: any) => i.prescriptionItemId === pcmItem);
      const times = pcm.slots.map((s: any) => s.scheduledAt);
      expect(times).toEqual([localDateTimeToInstant(localDate(), '08:00').toISOString(), localDateTimeToInstant(localDate(), '20:00').toISOString()]);
    });

    it('nurse charts doses once; held doses need a reason; times must match the order', async () => {
      // Yesterday's doses (the order was written yesterday 07:00), so the test does not depend on the time of day.
      const day = addDays(localDate(), -1);
      const am = localDateTimeToInstant(day, '08:00').toISOString();
      const pm = localDateTimeToInstant(day, '20:00').toISOString();
      const ok = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/mar`).set(auth(nurse)).send({ prescriptionItemId: pcmItem, scheduledAt: am, status: 'GIVEN' });
      expect(ok.status).toBe(201);
      const again = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/mar`).set(auth(nurse)).send({ prescriptionItemId: pcmItem, scheduledAt: am, status: 'GIVEN' });
      expect(again.status).toBe(409);
      const noReason = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/mar`).set(auth(nurse)).send({ prescriptionItemId: pcmItem, scheduledAt: pm, status: 'HELD' });
      expect(noReason.status).toBe(400);
      const held = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/mar`).set(auth(nurse)).send({ prescriptionItemId: pcmItem, scheduledAt: pm, status: 'HELD', notes: 'Afebrile' });
      expect(held.status).toBe(201);
      const wrong = await request(app)
        .post(`/api/v1/ipd/admissions/${admissionId}/mar`)
        .set(auth(nurse))
        .send({ prescriptionItemId: ceftItem, scheduledAt: localDateTimeToInstant(day, '10:00').toISOString(), status: 'GIVEN' });
      expect(wrong.status).toBe(400);
      const doctorTry = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/mar`).set(auth(doctor)).send({ prescriptionItemId: ceftItem, scheduledAt: am, status: 'GIVEN' });
      expect(doctorTry.status).toBe(403);
    });

    it('a stopped order cannot be charted or issued', async () => {
      const stop = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/orders/${ceftItem}/stop`).set(auth(doctor));
      expect(stop.status).toBe(200);
      // Yesterday's chart always lists the order (today's may have no doses left before the stop).
      const y = await request(app).get(`/api/v1/ipd/admissions/${admissionId}/mar?date=${addDays(localDate(), -1)}`).set(auth(nurse));
      const ceft = y.body.data.items.find((i: any) => i.prescriptionItemId === ceftItem);
      expect(ceft.stopped).toBe(true);
      const late = await request(app)
        .post(`/api/v1/ipd/admissions/${admissionId}/mar`)
        .set(auth(nurse))
        .send({ prescriptionItemId: ceftItem, scheduledAt: localDateTimeToInstant(addDays(localDate(), 1), '09:00').toISOString(), status: 'HELD', notes: 'x yz' });
      expect(late.status).toBe(409);
    });

    it("pharmacy issues a day's supply to the ward, charged to the stay", async () => {
      await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(pharmacist)).send({
        supplier: 'Saifai Pharma Distributors',
        lines: [{ medicineId: 'med-pant-40', batchNumber: 'IPD-PANT', expiryDate: addDays(localDate(), 300), quantity: 50, mrp: 2, purchasePrice: 1 }],
      });
      const q = await request(app).get('/api/v1/pharmacy/queue').set(auth(pharmacist));
      const row = q.body.data.find((r: any) => r.inpatient?.admissionNumber && r.patient.id === ram);
      expect(row.inpatient.bed).toMatch(/Private/);
      expect(row.items.map((i: any) => i.prescriptionItemId)).toEqual([pcmItem]); // stopped order hidden
      expect(row.items[0].suggestedQuantity).toBe(2);
      for (let day = 0; day < 2; day++) {
        const d = await request(app).post(`/api/v1/pharmacy/prescriptions/${row.prescriptionId}/dispense`).set(auth(pharmacist)).send({ lines: [{ prescriptionItemId: pcmItem, medicineId: 'med-pant-40', quantity: 2 }] });
        expect(d.status).toBe(201);
        expect(d.body.data.invoice).toBeNull();
        expect(d.body.data.chargedToAdmission).toMatch(/^ADM-/);
      }
      expect((await prisma.clinicalPrescription.findUnique({ where: { id: row.prescriptionId } }))!.status).toBe('ACTIVE');
    });

    it('running bill: bed-days, lab and medicines, with deposits', async () => {
      const res = await request(app).get(`/api/v1/ipd/admissions/${admissionId}/bill`).set(auth(cashier));
      expect(res.status).toBe(200);
      const bySource = (s: string) => res.body.data.lines.filter((l: any) => l.source === s).reduce((t: number, l: any) => t + l.total, 0);
      expect(bySource('BED')).toBe(1200); // the short general-ward stay before the transfer is not charged
      expect(bySource('LAB')).toBe(250);
      expect(bySource('PHARMACY')).toBe(8);
      expect(res.body.data).toMatchObject({ total: 1458, deposits: 5000, final: false });
    });

    it('OPD completion is not allowed on an inpatient stay', async () => {
      const res = await request(app).post(`/api/v1/opd/encounters/${encounterId}/complete`).set(auth(doctor)).send({});
      expect(res.status).toBe(409);
    });
  });

  describe('Discharge', () => {
    it('order of steps: doctor initiates (with summary), billing bills, ward discharges', async () => {
      expect((await request(app).post(`/api/v1/ipd/admissions/${admissionId}/final-bill`).set(auth(cashier))).status).toBe(409);
      expect((await request(app).post(`/api/v1/ipd/admissions/${admissionId}/discharge/complete`).set(auth(nurse))).status).toBe(409);
      const noSummary = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/discharge/initiate`).set(auth(doctor)).send({});
      expect(noSummary.status).toBe(400);
    });

    it('only doctors write the discharge summary', async () => {
      const n = await request(app).put(`/api/v1/ipd/admissions/${admissionId}/discharge-summary`).set(auth(nurse)).send({ finalDiagnosis: 'abc', clinicalCourse: 'abc' });
      expect(n.status).toBe(403);
      const res = await summary(admissionId);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'DRAFT', finalDiagnosis: 'Community acquired pneumonia' });
      expect(res.body.data.summaryNumber).toMatch(/^DCS-\d{4}-\d{6}$/);
      const app404 = await request(app).get(`/api/v1/me/admissions/${admissionId}/discharge-summary`).set(auth(patientToken));
      expect(app404.status).toBe(404);
    });

    it('doctor initiates; it can be revoked and re-initiated', async () => {
      const i = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/discharge/initiate`).set(auth(doctor)).send({ dischargeType: 'NORMAL' });
      expect(i.status).toBe(200);
      expect(i.body.data.status).toBe('DISCHARGE_INITIATED');
      const r = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/discharge/revoke`).set(auth(doctor));
      expect(r.body.data.status).toBe('ADMITTED');
      const again = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/discharge/initiate`).set(auth(doctor)).send({ dischargeType: 'NORMAL' });
      expect(again.status).toBe(200);
    });

    it('final bill applies the deposit; the excess is a refund due; only one final bill', async () => {
      const [a, b] = await Promise.all([
        request(app).post(`/api/v1/ipd/admissions/${admissionId}/final-bill`).set(auth(cashier)),
        request(app).post(`/api/v1/ipd/admissions/${admissionId}/final-bill`).set(auth(cashier)),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const inv = (a.status === 201 ? a : b).body.data;
      expect(inv).toMatchObject({ totalAmount: 1458, payableAmount: 1458, paidAmount: 5000, balanceDue: 0, refundDue: 3542, status: 'PAID' });
      expect(inv.items.some((i: any) => i.description.startsWith('Bed charges'))).toBe(true);
      // Nothing from this stay is left unbilled.
      const left = await request(app).get(`/api/v1/billing/patients/${ram}/unbilled`).set(auth(cashier));
      expect(left.body.data).toHaveLength(0);
    });

    it('daily report counts the deposit once (when it was collected)', async () => {
      const r = await request(app).get('/api/v1/billing/reports/daily').set(auth(cashier));
      expect(r.body.data.depositsCollected).toBeGreaterThanOrEqual(5000);
      expect(r.body.data.byMethod.DEPOSIT).toBeUndefined();
    });

    it('ward completes discharge: bed to cleaning, summary final, orders closed, patient notified', async () => {
      const res = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/discharge/complete`).set(auth(nurse));
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('DISCHARGED');
      expect((await prisma.bed.findUnique({ where: { id: 'bed-pvt-201' } }))!.status).toBe('CLEANING');
      expect((await prisma.encounter.findUnique({ where: { id: encounterId } }))!.status).toBe('COMPLETED');
      expect(await prisma.clinicalPrescription.count({ where: { encounterId, status: 'ACTIVE' } })).toBe(0);
      expect(await prisma.notification.count({ where: { patientId: ram, kind: 'DISCHARGED' } })).toBe(1);
      const q = await request(app).get('/api/v1/pharmacy/queue').set(auth(pharmacist));
      expect(q.body.data.some((r: any) => r.patient.id === ram)).toBe(false);
      const edit = await summary(admissionId);
      expect(edit.status).toBe(409);
    });

    it('patient sees the stay and the final discharge summary; others cannot', async () => {
      const list = await request(app).get('/api/v1/me/admissions').set(auth(patientToken));
      expect(list.body.data[0]).toMatchObject({ id: admissionId, status: 'DISCHARGED' });
      expect(list.body.data[0].attendant).toBeUndefined();
      const s = await request(app).get(`/api/v1/me/admissions/${admissionId}/discharge-summary`).set(auth(patientToken));
      expect(s.status).toBe(200);
      expect(s.body.data).toMatchObject({ status: 'FINAL', conditionAtDischarge: 'IMPROVED', dischargeType: 'NORMAL' });
      expect(s.body.data.dischargeMedications).toHaveLength(1);
      expect((await request(app).get(`/api/v1/me/admissions/${admissionId}`).set(auth(otherPatient))).status).toBe(404);
      expect((await request(app).get(`/api/v1/me/admissions/${admissionId}/discharge-summary`).set(auth(otherPatient))).status).toBe(404);
    });

    it('supervisor refunds the unused deposit', async () => {
      const adm = await prisma.admission.findUnique({ where: { id: admissionId } });
      const r = await request(app).post(`/api/v1/billing/invoices/${adm!.finalInvoiceId}/refunds`).set(auth(admin)).send({ amount: 3542, method: 'CASH', reason: 'Unused deposit' });
      expect(r.status).toBe(201);
      expect(r.body.data.refundDue).toBe(0);
    });
  });

  describe('Scheme and credit', () => {
    it('a PM-JAY stay is cashless at scheme rates', async () => {
      const a = await admit(sita, 'bed-fmw-201-1', { schemeCode: 'SCH_PMJAY' });
      expect(a.status).toBe(201);
      const enc = a.body.data.encounterId;
      await request(app).post(`/api/v1/opd/encounters/${enc}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cbc'] });
      await summary(a.body.data.id);
      await request(app).post(`/api/v1/ipd/admissions/${a.body.data.id}/discharge/initiate`).set(auth(doctor)).send({});
      const bill = await request(app).post(`/api/v1/ipd/admissions/${a.body.data.id}/final-bill`).set(auth(cashier));
      expect(bill.status).toBe(201);
      expect(bill.body.data).toMatchObject({ totalAmount: 270, schemeCoveredAmount: 270, payableAmount: 0, status: 'PAID', schemeCode: 'SCH_PMJAY' });
      const d = await request(app).post(`/api/v1/ipd/admissions/${a.body.data.id}/discharge/complete`).set(auth(nurse));
      expect(d.status).toBe(200);
    });

    it('a balance blocks discharge until paid or approved as credit; a final bill can be withdrawn and redone', async () => {
      const a = await admit(mohan, 'bed-emr-01');
      expect(a.status).toBe(201);
      const id = a.body.data.id;
      await summary(id);
      await request(app).post(`/api/v1/ipd/admissions/${id}/discharge/initiate`).set(auth(doctor)).send({});
      const b1 = await request(app).post(`/api/v1/ipd/admissions/${id}/final-bill`).set(auth(cashier));
      expect(b1.body.data.payableAmount).toBe(200);
      // A late lab order: withdraw the bill and bill again.
      await request(app).post(`/api/v1/ipd/admissions/${id}/discharge/revoke`).set(auth(doctor)).expect(409);
      const c = await request(app).post(`/api/v1/billing/invoices/${b1.body.data.id}/cancel`).set(auth(cashier)).send({ reason: 'Late charge to add' });
      expect(c.status).toBe(200);
      await request(app).post(`/api/v1/opd/encounters/${a.body.data.encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-lft'] });
      const b2 = await request(app).post(`/api/v1/ipd/admissions/${id}/final-bill`).set(auth(cashier));
      expect(b2.status).toBe(201);
      expect(b2.body.data.payableAmount).toBe(650);

      const blocked = await request(app).post(`/api/v1/ipd/admissions/${id}/discharge/complete`).set(auth(nurse));
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.message).toMatch(/650/);
      expect((await request(app).post(`/api/v1/ipd/admissions/${id}/credit-approval`).set(auth(cashier)).send({ reason: 'BPL card' })).status).toBe(403);
      const ok = await request(app).post(`/api/v1/ipd/admissions/${id}/credit-approval`).set(auth(admin)).send({ reason: 'BPL patient; social service' });
      expect(ok.status).toBe(200);
      const d = await request(app).post(`/api/v1/ipd/admissions/${id}/discharge/complete`).set(auth(nurse));
      expect(d.status).toBe(200);
      const c2 = await request(app).post(`/api/v1/billing/invoices/${b2.body.data.id}/cancel`).set(auth(cashier)).send({ reason: 'After discharge' });
      expect(c2.status).toBe(409);
    });

    it('a discharged patient can be admitted again', async () => {
      const res = await admit(ram, 'bed-mmw-101-1');
      expect(res.status).toBe(201);
      const c = await request(app).post(`/api/v1/ipd/admissions/${res.body.data.id}/cancel`).set(auth(desk)).send({ reason: 'Test' });
      expect(c.status).toBe(200);
    });
  });
});
