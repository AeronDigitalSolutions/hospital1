import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { addDays, localDate, dateOnly } from '../src/lib/facility-time.js';
import { dosesPerDay } from '../src/modules/pharmacy/pharmacy.service.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Phase 3: pharmacy and billing', () => {
  let pharmacist = '';
  let cashier = '';
  let admin = '';
  let doctor = '';
  let patientToken = '';
  let otherPatient = '';
  let patientId = '';
  let encounterId = '';

  const prescribe = async (items: any[]) => {
    const res = await request(app).post(`/api/v1/opd/encounters/${encounterId}/prescriptions`).set(auth(doctor)).send({ items });
    expect(res.status).toBe(201);
    const rx = await prisma.clinicalPrescription.findFirst({ where: { encounterId }, orderBy: { createdAt: 'desc' }, include: { items: true } });
    return rx!;
  };

  beforeAll(async () => {
    pharmacist = await authService.createTestToken(SYSTEM_ROLES.PHARMACIST, { id: 'p3_pharmacist' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p3_cashier' });
    admin = await authService.createTestToken(SYSTEM_ROLES.HOSPITAL_ADMIN, { id: 'p3_admin' });
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: 'usr_doctor_sharma', username: 'dr.sharma' });
    const desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p3_desk' });
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
      firstName: 'Kamla', lastName: 'Devi', gender: 'FEMALE', dateOfBirth: '1958-04-02',
      contacts: [{ type: 'PHONE', value: '9415077301', isPrimary: true }], identifiers: [],
    });
    patientId = p.body.data.id;
    patientToken = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'p3_patient', patientId });
    otherPatient = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'p3_other', patientId: 'patient_priya_id' });
    const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Fever' });
    encounterId = enc.body.data.id;
  });

  describe('dose arithmetic', () => {
    it.each([
      ['1-0-1', 2],
      ['1-1-1', 3],
      ['1-1-1-1', 4],
      ['0.5-0-0.5', 1],
      ['BD', 2],
      ['TDS', 3],
      ['OD', 1],
      ['SOS', null],
    ])('%s -> %s per day', (f, n) => expect(dosesPerDay(f as string)).toBe(n));
  });

  describe('Stock receipt (GRN)', () => {
    const far = (days: number) => addDays(localDate(), days);

    it('only pharmacy staff can receive stock', async () => {
      const res = await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(cashier)).send({ supplier: 'X', lines: [] });
      expect(res.status).toBe(403);
    });

    it('rejects short-expiry stock and purchase price above MRP', async () => {
      const short = await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(pharmacist)).send({
        supplier: 'Saifai Pharma Distributors',
        lines: [{ medicineId: 'med-pcm-500', batchNumber: 'SHORT1', expiryDate: far(10), quantity: 10, mrp: 2, purchasePrice: 1 }],
      });
      expect(short.status).toBe(400);
      const price = await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(pharmacist)).send({
        supplier: 'Saifai Pharma Distributors',
        lines: [{ medicineId: 'med-pcm-500', batchNumber: 'PRICE1', expiryDate: far(300), quantity: 10, mrp: 2, purchasePrice: 3 }],
      });
      expect(price.status).toBe(400);
    });

    it('receives batches with a GRN number', async () => {
      const res = await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(pharmacist)).send({
        supplier: 'Saifai Pharma Distributors',
        supplierInvoice: 'SPD/4471',
        lines: [
          { medicineId: 'med-pcm-500', batchNumber: 'pcm-late', expiryDate: far(400), quantity: 100, mrp: 2.5, purchasePrice: 1.2 },
          { medicineId: 'med-pcm-500', batchNumber: 'PCM-EARLY', expiryDate: far(200), quantity: 6, mrp: 2, purchasePrice: 1 },
          { medicineId: 'med-amox-625', batchNumber: 'AMX-1', expiryDate: far(365), quantity: 5, mrp: 20, purchasePrice: 12 },
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body.data.grnNumber).toMatch(/^GRN-\d{4}-\d{6}$/);
      // An expired batch already on the shelf (cannot be received through a GRN).
      await prisma.stockBatch.create({
        data: { medicineId: 'med-pcm-500', batchNumber: 'PCM-OLD', expiryDate: dateOnly(addDays(localDate(), -1)), quantityOnHand: 50, mrp: 1.5, purchasePrice: 1 },
      });
    });

    it('a re-received batch must match its expiry and MRP', async () => {
      const res = await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(pharmacist)).send({
        supplier: 'Other',
        lines: [{ medicineId: 'med-pcm-500', batchNumber: 'PCM-LATE', expiryDate: far(401), quantity: 1, mrp: 2.5, purchasePrice: 1 }],
      });
      expect(res.status).toBe(409);
    });

    it('stock view separates usable and expired quantity', async () => {
      const res = await request(app).get('/api/v1/pharmacy/stock?search=paracetamol').set(auth(pharmacist));
      expect(res.status).toBe(200);
      const pcm = res.body.data.find((r: any) => r.medicineId === 'med-pcm-500');
      expect(pcm.quantityAvailable).toBe(106);
      expect(pcm.quantityExpired).toBe(50);
      const alerts = await request(app).get('/api/v1/pharmacy/stock?alerts=true').set(auth(pharmacist));
      expect(alerts.body.data.some((r: any) => r.medicineId === 'med-pcm-500')).toBe(true);
    });
  });

  describe('Dispensing', () => {
    let rx: Awaited<ReturnType<typeof prescribe>>;
    let dispenseId = '';
    let invoiceId = '';

    beforeAll(async () => {
      rx = await prescribe([{ medicineId: 'med-pcm-500', medicineName: 'Paracetamol 500 mg', dosage: '500 mg', frequency: '1-0-1', durationDays: 5 }]);
    });

    it('queue shows the prescription with a suggested quantity', async () => {
      const res = await request(app).get('/api/v1/pharmacy/queue').set(auth(pharmacist));
      expect(res.status).toBe(200);
      const q = res.body.data.find((r: any) => r.prescriptionId === rx.id);
      expect(q.items[0]).toMatchObject({ matchedMedicineId: 'med-pcm-500', suggestedQuantity: 10, available: 106 });
    });

    it('dispenses first-expiry-first-out, never from expired stock, and bills it', async () => {
      const res = await request(app)
        .post(`/api/v1/pharmacy/prescriptions/${rx.id}/dispense`)
        .set(auth(pharmacist))
        .send({ lines: [{ prescriptionItemId: rx.items[0].id, medicineId: 'med-pcm-500', quantity: 10 }] });
      expect(res.status).toBe(201);
      dispenseId = res.body.data.id;
      invoiceId = res.body.data.invoiceId;
      expect(res.body.data.dispenseNumber).toMatch(/^DSP-\d{4}-\d{6}$/);
      const byBatch = Object.fromEntries(res.body.data.items.map((i: any) => [i.batchNumber, i.quantity]));
      expect(byBatch).toEqual({ 'PCM-EARLY': 6, 'PCM-LATE': 4 });
      expect(res.body.data.invoice).toMatchObject({ totalAmount: 22, payableAmount: 22, balanceDue: 22, status: 'PENDING' });

      const batches = await prisma.stockBatch.findMany({ where: { medicineId: 'med-pcm-500' } });
      const qty = Object.fromEntries(batches.map((b) => [b.batchNumber, b.quantityOnHand]));
      expect(qty).toEqual({ 'PCM-EARLY': 0, 'PCM-LATE': 96, 'PCM-OLD': 50 });
      expect((await prisma.clinicalPrescription.findUnique({ where: { id: rx.id } }))!.status).toBe('DISPENSED');
    });

    it('cannot dispense the same prescription twice', async () => {
      const res = await request(app)
        .post(`/api/v1/pharmacy/prescriptions/${rx.id}/dispense`)
        .set(auth(pharmacist))
        .send({ lines: [{ prescriptionItemId: rx.items[0].id, medicineId: 'med-pcm-500', quantity: 10 }] });
      expect(res.status).toBe(409);
    });

    it('stock ledger shows the receipt and the dispense', async () => {
      const b = await prisma.stockBatch.findFirst({ where: { batchNumber: 'PCM-LATE' } });
      const res = await request(app).get(`/api/v1/pharmacy/stock/batches/${b!.id}/ledger`).set(auth(pharmacist));
      expect(res.body.data.map((m: any) => [m.type, m.quantity, m.balance])).toEqual([
        ['RECEIPT', 100, 100],
        ['DISPENSE', -4, 96],
      ]);
    });

    it('refuses to oversell and leaves stock untouched', async () => {
      const r = await prescribe([{ medicineId: 'med-amox-625', medicineName: 'Amoxicillin-Clavulanate 625', dosage: '625 mg', frequency: 'BD', durationDays: 5 }]);
      const res = await request(app)
        .post(`/api/v1/pharmacy/prescriptions/${r.id}/dispense`)
        .set(auth(pharmacist))
        .send({ lines: [{ prescriptionItemId: r.items[0].id, medicineId: 'med-amox-625', quantity: 10 }] });
      expect(res.status).toBe(409);
      expect((await prisma.stockBatch.findFirst({ where: { batchNumber: 'AMX-1' } }))!.quantityOnHand).toBe(5);
      expect(await prisma.pharmacyDispense.count({ where: { prescriptionId: r.id } })).toBe(0);
    });

    it('two counters cannot both sell the last strips', async () => {
      const a = await prescribe([{ medicineId: 'med-amox-625', medicineName: 'Amoxicillin-Clavulanate 625', dosage: '625 mg', frequency: 'BD', durationDays: 2 }]);
      const b = await prescribe([{ medicineId: 'med-amox-625', medicineName: 'Amoxicillin-Clavulanate 625', dosage: '625 mg', frequency: 'BD', durationDays: 2 }]);
      const send = (r: typeof a) =>
        request(app)
          .post(`/api/v1/pharmacy/prescriptions/${r.id}/dispense`)
          .set(auth(pharmacist))
          .send({ lines: [{ prescriptionItemId: r.items[0].id, medicineId: 'med-amox-625', quantity: 4 }] });
      const results = await Promise.all([send(a), send(b)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect((await prisma.stockBatch.findFirst({ where: { batchNumber: 'AMX-1' } }))!.quantityOnHand).toBe(1);
    });

    it('pharmacy counter collects payment; overpayment is refused', async () => {
      const over = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/payments`).set(auth(pharmacist)).send({ amount: 23, method: 'CASH' });
      expect(over.status).toBe(400);
      const res = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/payments`).set(auth(pharmacist)).send({ amount: 22, method: 'CASH' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'PAID', balanceDue: 0 });
      expect(res.body.data.payments[0].receiptNumber).toMatch(/^REC-\d{4}-\d{6}$/);
    });

    it('returned medicines go back on the shelf and the bill shows a refund due', async () => {
      const d = await request(app).get(`/api/v1/pharmacy/dispenses/${dispenseId}`).set(auth(pharmacist));
      const early = d.body.data.items.find((i: any) => i.batchNumber === 'PCM-EARLY');
      const tooMany = await request(app)
        .post(`/api/v1/pharmacy/dispenses/${dispenseId}/return`)
        .set(auth(pharmacist))
        .send({ reason: 'Patient stopped medicine', lines: [{ dispenseItemId: early.id, quantity: 7 }] });
      expect(tooMany.status).toBe(400);

      const res = await request(app)
        .post(`/api/v1/pharmacy/dispenses/${dispenseId}/return`)
        .set(auth(pharmacist))
        .send({ reason: 'Patient stopped medicine', lines: [{ dispenseItemId: early.id, quantity: 3 }] });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('PARTIALLY_RETURNED');
      expect(res.body.data.invoice).toMatchObject({ totalAmount: 16, payableAmount: 16, paidAmount: 22, refundDue: 6 });
      expect((await prisma.stockBatch.findFirst({ where: { batchNumber: 'PCM-EARLY' } }))!.quantityOnHand).toBe(3);

      const due = await request(app).get('/api/v1/billing/invoices?refundDue=true').set(auth(cashier));
      expect(due.body.data.some((i: any) => i.id === invoiceId)).toBe(true);
    });

    it('refunds need a supervisor (BILLING.APPROVE)', async () => {
      const denied = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/refunds`).set(auth(cashier)).send({ amount: 6, method: 'CASH', reason: 'Medicine returned' });
      expect(denied.status).toBe(403);
      const tooMuch = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/refunds`).set(auth(admin)).send({ amount: 30, method: 'CASH', reason: 'Medicine returned' });
      expect(tooMuch.status).toBe(400);
      const ok = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/refunds`).set(auth(admin)).send({ amount: 6, method: 'CASH', reason: 'Medicine returned' });
      expect(ok.status).toBe(201);
      expect(ok.body.data).toMatchObject({ refundedAmount: 6, refundDue: 0, balanceDue: 0, status: 'PAID' });
      expect(ok.body.data.payments.find((p: any) => p.type === 'REFUND').receiptNumber).toMatch(/^RFD-\d{4}-\d{6}$/);
    });

    it('pharmacy bills cannot be cancelled at the billing counter', async () => {
      const res = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/cancel`).set(auth(cashier)).send({ reason: 'Wrong patient' });
      expect(res.status).toBe(409);
    });

    it('expired stock is written off with a reason', async () => {
      const old = await prisma.stockBatch.findFirst({ where: { batchNumber: 'PCM-OLD' } });
      const bad = await request(app).post(`/api/v1/pharmacy/stock/batches/${old!.id}/adjust`).set(auth(pharmacist)).send({ quantity: 50, type: 'EXPIRY_WRITE_OFF', reason: 'Expired' });
      expect(bad.status).toBe(400);
      const res = await request(app).post(`/api/v1/pharmacy/stock/batches/${old!.id}/adjust`).set(auth(pharmacist)).send({ quantity: -50, type: 'EXPIRY_WRITE_OFF', reason: 'Expired on shelf' });
      expect(res.status).toBe(200);
      expect(res.body.data.quantityOnHand).toBe(0);
      const neg = await request(app).post(`/api/v1/pharmacy/stock/batches/${old!.id}/adjust`).set(auth(pharmacist)).send({ quantity: -1, type: 'ADJUSTMENT', reason: 'Breakage' });
      expect(neg.status).toBe(409);
    });
  });

  describe('Billing counter', () => {
    let cbcItemId = '';
    let invoiceId = '';

    beforeAll(async () => {
      const lab = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cbc', 'inv-lft'] });
      expect(lab.status).toBe(201);
    });

    it('lists unbilled lab charges priced from the tariff', async () => {
      const res = await request(app).get(`/api/v1/billing/patients/${patientId}/unbilled`).set(auth(cashier));
      expect(res.status).toBe(200);
      const cbc = res.body.data.find((c: any) => c.source === 'LAB' && c.description.startsWith('Complete Blood Count'));
      expect(cbc ?? res.body.data).toMatchObject({ unitPrice: 250, schemePrice: 120, priced: true });
      cbcItemId = cbc.sourceRefId;
    });

    it('discounts above the limit need approval', async () => {
      const big = await request(app)
        .post('/api/v1/billing/invoices')
        .set(auth(cashier))
        .send({ patientId, charges: [{ source: 'LAB', sourceRefId: cbcItemId }], discount: { amount: 50, reason: 'Staff family' } });
      expect(big.status).toBe(403);
      const noReason = await request(app)
        .post('/api/v1/billing/invoices')
        .set(auth(cashier))
        .send({ patientId, charges: [{ source: 'LAB', sourceRefId: cbcItemId }], discount: { amount: 20, reason: '' } });
      expect(noReason.status).toBe(400);
      const ok = await request(app)
        .post('/api/v1/billing/invoices')
        .set(auth(cashier))
        .send({ patientId, charges: [{ source: 'LAB', sourceRefId: cbcItemId }], discount: { amount: 20, reason: 'Senior citizen' } });
      expect(ok.status).toBe(201);
      expect(ok.body.data).toMatchObject({ totalAmount: 250, discountAmount: 20, payableAmount: 230, status: 'PENDING' });
      invoiceId = ok.body.data.id;
    });

    it('a charge cannot be billed twice', async () => {
      const res = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({ patientId, charges: [{ source: 'LAB', sourceRefId: cbcItemId }] });
      expect(res.status).toBe(409);
      const unbilled = await request(app).get(`/api/v1/billing/patients/${patientId}/unbilled`).set(auth(cashier));
      expect(unbilled.body.data.some((c: any) => c.sourceRefId === cbcItemId)).toBe(false);
    });

    it('card payments need a reference; two cashiers cannot both collect the balance', async () => {
      const noRef = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/payments`).set(auth(cashier)).send({ amount: 230, method: 'CARD' });
      expect(noRef.status).toBe(400);
      const pay = () => request(app).post(`/api/v1/billing/invoices/${invoiceId}/payments`).set(auth(cashier)).send({ amount: 230, method: 'UPI', reference: `UPI${Math.random()}` });
      const results = await Promise.all([pay(), pay()]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      const inv = await request(app).get(`/api/v1/billing/invoices/${invoiceId}`).set(auth(cashier));
      expect(inv.body.data).toMatchObject({ paidAmount: 230, status: 'PAID' });
    });

    it('the same UPI/card reference cannot be recorded twice', async () => {
      const used = await prisma.paymentTransaction.findFirst({ where: { invoiceId, paymentMethod: 'UPI' } });
      const other = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({
        patientId,
        charges: [{ source: 'LAB', sourceRefId: (await prisma.labOrderItem.findFirst({ where: { labOrder: { patientId }, testName: { startsWith: 'Liver' } } }))!.id }],
      });
      const res = await request(app).post(`/api/v1/billing/invoices/${other.body.data.id}/payments`).set(auth(cashier)).send({ amount: 10, method: 'UPI', reference: used!.transactionReference });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/already recorded on receipt REC-/);
      await request(app).post(`/api/v1/billing/invoices/${other.body.data.id}/cancel`).set(auth(cashier)).send({ reason: 'Test cleanup' });
    });

    it('a paid bill cannot be cancelled', async () => {
      const res = await request(app).post(`/api/v1/billing/invoices/${invoiceId}/cancel`).set(auth(cashier)).send({ reason: 'Mistake' });
      expect(res.status).toBe(409);
    });

    it('cancelling an unpaid bill frees its charges for re-billing', async () => {
      const unbilled = await request(app).get(`/api/v1/billing/patients/${patientId}/unbilled`).set(auth(cashier));
      const lft = unbilled.body.data.find((c: any) => c.description.startsWith('Liver Function'));
      const inv = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({ patientId, charges: [{ source: 'LAB', sourceRefId: lft.sourceRefId }] });
      expect(inv.status).toBe(201);
      const c = await request(app).post(`/api/v1/billing/invoices/${inv.body.data.id}/cancel`).set(auth(cashier)).send({ reason: 'Wrong test billed' });
      expect(c.status).toBe(200);
      expect(c.body.data).toMatchObject({ status: 'CANCELLED', balanceDue: 0 });
      const again = await request(app).get(`/api/v1/billing/patients/${patientId}/unbilled`).set(auth(cashier));
      expect(again.body.data.some((x: any) => x.sourceRefId === lft.sourceRefId)).toBe(true);
      const pay = await request(app).post(`/api/v1/billing/invoices/${inv.body.data.id}/payments`).set(auth(cashier)).send({ amount: 10, method: 'CASH' });
      expect(pay.status).toBe(409);
    });

    it('a government scheme bill is cashless at the scheme rate', async () => {
      const lab = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cbc'] });
      const itemId = lab.body.data.items?.[0]?.id ?? (await prisma.labOrderItem.findFirst({ where: { labOrderId: lab.body.data.id } }))!.id;
      const disc = await request(app)
        .post('/api/v1/billing/invoices')
        .set(auth(cashier))
        .send({ patientId, charges: [{ source: 'LAB', sourceRefId: itemId }], schemeCode: 'SCH_PMJAY', discount: { amount: 10, reason: 'x yz' } });
      expect(disc.status).toBe(400);
      const res = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({ patientId, charges: [{ source: 'LAB', sourceRefId: itemId }], schemeCode: 'SCH_PMJAY' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ totalAmount: 120, schemeCoveredAmount: 120, payableAmount: 0, status: 'PAID', schemeCode: 'SCH_PMJAY' });
    });

    it('a test without a tariff cannot be billed until it is priced', async () => {
      const lab = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-kft'] });
      expect(lab.status).toBe(201);
      const unbilled = await request(app).get(`/api/v1/billing/patients/${patientId}/unbilled`).set(auth(cashier));
      const kft = unbilled.body.data.find((c: any) => c.description.startsWith('Kidney'));
      expect(kft.priced).toBe(false);
      const res = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({ patientId, charges: [{ source: 'LAB', sourceRefId: kft.sourceRefId }] });
      expect(res.status).toBe(400);
    });

    it('non-billing staff cannot raise bills', async () => {
      const res = await request(app).post('/api/v1/billing/invoices').set(auth(doctor)).send({ patientId, charges: [{ source: 'LAB', sourceRefId: cbcItemId }] });
      expect(res.status).toBe(403);
    });

    it('daily collection report adds up payments and refunds', async () => {
      const res = await request(app).get('/api/v1/billing/reports/daily').set(auth(cashier));
      expect(res.status).toBe(200);
      expect(res.body.data.date).toBe(localDate());
      expect(res.body.data.totalCollected).toBeGreaterThanOrEqual(252);
      expect(res.body.data.totalRefunded).toBeGreaterThanOrEqual(6);
      expect(res.body.data.byMethod.UPI.payments).toBeGreaterThanOrEqual(230);
      expect(res.body.data.net).toBe(Math.round((res.body.data.totalCollected - res.body.data.totalRefunded) * 100) / 100);
    });
  });

  describe('Patient app: my bills', () => {
    it('lists own bills only, without internal notes', async () => {
      const res = await request(app).get('/api/v1/me/bills').set(auth(patientToken));
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(3);
      expect(res.body.data.every((b: any) => b.patient.id === patientId)).toBe(true);
      expect(res.body.data.every((b: any) => b.discountReason === undefined)).toBe(true);
      const other = await request(app).get(`/api/v1/me/bills/${res.body.data[0].id}`).set(auth(otherPatient));
      expect(other.status).toBe(404);
    });

    it('patient can pay an unpaid bill online', async () => {
      const unbilled = await request(app).get(`/api/v1/billing/patients/${patientId}/unbilled`).set(auth(cashier));
      const lft = unbilled.body.data.find((c: any) => c.description.startsWith('Liver Function'));
      const inv = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({ patientId, charges: [{ source: 'LAB', sourceRefId: lft.sourceRefId }] });
      const id = inv.body.data.id;
      const detail = await request(app).get(`/api/v1/me/bills/${id}`).set(auth(patientToken));
      expect(detail.body.data).toMatchObject({ balanceDue: 450, onlinePaymentEnabled: true });
      const start = await request(app).post(`/api/v1/me/bills/${id}/payment`).set(auth(patientToken));
      expect(start.status).toBe(201);
      expect(start.body.data.paymentUrl).toBeTruthy();
      const other = await request(app).post(`/api/v1/me/bills/${id}/payment`).set(auth(otherPatient));
      expect(other.status).toBe(404);
      // Complete via the mock gateway page.
      const linkId = start.body.data.paymentUrl.split('/').pop();
      await request(app).get(`/api/v1/payments/mock/${linkId}`);
      const after = await request(app).get(`/api/v1/me/bills/${id}`).set(auth(patientToken));
      expect(after.body.data).toMatchObject({ status: 'PAID', balanceDue: 0 });
    });
  });
});
