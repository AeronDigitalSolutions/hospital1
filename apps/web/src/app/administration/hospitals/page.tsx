'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { SYSTEM_ROLES } from '@chikitsaalye/auth/permissions';
import { PageContainer, Button, Badge, Modal } from '@chikitsaalye/ui';
import { Building2, Plus, AlertCircle, KeyRound, Users, Trash2, Search } from 'lucide-react';

/**
 * Admin > Hospitals. Adding a hospital is a row here, not a new server: its name and logo, the
 * prefix of its patient numbers, its own ABDM facility ids and its own payment/SMS accounts.
 * Secrets are write-only: the server stores them encrypted and only says whether one is set.
 */

interface HospitalDto {
  id: string;
  code: string;
  name: string;
  shortName: string | null;
  legalName: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  logoUrl: string | null;
  isActive: boolean;
  uhidPrefix: string | null;
  abdmHipId: string | null;
  abdmHipName: string | null;
  abdmHiuId: string | null;
  abdmHfrId: string | null;
  abdmLockerId: string | null;
  paymentProvider: string | null;
  razorpayKeyId: string | null;
  smsProvider: string | null;
  smsSenderId: string | null;
  secrets: { razorpayKeySecret: boolean; razorpayWebhookSecret: boolean; smsAuthKey: boolean };
}

interface Member {
  userId: string;
  username: string;
  fullName: string;
  designation: string | null;
  department: string | null;
  status: string;
  roles: string[];
  isDefault: boolean;
}

type Field = { key: keyof HospitalDto; label: string; placeholder?: string; hint?: string; wide?: boolean };

