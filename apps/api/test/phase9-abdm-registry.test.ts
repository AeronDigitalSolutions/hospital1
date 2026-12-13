/**
 * ABDM milestone 4 (registries) against the mock gateway and HFR: bridge URL, bridge-service
 * linkage of this facility's HIP and HIU, and HFR facility search with its masters.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { authService } from '../src/modules/auth/auth.service.js';
import { SYSTEM_ROLES } from '@chikitsaalye/types';
import { prisma } from '@chikitsaalye/database';
import { resetAbdmClientCache } from '../src/modules/integrations/abdm/client.js';
import { resetRegistryCache } from '../src/modules/integrations/abdm/registry.service.js';
import { startAbdmMock, type AbdmMock } from './mocks/abdm-mock.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Phase 9: ABDM registries (M4)', () => {
  let admin = '', desk = '';
  let abdm: AbdmMock;
  const api = (method: 'get' | 'post', path: string, body?: unknown, token = admin) => {
    const r = request(app)[method](`/api/v1/integrations${path}`).set(auth(token));
    return body === undefined ? r : r.send(body as object);
  };

  beforeAll(async () => {
    admin = await authService.createTestToken(SYSTEM_ROLES.SUPER_ADMIN, { id: 'm4_admin' });
    desk = await authService.createTestToken(SYSTEM_ROLES.REGISTRATION_DESK, { id: 'm4_desk' });
    abdm = await startAbdmMock({ port: 4620 });
    resetAbdmClientCache();
    resetRegistryCache();
  });
  afterAll(async () => {
    await abdm?.close();
  });

  it('is for administrators only', async () => {
    expect((await api('get', '/abdm/bridge', undefined, desk)).status).toBe(403);
    expect((await api('post', '/abdm/hfr/services', { facilityId: 'IN0910157001' }, desk)).status).toBe(403);
  });

  it('sets the bridge URL to this server’s ABDM callback address', async () => {
    const st = await api('get', '/abdm/bridge');
    expect(st.status).toBe(200);
    expect(st.body.data.expectedBridgeUrl).toBe('http://localhost:4000/api/v1/abdm');
    expect(st.body.data.clientId).toBe('test-client');
    const r = await api('post', '/abdm/bridge/url', {});
    expect(r.status).toBe(200);
    expect(abdm.bridgeUrlSet).toBe('http://localhost:4000/api/v1/abdm');
    expect((await api('post', '/abdm/bridge/url', { url: 'not a url' })).status).toBe(400);
    expect(await prisma.auditEvent.count({ where: { action: 'ABDM_BRIDGE_URL_SET' } })).toBeGreaterThan(0);
  });

  it('checks the facility id (12 characters starting with IN)', async () => {
    for (const facilityId of ['', 'IN123', 'XX0910157001', 'IN0910157001X']) {
      expect((await api('post', '/abdm/hfr/services', { facilityId, facilityName: 'UPUMS Saifai' })).status, facilityId).toBe(400);
    }
  });

  it('links the facility’s HIP and HIU services to our bridge id', async () => {
    const r = await api('post', '/abdm/hfr/services', { facilityId: 'in0910157001', facilityName: 'UPUMS Saifai Test Hospital', hipName: 'UPUMS Saifai' });
    expect(r.status).toBe(200);
    const sent = abdm.hfrServices.at(-1);
    expect(sent.facilityId).toBe('IN0910157001');
    expect(sent.HRP).toEqual([
      { bridgeId: 'test-client', hipName: 'UPUMS Saifai', type: 'HIP', active: true },
      { bridgeId: 'test-client', hipName: 'UPUMS Saifai', type: 'HIU', active: true },
    ]);
    const st = await api('get', '/abdm/bridge');
    expect(st.body.data.services[0].types).toEqual(['HIP', 'HIU']);
  });

  it('can mark a service inactive', async () => {
    const r = await api('post', '/abdm/hfr/services', { facilityId: 'IN0910157001', facilityName: 'UPUMS Saifai Test Hospital', services: ['HIU'], active: false });
    expect(r.status).toBe(200);
    expect(abdm.hfrServices.at(-1).HRP).toEqual([{ bridgeId: 'test-client', hipName: 'UPUMS Test HIP', type: 'HIU', active: false }]);
  });

  describe('facility search', () => {
    it('loads states, districts and ownership types', async () => {
      const st = await api('get', '/abdm/hfr/states');
      expect(st.body.data.map((s: any) => s.name)).toContain('Uttar Pradesh');
      const d = await api('get', '/abdm/hfr/districts?stateCode=9');
      expect(d.body.data.map((x: any) => x.name)).toEqual(['Agra', 'Etawah']);
      expect((await api('get', '/abdm/hfr/districts?stateCode=abc')).status).toBe(400);
      const o = await api('get', '/abdm/hfr/ownerships');
      expect(o.body.data).toContainEqual({ code: 'G', name: 'Government' });
    });

    it('searches by facility id', async () => {
      const r = await api('post', '/abdm/hfr/search', { facilityId: 'IN0910157001' });
      expect(r.status).toBe(200);
      expect(r.body.data.facilities).toHaveLength(1);
      expect(r.body.data.facilities[0].name).toBe('UPUMS Saifai Test Hospital');
      const sent = [...abdm.received].reverse().find((x) => x.path.endsWith('/facility/search'))!;
      expect(sent.body.page).toBe(1);
      expect(sent.body.resultsPerPage).toBe(10);
    });

    it('searches by partial name with ownership, state, district and PIN code', async () => {
      expect((await api('post', '/abdm/hfr/search', { facilityName: 'saifai' })).status).toBe(400);
      const r = await api('post', '/abdm/hfr/search', { facilityName: 'saifai', ownershipCode: 'G', stateCode: '9', districtCode: '157', pincode: '206130' });
      expect(r.body.data.facilities.map((f: any) => f.facilityId)).toEqual(['IN0910157001']);
      expect((await api('post', '/abdm/hfr/search', { facilityName: 'saifai', ownershipCode: 'G', stateCode: '9', pincode: '2061' })).status).toBe(400);
    });
  });
});
