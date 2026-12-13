import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { news2, gcs, preOpMissing, icuAlerts } from '@chikitsaalye/validation';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const SURGEON = 'usr_doctor_gupta';
const ANAESTHETIST = 'usr_doctor_sharma';
const inMinutes = (m: number) => new Date(Date.now() + m * 60 * 1000).toISOString();

describe('Phase 6: operation theatre and ICU', () => {
  let surgeon = '', anaesthetist = '', nurse = '', otNurse = '', icuNurse = '', desk = '', cashier = '';
  let asha = '', bina = '', chanda = '';
  let admA = '', admB = '', admC = '';
  let srgA = '', srgB = '';

  const newPatient = async (firstName: string, phone: string) => {
    const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
      firstName, lastName: 'Devi', gender: 'FEMALE', dateOfBirth: '1984-02-02', contacts: [{ type: 'PHONE', value: phone, isPrimary: true }], identifiers: [],
    });
    expect(p.status).toBe(201);
    return p.body.data.id as string;
  };
  const admit = async (patientId: string, bedId: string) => {
    const r = await request(app).post('/api/v1/ipd/admissions').set(auth(desk)).send({ patientId, bedId, admittingDoctorId: SURGEON, reason: 'Pain right iliac fossa', source: 'OPD' });
    expect(r.status).toBe(201);
    return r.body.data.id as string;
  };
  const book = (body: Record<string, unknown>, token = surgeon) => request(app).post('/api/v1/ot/surgeries').set(auth(token)).send(body);
  const post = (path: string, body: Record<string, unknown>, token = otNurse) => request(app).post(`/api/v1/ot/surgeries/${srgA}${path}`).set(auth(token)).send(body);
  const time = (event: string, extra: Record<string, unknown> = {}) => post('/times', { event, ...extra });
  const getA = async () => (await request(app).get(`/api/v1/ot/surgeries/${srgA}`).set(auth(otNurse))).body.data;
  const appendix = (extra: Record<string, unknown> = {}) => ({
    admissionId: admA,
    theatreId: 'ot-1',
    procedureId: 'proc-appen',
    side: 'RIGHT',
    priority: 'URGENT',
    diagnosis: 'Acute appendicitis',
    scheduledStart: inMinutes(120),
    durationMinutes: 90,
    surgeonId: SURGEON,
    plannedAnaesthesia: 'GA',
    bloodUnitsRequired: 1,
    ...extra,
  });
  const fullPreOp = {
    consentSigned: true,
    anaesthesiaConsentSigned: true,
    consentWitness: 'Husband',
    siteMarked: true,
    npoSince: inMinutes(-480),
    investigationsReviewed: true,
    bloodArranged: true,
    idBandChecked: true,
    allergiesChecked: true,
    jewelleryAndProsthesesRemoved: true,
  };

  beforeAll(async () => {
    surgeon = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: SURGEON, username: 'dr.gupta' });
    anaesthetist = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: ANAESTHETIST, username: 'dr.sharma' });
    nurse = await authService.createTestToken(SYSTEM_ROLES.NURSE, { id: 'p6_nurse' });
    otNurse = await authService.createTestToken(SYSTEM_ROLES.OT_STAFF, { id: 'p6_ot_nurse' });
    icuNurse = await authService.createTestToken(SYSTEM_ROLES.ICU_STAFF, { id: 'p6_icu_nurse' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p6_desk' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p6_cashier' });

    // A ward and ICU of our own, so earlier test files cannot have used up the beds.
    await prisma.ward.createMany({
      data: [
        { id: 'ward-p6', departmentId: 'dept-gen-surg', code: 'WARD_P6', name: 'P6 Surgical Ward', wardType: 'GENERAL', genderAllowed: 'ALL' },
        { id: 'ward-p6-icu', departmentId: 'dept-icu', code: 'WARD_P6_ICU', name: 'P6 Surgical ICU', wardType: 'ICU', genderAllowed: 'ALL' },
      ],
    });
    await prisma.room.createMany({
      data: [
        { id: 'rm-p6', wardId: 'ward-p6', code: 'RM_P6', name: 'P6 bay', maxOccupancy: 6 },
        { id: 'rm-p6-icu', wardId: 'ward-p6-icu', code: 'RM_P6_ICU', name: 'P6 ICU bay', roomType: 'ICU_BAY', maxOccupancy: 4 },
      ],
    });
    await prisma.bed.createMany({
      data: [
        ...[1, 2, 3].map((i) => ({ id: `bed-p6-${i}`, wardId: 'ward-p6', roomId: 'rm-p6', code: `BED_P6_${i}`, name: `P6 Bed ${i}`, dailyRate: 500 })),
        { id: 'bed-p6-icu-1', wardId: 'ward-p6-icu', roomId: 'rm-p6-icu', code: 'BED_P6_ICU_1', name: 'P6 ICU Bed 1', bedType: 'ICU_VENTILATOR', dailyRate: 2500 },
      ],
    });
    asha = await newPatient('Asha', '9415066001');
    bina = await newPatient('Bina', '9415066002');
    chanda = await newPatient('Chanda', '9415066003');
    admA = await admit(asha, 'bed-p6-1');
    admB = await admit(bina, 'bed-p6-2');
    admC = await admit(chanda, 'bed-p6-3');
  });

  describe('scores and rules', () => {
    it('NEWS2 adds up the RCP bands', () => {
      const r = news2({ respiratoryRate: 22, spo2: 95, oxygenDevice: 'ROOM_AIR', systolic: 105, heartRate: 115, consciousness: 'A', temperature: 38.5 });
      expect(r.score).toBe(7); // 2 + 1 + 0 + 1 + 2 + 0 + 1
      expect(r.risk).toBe('HIGH');
      expect(r.complete).toBe(true);
      expect(news2({ respiratoryRate: 16, spo2: 98, oxygenDevice: 'ROOM_AIR', systolic: 124, heartRate: 78, consciousness: 'A', temperature: 37 }).score).toBe(0);
      expect(news2({ respiratoryRate: 16, spo2: 98, oxygenDevice: 'ROOM_AIR', systolic: 124, heartRate: 78, consciousness: 'V', temperature: 37 }).risk).toBe('LOW_MEDIUM');
      expect(news2({ heartRate: 78 }).complete).toBe(false);
      // Any oxygen support scores 2; a reduced GCS counts as new confusion.
      expect(news2({ oxygenDevice: 'NASAL_CANNULA', gcsEye: 3, gcsVerbal: 4, gcsMotor: 6 }).score).toBe(5);
    });
    it('GCS shows T when intubated and alerts flag a low MAP', () => {
      expect(gcs({ gcsEye: 2, gcsMotor: 5, intubated: true }).label).toBe('E2 VT M5 (7T)');
      expect(gcs({ gcsEye: 4, gcsVerbal: 5, gcsMotor: 6 }).total).toBe(15);
      expect(icuAlerts({ systolic: 80, diastolic: 45 })).toContainEqual({ level: 'RED', label: 'MAP 57' });
    });
    it('pre-op checklist lists what is missing', () => {
      expect(preOpMissing(null, { side: 'NA', bloodUnitsRequired: 0 })).not.toContain('Site marking');
      expect(preOpMissing({ ...fullPreOp, bloodArranged: false }, { side: 'LEFT', bloodUnitsRequired: 2 })).toEqual(['2 unit(s) of blood arranged']);
    });
  });

  describe('scheduling', () => {
    it('the desk has no theatre access', async () => {
      expect((await request(app).get('/api/v1/ot/schedule').set(auth(desk))).status).toBe(403);
    });

    it('surgeon books an appendicectomy; it is not ready for theatre yet', async () => {
      const r = await book(appendix());
      expect(r.status).toBe(201);
      const s = r.body.data;
      srgA = s.id;
      expect(s.surgeryNumber).toMatch(/^SRG-\d{4}-\d{6}$/);
      expect(s.status).toBe('SCHEDULED');
      expect(s.procedure.name).toMatch(/Appendectomy/);
      expect(s.durationMinutes).toBe(90);
      expect(s.readiness.canWheelIn).toBe(false);
      expect(s.readiness.blockers).toContain('Pre-anaesthetic check');
      expect(s.readiness.blockers).toContain('Pre-op: Surgical consent');
      expect(s.readiness.blockers).toContain('Pre-op: Site marking');
    });

    it('the theatre, the surgeon and the patient cannot be double-booked', async () => {
      const theatre = await book({ ...appendix({ admissionId: admB, surgeonId: ANAESTHETIST }), scheduledStart: inMinutes(150) }, anaesthetist);
      expect(theatre.status).toBe(409);
      expect(theatre.body.error.message).toMatch(/OT-1 is booked/);
      const surgeonBusy = await book({ ...appendix({ admissionId: admB, theatreId: 'ot-2' }), scheduledStart: inMinutes(100) });
      expect(surgeonBusy.status).toBe(409);
      expect(surgeonBusy.body.error.message).toMatch(/surgeon is operating in OT-1/);
      const patientBusy = await book({ ...appendix({ theatreId: 'ot-2', surgeonId: ANAESTHETIST }), scheduledStart: inMinutes(130) }, anaesthetist);
      expect(patientBusy.status).toBe(409);
      expect(patientBusy.body.error.message).toMatch(/patient already has an operation/);
    });

    it('a second case is booked, moved and cancelled', async () => {
      const r = await book({ ...appendix({ admissionId: admB, theatreId: 'ot-2', procedureId: 'proc-debrid', side: 'LEFT', diagnosis: 'Infected wound left leg', plannedAnaesthesia: 'SPINAL', bloodUnitsRequired: 0 }), scheduledStart: inMinutes(300), durationMinutes: 45 });
      expect(r.status).toBe(201);
      srgB = r.body.data.id;
      const moved = await request(app).post(`/api/v1/ot/surgeries/${srgB}/reschedule`).set(auth(otNurse)).send({ scheduledStart: inMinutes(24 * 60), durationMinutes: 60, reason: 'Awaiting sugar control' });
      expect(moved.status).toBe(200);
      expect(moved.body.data.rescheduleCount).toBe(1);
      expect(moved.body.data.durationMinutes).toBe(60);
      const cancel = await request(app).post(`/api/v1/ot/surgeries/${srgB}/cancel`).set(auth(otNurse)).send({ reason: 'Patient refused surgery' });
      expect(cancel.body.data.status).toBe('CANCELLED');
      expect(cancel.body.data.cancellation.reason).toBe('Patient refused surgery');
    });

    it('a booked admission cannot be cancelled or discharged', async () => {
      const c = await book({ ...appendix({ admissionId: admC, theatreId: 'ot-3', priority: 'EMERGENCY' }), scheduledStart: inMinutes(400) });
      expect(c.status).toBe(201);
      const cancelAdm = await request(app).post(`/api/v1/ipd/admissions/${admC}/cancel`).set(auth(desk)).send({ reason: 'wrong patient' });
      expect(cancelAdm.status).toBe(409);
      expect(cancelAdm.body.error.message).toMatch(/operation is booked/);
      const dis = await request(app).post(`/api/v1/ipd/admissions/${admC}/discharge/initiate`).set(auth(surgeon)).send({ dischargeType: 'NORMAL' });
      expect(dis.status).toBe(409);
      expect(dis.body.error.message).toMatch(/still booked/);
    });
  });

  describe('pre-op', () => {
    it('cannot go in before the pre-anaesthetic check', async () => {
      const r = await time('IN_ROOM');
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(/Pre-anaesthetic check/);
    });

    it('only a doctor records the PAC; a risk needs advice', async () => {
      const base = { asaGrade: 2, emergency: true, mallampati: 2, plannedAnaesthesia: 'GA', fitness: 'FIT_WITH_RISK' };
      expect((await post('/pac', { ...base, advice: 'x' }, nurse)).status).toBe(403);
      expect((await post('/pac', base, anaesthetist)).status).toBe(400);
      const ok = await post('/pac', { ...base, comorbidities: 'Hypothyroid', advice: 'Continue thyroxine; aspiration precautions' }, anaesthetist);
      expect(ok.status).toBe(200);
      expect(ok.body.data.pac.asaGrade).toBe(2);
      expect(ok.body.data.pac.fitness).toBe('FIT_WITH_RISK');
      expect(ok.body.data.anaesthetist.id).toBe(ANAESTHETIST);
    });

    it('an incomplete pre-op checklist keeps the patient out', async () => {
      const part = await post('/pre-op', { ...fullPreOp, bloodArranged: false }, nurse);
      expect(part.status).toBe(200);
      expect(part.body.data.preOp.complete).toBe(false);
      expect(part.body.data.preOp.missing).toEqual(['1 unit(s) of blood arranged']);
      const r = await time('IN_ROOM');
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(/blood arranged/);
      const full = await post('/pre-op', fullPreOp, nurse);
      expect(full.body.data.preOp.complete).toBe(true);
      expect(full.body.data.readiness.canWheelIn).toBe(true);
    });
  });

  describe('in theatre', () => {
    it('patient is wheeled in; the theatre shows as in use', async () => {
      const r = await time('IN_ROOM');
      expect(r.status).toBe(200);
      expect(r.body.data.status).toBe('IN_THEATRE');
      const board = (await request(app).get('/api/v1/ot/schedule').set(auth(otNurse))).body.data;
      expect(board.theatres.find((t: any) => t.code === 'OT-1').inUse).toBe(r.body.data.surgeryNumber);
      expect((await post('/pre-op', fullPreOp, nurse)).status).toBe(409);
    });

    it('sign in comes before induction', async () => {
      expect((await time('ANAESTHESIA_START', { anaesthesiaType: 'GA' })).body.error.message).toMatch(/sign in/);
      const bad = await post('/checklist/sign-in', {
        identitySiteProcedureConsentConfirmed: true, siteMarkedOrNotApplicable: true, anaesthesiaSafetyCheckDone: true, pulseOximeterOn: true,
        knownAllergy: false, difficultAirwayRisk: true, bloodLossRiskOver500ml: false,
      });
      expect(bad.status).toBe(400);
      expect(bad.body.error.message).toMatch(/Difficult airway/);
      const ok = await post('/checklist/sign-in', {
        identitySiteProcedureConsentConfirmed: true, siteMarkedOrNotApplicable: true, anaesthesiaSafetyCheckDone: true, pulseOximeterOn: true,
        knownAllergy: false, difficultAirwayRisk: true, airwayEquipmentAvailable: true, bloodLossRiskOver500ml: false,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data.checklist.signIn.difficultAirwayRisk).toBe(true);
      expect((await post('/checklist/sign-in', { identitySiteProcedureConsentConfirmed: true, siteMarkedOrNotApplicable: true, anaesthesiaSafetyCheckDone: true, pulseOximeterOn: true, knownAllergy: false, difficultAirwayRisk: false, bloodLossRiskOver500ml: false })).status).toBe(409);
      expect((await time('ANAESTHESIA_START')).status).toBe(400); // anaesthesia given is required
      const ind = await time('ANAESTHESIA_START', { anaesthesiaType: 'GA' });
      expect(ind.status).toBe(200);
      expect(ind.body.data.anaesthesiaType).toBe('GA');
    });

    it('time out comes before the incision', async () => {
      expect((await time('INCISION')).body.error.message).toMatch(/time out/);
      const to = await post('/checklist/time-out', {
        teamIntroduced: true, patientSiteProcedureConfirmed: true, antibioticProphylaxis: 'YES', surgeonCriticalStepsReviewed: true,
        anaesthesiaConcernsReviewed: true, sterilityConfirmed: true, essentialImagingDisplayed: 'NA',
      });
      expect(to.status).toBe(200);
      expect((await time('INCISION')).status).toBe(200);
    });

    it('anaesthesia chart takes vitals, drugs and fluids', async () => {
      expect((await post('/anaesthesia', { kind: 'VITALS', heartRate: 88, systolic: 118, diastolic: 72, spo2: 99, etco2: 36 })).status).toBe(200);
      expect((await post('/anaesthesia', { kind: 'DRUG', drug: 'Inj. Ceftriaxone', dose: '1 g', route: 'IV' })).status).toBe(200);
      const f = await post('/anaesthesia', { kind: 'FLUID', fluid: 'Ringer lactate', volumeMl: 1000 });
      const types = (await getA()).events.map((e: any) => e.type);
      expect(f.status).toBe(200);
      expect(types).toEqual(expect.arrayContaining(['ANAES_VITALS', 'ANAES_DRUG', 'ANAES_FLUID']));
    });

    it('times must be in order; sign out needs closure and a correct count', async () => {
      const early = await time('CLOSURE', { at: new Date(Date.now() - 3 * 3600 * 1000).toISOString() });
      expect(early.status).toBe(400);
      expect(early.body.error.message).toMatch(/cannot be before/);
      expect((await post('/checklist/sign-out', { procedureNameRecorded: true, countsCorrect: true, specimensLabelled: 'YES' })).status).toBe(409);
      expect((await time('OUT_OF_ROOM')).status).toBe(409);
      expect((await time('CLOSURE')).status).toBe(200);
      const noAction = await post('/checklist/sign-out', { procedureNameRecorded: true, countsCorrect: false, specimensLabelled: 'YES' });
      expect(noAction.status).toBe(400);
      const so = await post('/checklist/sign-out', { procedureNameRecorded: true, countsCorrect: false, countDiscrepancyAction: 'One swab missing: found in bin after recount, X-ray not needed', specimensLabelled: 'YES' });
      expect(so.status).toBe(200);
      expect(so.body.data.events.map((e: any) => e.type)).toContain('COUNT_DISCREPANCY');
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'SURGERY_COUNT_DISCREPANCY', resourceId: srgA } });
      expect(audit).not.toBeNull();
      expect((await time('OUT_OF_ROOM')).body.error.message).toMatch(/end of anaesthesia/);
      expect((await time('ANAESTHESIA_END')).status).toBe(200);
      const out = await time('OUT_OF_ROOM');
      expect(out.body.data.status).toBe('IN_RECOVERY');
      const board = (await request(app).get('/api/v1/ot/schedule').set(auth(otNurse))).body.data;
      expect(board.theatres.find((t: any) => t.code === 'OT-1').inUse).toBeNull();
      expect(board.recovery.map((s: any) => s.id)).toContain(srgA);
    });
  });

  describe('recovery and billing', () => {
    const note = {
      preOpDiagnosis: 'Acute appendicitis',
      postOpDiagnosis: 'Acute suppurative appendicitis',
      procedurePerformed: 'Open appendicectomy',
      findings: 'Inflamed appendix, no perforation, minimal pus',
      procedureDetails: 'Grid-iron incision, appendix ligated and divided, stump buried, wound closed in layers',
      implants: [],
      specimens: [{ name: 'Appendix', sentFor: 'HISTOPATHOLOGY' }],
      estimatedBloodLossMl: 50,
      complications: 'None',
      drains: 'None',
      postOpInstructions: 'NPO 6 h, then sips. IV antibiotics 24 h. Ambulate tomorrow.',
    };

    it('recovery discharge needs the signed operative note', async () => {
      const r = await post('/recovery-discharge', { aldreteScore: 9, destination: 'WARD' });
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(/operative note/);
      expect((await post('/operative-note', note, otNurse)).status).toBe(403);
      const ok = await post('/operative-note', note, surgeon);
      expect(ok.status).toBe(200);
      expect(ok.body.data.operativeNote.by.id).toBe(SURGEON);
    });

    it('a low Aldrete needs a reason; the patient goes to ICU', async () => {
      expect((await post('/recovery-discharge', { aldreteScore: 8, destination: 'ICU', icuBedId: 'bed-p6-icu-1' })).status).toBe(400);
      expect((await post('/recovery-discharge', { aldreteScore: 9, destination: 'ICU', icuBedId: 'bed-p6-2' })).status).toBe(400);
      const r = await post('/recovery-discharge', { aldreteScore: 8, lowScoreReason: 'Drowsy; elective ventilation overnight', destination: 'ICU', icuBedId: 'bed-p6-icu-1' });
      expect(r.status).toBe(200);
      expect(r.body.data.status).toBe('COMPLETED');
      expect(r.body.data.recovery.destination).toBe('ICU');
      const adm = (await request(app).get(`/api/v1/ipd/admissions/${admA}`).set(auth(nurse))).body.data;
      expect(adm.bed.id).toBe('bed-p6-icu-1');
      const notes = (await request(app).get(`/api/v1/ipd/admissions/${admA}/notes`).set(auth(nurse))).body.data;
      expect(notes.find((n: any) => n.type === 'OPERATIVE_NOTE').text).toMatch(/Open appendicectomy/);
      expect((await post('/operative-note', note, surgeon)).status).toBe(409);
    });

    it('the stay bill includes the operation and anaesthesia', async () => {
      const bill = (await request(app).get(`/api/v1/ipd/admissions/${admA}/bill`).set(auth(cashier))).body.data;
      const surgery = bill.lines.find((l: any) => /^Surgery: /.test(l.description));
      const anaes = bill.lines.find((l: any) => /^Anaesthesia/.test(l.description));
      expect(surgery.total).toBe(12000);
      expect(anaes.total).toBe(2000);
      expect(bill.unpriced).toEqual([]);
    });
  });

  describe('ICU charting', () => {
    const obs = (body: Record<string, unknown>, token = icuNurse) => request(app).post(`/api/v1/icu/admissions/${admA}/observations`).set(auth(token)).send(body);

    it('the ICU board shows the post-op patient', async () => {
      expect((await request(app).get('/api/v1/icu/board').set(auth(desk))).status).toBe(403);
      const b = (await request(app).get('/api/v1/icu/board').set(auth(icuNurse))).body.data;
      const p = b.patients.find((x: any) => x.admissionId === admA);
      expect(p.patient.name).toBe('Asha Devi');
      expect(p.latest).toBeNull();
      expect(p.observationOverdue).toBe(false);
    });

    it('records hourly observations with NEWS2', async () => {
      const r = await obs({ heartRate: 84, systolic: 126, diastolic: 78, respiratoryRate: 16, spo2: 98, temperature: 37.1, consciousness: 'A', oxygenDevice: 'ROOM_AIR' });
      expect(r.status).toBe(201);
      expect(r.body.data.observation.news2).toBe(0);
      expect(r.body.data.observation.meanPressure).toBe(94);
      expect(r.body.data.escalated).toBe(false);
      expect((await obs({ heartRate: 84 }, desk)).status).toBe(403);
    });

    it('invasive ventilation needs an airway and full settings', async () => {
      const vent = { heartRate: 92, systolic: 118, diastolic: 70, respiratoryRate: 14, spo2: 99, temperature: 37.4, gcsEye: 2, gcsMotor: 5, intubated: true, oxygenDevice: 'VENTILATOR', ventMode: 'SIMV', fio2: 40, peep: 5, tidalVolume: 450, setRate: 14 };
      const noTube = await obs(vent);
      expect(noTube.status).toBe(400);
      expect(noTube.body.error.message).toMatch(/endotracheal tube/);
      const ett = await request(app).post(`/api/v1/icu/admissions/${admA}/devices`).set(auth(icuNurse)).send({ type: 'ENDOTRACHEAL_TUBE', site: 'Oral, 7.5 mm at 21 cm' });
      expect(ett.status).toBe(201);
      expect((await request(app).post(`/api/v1/icu/admissions/${admA}/devices`).set(auth(icuNurse)).send({ type: 'TRACHEOSTOMY' })).status).toBe(409);
      expect((await obs({ ...vent, peep: null })).status).toBe(400);
      const ok = await obs(vent);
      expect(ok.status).toBe(201);
      expect(ok.body.data.observation.gcs).toBe('E2 VT M5 (7T)');
      expect(ok.body.data.observation.ventilator.mode).toBe('SIMV');
      const board = (await request(app).get('/api/v1/icu/board').set(auth(icuNurse))).body.data;
      expect(board.patients.find((x: any) => x.admissionId === admA).ventilated).toBe(true);
    });

    it('deterioration alerts the treating doctor once', async () => {
      const bad = { heartRate: 132, systolic: 82, diastolic: 50, respiratoryRate: 28, spo2: 86, temperature: 38.6, consciousness: 'V', oxygenDevice: 'FACE_MASK', oxygenFlow: 8 };
      const r = await obs(bad);
      expect(r.body.data.observation.news2Risk).toBe('HIGH');
      expect(r.body.data.observation.alerts.map((a: any) => a.label)).toEqual(expect.arrayContaining(['SpO₂ 86%', 'MAP 61']));
      expect(r.body.data.escalated).toBe(true);
      const again = await obs(bad);
      expect(again.body.data.escalated).toBe(false);
      const n = await prisma.notification.findFirst({ where: { userId: SURGEON, kind: 'ICU_ALERT' }, orderBy: { createdAt: 'desc' } });
      expect(n?.title).toMatch(/P6 ICU Bed 1/);
      // Entered on the wrong patient: voided with a reason, not deleted.
      const v = await request(app).post(`/api/v1/icu/observations/${again.body.data.observation.id}/void`).set(auth(icuNurse)).send({ reason: 'Entered on wrong patient' });
      expect(v.status).toBe(200);
      const chart = (await request(app).get(`/api/v1/icu/admissions/${admA}/chart`).set(auth(nurse))).body.data;
      expect(chart.latest.id).toBe(r.body.data.observation.id);
      expect(chart.observations.find((o: any) => o.id === again.body.data.observation.id).voided.reason).toBe('Entered on wrong patient');
    });

    it('intake and output balance', async () => {
      const add = (body: Record<string, unknown>) => request(app).post(`/api/v1/icu/admissions/${admA}/fluids`).set(auth(icuNurse)).send(body);
      expect((await add({ direction: 'IN', route: 'IV', volumeMl: 1000, notes: 'NS' })).status).toBe(201);
      expect((await add({ direction: 'OUT', route: 'URINE', volumeMl: 400 })).status).toBe(201);
      expect((await add({ direction: 'IN', route: 'URINE', volumeMl: 100 })).status).toBe(400);
      const wrong = await add({ direction: 'IN', route: 'ORAL', volumeMl: 500 });
      await request(app).post(`/api/v1/icu/fluids/${wrong.body.data.id}/void`).set(auth(icuNurse)).send({ reason: 'Duplicate entry' });
      const chart = (await request(app).get(`/api/v1/icu/admissions/${admA}/chart`).set(auth(icuNurse))).body.data;
      expect(chart.fluidTotals).toEqual({ intake: 1000, output: 400, balance: 600 });
    });

    it('lines and tubes are removed with a reason', async () => {
      const chart = (await request(app).get(`/api/v1/icu/admissions/${admA}/chart`).set(auth(icuNurse))).body.data;
      const ett = chart.devices.find((d: any) => d.type === 'ENDOTRACHEAL_TUBE');
      expect(ett.days).toBe(1);
      const r = await request(app).post(`/api/v1/icu/devices/${ett.id}/remove`).set(auth(icuNurse)).send({ reason: 'Extubated, weaned' });
      expect(r.status).toBe(200);
      expect((await request(app).post(`/api/v1/icu/devices/${ett.id}/remove`).set(auth(icuNurse)).send({ reason: 'again' })).status).toBe(409);
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'DEVICE_REMOVED', resourceId: admA } });
      expect(audit).not.toBeNull();
    });
  });
});
