import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { runOnce, backoffSeconds } from '../src/modules/integrations/outbox.js';
import { redact } from '../src/modules/integrations/http.js';
import { validateDocument } from '../src/modules/integrations/fhir/validate.js';
import { stableUuid } from '../src/modules/integrations/fhir/mapper.js';
import { demographicMismatches, normaliseAbhaNumber } from '../src/modules/integrations/abdm/abdm.service.js';
import { parseStudies } from '../src/modules/integrations/pacs/dicomweb.js';
import { resetAbdmClientCache } from '../src/modules/integrations/abdm/client.js';
import { MOCK_ACCOUNTS, MOCK_OTP, startAbdmMock, type AbdmMock } from './mocks/abdm-mock.js';
import { startDicomwebMock, type DicomwebMock } from './mocks/dicomweb-mock.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DOCTOR = 'usr_doctor_sharma';
const [RAMESH, SUNITA, ARJUN] = MOCK_ACCOUNTS;

type Bundle = { resourceType: string; type: string; id: string; entry: { fullUrl: string; resource: any }[] };
const ofType = (b: Bundle, t: string) => b.entry.filter((e) => e.resource.resourceType === t).map((e) => e.resource);

/** Runs the outbox until nothing is due and the partner's callbacks have landed. */
async function drain(mock: AbdmMock, rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await prisma.integrationMessage.updateMany({ where: { status: { in: ['PENDING', 'FAILED'] } }, data: { nextAttemptAt: new Date() } });
    const n = await runOnce(50);
    await new Promise((r) => setTimeout(r, 120));
    const waiting = await prisma.integrationMessage.count({ where: { status: { in: ['PENDING', 'FAILED', 'IN_PROGRESS', 'AWAITING_CALLBACK'] } } });
    if (!n && !waiting) return;
  }
  void mock;
}