const SECTIONS: { title: string; hint?: string; fields: Field[] }[] = [
  {
    title: 'Identity',
    fields: [
      { key: 'name', label: 'Name', wide: true },
      { key: 'shortName', label: 'Short name', placeholder: 'UPUMS' },
      { key: 'legalName', label: 'Legal name' },
      { key: 'address', label: 'Address', wide: true },
      { key: 'city', label: 'City' },
      { key: 'district', label: 'District' },
      { key: 'state', label: 'State' },
      { key: 'pincode', label: 'PIN code' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
      { key: 'website', label: 'Website' },
      { key: 'logoUrl', label: 'Logo URL', placeholder: 'https://…/logo.png', wide: true },
    ],
  },
  {
    title: 'Patient numbers',
    hint: 'New UHIDs look like PREFIX-2026-000123. Numbers already issued keep their prefix.',
    fields: [{ key: 'uhidPrefix', label: 'UHID prefix', placeholder: 'UPUMS' }],
  },
  {
    title: 'ABDM',
    hint: 'Each hospital is its own Health Information Provider. One bridge URL serves every hospital; the gateway names the facility in each call.',
    fields: [
      { key: 'abdmHipId', label: 'HIP id (facility id)' },
      { key: 'abdmHipName', label: 'HIP name' },
      { key: 'abdmHiuId', label: 'HIU id', hint: 'Blank: same as HIP id' },
      { key: 'abdmHfrId', label: 'HFR id' },
      { key: 'abdmLockerId', label: 'Health locker id' },
    ],
  },
];

const input = 'w-full border border-slate-200 rounded-lg text-sm px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500';

export default function HospitalsAdministrationPage() {
  const { apiFetch, hasRole, hospital: current } = useAuth();
  const isSuper = hasRole(SYSTEM_ROLES.SUPER_ADMIN);

  const [list, setList] = useState<HospitalDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<HospitalDto>>({});
  const [secrets, setSecrets] = useState<{ razorpayKeySecret?: string; razorpayWebhookSecret?: string; smsAuthKey?: string }>({});
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ code: '', name: '', uhidPrefix: '', city: '' });
  const [memberQuery, setMemberQuery] = useState('');
  const [memberHits, setMemberHits] = useState<{ id: string; username: string; fullName: string }[]>([]);

  const selected = useMemo(() => list.find((h) => h.id === selectedId) ?? null, [list, selectedId]);

  const call = useCallback(
    async (url: string, init?: RequestInit) => {
      const res = await apiFetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error?.message || `Request failed (${res.status})`);
      return json.data;
    },
    [apiFetch]
  );

  const load = useCallback(async () => {
    try {
      const data: HospitalDto[] = await call('/api/v1/admin/hospitals');
      setList(data);
      setSelectedId((id) => id ?? current?.id ?? data[0]?.id ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [call, current?.id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    setDraft(selected);
    setSecrets({});
    setNotice(null);
    call(`/api/v1/admin/hospitals/${encodeURIComponent(selected.id)}/members`).then(setMembers).catch(() => setMembers([]));
  }, [selected, call]);

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(draft)) {
        if (k === 'secrets' || k === 'id' || k === 'code' || k === 'createdAt' || k === 'updatedAt') continue;
        if ((selected as unknown as Record<string, unknown>)[k] !== v) body[k] = v;
      }
      for (const [k, v] of Object.entries(secrets)) if (v !== undefined) body[k] = v;
      if (!Object.keys(body).length) {
        setNotice('Nothing changed.');
        return;
      }
      const updated: HospitalDto = await call(`/api/v1/admin/hospitals/${encodeURIComponent(selected.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      setList((l) => l.map((h) => (h.id === updated.id ? updated : h)));
      setNotice('Saved. Changes apply to new requests within a minute.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    setError(null);
    try {
      const body = Object.fromEntries(Object.entries(createForm).filter(([, v]) => v.trim() !== ''));
      const created: HospitalDto = await call('/api/v1/admin/hospitals', { method: 'POST', body: JSON.stringify(body) });
      setList((l) => [...l, created].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedId(created.id);
      setShowCreate(false);
      setCreateForm({ code: '', name: '', uhidPrefix: '', city: '' });
      setNotice(`${created.name} added. Switch to it from the top bar to set up its departments, wards and doctors.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const searchUsers = async (q: string) => {
    setMemberQuery(q);
    if (q.trim().length < 2) return setMemberHits([]);
    try {
      const data = await call(`/api/v1/users?${new URLSearchParams({ search: q.trim(), pageSize: '8' })}`);
      setMemberHits((data as { id: string; username: string; fullName: string; roles: string[] }[]).filter((u) => !(u.roles.length === 1 && u.roles[0] === 'PATIENT')));
    } catch {
      setMemberHits([]);
    }
  };

  const addMember = async (userId: string) => {
    if (!selected) return;
    try {
      setMembers(await call(`/api/v1/admin/hospitals/${encodeURIComponent(selected.id)}/members`, { method: 'POST', body: JSON.stringify({ userId }) }));
      setMemberQuery('');
      setMemberHits([]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const removeMember = async (m: Member) => {
    if (!selected || !window.confirm(`Remove ${m.fullName}'s access to ${selected.name}? Their sessions there end immediately.`)) return;
    try {
      await call(`/api/v1/admin/hospitals/${encodeURIComponent(selected.id)}/members/${encodeURIComponent(m.userId)}`, { method: 'DELETE' });
      setMembers((list) => list.filter((x) => x.userId !== m.userId));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const set = (k: keyof HospitalDto, v: unknown) => setDraft((d) => ({ ...d, [k]: v }));

  const secretField = (key: 'razorpayKeySecret' | 'razorpayWebhookSecret' | 'smsAuthKey', label: string) => {
    const isSet = selected?.secrets[key];
    return (
      <label className="block text-xs">
        <span className="font-semibold text-slate-700 flex items-center gap-1">
          <KeyRound className="w-3 h-3" /> {label}{' '}
          <Badge variant={isSet ? 'emerald' : 'slate'}>{isSet ? 'set' : 'not set'}</Badge>
        </span>
        <input
          type="password"
          autoComplete="new-password"
          className={`${input} mt-1`}
          placeholder={isSet ? 'Leave blank to keep the stored value' : 'Paste the key'}
          value={secrets[key] ?? ''}
          onChange={(e) => setSecrets((s) => ({ ...s, [key]: e.target.value || undefined }))}
        />
        {isSet && (
          <button type="button" className="mt-1 text-[11px] text-rose-600 hover:underline" onClick={() => setSecrets((s) => ({ ...s, [key]: '' }))}>
            {secrets[key] === '' ? 'Will be cleared on save' : 'Clear stored value'}
          </button>
        )}
      </label>
    );
  };

  return (
    <ProtectedRoute requiredRoles={[SYSTEM_ROLES.SUPER_ADMIN, SYSTEM_ROLES.HOSPITAL_ADMIN]}>
      <PageContainer
        title="Hospitals"
        subtitle="Each hospital's own settings. Adding a hospital is a row here, not a new server."
        breadcrumbs={[{ label: 'Administration' }, { label: 'Hospitals', current: true }]}
        actions={
          isSuper ? (
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="w-4 h-4 mr-1" /> Add hospital
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          {error && (
            <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5" /> {error}
            </div>
          )}
          {notice && (
            <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">
              {notice}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
            <nav aria-label="Hospitals" className="bg-white border border-slate-200 rounded-xl p-2 h-fit space-y-1">
              {list.map((h) => (
                <button
                  key={h.id}
                  onClick={() => setSelectedId(h.id)}
                  aria-current={h.id === selectedId ? 'true' : undefined}
                  className={`w-full text-left px-3 py-2 rounded-lg flex items-center gap-2 text-sm ${h.id === selectedId ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50'}`}
                >
                  {h.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={h.logoUrl} alt="" className="w-6 h-6 rounded object-contain" />
                  ) : (
                    <Building2 className="w-5 h-5 text-slate-400" />
                  )}
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold truncate">{h.shortName || h.name}</span>
                    <span className="block text-[11px] font-mono text-slate-500">{h.code}</span>
                  </span>
                  {!h.isActive && <Badge variant="slate">inactive</Badge>}
                  {h.id === current?.id && <Badge variant="emerald">here</Badge>}
                </button>
              ))}
              {list.length === 0 && <p className="text-sm text-slate-500 p-3">Loading…</p>}
            </nav>

            {selected && (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
              >
                {SECTIONS.map((sec) => (
                  <fieldset key={sec.title} className="bg-white border border-slate-200 rounded-xl p-4">
                    <legend className="px-1 text-sm font-bold text-slate-900">{sec.title}</legend>
                    {sec.hint && <p className="text-xs text-slate-500 mb-3">{sec.hint}</p>}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {sec.fields.map((f) => (
                        <label key={f.key} className={`block text-xs ${f.wide ? 'sm:col-span-2' : ''}`}>
                          <span className="font-semibold text-slate-700">{f.label}</span>
                          <input
                            className={`${input} mt-1`}
                            placeholder={f.placeholder}
                            value={(draft[f.key] as string | null | undefined) ?? ''}
                            onChange={(e) => set(f.key, e.target.value)}
                          />
                          {f.hint && <span className="text-[11px] text-slate-500">{f.hint}</span>}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}

                <fieldset className="bg-white border border-slate-200 rounded-xl p-4">
                  <legend className="px-1 text-sm font-bold text-slate-900">Online payment</legend>
                  <p className="text-xs text-slate-500 mb-3">
                    This hospital's own Razorpay account. Webhook URL: <code>/api/v1/payments/razorpay/webhook</code> (the same for every hospital).
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs">
                      <span className="font-semibold text-slate-700">Provider</span>
                      <select className={`${input} mt-1`} value={draft.paymentProvider ?? ''} onChange={(e) => set('paymentProvider', e.target.value || null)}>
                        <option value="">Server default</option>
                        <option value="none">None (pay at counter)</option>
                        <option value="razorpay">Razorpay</option>
                      </select>
                    </label>
                    <label className="block text-xs">
                      <span className="font-semibold text-slate-700">Razorpay key id</span>
                      <input className={`${input} mt-1`} value={draft.razorpayKeyId ?? ''} onChange={(e) => set('razorpayKeyId', e.target.value)} />
                    </label>
                    {secretField('razorpayKeySecret', 'Razorpay key secret')}
                    {secretField('razorpayWebhookSecret', 'Razorpay webhook secret')}
                  </div>
                </fieldset>

                <fieldset className="bg-white border border-slate-200 rounded-xl p-4">
                  <legend className="px-1 text-sm font-bold text-slate-900">SMS</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs">
                      <span className="font-semibold text-slate-700">Provider</span>
                      <select className={`${input} mt-1`} value={draft.smsProvider ?? ''} onChange={(e) => set('smsProvider', e.target.value || null)}>
                        <option value="">Server default</option>
                        <option value="msg91">MSG91</option>
                      </select>
                    </label>
                    <label className="block text-xs">
                      <span className="font-semibold text-slate-700">Sender id</span>
                      <input className={`${input} mt-1`} value={draft.smsSenderId ?? ''} onChange={(e) => set('smsSenderId', e.target.value)} />
                    </label>
                    {secretField('smsAuthKey', 'MSG91 auth key')}
                  </div>
                </fieldset>

                <div className="flex items-center gap-3">
                  <Button type="submit" disabled={saving}>
                    {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                  {isSuper && (
                    <label className="text-xs flex items-center gap-1.5">
                      <input type="checkbox" checked={draft.isActive ?? true} onChange={(e) => set('isActive', e.target.checked)} />
                      Active (staff can sign in to it, patients can register)
                    </label>
                  )}
                </div>

                <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3" aria-labelledby="members-h">
                  <h2 id="members-h" className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Users className="w-4 h-4" /> Staff who work here
                  </h2>
                  <p className="text-xs text-slate-500">A doctor who works at two hospitals is added to both and picks one when signing in.</p>
                  <div className="relative max-w-sm">
                    <Search className="w-4 h-4 absolute left-2.5 top-2 text-slate-400" />
                    <input
                      aria-label="Find staff to add"
                      className={`${input} pl-8`}
                      placeholder="Add staff: search name or username"
                      value={memberQuery}
                      onChange={(e) => searchUsers(e.target.value)}
                    />
                    {memberHits.length > 0 && (
                      <ul className="absolute z-10 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg text-sm">
                        {memberHits.map((u) => (
                          <li key={u.id}>
                            <button type="button" onClick={() => addMember(u.id)} className="w-full text-left px-3 py-1.5 hover:bg-slate-50">
                              {u.fullName} <span className="text-slate-500 font-mono text-xs">{u.username}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-slate-500 uppercase">
                      <tr>
                        <th className="py-1">Name</th>
                        <th className="py-1">Role</th>
                        <th className="py-1">Department</th>
                        <th className="py-1 sr-only">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {members.map((m) => (
                        <tr key={m.userId} className="border-t border-slate-100">
                          <td className="py-1.5">
                            {m.fullName} <span className="text-xs font-mono text-slate-500">{m.username}</span>
                            {m.isDefault && <Badge variant="slate">usual</Badge>}
                          </td>
                          <td className="py-1.5 text-xs">{m.roles.join(', ')}</td>
                          <td className="py-1.5 text-xs">{m.department ?? '—'}</td>
                          <td className="py-1.5 text-right">
                            <button type="button" onClick={() => removeMember(m)} aria-label={`Remove ${m.fullName}`} className="p-1 text-slate-400 hover:text-rose-600">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {members.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-3 text-xs text-slate-500">
                            No staff added yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </section>
              </form>
            )}
          </div>
        </div>

        <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="Add a hospital">
          <form
            className="space-y-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <label className="block text-xs">
              <span className="font-semibold text-slate-700">Code (permanent, also its id)</span>
              <input required className={`${input} mt-1 font-mono uppercase`} placeholder="KGMU-LKO" value={createForm.code} onChange={(e) => setCreateForm({ ...createForm, code: e.target.value })} />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-slate-700">Name</span>
              <input required className={`${input} mt-1`} value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-slate-700">UHID prefix</span>
              <input className={`${input} mt-1 font-mono uppercase`} placeholder="Defaults to the code" value={createForm.uhidPrefix} onChange={(e) => setCreateForm({ ...createForm, uhidPrefix: e.target.value })} />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-slate-700">City</span>
              <input className={`${input} mt-1`} value={createForm.city} onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })} />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit">Add hospital</Button>
            </div>
          </form>
        </Modal>
      </PageContainer>
    </ProtectedRoute>
  );
}
