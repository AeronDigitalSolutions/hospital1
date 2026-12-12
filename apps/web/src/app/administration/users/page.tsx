'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { useAuth } from '../../../context/AuthContext';
import { SYSTEM_ROLES, SYSTEM_PERMISSIONS } from '@chikitsaalye/auth/permissions';
import { PageContainer, Button, Badge, Modal } from '@chikitsaalye/ui';
import { UserPlus, Search, AlertCircle, RefreshCw } from 'lucide-react';

type UserStatus = 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'DISABLED' | 'INACTIVE';

interface StaffUser {
  id: string;
  username: string;
  fullName: string;
  email: string;
  department?: string | null;
  designation?: string | null;
  roles: string[];
  status: UserStatus;
  lastLoginAt?: string | null;
}

const ALL_ROLES = Object.values(SYSTEM_ROLES) as string[];

const statusVariant: Record<string, 'emerald' | 'amber' | 'rose' | 'slate'> = {
  ACTIVE: 'emerald',
  INVITED: 'amber',
  SUSPENDED: 'amber',
  DISABLED: 'rose',
  INACTIVE: 'slate',
};

const emptyForm = {
  username: '',
  fullName: '',
  email: '',
  password: '',
  department: '',
  designation: '',
  role: SYSTEM_ROLES.DOCTOR as string,
};

