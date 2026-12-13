'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Link2, Loader2, Search } from 'lucide-react';
import { apiJson, type ApiFetch } from './api';

/**
 * ABDM milestone 4 for administrators: point the ABDM gateway at this server (bridge URL),
 * link this facility's HIP and HIU services in the Health Facility Registry, and search HFR.
 */

interface Bridge {
  clientId: string | null;
  hipId: string | null;
  hiuId: string | null;
  hipName: string | null;
  expectedBridgeUrl: string | null;
  services: unknown;
  error: string | null;
}
interface Option {
  code: string;
  name: string;
}
interface Facility {
  facilityId: string;
  name: string;
  ownership: string | null;
  type: string | null;
  status: string | null;
  address: string | null;
}

const input = 'mt-1 block w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const primary = 'px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-1.5';
const card = 'bg-white p-5 border border-slate-200 rounded-lg space-y-3';

/** A dropdown with type-to-search (HFR asks for searchable state/district lists). */
function SearchSelect({ label, options, value, onChange, placeholder, id }: { label: string; options: Option[]; value: string; onChange: (code: string) => void; placeholder: string; id: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    setText(options.find((o) => o.code === value)?.name ?? '');
  }, [value, options]);
  return (
    <label className="block text-xs font-medium text-slate-700">
      {label}
      <input
        list={`${id}-list`}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          const hit = options.find((o) => o.name.toLowerCase() === e.target.value.toLowerCase());
          onChange(hit?.code ?? '');
        }}
        className={input}
      />
      <datalist id={`${id}-list`}>
        {options.map((o) => (
          <option key={o.code} value={o.name} />
        ))}
      </datalist>
    </label>
  );
}

