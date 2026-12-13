import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { PatientsService } from '../src/modules/patients/patients.service.js';
import { MasterDataService } from '../src/modules/master-data/master-data.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';

/**
 * Regression tests for the issues found in the code review. Each test describes the
 * attack or failure that used to work.
 */
describe('Security & persistence hardening', () => {
  const app = createApp();
  let superAdminToken = '';
  let hospitalAdminToken = '';
  let regDeskToken = '';
  let doctorToken = '';

  beforeAll(async () => {
    superAdminToken = await authService.createTestToken(SYSTEM_ROLES.SUPER_ADMIN);
    hospitalAdminToken = await authService.createTestToken(SYSTEM_ROLES.HOSPITAL_ADMIN, { id: 'sec_hospital_admin' });
    regDeskToken = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'sec_reg_desk' });
    doctorToken = await authService.createTestToken(SYSTEM_ROLES.DOCTOR, { id: 'sec_doctor' });
  });

  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const craftJwt = (alg: 'HS256' | 'none', secret = '') => {
    const head = b64({ alg, typ: 'JWT' });
    const body = b64({ sub: 'usr_super_admin', sessionId: 'x', type: 'access', iss: 'chikitsaalye-api', exp: 9999999999 });
    const sig = alg === 'none' ? '' : crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
    return `${head}.${body}.${sig}`;
  };

  const login = (usernameOrEmail: string, password = 'Hospital@123') =>
    request(app).post('/api/v1/auth/login').send({ usernameOrEmail, password });

  describe('Authentication bypasses are gone', () => {
    it('rejects demo_token_super_admin', async () => {
      const res = await request(app).get('/api/v1/users').set('Authorization', 'Bearer demo_token_super_admin');
      expect(res.status).toBe(401);
    });

    it('rejects requests with no Authorization header (no dev fallback user)', async () => {
      const res = await request(app).get('/api/v1/patients');
      expect(res.status).toBe(401);
    });

    it('rejects a token signed with a wrong secret', async () => {
      const forged = craftJwt('HS256', 'wrong-secret-wrong-secret-wrong-secret');
      const res = await request(app).get('/api/v1/users').set('Authorization', `Bearer ${forged}`);
      expect(res.status).toBe(401);
    });

    it('rejects an alg=none token', async () => {
      const none = craftJwt('none');
      const res = await request(app).get('/api/v1/users').set('Authorization', `Bearer ${none}`);
      expect(res.status).toBe(401);
    });

    it('unbuilt modules require authentication and never fake success', async () => {
      const anon = await request(app).post('/api/v1/integrations').send({ amount: 100 });
      expect(anon.status).toBe(401);

      const authed = await request(app)
        .post('/api/v1/integrations')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ amount: 100 });
      expect(authed.status).toBe(501);
      expect(authed.body.success).toBe(false);
    });

    it('unbuilt modules enforce module permissions', async () => {
      const res = await request(app).get('/api/v1/integrations').set('Authorization', `Bearer ${regDeskToken}`);
      expect(res.status).toBe(403);
    });
  });

  describe('Sessions', () => {
    it('logout revokes the access token immediately', async () => {
      const { body } = await login('dr.sharma');
      const token = body.data.tokens.accessToken;
      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);

      await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${token}`);
      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    });

    it('sessions survive an API restart (new service instance reads the same database)', async () => {
      const { body } = await login('nurse.anita');
      const token = body.data.tokens.accessToken;
      // A brand-new app instance stands in for a restarted process / another PM2 worker.
      const restarted = createApp();
      const res = await request(restarted).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body.data.user.username).toBe('nurse.anita');
    });

    it('refresh tokens rotate and a reused refresh token kills the session', async () => {
      const { body } = await login('billing.user');
      const first = body.data.tokens.refreshToken;

      const r1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: first });
      expect(r1.status).toBe(200);
      const second = r1.body.data.refreshToken;
      expect(second).not.toBe(first);

      // Replaying the first (already used) refresh token = theft signal.
      const replay = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: first });
      expect(replay.status).toBe(401);

      // The whole session is now dead, including the legitimate newer token.
      const after = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: second });
      expect(after.status).toBe(401);
    });

    it('suspending a user revokes their live sessions immediately', async () => {
      const victimToken = await authService.createTestToken(SYSTEM_ROLES.NURSE, { id: 'sec_nurse_to_suspend' });
      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${victimToken}`)).status).toBe(200);

      const res = await request(app)
        .patch('/api/v1/users/sec_nurse_to_suspend/status')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ status: 'SUSPENDED', reason: 'Security test' });
      expect(res.status).toBe(200);

      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${victimToken}`)).status).toBe(401);
    });

    it('wrong password for an existing and a non-existing user returns the same error', async () => {
      const a = await login('dr.sharma', 'wrong-password');
      const b = await login('no.such.user', 'wrong-password');
      expect(a.status).toBe(401);
      expect(b.status).toBe(401);
      expect(a.body.error.message).toBe(b.body.error.message);
    });
  });

  describe('Privilege escalation', () => {
    it('Hospital Admin cannot give themselves SUPER_ADMIN', async () => {
      const res = await request(app)
        .post('/api/v1/users/sec_hospital_admin/roles')
        .set('Authorization', `Bearer ${hospitalAdminToken}`)
        .send({ roles: [SYSTEM_ROLES.SUPER_ADMIN] });
      expect(res.status).toBe(403);
    });

    it('Hospital Admin cannot create a new SUPER_ADMIN account', async () => {
      const res = await request(app)
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${hospitalAdminToken}`)
        .send({
          username: 'sneaky.admin',
          email: 'sneaky@example.org',
          password: 'Sneaky@Password123',
          fullName: 'Sneaky Admin',
          roles: [SYSTEM_ROLES.SUPER_ADMIN],
        });
      expect(res.status).toBe(403);
    });

    it('Hospital Admin cannot grant wildcard permissions to a role', async () => {
      const res = await request(app)
        .put('/api/v1/roles/REGISTRATION_DESK/permissions')
        .set('Authorization', `Bearer ${hospitalAdminToken}`)
        .send({ permissions: ['*'] });
      expect(res.status).toBe(403);
    });

    it('Hospital Admin cannot widen their own role', async () => {
      const res = await request(app)
        .put('/api/v1/roles/HOSPITAL_ADMIN/permissions')
        .set('Authorization', `Bearer ${hospitalAdminToken}`)
        .send({ permissions: ['USER.READ'] });
      expect(res.status).toBe(403);
    });

    it('permission changes apply to existing tokens immediately', async () => {
      const token = await authService.createTestToken(SYSTEM_ROLES.PHARMACIST, { id: 'sec_pharmacist' });
      // Pharmacist cannot list staff accounts by default.
      expect((await request(app).get('/api/v1/users').set('Authorization', `Bearer ${token}`)).status).toBe(403);

      const pharm = await authService.getRoleByCode(SYSTEM_ROLES.PHARMACIST);
      await request(app)
        .put('/api/v1/roles/PHARMACIST/permissions')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ permissions: [...(pharm?.permissions || []), 'USER.READ'] });

      // Same token, no re-login: new permission is effective.
      expect((await request(app).get('/api/v1/users').set('Authorization', `Bearer ${token}`)).status).toBe(200);

      // Restore
      await request(app)
        .put('/api/v1/roles/PHARMACIST/permissions')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ permissions: pharm?.permissions || [] });
    });
  });

  describe('Idempotency cache isolation', () => {
    it('one user can never receive another user’s cached response', async () => {
      const key = 'shared-key-12345678';
      const payload = {
        firstName: 'Idem',
        lastName: 'Potent',
        gender: 'MALE',
        dateOfBirth: '1980-01-01',
        bloodGroup: 'O_POSITIVE',
        contacts: [{ type: 'PHONE', value: '+919000000001', isPrimary: true }],
        identifiers: [],
      };
      const first = await request(app)
        .post('/api/v1/patients')
        .set('Authorization', `Bearer ${regDeskToken}`)
        .set('x-idempotency-key', key)
        .send(payload);
      expect(first.status).toBe(201);

      // Doctor lacks PATIENT.CREATE; with the old global cache they would have received the
      // registration desk's cached 201 response containing patient data.
      const other = await request(app)
        .post('/api/v1/patients')
        .set('Authorization', `Bearer ${doctorToken}`)
        .set('x-idempotency-key', key)
        .send(payload);
      expect(other.status).toBe(403);
      expect(JSON.stringify(other.body)).not.toContain('Potent');
    });
  });

  describe('Durable patient data', () => {
    const newPatient = (n: number) => ({
      firstName: `Durable${n}`,
      lastName: 'Patient',
      gender: 'FEMALE',
      dateOfBirth: '1992-02-02',
      bloodGroup: 'A_POSITIVE',
      contacts: [{ type: 'PHONE', value: `+91900000${String(1000 + n)}`, isPrimary: true }],
      identifiers: [],
    });

    it('UHIDs stay unique after a restart (fresh service instance)', async () => {
      const before = await new PatientsService().createPatient(newPatient(1) as any);
      const afterRestart = await new PatientsService().createPatient(newPatient(2) as any);
      expect(afterRestart.uhid).not.toBe(before.uhid);
    });

    it('concurrent registrations get distinct UHIDs', async () => {
      const svc = new PatientsService();
      const results = await Promise.all([3, 4, 5, 6, 7].map((n) => svc.createPatient(newPatient(n) as any)));
      expect(new Set(results.map((r) => r.uhid)).size).toBe(5);
    });

    it('registered patients are readable from a different service instance', async () => {
      const created = await new PatientsService().createPatient(newPatient(8) as any);
      const fetched = await new PatientsService().getPatientById(created.uhid);
      expect(fetched.id).toBe(created.id);
    });

    it('duplicate check finds patients stored in the database', async () => {
      const res = await request(app)
        .post('/api/v1/patients/check-duplicates')
        .set('Authorization', `Bearer ${regDeskToken}`)
        .send({ phone: '+919000001009', firstName: 'Durable9', lastName: 'Patient', dateOfBirth: '1992-02-02' });
      // Not registered yet: nothing found
      expect(res.body.data.count).toBe(0);

      await new PatientsService().createPatient(newPatient(9) as any);
      const res2 = await request(app)
        .post('/api/v1/patients/check-duplicates')
        .set('Authorization', `Bearer ${regDeskToken}`)
        .send({ phone: '+919000001009', firstName: 'Durable9', lastName: 'Patient', dateOfBirth: '1992-02-02' });
      expect(res2.body.data.count).toBeGreaterThan(0);
    });

    it('a database failure is reported as an error, not a fake success', async () => {
      const svc = new PatientsService();
      const original = prisma.$transaction;
      (prisma as any).$transaction = async () => {
        throw new Error('simulated database outage');
      };
      try {
        await expect(svc.createPatient(newPatient(10) as any)).rejects.toThrow('simulated database outage');
      } finally {
        (prisma as any).$transaction = original;
      }
      const stored = await prisma.patient.count({ where: { firstName: 'Durable10' } });
      expect(stored).toBe(0);
    });

    it('master data edits persist across instances', async () => {
      const a = new MasterDataService();
      await a.updateBedStatus('BED_EMR_01', { status: 'MAINTENANCE', reason: 'test' } as any);
      const b = new MasterDataService();
      expect((await b.getBedById('BED_EMR_01')).status).toBe('MAINTENANCE');
      await b.updateBedStatus('BED_EMR_01', { status: 'AVAILABLE', reason: 'test' } as any);
    });
  });

  describe('Audit trail', () => {
    it('is stored in the database and does not contain passwords', async () => {
      await login('reg.desk', 'a-wrong-password');
      const rows = await prisma.auditEvent.findMany({ where: { action: 'LOGIN_FAILURE' } });
      expect(rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(rows)).not.toContain('a-wrong-password');
    });

    it('is readable via the admin audit endpoint', async () => {
      const res = await request(app)
        .get('/api/v1/admin/audit?action=LOGIN_FAILURE')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(0);
    });
  });

  describe('Rate limiting', () => {
    it('blocks brute-force login attempts from one IP', async () => {
      const { rateLimit } = await import('../src/middleware/rate-limit.js');
      const express = (await import('express')).default;
      const mini = express();
      mini.use(express.json());
      mini.post('/login', rateLimit({ windowMs: 60_000, max: 3, keyPrefix: 't' }), (_req, res) => res.json({ ok: true }));
      const { errorHandler } = await import('../src/middleware/error-handler.js');
      mini.use(errorHandler);

      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) statuses.push((await request(mini).post('/login').send({})).status);
      expect(statuses).toEqual([200, 200, 200, 429, 429]);
    });
  });
});
