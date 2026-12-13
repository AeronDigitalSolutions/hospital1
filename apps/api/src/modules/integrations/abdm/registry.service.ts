/**
 * ABDM milestone 4 (registry integration) for the administrator:
 *  - the gateway bridge: which services ABDM has for our client id, and our callback URL;
 *  - HFR bridge linkage: register this facility's HIP and HIU services against our bridge id
 *    (MutipleHRPAddUpdateServices, HFR test cases 118–123);
 *  - HFR facility search (test cases 001–009) with the LGD state/district and ownership masters.
 * Calls use the gateway session token; URLs come from settings (sandbox by default).
 */
import { env } from '@chikitsaalye/config';
import { abdmIds } from '../../../services/hospital-settings.js';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { IntegrationError, httpJson } from '../http.js';
import { abdmEnabled, gatewayHeaders, gatewayToken, hipId, hiuId } from './client.js';

const gw = () => env.ABDM_GATEWAY_URL.replace(/\/$/, '');
const hfr = () => env.ABDM_FACILITY_URL.replace(/\/$/, '');
const actor = (auth: AuthContext) => ({ id: auth.userId, type: 'USER' as const, department: auth.department || undefined });

function requireOn() {
  if (!abdmEnabled()) throw new ConflictError('ABDM is not switched on for this hospital');
}

/** Partner failures in words the administrator can act on. */
function adminError(e: unknown): never {
  if (e instanceof IntegrationError) {
    if (!e.retryable) throw new ValidationError(`ABDM refused: ${e.message.replace(/^[^:]+ answered /, '').slice(0, 300)}`);
    throw new ConflictError('ABDM could not be reached just now; please try again in a minute');
  }
  throw e;
}

async function hfrCall<T>(path: string, body?: unknown) {
  const token = await gatewayToken();
  return (await httpJson<T>(`${hfr()}${path}`, { headers: { Authorization: `Bearer ${token}` }, body, timeoutMs: 20000 })).body;
}

/** Where ABDM should send callbacks: our ABDM router. */
export const expectedBridgeUrl = () => (env.PUBLIC_BASE_URL ? `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/v1/abdm` : null);

export async function bridgeStatus() {
  requireOn();
  let services: unknown = null;
  let error: string | null = null;
  try {
    const { headers } = await gatewayHeaders();
    services = (await httpJson(`${gw()}/gateway/v3/bridge-services`, { headers })).body ?? [];
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  return { clientId: env.ABDM_CLIENT_ID ?? null, hipId: hipId() || null, hiuId: hiuId() || null, hipName: abdmIds().hipName || null, expectedBridgeUrl: expectedBridgeUrl(), services, error };
}

export async function setBridgeUrl(auth: AuthContext, input: { url?: string }, requestId?: string) {
  requireOn();
  const url = String(input.url ?? '').trim() || expectedBridgeUrl();
  if (!url) throw new ValidationError('Set PUBLIC_BASE_URL or give the bridge URL');
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ValidationError('The bridge URL is not a valid URL');
  }
  if (u.protocol !== 'https:' && env.NODE_ENV === 'production') throw new ValidationError('ABDM needs an https bridge URL');
  try {
    const { headers } = await gatewayHeaders();
    await httpJson(`${gw()}/gateway/v3/bridge/url`, { method: 'PATCH', headers, body: { url } });
  } catch (e) {
    adminError(e);
  }
  await auditService.logEvent({ actor: actor(auth), action: 'ABDM_BRIDGE_URL_SET', resource: 'Integration', resourceId: 'ABDM', requestId: requestId || 'abdm', metadata: { url } });
  return { url };
}

/** HFR facility id: 12 characters starting with IN. */
export function checkFacilityId(v: unknown) {
  const id = String(v ?? '').trim().toUpperCase();
  if (!/^IN[A-Z0-9]{10}$/.test(id)) throw new ValidationError('An HFR facility id has 12 characters and starts with IN');
  return id;
}

