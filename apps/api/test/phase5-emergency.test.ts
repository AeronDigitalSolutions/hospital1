import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { addDays, localDate } from '../src/lib/facility-time.js';
import { suggestAcuity, vitalAlerts } from '../src/modules/emergency/emergency.service.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DOCTOR_ID = 'usr_doctor_sharma';

describe('Phase 5: emergency department', () => {
  let doctor = '', nurse = '', desk = '', cashier = '', pharmacist = '';
  let patientToken = '';
  let geeta = '', hari = '', kishan = '', laxmi = '';
  let caseA = '', encA = '';
  let unknownCase = '';
  const freeTrolleys: string[] = [];

  const newPatient = async (firstName: string, gender: 'MALE' | 'FEMALE', phone: string) => {
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
      firstName, lastName: 'Verma', gender, dateOfBirth: '1970-04-04', contacts: [{ type: 'PHONE', value: phone, isPrimary: true }], identifiers: [],
    });
    expect(p.status).toBe(201);
    return p.body.data.id as string;
  };
  const register = (body: Record<string, unknown>, token = desk) => request(app).post('/api/v1/emergency/cases').set(auth(token)).send(body);
  const triage = (id: string, body: Record<string, unknown>, token = nurse) => request(app).post(`/api/v1/emergency/cases/${id}/triage`).set(auth(token)).send(body);
  const dispose = (id: string, body: Record<string, unknown>, token = doctor) => request(app).post(`/api/v1/emergency/cases/${id}/disposition`).set(auth(token)).send(body);
  const get = async (id: string) => (await request(app).get(`/api/v1/emergency/cases/${id}`).set(auth(nurse))).body.data;
  const bedStatus = async (id: string) => (await prisma.bed.findUniqueOrThrow({ where: { id } })).status;

  beforeAll(async () => {
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: DOCTOR_ID, username: 'dr.sharma' });
    nurse = await authService.createTestToken(SYSTEM_ROLES.NURSE, { id: 'p5_nurse' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p5_desk' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p5_cashier' });
    pharmacist = await authService.createTestToken(SYSTEM_ROLES.PHARMACIST, { id: 'p5_pharmacist' });
    geeta = await newPatient('Geeta', 'FEMALE', '9415099001');
    hari = await newPatient('Hari', 'MALE', '9415099002');
    kishan = await newPatient('Kishan', 'MALE', '9415099003');
    laxmi = await newPatient('Laxmi', 'FEMALE', '9415099004');
    patientToken = await authService.createTestToken(SYSTEM_ROLES.PATIENT, { id: 'p5_patient', patientId: geeta });
    const t = await request(app).get('/api/v1/emergency/trolleys').set(auth(nurse));
    expect(t.status).toBe(200);
    freeTrolleys.push(...t.body.data.filter((b: any) => b.status === 'AVAILABLE').map((b: any) => b.id));
    // Make sure there are at least two free trolleys for the test.
    for (const b of t.body.data.filter((b: any) => b.status === 'CLEANING').slice(0, Math.max(0, 2 - freeTrolleys.length))) {
      await request(app).post(`/api/v1/ipd/beds/${b.id}/status`).set(auth(nurse)).send({ status: 'AVAILABLE' });
      freeTrolleys.push(b.id);
    }
    expect(freeTrolleys.length).toBeGreaterThanOrEqual(2);
  });

  describe('triage rules', () => {
    it('vital signs suggest the acuity', () => {
      expect(suggestAcuity({ spo2: 85 }, null, [])).toBe('RED');
      expect(suggestAcuity({ bloodPressureSystolic: 82, bloodPressureDiastolic: 50 }, null, [])).toBe('RED');
      expect(suggestAcuity({ heartRate: 150 }, null, [])).toBe('RED');
      expect(suggestAcuity({}, 7, [])).toBe('RED');
      expect(suggestAcuity({ spo2: 92 }, null, [])).toBe('YELLOW');
      expect(suggestAcuity({ temperature: 103.5 }, null, [])).toBe('YELLOW'); // °F
      expect(suggestAcuity({ painScore: 9 }, null, [])).toBe('YELLOW');
      expect(suggestAcuity({ heartRate: 88, spo2: 98, bloodPressureSystolic: 124 }, 15, [])).toBe('GREEN');
    });
    it('danger signs override normal vitals', () => {
      expect(suggestAcuity({ spo2: 99 }, 15, ['MAJOR_TRAUMA'])).toBe('RED');
      expect(suggestAcuity({ spo2: 99 }, 15, ['CHEST_PAIN'])).toBe('YELLOW');
    });
    it('alerts name the abnormal values', () => {
      expect(vitalAlerts({ spo2: 86, heartRate: 128 })).toEqual([
        { level: 'RED', label: 'SpO₂ 86%' },
        { level: 'YELLOW', label: 'Pulse 128' },
      ]);
    });
  });

  describe('arrival and triage', () => {
    it('only emergency staff see the board', async () => {
      expect((await request(app).get('/api/v1/emergency/board').set(auth(cashier))).status).toBe(403);
      expect((await request(app).get('/api/v1/emergency/board').set(auth(desk))).status).toBe(200);
    });

    it('the desk registers an arrival; it waits for triage', async () => {
      const res = await register({ patientId: geeta, arrivalMode: 'AMBULANCE_108', broughtBy: 'Husband', broughtByPhone: '9415099101', chiefComplaint: 'Breathlessness since morning' });
      expect(res.status).toBe(201);
      const c = res.body.data;
      expect(c.caseNumber).toMatch(/^ER-\d{4}-\d{6}$/);
      expect(c.status).toBe('WAITING');
      expect(c.acuity).toBeNull();
      caseA = c.id;
      encA = c.encounterId;
      const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: encA } });
      expect(enc.type).toBe('EMERGENCY');
      expect(enc.priority).toBe('EMERGENCY');
      expect(c.timeline.map((e: any) => e.type)).toEqual(['ARRIVED']);
    });

    it('one open case per patient', async () => {
      const res = await register({ patientId: geeta, chiefComplaint: 'Again' });
      expect(res.status).toBe(409);
    });

    it('requires a patient or an unknown-patient description', async () => {
      expect((await register({ chiefComplaint: 'Fall' })).status).toBe(400);
    });

    it('an unconscious unknown patient is registered with an estimated age, as an MLC', async () => {
      const res = await register({
        unidentified: { gender: 'MALE', estimatedAgeYears: 35, description: 'Found on highway, red shirt' },
        arrivalMode: 'POLICE',
        chiefComplaint: 'Road traffic accident, unconscious',
        isMlc: true,
        policeStation: 'Saifai PS',
      });
      expect(res.status).toBe(201);
      const c = res.body.data;
      unknownCase = c.id;
      expect(c.isUnidentified).toBe(true);
      expect(c.patient.name).toBe('Unknown Male');
      expect(c.patient.ageEstimated).toBe(true);
      expect(c.patient.age).toBe(35);
      expect(c.isMlc).toBe(true);
      expect(c.mlcNumber).toMatch(/^MLC-\d{4}-\d{6}$/);
      expect(c.timeline.map((e: any) => e.type)).toEqual(['ARRIVED', 'MLC_REGISTERED']);
    });

    it('the desk cannot triage; a nurse can', async () => {
      expect((await triage(caseA, { acuity: 'GREEN' }, desk)).status).toBe(403);
    });

    it('triaging below what the vitals suggest needs a reason', async () => {
      const low = await triage(caseA, { acuity: 'GREEN', vitals: { spo2: 86, heartRate: 118, bloodPressureSystolic: 130, bloodPressureDiastolic: 80, respiratoryRate: 28 } });
      expect(low.status).toBe(400);
      expect(low.body.error.message).toMatch(/suggest RED/);
      const ok = await triage(caseA, { acuity: 'RED', vitals: { spo2: 86, heartRate: 118, bloodPressureSystolic: 130, bloodPressureDiastolic: 80, respiratoryRate: 28 }, dangerSigns: ['SEVERE_RESPIRATORY_DISTRESS'], gcsScore: 15 });
      expect(ok.status).toBe(200);
      const c = ok.body.data;
      expect(c.status).toBe('TRIAGED');
      expect(c.acuity).toBe('RED');
      expect(c.suggestedAcuity).toBe('RED');
      expect(c.alerts.map((a: any) => a.label)).toEqual(['SpO₂ 86%', 'Resp 28/min']);
      expect(c.overdue).toBe(true); // RED: a doctor is due immediately
      const vitals = await prisma.vitalSign.count({ where: { encounterId: encA } });
      expect(vitals).toBe(1);
    });

    it('override with a reason is recorded', async () => {
      const r = await register({ patientId: hari, chiefComplaint: 'Chest pain after lifting' });
      const id = r.body.data.id;
      const t = await triage(id, { acuity: 'GREEN', dangerSigns: ['CHEST_PAIN'], vitals: { heartRate: 80, spo2: 99 }, overrideReason: 'Musculoskeletal, reproducible on palpation' });
      expect(t.status).toBe(200);
      expect(t.body.data.suggestedAcuity).toBe('YELLOW');
      expect(t.body.data.acuityOverrideReason).toMatch(/Musculoskeletal/);
      const re = await triage(id, { acuity: 'YELLOW', vitals: { heartRate: 112 } });
      expect(re.status).toBe(200);
      expect(re.body.data.timeline.map((e: any) => e.type)).toEqual(['ARRIVED', 'TRIAGED', 'RETRIAGED']);
    });

    it('the board puts untriaged patients first, then RED, YELLOW, GREEN', async () => {
      const b = (await request(app).get('/api/v1/emergency/board').set(auth(nurse))).body.data;
      const mine = b.cases.filter((c: any) => [caseA, unknownCase].includes(c.id) || c.patient.id === hari);
      expect(mine.map((c: any) => c.acuity)).toEqual([null, 'RED', 'YELLOW']);
      expect(b.counts.awaitingTriage).toBeGreaterThanOrEqual(1);
      expect(b.counts.red).toBeGreaterThanOrEqual(1);
    });
  });

  describe('treatment', () => {
    it('trolleys: only free emergency trolleys, one patient each, moved trolleys go for cleaning', async () => {
      const [t1, t2] = freeTrolleys;
      const wrong = await request(app).post(`/api/v1/emergency/cases/${caseA}/assign`).set(auth(nurse)).send({ bedId: 'bed-mmw-101-1' });
      expect(wrong.status).toBe(400);
      const a = await request(app).post(`/api/v1/emergency/cases/${caseA}/assign`).set(auth(nurse)).send({ bedId: t1, doctorId: DOCTOR_ID });
      expect(a.status).toBe(200);
      expect(a.body.data.bed.id).toBe(t1);
      expect(a.body.data.doctor.name).toMatch(/Sharma/);
      expect(await bedStatus(t1)).toBe('OCCUPIED');
      const clash = await request(app).post(`/api/v1/emergency/cases/${unknownCase}/assign`).set(auth(nurse)).send({ bedId: t1 });
      expect(clash.status).toBe(409);
      const move = await request(app).post(`/api/v1/emergency/cases/${caseA}/assign`).set(auth(nurse)).send({ bedId: t2 });
      expect(move.status).toBe(200);
      expect(await bedStatus(t1)).toBe('CLEANING');
      expect(await bedStatus(t2)).toBe('OCCUPIED');
      const board = (await request(app).get('/api/v1/ipd/beds').set(auth(nurse))).body.data;
      const bed = board.flatMap((w: any) => w.beds).find((x: any) => x.id === t2);
      expect(bed.emergencyCase.id).toBe(caseA);
      // The IPD board cannot free an occupied trolley.
      expect((await request(app).post(`/api/v1/ipd/beds/${t2}/status`).set(auth(nurse)).send({ status: 'CLEANING' })).status).toBe(409);
      await request(app).post(`/api/v1/ipd/beds/${t1}/status`).set(auth(nurse)).send({ status: 'AVAILABLE' });
    });

    it('resuscitation is timed; it cannot be started twice', async () => {
      const s = await request(app).post(`/api/v1/emergency/cases/${unknownCase}/resuscitation`).set(auth(nurse)).send({ action: 'START' });
      expect(s.status).toBe(200);
      expect(s.body.data.resuscitation.active).toBe(true);
      expect(s.body.data.acuity).toBe('RED');
      expect((await request(app).post(`/api/v1/emergency/cases/${unknownCase}/resuscitation`).set(auth(nurse)).send({ action: 'START' })).status).toBe(409);
      const e = await request(app).post(`/api/v1/emergency/cases/${unknownCase}/resuscitation`).set(auth(doctor)).send({ action: 'STOP', outcome: 'ROSC achieved' });
      expect(e.status).toBe(200);
      expect(e.body.data.resuscitation.active).toBe(false);
      expect((await request(app).post(`/api/v1/emergency/cases/${unknownCase}/resuscitation`).set(auth(doctor)).send({ action: 'STOP' })).status).toBe(409);
    });

    it('only a doctor marks the patient seen, once', async () => {
      expect((await request(app).post(`/api/v1/emergency/cases/${caseA}/seen`).set(auth(nurse))).status).toBe(403);
      expect((await request(app).post(`/api/v1/emergency/cases/${caseA}/seen`).set(auth(desk))).status).toBe(403);
      expect((await dispose(caseA, { disposition: 'LAMA', notes: 'left' }, desk)).status).toBe(403);
      const s = await request(app).post(`/api/v1/emergency/cases/${caseA}/seen`).set(auth(doctor));
      expect(s.status).toBe(200);
      expect(s.body.data.status).toBe('IN_TREATMENT');
      expect(s.body.data.overdue).toBe(false);
      expect((await request(app).post(`/api/v1/emergency/cases/${caseA}/seen`).set(auth(doctor))).status).toBe(409);
    });

    it('the unknown patient is identified later', async () => {
      const r = await request(app).post(`/api/v1/emergency/cases/${unknownCase}/identify`).set(auth(desk)).send({ firstName: 'Rakesh', lastName: 'Kumar', phone: '9415099111' });
      expect(r.status).toBe(200);
      expect(r.body.data.patient.name).toBe('Rakesh Kumar');
      expect(r.body.data.isUnidentified).toBe(false);
      expect((await request(app).post(`/api/v1/emergency/cases/${unknownCase}/identify`).set(auth(desk)).send({ firstName: 'X', lastName: 'Y' })).status).toBe(409);
    });

    it('an existing case becomes an MLC with police intimation', async () => {
      const r = await request(app).post(`/api/v1/emergency/cases/${caseA}/mlc`).set(auth(nurse)).send({ policeStation: 'Etawah Kotwali' });
      expect(r.status).toBe(200);
      expect(r.body.data.isMlc).toBe(true);
      expect(r.body.data.mlcNumber).toMatch(/^MLC-/);
      expect(r.body.data.policeInformedAt).not.toBeNull();
    });

    it('ER medicines are issued to the case, not billed at the pharmacy counter', async () => {
      const rx = await request(app).post(`/api/v1/opd/encounters/${encA}/prescriptions`).set(auth(doctor)).send({
        items: [{ medicineId: 'med-pant-40', medicineName: 'Pantoprazole 40 mg', dosage: '40 mg', frequency: 'OD', durationDays: 1, route: 'IV' }],
      });
      expect(rx.status).toBe(201);
      await request(app).post('/api/v1/pharmacy/stock/receipts').set(auth(pharmacist)).send({
        supplier: 'Saifai Pharma Distributors',
        lines: [{ medicineId: 'med-pant-40', batchNumber: 'ER-PANT', expiryDate: addDays(localDate(), 300), quantity: 20, mrp: 5, purchasePrice: 2 }],
      });
      const q = await request(app).get('/api/v1/pharmacy/queue').set(auth(pharmacist));
      const row = q.body.data.find((r: any) => r.patient.id === geeta);
      expect(row.emergency.caseNumber).toMatch(/^ER-/);
      const d = await request(app).post(`/api/v1/pharmacy/prescriptions/${row.prescriptionId}/dispense`).set(auth(pharmacist)).send({
        lines: [{ prescriptionItemId: row.items[0].prescriptionItemId, medicineId: 'med-pant-40', quantity: 1 }],
      });
      expect(d.status).toBe(201);
      expect(d.body.data.invoice).toBeNull();
      expect(d.body.data.chargedToEmergencyCase).toMatch(/^ER-/);
    });

    it('the OPD "complete visit" does not close an emergency case', async () => {
      const r = await request(app).post(`/api/v1/opd/encounters/${encA}/complete`).set(auth(doctor)).send({});
      expect(r.status).toBe(409);
    });
  });

  describe('disposition', () => {
    it('discharge needs a doctor who has seen the patient', async () => {
      const hariCase = (await prisma.emergencyCase.findFirstOrThrow({ where: { patientId: hari, status: { not: 'DISPOSED' } } })).id;
      expect((await dispose(hariCase, { disposition: 'DISCHARGED' })).status).toBe(409);
      expect((await dispose(caseA, { disposition: 'DISCHARGED' }, nurse)).status).toBe(403);
      // LAMA: a nurse may record it, with the circumstances.
      expect((await dispose(hariCase, { disposition: 'LAMA' }, nurse)).status).toBe(400);
      const lama = await dispose(hariCase, { disposition: 'LAMA', notes: 'Relatives took patient against advice; risks explained, signed form' }, nurse);
      expect(lama.status).toBe(200);
      expect(lama.body.data.status).toBe('DISPOSED');
      expect((await triage(hariCase, { acuity: 'RED' })).status).toBe(409);
    });

    it('discharge home: trolley to cleaning, visit closed, ER charge and medicines go to the counter bill', async () => {
      const t = (await get(caseA)).bed.id;
      const r = await dispose(caseA, { disposition: 'DISCHARGED', notes: 'Nebulised, SpO2 97% on room air. Inhaler technique taught.' });
      expect(r.status).toBe(200);
      expect(r.body.data.disposition).toBe('DISCHARGED');
      expect(r.body.data.timeline.at(-1).type).toBe('DISPOSED_DISCHARGED');
      expect(await bedStatus(t)).toBe('CLEANING');
      const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: encA } });
      expect(enc.status).toBe('COMPLETED');
      const charges = (await request(app).get(`/api/v1/billing/patients/${geeta}/unbilled`).set(auth(cashier))).body.data;
      const er = charges.find((c: any) => c.sourceRefId === `ER:${caseA}`);
      expect(er.unitPrice).toBe(100);
      expect(er.priced).toBe(true);
      expect(charges.some((c: any) => c.source === 'PHARMACY' && /Pantoprazole/.test(c.description))).toBe(true);
      const bill = await request(app).post('/api/v1/billing/invoices').set(auth(cashier)).send({ patientId: geeta, charges: charges.map((c: any) => ({ source: c.source, sourceRefId: c.sourceRefId })) });
      expect(bill.status).toBe(201);
      expect(bill.body.data.totalAmount).toBe(charges.reduce((t: number, c: any) => t + c.unitPrice * c.quantity, 0));
      expect(bill.body.data.items.some((i: any) => /Emergency evaluation/.test(i.description))).toBe(true);
      await request(app).post(`/api/v1/ipd/beds/${t}/status`).set(auth(nurse)).send({ status: 'AVAILABLE' });
    });

    it('the patient gets the visit summary notification', async () => {
      const n = await request(app).get('/api/v1/me/notifications').set(auth(patientToken));
      expect(n.body.data.some((x: any) => x.kind === 'EMERGENCY_VISIT' && x.data?.encounterId === encA)).toBe(true);
    });

    it('admission from the ER: inpatient stay opens, MLC carried over, ER charges go on the final bill', async () => {
      const board = (await request(app).get('/api/v1/ipd/beds').set(auth(nurse))).body.data;
      const bed = board.filter((w: any) => w.wardType !== 'EMERGENCY' && ['ALL', 'MALE'].includes(w.genderAllowed)).flatMap((w: any) => w.beds).find((b: any) => b.status === 'AVAILABLE');
      expect(bed).toBeTruthy();
      // The identified unknown patient (MLC) has been resuscitated and seen.
      await request(app).post(`/api/v1/emergency/cases/${unknownCase}/seen`).set(auth(doctor));
      const nurseTry = await dispose(unknownCase, { disposition: 'ADMITTED', admit: { bedId: bed.id, admittingDoctorId: DOCTOR_ID, reason: 'Head injury observation' } }, nurse);
      expect(nurseTry.status).toBe(403);
      const r = await dispose(unknownCase, { disposition: 'ADMITTED', admit: { bedId: bed.id, admittingDoctorId: DOCTOR_ID, reason: 'Head injury for observation', provisionalDiagnosis: 'Moderate TBI' } });
      expect(r.status).toBe(200);
      const c = r.body.data;
      expect(c.disposition).toBe('ADMITTED');
      expect(c.admissionId).toBeTruthy();
      const adm = (await request(app).get(`/api/v1/ipd/admissions/${c.admissionId}`).set(auth(nurse))).body.data;
      expect(adm.source).toBe('EMERGENCY');
      expect(adm.isMlc).toBe(true);
      expect(adm.bed.id).toBe(bed.id);
      const running = (await request(app).get(`/api/v1/ipd/admissions/${c.admissionId}/bill`).set(auth(nurse))).body.data;
      expect(running.lines.some((l: any) => /Emergency evaluation/.test(l.description))).toBe(true);
    });

    it('observation in the ER ward: admitted onto the trolley the patient is already on', async () => {
      const r = await register({ patientId: kishan, chiefComplaint: 'Vomiting, dehydration' });
      const id = r.body.data.id;
      await triage(id, { acuity: 'YELLOW', vitals: { heartRate: 112 } });
      const free = (await request(app).get('/api/v1/emergency/trolleys').set(auth(nurse))).body.data.find((b: any) => b.status === 'AVAILABLE');
      await request(app).post(`/api/v1/emergency/cases/${id}/assign`).set(auth(nurse)).send({ bedId: free.id });
      await request(app).post(`/api/v1/emergency/cases/${id}/seen`).set(auth(doctor));
      const d = await dispose(id, { disposition: 'ADMITTED', admit: { bedId: free.id, admittingDoctorId: DOCTOR_ID, reason: 'Observation 24 hours' } });
      expect(d.status).toBe(200);
      const adm = (await request(app).get(`/api/v1/ipd/admissions/${d.body.data.admissionId}`).set(auth(nurse))).body.data;
      expect(adm.bed.id).toBe(free.id);
      expect(await bedStatus(free.id)).toBe('OCCUPIED');
    });

    it('death: time of death recorded, patient marked deceased, no new case possible', async () => {
      const r = await register({ patientId: laxmi, arrivalMode: 'AMBULANCE_108', chiefComplaint: 'Cardiac arrest at home' });
      const id = r.body.data.id;
      await request(app).post(`/api/v1/emergency/cases/${id}/resuscitation`).set(auth(nurse)).send({ action: 'START' });
      expect((await dispose(id, { disposition: 'DECEASED' })).status).toBe(400);
      const tod = new Date().toISOString();
      const d = await dispose(id, { disposition: 'DECEASED', timeOfDeath: tod, notes: 'CPR 30 min, no ROSC' });
      expect(d.status).toBe(200);
      expect(d.body.data.resuscitation.active).toBe(false);
      const p = await prisma.patient.findUniqueOrThrow({ where: { id: laxmi } });
      expect(p.deceasedAt?.toISOString()).toBe(tod);
      expect((await register({ patientId: laxmi, chiefComplaint: 'x yz' })).status).toBe(409);
    });

    it('closed cases and the MLC register are listed', async () => {
      const closed = (await request(app).get('/api/v1/emergency/cases?status=DISPOSED').set(auth(nurse))).body.data;
      expect(closed.map((c: any) => c.disposition)).toEqual(expect.arrayContaining(['DISCHARGED', 'LAMA', 'ADMITTED', 'DECEASED']));
      const mlc = (await request(app).get('/api/v1/emergency/cases?mlc=true').set(auth(nurse))).body.data;
      expect(mlc.length).toBeGreaterThanOrEqual(2);
      expect(mlc.every((c: any) => c.isMlc)).toBe(true);
      const board = (await request(app).get('/api/v1/emergency/board').set(auth(nurse))).body.data;
      expect(board.last24h.DISCHARGED).toBeGreaterThanOrEqual(1);
    });

    it('every step is on the audit trail', async () => {
      const actions = (await prisma.auditEvent.findMany({ where: { resourceId: caseA } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['EMERGENCY_REGISTERED', 'EMERGENCY_TRIAGED', 'EMERGENCY_SEEN', 'MLC_REGISTERED', 'EMERGENCY_DISPOSED']));
    });
  });
});