describe('Phase 8: integrations (FHIR, ABDM, PACS)', () => {
  let admin = '', desk = '', doctor = '', nurse = '', lab1 = '', lab2 = '', rad = '', cashier = '';
  let server: Server;
  let abdm: AbdmMock;
  let pacs: DicomwebMock;
  let patientId = '', encounterId = '', labOrderId = '', radId = '', rxId = '';

  const newPatient = async (firstName: string, lastName: string, gender: string, dob: string, phone: string) => {
    const r = await request(app).post('/api/v1/patients').set(auth(desk)).send({ firstName, lastName, gender, dateOfBirth: dob, contacts: [{ type: 'PHONE', value: phone, isPrimary: true }], identifiers: [] });
    expect(r.status).toBe(201);
    return r.body.data.id as string;
  };

  beforeAll(async () => {
    admin = await authService.createTestToken(SYSTEM_ROLES.HOSPITAL_ADMIN, { id: 'p8_admin' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p8_desk' });
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: DOCTOR, username: 'dr.sharma' });
    nurse = await authService.createTestToken(SYSTEM_ROLES.NURSE, { id: 'p8_nurse' });
    lab1 = await authService.createTestToken(SYSTEM_ROLES.LAB_TECHNICIAN, { id: 'p8_lab1' });
    lab2 = await authService.createTestToken(SYSTEM_ROLES.LAB_TECHNICIAN, { id: 'p8_lab2' });
    rad = await authService.createTestToken(SYSTEM_ROLES.RADIOLOGIST, { id: 'p8_rad' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p8_cashier' });

    // The API listens on a real port so the mock gateway can call it back.
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as { port: number }).port;
    abdm = await startAbdmMock({ port: 4620, bridgeUrl: `http://127.0.0.1:${port}/api/v1/abdm` });
    pacs = await startDicomwebMock({ port: 4621 });
    resetAbdmClientCache();
  });

  afterAll(async () => {
    await abdm?.close();
    await pacs?.close();
    await new Promise((r) => server?.close(r));
  });

  describe('building blocks', () => {
    it('ABHA numbers are normalised and checked', () => {
      expect(normaliseAbhaNumber('91 1111 2222 3333')).toBe('91-1111-2222-3333');
      expect(normaliseAbhaNumber('91111122223333')).toBe('91-1111-2222-3333');
      expect(() => normaliseAbhaNumber('9111-2222')).toThrow(/14 digits/);
    });

    it('demographic matching tolerates middle names and an estimated year of birth', () => {
      const p = { firstName: 'Ramesh', middleName: null, lastName: 'Verma', gender: 'MALE', dateOfBirth: new Date('1980-05-14'), isEstimatedDob: false };
      expect(demographicMismatches(p, { name: 'Ramesh Kumar Verma', gender: 'M', yearOfBirth: 1980 })).toEqual([]);
      expect(demographicMismatches(p, { name: 'Suresh Verma', gender: 'F', yearOfBirth: 1981 })).toEqual(['name', 'gender', 'yearOfBirth']);
      expect(demographicMismatches({ ...p, isEstimatedDob: true }, { name: 'Ramesh Verma', gender: 'M', yearOfBirth: 1981 })).toEqual([]);
    });

    it('retries back off exponentially to a cap, and secrets never reach stored errors', () => {
      expect([1, 2, 3, 4].map(backoffSeconds)).toEqual([30, 60, 120, 240]);
      expect(backoffSeconds(30)).toBe(6 * 3600);
      const r = redact('{"clientSecret":"abc","otpValue":"123456"} Authorization: Bearer eyJabc.def');
      expect(r).not.toMatch(/abc"|123456|eyJabc/);
    });

    it('resource ids are stable UUIDs', () => {
      expect(stableUuid('Patient/x')).toBe(stableUuid('Patient/x'));
      expect(stableUuid('Patient/x')).not.toBe(stableUuid('Patient/y'));
      expect(stableUuid('Patient/x')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });

    it('the document checker catches broken references, bad codes, dates and unsafe narrative', () => {
      const id = (n: number) => `urn:uuid:00000000-0000-4000-8000-00000000000${n}`;
      const bad = {
        resourceType: 'Bundle',
        type: 'document',
        identifier: { system: 'urn:x', value: '1' },
        timestamp: '2026-12-01T10:00:00Z',
        entry: [
          {
            fullUrl: id(1),
            resource: {
              resourceType: 'Composition', id: '00000000-0000-4000-8000-000000000001', meta: { profile: ['x:y'] }, status: 'final',
              type: { coding: [{ system: 'http://snomed.info/sct', code: '371530004' }] }, subject: { reference: id(9) }, date: '2026-13-01', author: [{ reference: id(2) }], title: 'T',
              section: [{ title: 'S', code: { coding: [{ code: 'no-system' }] }, entry: [{ reference: id(2) }] }],
              text: { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml"><script>x</script></div>' },
            },
          },
          { fullUrl: id(2), resource: { resourceType: 'Practitioner', id: '00000000-0000-4000-8000-000000000002', meta: { profile: ['x:y'] }, name: [{ text: 'Dr' }] } },
        ],
      };
      const issues = validateDocument(bad).map((i) => i.message).join(' | ');
      expect(issues).toMatch(/does not resolve/);
      expect(issues).toMatch(/system/);
      expect(issues).toMatch(/date/i);
      expect(issues).toMatch(/script/i);
    });

    it('QIDO-RS answers are read by DICOM tag', () => {
      const s = parseStudies([{ '0020000D': { Value: ['1.2.3.4'] }, '00201206': { Value: [3] }, '00201208': { Value: [120] }, '00080061': { Value: ['CT'] } }, { '0020000D': { Value: ['bad uid'] } }]);
      expect(s).toEqual([{ studyUid: '1.2.3.4', seriesCount: 3, instanceCount: 120, modalities: ['CT'], studyDate: null }]);
    });
  });

  describe('FHIR R4 documents', () => {
    beforeAll(async () => {
      patientId = await newPatient('Ramesh', 'Verma', 'MALE', '1980-05-14', '9415080801');
      await prisma.patientAllergy.create({ data: { patientId, allergen: 'Sulfa drugs', allergenType: 'DRUG', severity: 'MODERATE', reaction: 'Rash', status: 'ACTIVE', recordedAt: new Date() } });
      const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Fever for three days' });
      expect(enc.status).toBe(201);
      encounterId = enc.body.data.id;
      expect((await request(app).post(`/api/v1/opd/encounters/${encounterId}/vitals`).set(auth(nurse)).send({ heartRate: 92, bloodPressureSystolic: 128, bloodPressureDiastolic: 82, temperature: 38.2, spo2: 98, heightCm: 170, weightKg: 70 })).status).toBe(201);
      expect((await request(app).post(`/api/v1/opd/encounters/${encounterId}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'A01.0', name: 'Typhoid fever' })).status).toBe(201);
      const rx = await request(app).post(`/api/v1/opd/encounters/${encounterId}/prescriptions`).set(auth(doctor)).send({ items: [{ medicineName: 'Paracetamol 500 mg', dosage: '500 mg', frequency: '1-1-1', durationDays: 3, instructions: 'After food' }], notes: 'Fluids' });
      expect(rx.status).toBe(201);
      rxId = rx.body.data.prescriptions[0].id;

      const lo = await request(app).post(`/api/v1/opd/encounters/${encounterId}/lab-orders`).set(auth(doctor)).send({ investigationIds: ['inv-cbc'] });
      expect(lo.status).toBe(201);
      labOrderId = lo.body.data.find?.((o: any) => o.items) ? lo.body.data[0].id : (lo.body.data.id ?? lo.body.data.labOrders?.[0]?.id);
      if (!labOrderId) labOrderId = (await prisma.labOrder.findFirstOrThrow({ where: { encounterId } })).id;
      expect((await request(app).post(`/api/v1/lab/orders/${labOrderId}/collect`).set(auth(lab1)).send({})).status).toBe(200);
      const cbc = await prisma.labOrderItem.findFirstOrThrow({ where: { labOrderId } });
      const res = await request(app).put(`/api/v1/lab/items/${cbc.id}/results`).set(auth(lab1)).send({
        results: [{ parameter: 'Haemoglobin', value: '11.2' }, { parameter: 'Total leucocyte count', value: '8200' }, { parameter: 'Platelet count', value: '210000' }],
      });
      expect(res.status).toBe(200);

      const ro = await request(app).post(`/api/v1/opd/encounters/${encounterId}/radiology-orders`).set(auth(doctor)).send({ investigationId: 'inv-cxr-pa', clinicalNotes: 'Cough' });
      expect(ro.status).toBe(201);
      radId = (await prisma.radiologyOrder.findFirstOrThrow({ where: { encounterId } })).id;
    });

    it('a consultation is only a document once it is complete', async () => {
      const r = await request(app).get(`/api/v1/fhir/documents/consultation/${encounterId}`).set(auth(doctor));
      expect(r.status).toBe(409);
      const list = await request(app).get(`/api/v1/fhir/documents?patientId=${patientId}`).set(auth(doctor));
      expect(list.body.data).toEqual([]);
    });

    it('needs patient and encounter read access', async () => {
      expect((await request(app).get(`/api/v1/fhir/documents?patientId=${patientId}`)).status).toBe(401);
      // A role with no patient-record access.
      const role = await prisma.role.upsert({ where: { code: 'P8_NO_PATIENT' }, update: {}, create: { code: 'P8_NO_PATIENT', name: 'Test: stock only' } });
      const perm = await prisma.permission.findUniqueOrThrow({ where: { code: 'PHARMACY.INVENTORY' } });
      await prisma.rolePermission.createMany({ data: [{ roleId: role.id, permissionId: perm.id }], skipDuplicates: true });
      const stock = await authService.createTestToken('P8_NO_PATIENT', { id: 'p8_stock' });
      expect((await request(app).get(`/api/v1/fhir/documents?patientId=${patientId}`).set(auth(stock))).status).toBe(403);
      const meta = await request(app).get('/api/v1/fhir/metadata').set(auth(doctor));
      expect(meta.status).toBe(200);
      expect(meta.headers['content-type']).toMatch(/application\/fhir\+json/);
      expect(JSON.parse(meta.text).fhirVersion).toBe('4.0.1');
    });

    it('OP consultation document: patient, allergies, ICD-10 diagnosis, LOINC vitals, medicines, orders', async () => {
      expect((await request(app).post(`/api/v1/opd/encounters/${encounterId}/complete`).set(auth(doctor)).send({ advice: 'Rest' })).status).toBe(200);
      const r = await request(app).get(`/api/v1/fhir/documents/consultation/${encounterId}`).set(auth(doctor));
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/application\/fhir\+json/);
      const b = JSON.parse(r.text) as Bundle;
      expect(validateDocument(b)).toEqual([]);
      expect(b.type).toBe('document');
      const comp = b.entry[0].resource;
      expect(comp.resourceType).toBe('Composition');
      expect(comp.type.coding[0]).toMatchObject({ system: 'http://snomed.info/sct', code: '371530004' });
      expect(comp.meta.profile[0]).toMatch(/nrces\.in\/ndhm\/fhir\/r4\/StructureDefinition\/OPConsultRecord/);
      const pt = ofType(b, 'Patient')[0];
      expect(pt.identifier[0].value).toMatch(/^UPUMS|^[A-Z]/);
      expect(pt.gender).toBe('male');
      expect(ofType(b, 'AllergyIntolerance')[0].code.text).toBe('Sulfa drugs');
      const dx = ofType(b, 'Condition').find((c) => c.code.coding?.[0]?.system === 'http://hl7.org/fhir/sid/icd-10');
      expect(dx.code.coding[0].code).toBe('A01.0');
      const loinc = ofType(b, 'Observation').map((o) => o.code.coding[0].code);
      expect(loinc).toEqual(expect.arrayContaining(['8867-4', '85354-9', '8310-5', '2708-6', '29463-7', '39156-5']));
      const bp = ofType(b, 'Observation').find((o) => o.code.coding[0].code === '85354-9');
      expect(bp.component.map((c: any) => c.valueQuantity.value)).toEqual([128, 82]);
      expect(ofType(b, 'MedicationRequest')[0].medicationCodeableConcept.text).toBe('Paracetamol 500 mg');
      expect(ofType(b, 'ServiceRequest')).toHaveLength(2);
      expect(ofType(b, 'Organization')[0].identifier[0].value).toBe('UPUMS-TEST-HIP');

      // Same record, same resource ids; a new bundle id each time.
      const again = JSON.parse((await request(app).get(`/api/v1/fhir/documents/consultation/${encounterId}`).set(auth(doctor))).text) as Bundle;
      expect(again.entry.map((e) => e.fullUrl)).toEqual(b.entry.map((e) => e.fullUrl));
      expect(again.id).not.toBe(b.id);

      const audit = await prisma.auditEvent.findFirst({ where: { action: 'FHIR_DOCUMENT_EXPORTED', resourceId: patientId } });
      expect(audit).toBeTruthy();
    });

    it('prescription document', async () => {
      const b = JSON.parse((await request(app).get(`/api/v1/fhir/documents/prescription/${rxId}`).set(auth(doctor))).text) as Bundle;
      expect(validateDocument(b)).toEqual([]);
      expect(b.entry[0].resource.type.coding[0].code).toBe('440545006');
      const mr = ofType(b, 'MedicationRequest')[0];
      expect(mr.dosageInstruction[0].text).toMatch(/500 mg, 1-1-1, for 3 days/);
      expect(ofType(b, 'Practitioner')).toHaveLength(1);
    });

    it('lab report: only verified results, LOINC-coded, flagged, with reference ranges', async () => {
      expect((await request(app).get(`/api/v1/fhir/documents/lab/${labOrderId}`).set(auth(doctor))).status).toBe(409);
      const cbc = await prisma.labOrderItem.findFirstOrThrow({ where: { labOrderId } });
      expect((await request(app).post(`/api/v1/lab/items/${cbc.id}/verify`).set(auth(lab2))).status).toBe(200);
      const lr = await request(app).get(`/api/v1/fhir/documents/lab/${labOrderId}`).set(auth(doctor));
      expect(lr.status, lr.text).toBe(200);
      const b = JSON.parse(lr.text) as Bundle;
      expect(validateDocument(b)).toEqual([]);
      const dr = ofType(b, 'DiagnosticReport')[0];
      expect(dr.code.coding[0].code).toBe('58410-2');
      expect(dr.status).toBe('final');
      const hb = ofType(b, 'Observation').find((o) => o.code.coding?.[0]?.code === '718-7');
      expect(hb.valueQuantity).toMatchObject({ value: 11.2, system: 'http://unitsofmeasure.org', code: 'g/dL' });
      expect(hb.interpretation[0].coding[0].code).toBe('L');
      expect(hb.referenceRange[0].text).toBeTruthy();
    });

    it('imaging report document once signed', async () => {
      expect((await request(app).post(`/api/v1/radiology/orders/${radId}/start`).set(auth(rad))).status).toBe(200);
      expect((await request(app).get(`/api/v1/fhir/documents/imaging/${radId}`).set(auth(doctor))).status).toBe(409);
      expect((await request(app).post(`/api/v1/radiology/orders/${radId}/report`).set(auth(rad)).send({ findings: 'Lung fields clear. <b>No</b> effusion.', impression: 'Normal chest radiograph' })).status).toBe(200);
      const b = JSON.parse((await request(app).get(`/api/v1/fhir/documents/imaging/${radId}`).set(auth(doctor))).text) as Bundle;
      expect(validateDocument(b)).toEqual([]);
      const dr = ofType(b, 'DiagnosticReport')[0];
      expect(dr.conclusion).toBe('Normal chest radiograph');
      expect(dr.text.div).toContain('&lt;b&gt;No&lt;/b&gt;'); // escaped, never raw markup
      const list = await request(app).get(`/api/v1/fhir/documents?patientId=${patientId}`).set(auth(doctor));
      expect((list.body.data as { kind: string }[]).map((d) => d.kind).sort()).toEqual(['consultation', 'imaging', 'lab', 'prescription']);
    });

    it('discharge summary document from a signed summary', async () => {
      const pid = await newPatient('Kishan', 'Discharge', 'MALE', '1955-02-02', '9415080802');
      const enc = await prisma.encounter.create({ data: { encounterNumber: `ENC-P8-${Date.now()}`, patientId: pid, type: 'IPD', status: 'COMPLETED', department: 'General Medicine', reasonForVisit: 'Pneumonia', startTime: new Date(Date.now() - 5 * 86400_000), endTime: new Date(), attendingDoctorId: DOCTOR } });
      const bed = await prisma.bed.findFirstOrThrow({ where: { status: 'AVAILABLE' }, include: { ward: true } });
      const adm = await prisma.admission.create({
        data: { admissionNumber: `ADM-P8-${Date.now()}`, patientId: pid, encounterId: enc.id, departmentId: bed.ward.departmentId, wardId: bed.wardId, bedId: bed.id, admittingDoctorId: DOCTOR, admissionDate: enc.startTime, dischargeDate: new Date(), reason: 'Community acquired pneumonia', status: 'DISCHARGED' },
      });
      expect((await request(app).get(`/api/v1/fhir/documents/discharge/${adm.id}`).set(auth(doctor))).status).toBe(409);
      await prisma.dischargeSummary.create({
        data: {
          summaryNumber: `DCS-P8-${Date.now()}`, encounterId: enc.id, patientId: pid, attendingDoctorId: DOCTOR, admissionDate: enc.startTime, finalDiagnosis: 'Right lower lobe pneumonia', clinicalCourse: 'Treated with IV antibiotics; afebrile from day 3.',
          dischargeMedicationsJson: [{ medicineName: 'Amoxicillin-clavulanate 625 mg', dosage: '625 mg', frequency: '1-0-1', durationDays: 5, instructions: 'After food' }],
          followUpDate: new Date(Date.now() + 7 * 86400_000), followUpAdvice: 'Review in medicine OPD with chest X-ray', status: 'FINAL', authorizedAt: new Date(), admissionId: adm.id,
        },
      });
      const r = await request(app).get(`/api/v1/fhir/documents/discharge/${adm.id}`).set(auth(doctor));
      expect(r.status).toBe(200);
      const b = JSON.parse(r.text) as Bundle;
      expect(validateDocument(b)).toEqual([]);
      expect(b.entry[0].resource.type.coding[0].code).toBe('373942005');
      expect(ofType(b, 'MedicationRequest')[0].medicationCodeableConcept.text).toMatch(/Amoxicillin/);
      expect(ofType(b, 'CarePlan')[0].description).toMatch(/Review in medicine OPD/);
      expect(ofType(b, 'Encounter')[0].class.code).toBe('IMP');
    });
  });

  describe('ABHA verification at the desk', () => {
    let vid = '';

    it('ABDM settings and access', async () => {
      const s = await request(app).get('/api/v1/abdm/status').set(auth(desk));
      expect(s.body.data).toMatchObject({ enabled: true, mode: 'sandbox', hipId: 'UPUMS-TEST-HIP' });
      expect((await request(app).post('/api/v1/abdm/abha/otp').set(auth(cashier)).send({ patientId, abhaNumber: RAMESH.abhaNumber })).status).toBe(403);
      expect((await request(app).post('/api/v1/abdm/abha/otp').set(auth(desk)).send({ patientId, abhaNumber: '1234' })).status).toBe(400);
    });

    it('an unknown ABHA number is refused by ABDM', async () => {
      const r = await request(app).post('/api/v1/abdm/abha/otp').set(auth(desk)).send({ patientId, abhaNumber: '91-0000-0000-0001', method: 'mobile' });
      expect(r.status).toBe(400);
      expect(r.body.error.message).toMatch(/ABDM refused/);
    });

    it('sends the OTP with the ABHA number encrypted', async () => {
      const r = await request(app).post('/api/v1/abdm/abha/otp').set(auth(desk)).send({ patientId, abhaNumber: '91111122223333', method: 'mobile' });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({ status: 'OTP_SENT', maskedId: 'XX-XXXX-XXXX-3333', triesLeft: 3 });
      vid = r.body.data.id;
      const sent = abdm.received.filter((x) => x.path.endsWith('/login/request/otp')).at(-1)!;
      expect(JSON.stringify(sent.body)).not.toContain('1111');
      expect(sent.body).toMatchObject({ loginHint: 'abha-number', otpSystem: 'abdm' });
      expect(sent.headers['x-cm-id']).toBe('sbx');
      expect(sent.headers['request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('only the user who started can continue; wrong OTP counts down', async () => {
      const other = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p8_desk2' });
      expect((await request(app).post('/api/v1/abdm/abha/verify').set(auth(other)).send({ verificationId: vid, otp: MOCK_OTP })).status).toBe(403);
      const bad = await request(app).post('/api/v1/abdm/abha/verify').set(auth(desk)).send({ verificationId: vid, otp: '000000' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.message).toMatch(/2 tries left/);
    });

    it('verifies, reads the profile and finds the demographics match', async () => {
      const r = await request(app).post('/api/v1/abdm/abha/verify').set(auth(desk)).send({ verificationId: vid, otp: MOCK_OTP });
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ status: 'VERIFIED', mismatches: [] });
      expect(r.body.data.profile).toMatchObject({ abhaNumber: RAMESH.abhaNumber, abhaAddress: RAMESH.abhaAddress, yearOfBirth: 1980 });
      expect(r.body.data.profile.mobile).toBe('******0001');
    });

    it('links the ABHA and queues every finished record as a care context', async () => {
      const r = await request(app).post('/api/v1/abdm/abha/link').set(auth(desk)).send({ verificationId: vid });
      expect(r.status).toBe(200);
      expect(r.body.data.careContextsQueued).toBe(4);
      const ids = await prisma.patientIdentifier.findMany({ where: { patientId, type: { in: ['ABHA_NUMBER', 'ABHA_ADDRESS'] } } });
      expect(ids.map((i) => i.value).sort()).toEqual([RAMESH.abhaNumber, RAMESH.abhaAddress].sort());
      const st = await request(app).get(`/api/v1/abdm/patients/${patientId}`).set(auth(desk));
      expect(st.body.data.abhaNumber).toBe(RAMESH.abhaNumber);
      expect(st.body.data.careContexts).toHaveLength(4);
      expect(st.body.data.careContexts.every((c: any) => c.status === 'PENDING')).toBe(true);
    });

    it('the same ABHA cannot be linked to a second patient', async () => {
      const other = await newPatient('Ramesh', 'Verma', 'MALE', '1980-05-14', '9415080803');
      const r = await request(app).post('/api/v1/abdm/abha/otp').set(auth(desk)).send({ patientId: other, abhaNumber: RAMESH.abhaNumber });
      expect(r.status).toBe(409);
    });

    it('a demographic mismatch needs explicit confirmation with a reason', async () => {
      const pid = await newPatient('Arun', 'Yadav', 'MALE', '1990-01-01', '9415080804');
      const s = await request(app).post('/api/v1/abdm/abha/otp').set(auth(desk)).send({ patientId: pid, abhaNumber: ARJUN.abhaNumber, method: 'aadhaar' });
      expect(s.status).toBe(201);
      expect(abdm.received.filter((x) => x.path.endsWith('/login/request/otp')).at(-1)!.body.otpSystem).toBe('aadhaar');
      const v = await request(app).post('/api/v1/abdm/abha/verify').set(auth(desk)).send({ verificationId: s.body.data.id, otp: MOCK_OTP });
      expect(v.body.data.mismatches).toEqual(['name', 'yearOfBirth']);
      expect((await request(app).post('/api/v1/abdm/abha/link').set(auth(desk)).send({ verificationId: s.body.data.id })).status).toBe(409);
      expect((await request(app).post('/api/v1/abdm/abha/link').set(auth(desk)).send({ verificationId: s.body.data.id, confirmMismatch: true })).status).toBe(400);
      const ok = await request(app).post('/api/v1/abdm/abha/link').set(auth(desk)).send({ verificationId: s.body.data.id, confirmMismatch: true, reason: 'Aadhaar card seen; name spelt differently' });
      expect(ok.status).toBe(200);
      const a = await prisma.auditEvent.findFirst({ where: { action: 'ABHA_LINKED', resourceId: pid } });
      expect(JSON.stringify(a?.metadata)).toMatch(/Aadhaar card seen/);
      // Unlink (wrong person) removes the identifiers.
      expect((await request(app).post(`/api/v1/abdm/patients/${pid}/unlink`).set(auth(desk)).send({ reason: 'Linked in error' })).status).toBe(200);
      expect(await prisma.patientIdentifier.count({ where: { patientId: pid, type: 'ABHA_NUMBER' } })).toBe(0);
    });
  });

  describe('care-context linking through the outbox and gateway callbacks', () => {
    it('gets a link token, then links each record; callbacks complete the messages', async () => {
      await drain(abdm);
      const msgs = await prisma.integrationMessage.findMany({ where: { patientId, target: 'ABDM' } });
      expect(msgs.find((m) => m.kind === 'ABDM_LINK_TOKEN')?.status).toBe('SUCCEEDED');
      expect(msgs.filter((m) => m.kind === 'ABDM_LINK_CARE_CONTEXT').map((m) => m.status)).toEqual(Array(4).fill('SUCCEEDED'));
      expect(await prisma.abdmLinkToken.count({ where: { abhaAddress: RAMESH.abhaAddress } })).toBe(1);
      const ccs = await prisma.abdmCareContext.findMany({ where: { patientId } });
      expect(ccs.every((c) => c.status === 'LINKED' && c.linkedAt)).toBe(true);
      const sent = abdm.linkedCareContexts.filter((c) => c.abhaAddress === RAMESH.abhaAddress);
      expect(sent.map((c) => c.hiType).sort()).toEqual(['DiagnosticReport', 'DiagnosticReport', 'OPConsultation', 'Prescription']);
      expect(sent.map((c) => c.referenceNumber)).toContain(`consultation:${encounterId}`);
      const link = abdm.received.find((x) => x.path.endsWith('/link/carecontext'))!;
      expect(link.headers['x-link-token']).toMatch(/^lt-/);
      expect(link.headers['x-hip-id']).toBe('UPUMS-TEST-HIP');
    });

    it('a new record for a linked patient is linked straight away (token reused)', async () => {
      const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Follow-up' });
      const eid = enc.body.data.id;
      await request(app).post(`/api/v1/opd/encounters/${eid}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'A01.0', name: 'Typhoid fever' });
      const tokenCalls = abdm.received.filter((x) => x.path.endsWith('/generate-token')).length;
      expect((await request(app).post(`/api/v1/opd/encounters/${eid}/complete`).set(auth(doctor)).send({})).status).toBe(200);
      await drain(abdm);
      expect(abdm.received.filter((x) => x.path.endsWith('/generate-token')).length).toBe(tokenCalls);
      expect((await prisma.abdmCareContext.findUniqueOrThrow({ where: { referenceNumber: `consultation:${eid}` } })).status).toBe('LINKED');
    });

    it('a callback that arrives before the send has finished still completes the message', async () => {
      const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Review' });
      const eid = enc.body.data.id;
      await request(app).post(`/api/v1/opd/encounters/${eid}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'A01.0', name: 'Typhoid fever' });
      await request(app).post(`/api/v1/opd/encounters/${eid}/complete`).set(auth(doctor)).send({});
      abdm.callbackFirst = true;
      try {
        await prisma.integrationMessage.updateMany({ where: { status: 'PENDING' }, data: { nextAttemptAt: new Date() } });
        await runOnce();
        const m = await prisma.integrationMessage.findUniqueOrThrow({ where: { dedupeKey: `abdm-cc:consultation:${eid}` } });
        expect(m).toMatchObject({ status: 'SUCCEEDED', attempts: 1 });
        expect((await prisma.abdmCareContext.findUniqueOrThrow({ where: { referenceNumber: `consultation:${eid}` } })).status).toBe('LINKED');
      } finally {
        abdm.callbackFirst = false;
      }
    });

    it('callbacks without a valid gateway signature are refused', async () => {
      const url = '/api/v1/abdm/api/v3/link/on_carecontext';
      const body = { abhaAddress: RAMESH.abhaAddress, status: 'ok', response: { requestId: 'x' } };
      expect((await request(app).post(url).send(body)).status).toBe(401);
      const expired = abdm.signJwt({}, { expSeconds: -600 });
      expect((await request(app).post(url).set('Authorization', `Bearer ${expired}`).send(body)).status).toBe(401);
      const unknownKey = abdm.signJwt({}, { kid: 'someone-else' });
      expect((await request(app).post(url).set('Authorization', `Bearer ${unknownKey}`).send(body)).status).toBe(401);
      const [h, p] = abdm.signJwt().split('.');
      const tampered = `${h}.${p}.${Buffer.from('forged').toString('base64url')}`;
      expect((await request(app).post(url).set('Authorization', `Bearer ${tampered}`).send(body)).status).toBe(401);
      // A valid token for an unknown request is accepted and ignored.
      expect((await request(app).post(url).set('Authorization', `Bearer ${abdm.signJwt()}`).send(body)).status).toBe(202);
    });

    it('a 5xx from the gateway is retried with backoff; a 4xx gives up; an admin can retry', async () => {
      const pid = await newPatient('Sunita', 'Devi', 'FEMALE', '1975-01-20', '9415080805');
      await prisma.patientIdentifier.createMany({ data: [{ patientId: pid, type: 'ABHA_ADDRESS', value: SUNITA.abhaAddress, issuingAuthority: 'ABDM' }, { patientId: pid, type: 'ABHA_NUMBER', value: SUNITA.abhaNumber, issuingAuthority: 'ABDM' }] });
      const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId: pid, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Headache' });
      await request(app).post(`/api/v1/opd/encounters/${enc.body.data.id}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'R51', name: 'Headache' });
      await request(app).post(`/api/v1/opd/encounters/${enc.body.data.id}/complete`).set(auth(doctor)).send({});

      abdm.failNext('/v3/token/generate-token', 503);
      await prisma.integrationMessage.updateMany({ where: { patientId: pid }, data: { nextAttemptAt: new Date() } });
      await runOnce(); // care context defers and queues the token request
      await prisma.integrationMessage.updateMany({ where: { patientId: pid, status: 'PENDING' }, data: { nextAttemptAt: new Date() } });
      await runOnce(); // token request hits the 503
      const tok = await prisma.integrationMessage.findFirstOrThrow({ where: { patientId: pid, kind: 'ABDM_LINK_TOKEN' } });
      expect(tok).toMatchObject({ status: 'FAILED', attempts: 1, lastHttpStatus: 503 });
      expect(tok.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);

      abdm.failNext('/v3/token/generate-token', 400, 1, { code: 'ABDM-1003', message: 'Bad request' });
      await prisma.integrationMessage.update({ where: { id: tok.id }, data: { nextAttemptAt: new Date() } });
      await runOnce();
      const dead = await prisma.integrationMessage.findUniqueOrThrow({ where: { id: tok.id } });
      expect(dead.status).toBe('DEAD');
      expect(dead.lastError).toMatch(/400/);

      const list = await request(app).get('/api/v1/integrations/messages?status=DEAD&target=ABDM').set(auth(admin));
      expect(list.body.data.items.map((m: any) => m.id)).toContain(tok.id);
      expect((await request(app).post(`/api/v1/integrations/messages/${tok.id}/retry`).set(auth(desk))).status).toBe(403);
      const retry = await request(app).post(`/api/v1/integrations/messages/${tok.id}/retry`).set(auth(admin));
      expect(retry.body.data).toMatchObject({ status: 'PENDING', attempts: 0 });
      await drain(abdm);
      expect((await prisma.abdmCareContext.findFirstOrThrow({ where: { patientId: pid } })).status).toBe('LINKED');
    });

    it('a callback that never comes is treated as a failed attempt', async () => {
      const pid = await newPatient('Hold', 'Callback', 'MALE', '1992-11-02', '9415080806');
      await prisma.patientIdentifier.create({ data: { patientId: pid, type: 'ABHA_ADDRESS', value: 'test.hold@sbx', issuingAuthority: 'ABDM' } });
      const enc = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId: pid, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Cough' });
      await request(app).post(`/api/v1/opd/encounters/${enc.body.data.id}/diagnoses`).set(auth(doctor)).send({ icd10Code: 'R05', name: 'Cough' });
      await request(app).post(`/api/v1/opd/encounters/${enc.body.data.id}/complete`).set(auth(doctor)).send({});
      abdm.holdCallbacks = true;
      try {
        await prisma.integrationMessage.updateMany({ where: { patientId: pid }, data: { nextAttemptAt: new Date() } });
        await runOnce();
        await prisma.integrationMessage.updateMany({ where: { patientId: pid, status: 'PENDING' }, data: { nextAttemptAt: new Date() } });
        await runOnce();
        const tok = await prisma.integrationMessage.findFirstOrThrow({ where: { patientId: pid, kind: 'ABDM_LINK_TOKEN' } });
        expect(tok.status).toBe('AWAITING_CALLBACK');
        await prisma.$executeRaw`UPDATE integration_messages SET "updatedAt" = now() - interval '11 minutes' WHERE id = ${tok.id}`;
        await runOnce();
        const after = await prisma.integrationMessage.findUniqueOrThrow({ where: { id: tok.id } });
        expect(after.status).toBe('FAILED');
        expect(after.lastError).toMatch(/No callback/);
        // An admin can cancel it; the waiting care context is marked failed.
        const cc = await prisma.integrationMessage.findFirstOrThrow({ where: { patientId: pid, kind: 'ABDM_LINK_CARE_CONTEXT' } });
        expect((await request(app).post(`/api/v1/integrations/messages/${cc.id}/cancel`).set(auth(admin))).body.data.status).toBe('CANCELLED');
        expect((await prisma.abdmCareContext.findFirstOrThrow({ where: { patientId: pid } })).status).toBe('FAILED');
        expect((await request(app).post(`/api/v1/integrations/messages/${cc.id}/cancel`).set(auth(admin))).status).toBe(409);
        await request(app).post(`/api/v1/integrations/messages/${tok.id}/cancel`).set(auth(admin));
      } finally {
        abdm.holdCallbacks = false;
      }
    });
  });

  describe('Scan & Share at registration', () => {
    let shareId = '';

    it('a shared profile gets a token number and an acknowledgement to ABDM', async () => {
      const requestId = '5f3a9c1e-0000-4000-8000-000000000001';
      expect(await abdm.sendShare(ARJUN, { requestId, counter: 'OPD-REG-1' })).toBe(202);
      expect(await abdm.sendShare(ARJUN, { requestId, counter: 'OPD-REG-1' })).toBe(202); // replay: same token
      const rows = await prisma.abdmShareRequest.findMany({ where: { requestId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ name: 'Arjun Yadav', gender: 'M', dateOfBirth: '1992-11-02', mobile: '9000000003', counterCode: 'OPD-REG-1' });
      await drain(abdm);
      const ack = abdm.shareAcks.find((a) => a.response.requestId === requestId);
      expect(ack.acknowledgement).toMatchObject({ abhaAddress: ARJUN.abhaAddress, status: 'SUCCESS', profile: { tokenNumber: String(rows[0].tokenNumber) } });
      expect(await abdm.sendShare(ARJUN, { hipId: 'OTHER-HIP' })).toBe(400);
    });

    it('the desk sees the queue and registers a new patient from the ABHA profile', async () => {
      const q = await request(app).get('/api/v1/abdm/share-requests?status=NEW').set(auth(desk));
      expect(q.status).toBe(200);
      const row = q.body.data.find((r: any) => r.abhaAddress === ARJUN.abhaAddress);
      expect(row).toMatchObject({ name: 'Arjun Yadav', abhaNumber: 'XX-XXXX-XXXX-9999', mobile: '******0003', existingPatient: null });
      shareId = row.id;
      const reg = await request(app).post(`/api/v1/abdm/share-requests/${shareId}/register`).set(auth(desk)).send({});
      expect(reg.status).toBe(200);
      expect(reg.body.data.created).toBe(true);
      const p = await request(app).get(`/api/v1/patients/${reg.body.data.patientId}`).set(auth(desk));
      expect(p.body.data).toMatchObject({ firstName: 'Arjun', lastName: 'Yadav', gender: 'MALE', dateOfBirth: expect.stringMatching(/^1992-11-02/) });
      expect((await request(app).post(`/api/v1/abdm/share-requests/${shareId}/register`).set(auth(desk)).send({})).status).toBe(409);
    });

    it('a returning patient is matched to their record', async () => {
      expect(await abdm.sendShare(ARJUN, { counter: 'OPD-REG-2' })).toBe(202);
      const q = await request(app).get('/api/v1/abdm/share-requests?status=NEW').set(auth(desk));
      const row = q.body.data.find((r: any) => r.abhaAddress === ARJUN.abhaAddress);
      expect(row.existingPatient).toBeTruthy();
      expect(row.tokenNumber).toBeGreaterThan(1);
      const reg = await request(app).post(`/api/v1/abdm/share-requests/${row.id}/register`).set(auth(desk)).send({});
      expect(reg.body.data).toMatchObject({ created: false, patientId: row.existingPatient.id });
      expect((await request(app).post(`/api/v1/abdm/share-requests/${row.id}/dismiss`).set(auth(desk))).status).toBe(409);
    });
  });

  describe('PACS (DICOMweb)', () => {
    let rid = '';
    it('starting a study queues an image lookup; it retries until images arrive', async () => {
      const ro = await request(app).post(`/api/v1/opd/encounters/${encounterId}/radiology-orders`).set(auth(doctor)).send({ investigationId: 'inv-cxr-pa' });
      // The visit is complete, so order on a fresh visit instead if refused.
      let enc = encounterId;
      if (ro.status !== 201) {
        const e = await request(app).post('/api/v1/encounters').set(auth(doctor)).send({ patientId, type: 'OPD', department: 'General Medicine', reasonForVisit: 'Chest pain' });
        enc = e.body.data.id;
        expect((await request(app).post(`/api/v1/opd/encounters/${enc}/radiology-orders`).set(auth(doctor)).send({ investigationId: 'inv-cxr-pa' })).status).toBe(201);
      }
      rid = (await prisma.radiologyOrder.findFirstOrThrow({ where: { encounterId: enc, status: 'ORDERED' } })).id;
      const st = await request(app).post(`/api/v1/radiology/orders/${rid}/start`).set(auth(rad));
      const accession = st.body.data.accessionNumber;
      expect(st.body.data.images).toMatchObject({ studyUid: null, viewerUrl: null });
      const msg = await prisma.integrationMessage.findUniqueOrThrow({ where: { dedupeKey: `pacs:${rid}` } });
      expect(msg.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);

      await prisma.integrationMessage.update({ where: { id: msg.id }, data: { nextAttemptAt: new Date() } });
      await runOnce();
      expect(pacs.queries.at(-1)).toContain(`AccessionNumber=${accession}`);
      expect((await prisma.integrationMessage.findUniqueOrThrow({ where: { id: msg.id } })).status).toBe('FAILED');

      pacs.addStudy(accession, '1.2.826.0.1.3680043.8.498.11', 1, 2);
      await prisma.integrationMessage.update({ where: { id: msg.id }, data: { nextAttemptAt: new Date() } });
      await runOnce();
      expect((await prisma.integrationMessage.findUniqueOrThrow({ where: { id: msg.id } })).status).toBe('SUCCEEDED');
      const o = await request(app).get(`/api/v1/radiology/orders/${rid}`).set(auth(rad));
      expect(o.body.data.images).toMatchObject({ studyUid: '1.2.826.0.1.3680043.8.498.11', seriesCount: 1, instanceCount: 2, viewerUrl: 'http://viewer.test/ohif/viewer?StudyInstanceUIDs=1.2.826.0.1.3680043.8.498.11' });
      expect(o.body.data.images.availableAt).toBeTruthy();
    });

    it('"Find images" asks the PACS on demand; PACS outages and duplicates are explained', async () => {
      const ok = await request(app).post(`/api/v1/radiology/orders/${rid}/images/lookup`).set(auth(rad));
      expect(ok.status).toBe(200);
      expect((await prisma.integrationMessage.findUniqueOrThrow({ where: { dedupeKey: `pacs:${rid}` } })).status).toBe('SUCCEEDED');
      pacs.failNext(503);
      const down = await request(app).post(`/api/v1/radiology/orders/${rid}/images/lookup`).set(auth(rad));
      expect(down.status).toBe(409);
      expect(down.body.error.message).toMatch(/could not be reached/);
      const acc = (await prisma.radiologyOrder.findUniqueOrThrow({ where: { id: rid } })).accessionNumber!;
      pacs.addStudy(acc, '1.2.826.0.1.3680043.8.498.12');
      const dup = await request(app).post(`/api/v1/radiology/orders/${rid}/images/lookup`).set(auth(rad));
      expect(dup.status).toBe(409);
      expect(dup.body.error.message).toMatch(/2 studies/);
    });

    it('the imaging report of a linked patient becomes an ABDM care context', async () => {
      await request(app).post(`/api/v1/radiology/orders/${rid}/report`).set(auth(rad)).send({ findings: 'Clear', impression: 'Normal' });
      await drain(abdm);
      expect((await prisma.abdmCareContext.findUniqueOrThrow({ where: { referenceNumber: `imaging:${rid}` } })).status).toBe('LINKED');
      const b = JSON.parse((await request(app).get(`/api/v1/fhir/documents/imaging/${rid}`).set(auth(doctor))).text) as Bundle;
      expect(validateDocument(b)).toEqual([]);
      const study = ofType(b, 'ImagingStudy')[0];
      expect(study.identifier[0].value).toBe('urn:oid:1.2.826.0.1.3680043.8.498.11');
    });
  });

  describe('integrations console', () => {
    it('admins see settings and queue counts; others are refused', async () => {
      expect((await request(app).get('/api/v1/integrations').set(auth(desk))).status).toBe(403);
      const r = await request(app).get('/api/v1/integrations').set(auth(admin));
      expect(r.status).toBe(200);
      expect(r.body.data.abdm).toMatchObject({ enabled: true, mode: 'sandbox', hipId: 'UPUMS-TEST-HIP', gatewayHost: '127.0.0.1:4620' });
      expect(r.body.data.abdm.careContexts.LINKED).toBeGreaterThanOrEqual(6);
      expect(r.body.data.pacs).toMatchObject({ enabled: true, mode: 'dicomweb', viewerConfigured: true });
      expect(JSON.stringify(r.body)).not.toContain('test-secret-do-not-use');
    });

    it('connection tests report success and failure without throwing', async () => {
      resetAbdmClientCache();
      expect((await request(app).post('/api/v1/integrations/test/abdm').set(auth(admin))).body.data).toMatchObject({ target: 'abdm', ok: true });
      expect((await request(app).post('/api/v1/integrations/test/pacs').set(auth(admin))).body.data).toMatchObject({ ok: true });
      pacs.failNext(500);
      const bad = await request(app).post('/api/v1/integrations/test/pacs').set(auth(admin));
      expect(bad.body.data.ok).toBe(false);
      expect(bad.body.data.error).toMatch(/500/);
    });

    it('message list pages and the manual run endpoint works', async () => {
      const p1 = await request(app).get('/api/v1/integrations/messages?limit=3').set(auth(admin));
      expect(p1.body.data.items).toHaveLength(3);
      expect(p1.body.data.hasMore).toBe(true);
      const p2 = await request(app).get(`/api/v1/integrations/messages?limit=3&before=${encodeURIComponent(p1.body.data.nextBefore)}`).set(auth(admin));
      expect(p2.body.data.items[0].id).not.toBe(p1.body.data.items[0].id);
      const run = await request(app).post('/api/v1/integrations/run').set(auth(admin));
      expect(run.status).toBe(200);
      expect(typeof run.body.data.handled).toBe('number');
    });
  });
});