export default function UsersAdministrationPage() {
  const { apiFetch, user: me, hasPermission, hasRole } = useAuth();
  const isSuperAdmin = hasRole(SYSTEM_ROLES.SUPER_ADMIN);

  const [users, setUsers] = useState<StaffUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (searchTerm.trim()) params.set('search', searchTerm.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (roleFilter) params.set('role', roleFilter);
      const res = await apiFetch(`/api/v1/users?${params}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Could not load users');
      setUsers(json.data);
      setTotal(json.meta?.pagination?.total ?? json.data.length);
    } catch (e: any) {
      setUsers([]);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, page, searchTerm, statusFilter, roleFilter]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const mutate = async (url: string, method: string, body: unknown, successMessage: string) => {
    setError(null);
    setNotice(null);
    const res = await apiFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      const details = json.error?.details?.map((d: any) => d.message).join(', ');
      throw new Error(details || json.error?.message || 'The change was not saved');
    }
    setNotice(successMessage);
    await load();
  };

  const changeStatus = async (u: StaffUser, status: UserStatus) => {
    if (status !== 'ACTIVE' && !window.confirm(`Set ${u.fullName} to ${status}? Their active sessions will end immediately.`)) return;
    try {
      await mutate(`/api/v1/users/${u.id}/status`, 'PATCH', { status, reason: 'Changed from user administration' }, `${u.fullName} is now ${status}.`);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const changeRole = async (u: StaffUser, role: string) => {
    try {
      await mutate(`/api/v1/users/${u.id}/roles`, 'POST', { roles: [role] }, `${u.fullName} now has role ${role}.`);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await mutate(
        '/api/v1/users',
        'POST',
        {
          username: form.username.trim(),
          fullName: form.fullName.trim(),
          email: form.email.trim(),
          password: form.password,
          department: form.department.trim() || undefined,
          designation: form.designation.trim() || undefined,
          roles: [form.role],
        },
        `Account ${form.username} created.`
      );
      setShowCreate(false);
      setForm(emptyForm);
    } catch (e: any) {
      setFormError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const assignableRoles = ALL_ROLES.filter((r) => isSuperAdmin || r !== SYSTEM_ROLES.SUPER_ADMIN);
  const canEdit = hasPermission(SYSTEM_PERMISSIONS.USER_UPDATE);
  const canChangeStatus = hasPermission(SYSTEM_PERMISSIONS.USER_STATUS_CHANGE);
  const canManageRoles = hasPermission(SYSTEM_PERMISSIONS.ROLE_MANAGE);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <ProtectedRoute requiredPermissions={[SYSTEM_PERMISSIONS.USER_READ]}>
      <PageContainer
        title="Staff Accounts"
        subtitle="Accounts, roles and access status. Every change here is saved to the server and audited."
        breadcrumbs={[{ label: 'Administration' }, { label: 'Users', current: true }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
            </Button>
            {hasPermission(SYSTEM_PERMISSIONS.USER_CREATE) && (
              <Button variant="primary" size="sm" onClick={() => setShowCreate(true)}>
                <UserPlus className="w-3.5 h-3.5 mr-1.5" /> New account
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                aria-label="Search users"
                value={searchTerm}
                onChange={(e) => {
                  setPage(1);
                  setSearchTerm(e.target.value);
                }}
                placeholder="Search name, username, email or department"
                className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm"
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              className="border border-slate-200 rounded-lg text-sm px-2 py-2"
            >
              <option value="">All statuses</option>
              {['ACTIVE', 'SUSPENDED', 'DISABLED', 'INACTIVE', 'INVITED'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => {
                setPage(1);
                setRoleFilter(e.target.value);
              }}
              className="border border-slate-200 rounded-lg text-sm px-2 py-2"
            >
              <option value="">All roles</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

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

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">User</th>
                  <th className="px-4 py-2">Department</th>
                  <th className="px-4 py-2">Role</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Last sign-in</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      Loading…
                    </td>
                  </tr>
                )}
                {!loading && users.length === 0 && !error && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      No accounts match these filters.
                    </td>
                  </tr>
                )}
                {!loading &&
                  users.map((u) => {
                    const isSelf = u.id === me?.id;
                    const protectedTarget = u.roles.includes(SYSTEM_ROLES.SUPER_ADMIN) && !isSuperAdmin;
                    return (
                      <tr key={u.id} className="border-t border-slate-100">
                        <td className="px-4 py-2">
                          <div className="font-semibold text-slate-900">{u.fullName}</div>
                          <div className="text-xs text-slate-500">
                            {u.username} · {u.email}
                          </div>
                        </td>
                        <td className="px-4 py-2 text-slate-700">{u.department || '—'}</td>
                        <td className="px-4 py-2">
                          {canManageRoles && canEdit && !isSelf && !protectedTarget ? (
                            <select
                              aria-label={`Role for ${u.fullName}`}
                              value={u.roles[0] || ''}
                              onChange={(e) => changeRole(u, e.target.value)}
                              className="border border-slate-200 rounded px-1 py-1 text-xs"
                            >
                              {assignableRoles.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-mono text-xs">{u.roles.join(', ')}</span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          {canChangeStatus && !isSelf && !protectedTarget ? (
                            <select
                              aria-label={`Status for ${u.fullName}`}
                              value={u.status}
                              onChange={(e) => changeStatus(u, e.target.value as UserStatus)}
                              className="border border-slate-200 rounded px-1 py-1 text-xs"
                            >
                              {['ACTIVE', 'SUSPENDED', 'DISABLED'].map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <Badge variant={statusVariant[u.status] || 'slate'}>{u.status}</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2 text-xs text-slate-500">
                          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{total} account(s)</span>
            <div className="flex gap-2 items-center">
              <Button variant="outline" size="xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span>
                Page {page} of {totalPages}
              </span>
              <Button variant="outline" size="xs" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        </div>

        <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="New staff account">
          <form onSubmit={createUser} className="space-y-3 text-sm">
            {formError && (
              <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-700 text-xs">
                {formError}
              </div>
            )}
            {(
              [
                ['username', 'Username', 'text', 'username'],
                ['fullName', 'Full name', 'text', 'name'],
                ['email', 'Official email', 'email', 'email'],
                ['password', 'Initial password (min. 8 characters)', 'password', 'new-password'],
                ['department', 'Department', 'text', 'off'],
                ['designation', 'Designation', 'text', 'off'],
              ] as const
            ).map(([key, label, type, autoComplete]) => (
              <label key={key} className="block">
                <span className="block text-xs font-semibold text-slate-700 mb-1">{label}</span>
                <input
                  type={type}
                  autoComplete={autoComplete}
                  required={['username', 'fullName', 'email', 'password'].includes(key)}
                  minLength={key === 'password' ? 8 : undefined}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2"
                />
              </label>
            ))}
            <label className="block">
              <span className="block text-xs font-semibold text-slate-700 mb-1">Role</span>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-3 py-2"
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? 'Saving…' : 'Create account'}
              </Button>
            </div>
          </form>
        </Modal>
      </PageContainer>
    </ProtectedRoute>
  );
}