export async function registerBridgeServices(
  auth: AuthContext,
  input: { facilityId: string; facilityName: string; hipName?: string; services?: ('HIP' | 'HIU')[]; active?: boolean; bridgeId?: string },
  requestId?: string
) {
  requireOn();
  const facilityId = checkFacilityId(input.facilityId);
  const facilityName = String(input.facilityName ?? '').trim();
  if (!/^[A-Za-z][A-Za-z0-9 .,&()'-]{1,149}$/.test(facilityName)) throw new ValidationError('Give the facility name as it appears in HFR');
  const hipName = String(input.hipName ?? (abdmIds().hipName || facilityName)).trim();
  if (!/^[A-Za-z][A-Za-z0-9 .,&()'-]{1,99}$/.test(hipName)) throw new ValidationError('The HIP name is what patients see in their ABHA app; use letters, digits and spaces');
  const bridgeId = String(input.bridgeId ?? env.ABDM_CLIENT_ID ?? '').trim();
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(bridgeId)) throw new ValidationError('The bridge id is the ABDM client id (letters, digits, _ and -)');
  const services = [...new Set(input.services?.length ? input.services : (['HIP', 'HIU'] as const))];
  if (services.some((t) => t !== 'HIP' && t !== 'HIU')) throw new ValidationError('Services are HIP and/or HIU');
  const active = input.active !== false;
  const body = { facilityId, facilityName, HRP: services.map((type) => ({ bridgeId, hipName, type, active })) };
  let answer: unknown;
  try {
    answer = await hfrCall('/v1/bridges/MutipleHRPAddUpdateServices', body);
  } catch (e) {
    adminError(e);
  }
  await auditService.logEvent({ actor: actor(auth), action: 'ABDM_HFR_SERVICES_REGISTERED', resource: 'Integration', resourceId: 'ABDM', requestId: requestId || 'abdm', metadata: { facilityId, services, active } });
  return { request: body, answer };
}

// ---------------------------------------------------------------------------
// HFR facility search and masters
// ---------------------------------------------------------------------------

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < 24 * 3600_000) return c.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}
export const resetRegistryCache = () => cache.clear();

export async function hfrStates() {
  requireOn();
  try {
    return await cached('states', async () => {
      const b = await hfrCall<any[]>('/v1.5/facility/lgd/states');
      return (Array.isArray(b) ? b : []).map((s) => ({ code: String(s.code), name: String(s.name) })).sort((a, b) => a.name.localeCompare(b.name));
    });
  } catch (e) {
    adminError(e);
  }
}
export async function hfrDistricts(stateCode: string) {
  requireOn();
  if (!/^\d{1,3}$/.test(stateCode)) throw new ValidationError('stateCode is an LGD state code');
  try {
    return await cached(`districts:${stateCode}`, async () => {
      const b = await hfrCall<any[]>(`/v1.5/facility/lgd/districts?stateCode=${stateCode}`);
      return (Array.isArray(b) ? b : []).map((d) => ({ code: String(d.code), name: String(d.name) })).sort((a, b) => a.name.localeCompare(b.name));
    });
  } catch (e) {
    adminError(e);
  }
}
export async function hfrOwnerships() {
  requireOn();
  try {
    return await cached('owner', async () => {
      const b = await hfrCall<{ data?: { code: string; value: string }[] }>('/v1.5/facility/get-master-data?type=OWNER');
      return (b?.data ?? []).map((d) => ({ code: String(d.code), name: String(d.value) }));
    });
  } catch (e) {
    adminError(e);
  }
}

export async function searchFacilities(input: { facilityId?: string; facilityName?: string; ownershipCode?: string; stateCode?: string; districtCode?: string; pincode?: string; page?: number }) {
  requireOn();
  const facilityId = input.facilityId ? checkFacilityId(input.facilityId) : '';
  const facilityName = String(input.facilityName ?? '').trim();
  if (facilityName && !/^[A-Za-z0-9 .&'-]{2,100}$/.test(facilityName)) throw new ValidationError('Search by name with letters and digits');
  if (!facilityId && !facilityName) throw new ValidationError('Give a facility id or (part of) a facility name');
  // HFR needs ownership and state when searching without an id.
  if (!facilityId && (!input.ownershipCode || !input.stateCode)) throw new ValidationError('Choose the ownership and state to search by name');
  const pincode = String(input.pincode ?? '').trim();
  if (pincode && !/^\d{6}$/.test(pincode)) throw new ValidationError('A PIN code has 6 digits');
  for (const [k, v] of [['ownership', input.ownershipCode], ['state', input.stateCode], ['district', input.districtCode]] as const) {
    if (v && !/^[A-Za-z0-9]{1,6}$/.test(v)) throw new ValidationError(`Unknown ${k}`);
  }
  const page = Math.max(1, Math.floor(Number(input.page ?? 1)) || 1);
  const body = {
    ownershipCode: input.ownershipCode ?? '',
    stateLGDCode: input.stateCode ?? '',
    districtLGDCode: input.districtCode ?? '',
    subDistrictLGDCode: '',
    pincode,
    facilityName,
    facilityId,
    page,
    resultsPerPage: 10,
  };
  let b: any;
  try {
    b = await hfrCall<any>('/FacilityManagement/v1.5/facility/search', body);
  } catch (e) {
    adminError(e);
  }
  const list: any[] = Array.isArray(b?.facilities) ? b.facilities : Array.isArray(b) ? b : [];
  return {
    page,
    resultsPerPage: 10,
    total: Number(b?.totalFacilities ?? b?.numberOfPages ?? list.length) || list.length,
    facilities: list.map((f) => ({
      facilityId: String(f.facilityId ?? ''),
      name: String(f.facilityName ?? f.name ?? ''),
      ownership: f.ownership ?? f.ownershipCode ?? null,
      type: f.facilityType ?? null,
      status: f.facilityStatus ?? f.operationalStatus ?? null,
      address: [f.address, f.districtName, f.stateName, f.pincode].filter(Boolean).join(', ') || null,
    })),
  };
}