export function AbdmRegistryPanel({ apiFetch }: { apiFetch: ApiFetch }) {
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bridgeUrl, setBridgeUrl] = useState('');
  // Linkage
  const [facilityId, setFacilityId] = useState('');
  const [facilityName, setFacilityName] = useState('');
  const [hipName, setHipName] = useState('');
  const [hip, setHip] = useState(true);
  const [hiu, setHiu] = useState(true);
  const [active, setActive] = useState(true);
  // Search
  const [states, setStates] = useState<Option[]>([]);
  const [districts, setDistricts] = useState<Option[]>([]);
  const [owners, setOwners] = useState<Option[]>([]);
  const [q, setQ] = useState({ facilityId: '', facilityName: '', ownershipCode: '', stateCode: '', districtCode: '', pincode: '' });
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<{ facilities: Facility[]; total: number } | null>(null);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const load = () =>
    apiJson<Bridge>(apiFetch, '/integrations/abdm/bridge').then((b) => {
      setBridge(b);
      setHipName((h) => h || b.hipName || '');
      if (b.hipId && /^IN[A-Z0-9]{10}$/.test(b.hipId)) setFacilityId((f) => f || b.hipId!);
    }, (e) => setError(e.message));

  useEffect(() => {
    load();
    apiJson<Option[]>(apiFetch, '/integrations/abdm/hfr/states').then(setStates, () => undefined);
    apiJson<Option[]>(apiFetch, '/integrations/abdm/hfr/ownerships').then(setOwners, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiFetch]);
  useEffect(() => {
    setDistricts([]);
    if (q.stateCode) apiJson<Option[]>(apiFetch, `/integrations/abdm/hfr/districts?stateCode=${q.stateCode}`).then(setDistricts, () => undefined);
  }, [q.stateCode, apiFetch]);

  const search = (p: number) =>
    run('search', async () => {
      const r = await apiJson<{ facilities: Facility[]; total: number }>(apiFetch, '/integrations/abdm/hfr/search', { method: 'POST', json: { ...q, page: p } });
      setResults(r);
      setPage(p);
    });

  const services = Array.isArray(bridge?.services) ? (bridge!.services as any[]) : [];

  return (
    <div className="space-y-4" data-testid="abdm-registry">
      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2 flex gap-1.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden /> {notice}
        </p>
      )}

      <section className={card} aria-labelledby="bridge-h">
        <h3 id="bridge-h" className="text-sm font-bold text-slate-900">
          1. Bridge (ABDM gateway)
        </h3>
        {bridge ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-slate-500">Bridge id (client id)</dt>
            <dd className="font-mono">{bridge.clientId ?? '—'}</dd>
            <dt className="text-slate-500">HIP id / HIU id</dt>
            <dd className="font-mono">
              {bridge.hipId ?? '—'} / {bridge.hiuId ?? '—'}
            </dd>
            <dt className="text-slate-500">Callback (bridge) URL</dt>
            <dd className="font-mono break-all">{bridge.expectedBridgeUrl ?? 'Set PUBLIC_BASE_URL on the server'}</dd>
            <dt className="text-slate-500">Services ABDM knows</dt>
            <dd>
              {bridge.error ? (
                <span className="text-rose-700">{bridge.error}</span>
              ) : services.length ? (
                services.map((s, i) => (
                  <span key={i} className="mr-2">
                    {String(s.name ?? s.id)} ({Array.isArray(s.types) ? s.types.join(', ') : ''}){s.active === false ? ' — inactive' : ''}
                  </span>
                ))
              ) : (
                'None yet'
              )}
            </dd>
          </dl>
        ) : (
          <p className="text-xs text-slate-500">Loading…</p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-slate-700 flex-1 min-w-[16rem]">
            Bridge URL (leave empty to use the one above)
            <input value={bridgeUrl} onChange={(e) => setBridgeUrl(e.target.value.trim())} placeholder={bridge?.expectedBridgeUrl ?? 'https://…/api/v1/abdm'} className={`${input} font-mono`} />
          </label>
          <button
            type="button"
            disabled={!!busy}
            onClick={() =>
              run('url', async () => {
                const r = await apiJson<{ url: string }>(apiFetch, '/integrations/abdm/bridge/url', { method: 'POST', json: { url: bridgeUrl || undefined } });
                setNotice(`ABDM will now send callbacks to ${r.url}`);
              })
            }
            className={primary}
          >
            {busy === 'url' ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Working" /> : <Link2 className="w-4 h-4" aria-hidden />} Set bridge URL
          </button>
        </div>
      </section>

      <section className={card} aria-labelledby="hfr-link-h">
        <h3 id="hfr-link-h" className="text-sm font-bold text-slate-900">
          2. Link this facility’s services in HFR
        </h3>
        <p className="text-xs text-slate-600">Registers the HIP (sharing records) and HIU (requesting records) services of the facility against this bridge. The HIP name is what patients see in their ABHA app.</p>
        <div className="grid sm:grid-cols-3 gap-3">
          <label className="text-xs font-medium text-slate-700">
            HFR facility id
            <input value={facilityId} onChange={(e) => setFacilityId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))} placeholder="IN09XXXXXXXX" className={`${input} font-mono`} />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Facility name (as in HFR)
            <input value={facilityName} onChange={(e) => setFacilityName(e.target.value)} className={input} />
          </label>
          <label className="text-xs font-medium text-slate-700">
            HIP name (shown to patients)
            <input value={hipName} onChange={(e) => setHipName(e.target.value)} className={input} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={hip} onChange={(e) => setHip(e.target.checked)} /> HIP
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={hiu} onChange={(e) => setHiu(e.target.checked)} /> HIU
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active
          </label>
          <button
            type="button"
            disabled={!!busy || !/^IN[A-Z0-9]{10}$/.test(facilityId) || facilityName.trim().length < 2 || (!hip && !hiu)}
            onClick={() =>
              run('link', async () => {
                await apiJson(apiFetch, '/integrations/abdm/hfr/services', {
                  method: 'POST',
                  json: { facilityId, facilityName, hipName: hipName || undefined, services: [...(hip ? ['HIP'] : []), ...(hiu ? ['HIU'] : [])], active },
                });
                setNotice(`Services ${[hip && 'HIP', hiu && 'HIU'].filter(Boolean).join(' and ')} ${active ? 'linked to' : 'marked inactive for'} ${facilityId}.`);
                await load();
              })
            }
            className={primary}
          >
            {busy === 'link' ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Working" /> : null} Save in HFR
          </button>
        </div>
      </section>

      <section className={card} aria-labelledby="hfr-search-h">
        <h3 id="hfr-search-h" className="text-sm font-bold text-slate-900">
          Search the Health Facility Registry
        </h3>
        <div className="grid sm:grid-cols-3 gap-3">
          <label className="text-xs font-medium text-slate-700">
            Facility id
            <input value={q.facilityId} onChange={(e) => setQ({ ...q, facilityId: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) })} placeholder="IN + 10 characters" className={`${input} font-mono`} />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Facility name (full or part)
            <input value={q.facilityName} onChange={(e) => setQ({ ...q, facilityName: e.target.value })} className={input} />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Ownership
            <select value={q.ownershipCode} onChange={(e) => setQ({ ...q, ownershipCode: e.target.value })} className={input}>
              <option value="">Select ownership</option>
              {owners.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <SearchSelect id="hfr-state" label="State / UT" options={states} value={q.stateCode} onChange={(c) => setQ({ ...q, stateCode: c, districtCode: '' })} placeholder="Select State / UT" />
          <SearchSelect id="hfr-district" label="District" options={districts} value={q.districtCode} onChange={(c) => setQ({ ...q, districtCode: c })} placeholder="Select District" />
          <label className="text-xs font-medium text-slate-700">
            PIN code
            <input value={q.pincode} onChange={(e) => setQ({ ...q, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" className={`${input} font-mono`} />
          </label>
        </div>
        <button type="button" disabled={!!busy || (!q.facilityId && !q.facilityName.trim())} onClick={() => search(1)} className={primary}>
          {busy === 'search' ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Searching" /> : <Search className="w-4 h-4" aria-hidden />} Search
        </button>
        {results && (
          <div className="space-y-2">
            {results.facilities.length === 0 ? (
              <p className="text-xs text-slate-600">No facility found.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-left text-slate-500">
                    <tr>
                      <th className="py-1 pr-3">Facility id</th>
                      <th className="py-1 pr-3">Name</th>
                      <th className="py-1 pr-3">Ownership</th>
                      <th className="py-1 pr-3">Address</th>
                      <th className="py-1 pr-3">Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {results.facilities.map((f) => (
                      <tr key={f.facilityId} className="border-t border-slate-100">
                        <td className="py-1.5 pr-3 font-mono">{f.facilityId}</td>
                        <td className="py-1.5 pr-3 font-semibold">{f.name}</td>
                        <td className="py-1.5 pr-3">{f.ownership ?? '—'}</td>
                        <td className="py-1.5 pr-3">{f.address ?? '—'}</td>
                        <td className="py-1.5 pr-3">{f.status ?? '—'}</td>
                        <td className="py-1.5">
                          <button
                            type="button"
                            className="text-blue-700 font-semibold hover:underline"
                            onClick={() => {
                              setFacilityId(f.facilityId);
                              setFacilityName(f.name);
                            }}
                          >
                            Use
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex items-center gap-2 text-xs">
              <button type="button" disabled={page <= 1 || !!busy} onClick={() => search(page - 1)} className="px-2 py-1 border rounded disabled:opacity-40">
                Previous
              </button>
              <span>Page {page}</span>
              <button type="button" disabled={results.facilities.length < 10 || !!busy} onClick={() => search(page + 1)} className="px-2 py-1 border rounded disabled:opacity-40">
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
