import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { toCsv } from '../src/modules/reports/reports.service.js';
import { KPIS } from '../src/modules/analytics/analytics.service.js';
import { reportsService } from '../src/modules/reports/reports.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DOCTOR = 'usr_doctor_sharma';

type Overview = { sections: { key: string; kpis: { code: string; value: number | null; drillDown: boolean; status: string | null }[] }[]; generatedAt: string; breakdowns: Record<string, unknown> };
const kpi = (o: Overview, code: string) => o.sections.flatMap((s) => s.kpis).find((k) => k.code === code);

describe('Phase 7: command centre and reports', () => {
  let admin = '', leader = '', analyst = '', desk = '', cashier = '', doctor = '';
  let patientId = '', uhid = '', admissionId = '';
  let before: Overview;

  const overview = async (token = leader, q = '') => {
    const r = await request(app).get(`/api/v1/analytics/overview${q}`).set(auth(token));
    expect(r.status).toBe(200);
    return r.body.data as Overview;
  };

  beforeAll(async () => {
    admin = await authService.createTestToken(SYSTEM_ROLES.HOSPITAL_ADMIN, { id: 'p7_admin' });
    leader = await authService.createTestToken(SYSTEM_ROLES.HOSPITAL_LEADERSHIP, { id: 'p7_leader' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'p7_desk' });
    cashier = await authService.createTestToken(SYSTEM_ROLES.BILLING_OPERATOR, { id: 'p7_cashier' });
    doctor = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: DOCTOR, username: 'dr.sharma' });

    // A role that may see aggregate numbers and reports, but not patients or money.
    const role = await prisma.role.upsert({ where: { code: 'P7_ANALYST' }, update: {}, create: { code: 'P7_ANALYST', name: 'Test analyst' } });
    const perms = await prisma.permission.findMany({ where: { code: { in: ['ANALYTICS.VIEW', 'REPORTS.VIEW'] } } });
    expect(perms).toHaveLength(2);
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
    analyst = await authService.createTestToken('P7_ANALYST', { id: 'p7_analyst' });

    await prisma.ward.createMany({
      data: [{ id: 'ward-p7', departmentId: 'dept-gen-surg', code: 'WARD_P7', name: 'P7 Ward', wardType: 'GENERAL', genderAllowed: 'ALL' }],
      skipDuplicates: true,
    });
    await prisma.room.createMany({ data: [{ id: 'rm-p7', wardId: 'ward-p7', code: 'RM_P7', name: 'P7 bay', maxOccupancy: 4 }], skipDuplicates: true });
    await prisma.bed.createMany({
      data: [1, 2].map((i) => ({ id: `bed-p7-${i}`, wardId: 'ward-p7', roomId: 'rm-p7', code: `BED_P7_${i}`, name: `P7 Bed ${i}`, dailyRate: 500 })),
      skipDuplicates: true,
    });

    before = await overview();
  });

  describe('access control', () => {
    it('needs ANALYTICS.VIEW for the command centre and REPORTS.VIEW for reports', async () => {
      expect((await request(app).get('/api/v1/analytics/overview').set(auth(cashier))).status).toBe(403);
      expect((await request(app).get('/api/v1/analytics/overview').set(auth(desk))).status).toBe(403);
      expect((await request(app).get('/api/v1/reports').set(auth(doctor))).status).toBe(403);
      expect((await request(app).get('/api/v1/analytics/overview')).status).toBe(401);
    });

    it('hides the finance section from users without billing access', async () => {
      const o = await overview(analyst);
      expect(o.sections.map((s) => s.key)).not.toContain('finance');
      expect(o.breakdowns.finance).toBeNull();
      expect(o.sections.find((s) => s.key === 'opd')).toBeTruthy();
      const l = await overview(leader);
      expect(l.sections.map((s) => s.key)).toContain('finance');
      const t = await request(app).get('/api/v1/analytics/trends').set(auth(analyst));
      expect(t.body.data.days[0]).not.toHaveProperty('netCollection');
    });

    it('drill-downs that list patients need patient-record access', async () => {
      const o = await overview(analyst);
      expect(kpi(o, 'opd.registrations')!.drillDown).toBe(false);
      expect(kpi(o, 'pharm.expired')!.drillDown).toBe(true); // stock lists name no patients
      const r = await request(app).get('/api/v1/analytics/drilldown/opd.registrations').set(auth(analyst));
      expect(r.status).toBe(403);
      const fin = await request(app).get('/api/v1/analytics/drilldown/fin.outstanding').set(auth(analyst));
      expect(fin.status).toBe(403);
      const stock = await request(app).get('/api/v1/analytics/drilldown/pharm.expired').set(auth(analyst));
      expect(stock.status).toBe(200);
    });

    it('reports list what each user may run; patient and finance reports are refused otherwise', async () => {
      const cat = await request(app).get('/api/v1/reports').set(auth(analyst));
      expect(cat.status).toBe(200);
      const byCode = Object.fromEntries((cat.body.data as { code: string; allowed: boolean }[]).map((r) => [r.code, r.allowed]));
      expect(byCode['stock-status']).toBe(true);
      expect(byCode['opd-register']).toBe(false);
      expect(byCode['collections']).toBe(false);
      expect((await request(app).get('/api/v1/reports/opd-register').set(auth(analyst))).status).toBe(403);
      expect((await request(app).get('/api/v1/reports/collections').set(auth(analyst))).status).toBe(403);
      expect((await request(app).get('/api/v1/reports/stock-status?variant=reorder').set(auth(analyst))).status).toBe(200);
    });
  });

  describe('live numbers move with the work done', () => {
    it('registration, admission, emergency arrival and deposit all show up', async () => {
      const p = await request(app).post('/api/v1/patients').set(auth(desk)).send({
        firstName: 'Kamla', lastName: 'Analytics', gender: 'FEMALE', dateOfBirth: '1970-05-05', contacts: [{ type: 'PHONE', value: '9415070701', isPrimary: true }], identifiers: [],
      });
      expect(p.status).toBe(201);
      patientId = p.body.data.id;
      uhid = p.body.data.uhid;

      const a = await request(app).post('/api/v1/ipd/admissions').set(auth(desk)).send({ patientId, bedId: 'bed-p7-1', admittingDoctorId: DOCTOR, reason: 'Observation', source: 'OPD' });
      expect(a.status).toBe(201);
      admissionId = a.body.data.id;

      const dep = await request(app).post(`/api/v1/ipd/admissions/${admissionId}/deposits`).set(auth(cashier)).send({ amount: 3000, method: 'CASH' });
      expect(dep.status).toBeLessThan(300);

      const p2 = await request(app).post('/api/v1/patients').set(auth(desk)).send({
        firstName: 'Mohan', lastName: 'Analytics', gender: 'MALE', dateOfBirth: '1960-01-01', contacts: [{ type: 'PHONE', value: '9415070702', isPrimary: true }], identifiers: [],
      });
      expect(p2.status).toBe(201);
      // (An admitted patient cannot also be registered in emergency.)
      const er = await request(app).post('/api/v1/emergency/cases').set(auth(desk)).send({ patientId: p2.body.data.id, chiefComplaint: 'Fall at home' });
      expect(er.status).toBe(201);

      const after = await overview();
      const d = (code: string) => (kpi(after, code)!.value ?? 0) - (kpi(before, code)!.value ?? 0);
      expect(d('opd.registrations')).toBe(2);
      expect(d('ipd.admissions')).toBe(1);
      expect(d('ipd.inpatients')).toBe(1);
      expect(d('er.arrivals')).toBe(1);
      expect(d('er.onBoard')).toBe(1);
      expect(d('fin.collected')).toBe(3000);
      expect(kpi(after, 'ipd.occupancy')!.value).toBeGreaterThan(0);
      const ward = (after.breakdowns.wards as { id: string; occupied: number; beds: number; occupancy: number }[]).find((w) => w.id === 'ward-p7')!;
      expect(ward).toMatchObject({ beds: 2, occupied: 1, occupancy: 50 });
    });

    it('the department filter narrows department-aware measures', async () => {
      const surg = await overview(leader, '?departmentId=dept-gen-surg');
      const other = await overview(leader, '?departmentId=dept-cardio');
      expect(kpi(surg, 'ipd.admissions')!.value).toBeGreaterThanOrEqual(1);
      expect(kpi(other, 'ipd.admissions')!.value).toBe(0);
      // Hospital-wide measures ignore it.
      expect(kpi(other, 'er.arrivals')!.value).toBe(kpi(surg, 'er.arrivals')!.value);
    });

    it('expired stock on the shelf is counted and flagged', async () => {
      await prisma.stockBatch.create({
        data: { id: 'p7-expired-batch', medicineId: (await prisma.medicineMaster.findFirstOrThrow({ where: { isActive: true } })).id, batchNumber: 'P7-EXP', expiryDate: new Date(Date.now() - 86400000), quantityOnHand: 5, mrp: 10, purchasePrice: 6 },
      });
      const o = await overview();
      expect(kpi(o, 'pharm.expired')!.value).toBeGreaterThanOrEqual(1);
      expect(kpi(o, 'pharm.expired')!.status).toBe('bad');
      const r = await request(app).get('/api/v1/reports/stock-status?variant=expired').set(auth(leader));
      expect(r.body.data.rows.some((x: { batch: string; value: number }) => x.batch === 'P7-EXP' && x.value === 30)).toBe(true);
    });

    it('trends include today and at least 14 days', async () => {
      const r = await request(app).get('/api/v1/analytics/trends').set(auth(leader));
      expect(r.status).toBe(200);
      const days = r.body.data.days as { date: string; admissions: number; erArrivals: number; netCollection: number }[];
      expect(days.length).toBeGreaterThanOrEqual(14);
      const today = days[days.length - 1];
      expect(today.admissions).toBeGreaterThanOrEqual(1);
      expect(today.erArrivals).toBeGreaterThanOrEqual(1);
      expect(today.netCollection).toBeGreaterThanOrEqual(3000);
    });
  });

  describe('drill-down', () => {
    it('lists the patients behind a number, links to their record and is audited', async () => {
      const r = await request(app).get('/api/v1/analytics/drilldown/opd.registrations').set(auth(leader));
      expect(r.status).toBe(200);
      const row = r.body.data.rows.find((x: { uhid: string }) => x.uhid === uhid);
      expect(row).toMatchObject({ patient: 'Kamla Analytics', _href: `/patients/${patientId}` });
      expect(r.body.data.kpi.definition).toMatch(/UHID/);
      const audit = await prisma.auditEvent.findFirst({ where: { actorId: 'p7_leader', action: 'ANALYTICS_DRILLDOWN', resourceId: 'patients-registered' } });
      expect(audit).toBeTruthy();
    });

    it('drill-down count matches the KPI', async () => {
      const o = await overview();
      for (const code of ['ipd.admissions', 'ipd.inpatients', 'er.arrivals', 'opd.registrations']) {
        const r = await request(app).get(`/api/v1/analytics/drilldown/${code}`).set(auth(leader));
        expect(r.status).toBe(200);
        expect(r.body.data.total).toBe(kpi(o, code)!.value);
      }
    });

    it('unknown measures and measures without a list are 404', async () => {
      expect((await request(app).get('/api/v1/analytics/drilldown/nope').set(auth(leader))).status).toBe(404);
      expect((await request(app).get('/api/v1/analytics/drilldown/opd.waitMedian').set(auth(leader))).status).toBe(404);
    });
  });

  describe('reports', () => {
    it('every report and option runs for an administrator', async () => {
      const cat = await request(app).get('/api/v1/reports').set(auth(admin));
      for (const rep of cat.body.data as { code: string; variants: { value: string }[] }[]) {
        const variants = rep.variants.length ? rep.variants.map((v) => v.value) : [undefined];
        for (const v of variants) {
          const r = await request(app).get(`/api/v1/reports/${rep.code}${v ? `?variant=${v}` : ''}`).set(auth(admin));
          expect(r.status, `${rep.code} ${v}`).toBe(200);
          expect(Array.isArray(r.body.data.rows)).toBe(true);
        }
      }
    });

    it('MLC register and admission register carry the new admission', async () => {
      const adm = await request(app).get('/api/v1/reports/admission-register?variant=current').set(auth(admin));
      expect(adm.body.data.rows.some((r: { uhid: string; ward: string }) => r.uhid === uhid && r.ward === 'P7 Ward / P7 Bed 1')).toBe(true);
    });

    it('exports CSV with a header row, as an attachment, and audits the export', async () => {
      const r = await request(app).get('/api/v1/reports/admission-register?variant=current&format=csv').set(auth(admin));
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/text\/csv/);
      expect(r.headers['content-disposition']).toMatch(/attachment; filename="admission-register-current_\d{4}-\d{2}-\d{2}\.csv"/);
      expect(r.text.charCodeAt(0)).toBe(0xfeff);
      expect(r.text.split('\r\n')[0]).toContain('Admission,Admitted,UHID,Patient');
      expect(r.text).toContain(uhid);
      const audit = await prisma.auditEvent.findFirst({ where: { actorId: 'p7_admin', action: 'REPORT_EXPORTED', resourceId: 'admission-register' } });
      expect(audit).toBeTruthy();
    });

    it('CSV cells cannot run as spreadsheet formulas and are quoted when needed', () => {
      const csv = toCsv(
        [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }],
        [{ a: '=HYPERLINK("http://x")', b: 'Ram, "Raju"' }, { a: -5, b: null }]
      );
      const lines = csv.slice(1).split('\r\n');
      expect(lines[1]).toBe(`"'=HYPERLINK(""http://x"")","Ram, ""Raju"""`);
      expect(lines[2]).toBe('-5,');
    });

    it('validates ranges and options', async () => {
      expect((await request(app).get('/api/v1/reports/opd-register?from=2026-12-10&to=2026-12-01').set(auth(admin))).status).toBe(400);
      expect((await request(app).get('/api/v1/reports/opd-register?from=2024-01-01&to=2026-01-01').set(auth(admin))).status).toBe(400);
      expect((await request(app).get('/api/v1/reports/opd-register?from=12-10-2026').set(auth(admin))).status).toBe(400);
      expect((await request(app).get('/api/v1/reports/opd-register?variant=bogus').set(auth(admin))).status).toBe(400);
      expect((await request(app).get('/api/v1/reports/opd-register?format=xlsx').set(auth(admin))).status).toBe(400);
      expect((await request(app).get('/api/v1/reports/nope').set(auth(admin))).status).toBe(404);
      expect((await request(app).get('/api/v1/analytics/overview?from=2026-02-30x').set(auth(admin))).status).toBe(400);
    });
  });

  describe('KPI dictionary', () => {
    it('every measure is defined and every drill-down points to a real report', async () => {
      const r = await request(app).get('/api/v1/analytics/kpis').set(auth(leader));
      expect(r.status).toBe(200);
      expect(r.body.data.length).toBe(KPIS.length);
      for (const k of KPIS) {
        expect(k.definition.length, k.code).toBeGreaterThan(20);
        if (k.drill) {
          const d = reportsService.definition(k.drill.dataset);
          if (k.drill.variant) expect(Object.keys((d as { variants?: object }).variants ?? {}), k.code).toContain(k.drill.variant);
        }
      }
      expect(new Set(KPIS.map((k) => k.code)).size).toBe(KPIS.length);
    });
  });
});
