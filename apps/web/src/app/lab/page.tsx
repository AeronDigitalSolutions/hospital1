'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, FLAG_LABEL, FLAG_STYLE, type CatalogueTest, type LabItemRow, type LabOrderRow } from '../../lib/api';
import { AlertCircle, FlaskConical, RefreshCw, Search, CheckCircle2 } from 'lucide-react';

const ITEM_STYLE: Record<string, string> = {
  PENDING: 'bg-slate-100 text-slate-600',
  COLLECTED: 'bg-blue-50 text-blue-700',
  RESULTED: 'bg-amber-50 text-amber-800',
  VERIFIED: 'bg-emerald-50 text-emerald-700',
  CANCELLED: 'bg-slate-100 text-slate-400 line-through',
};

export default function LabWorklistPage() {
  const { apiFetch, hasPermission } = useAuth();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [orders, setOrders] = useState<LabOrderRow[] | null>(null);
  const [catalogue, setCatalogue] = useState<CatalogueTest[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (status) q.set('status', status);
      if (search.trim()) q.set('search', search.trim());
      setOrders(await apiJson<LabOrderRow[]>(apiFetch, `/lab/worklist?${q}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, status, search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    apiJson<CatalogueTest[]>(apiFetch, '/lab/catalogue').then(setCatalogue).catch(() => {});
  }, [apiFetch]);

  const update = (o: LabOrderRow, msg: string) => {
    setOrders((prev) => prev?.map((x) => (x.id === o.id ? o : x)) ?? null);
    setNotice(msg);
    setError(null);
  };

  const call = async (path: string, method: string, json: unknown, msg: string) => {
    setError(null);
    setNotice(null);
    try {
      update(await apiJson<LabOrderRow>(apiFetch, path, { method, json }), msg);
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    }
  };

  return (
    <ProtectedRoute requiredPermissions={['LAB.READ']}>
      <PageContainer
        title="Laboratory Worklist"
        subtitle="Collect samples, enter results and verify. Patients and doctors see results only after verification."
        breadcrumbs={[{ label: 'Laboratory', current: true }]}
        actions={
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input aria-label="Search lab orders" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Scan barcode, or search order no., UHID, name" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
            </div>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="border border-slate-200 rounded-lg text-sm px-2 py-2">
              <option value="">Open (ordered + in progress)</option>
              <option value="ORDERED">Awaiting sample</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </div>
          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
          {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}
          {orders?.length === 0 && <div className="p-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">No orders.</div>}

          {orders?.map((o) => (
            <div key={o.id} className="bg-white border border-slate-200 rounded-xl">
              <button type="button" onClick={() => setOpen(open === o.id ? null : o.id)} className="w-full flex flex-wrap justify-between items-center gap-2 p-4 text-left">
                <div>
                  <div className="font-semibold text-slate-900">
                    {o.patient.name} <span className="font-mono text-xs text-slate-500">{o.patient.uhid}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {o.orderNumber} · {new Date(o.createdAt).toLocaleString()} · {o.items.length} test(s)
                  </div>
                </div>
                <div className="flex gap-2 items-center">
                  {o.urgency !== 'ROUTINE' && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">{o.urgency}</span>}
                  {o.hasCritical && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white">CRITICAL</span>}
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">{o.status.replace('_', ' ')}</span>
                </div>
              </button>
              {open === o.id && (
                <div className="border-t border-slate-100 p-4 space-y-3">
                  {o.notes && <p className="text-sm text-slate-600">Doctor's note: {o.notes}</p>}
                  {hasPermission('LAB.WRITE') && o.items.some((i) => i.status === 'PENDING') && (
                    <Button size="sm" variant="primary" onClick={() => call(`/lab/orders/${o.id}/collect`, 'POST', {}, `Samples collected for ${o.orderNumber}. Label the tubes with the barcodes shown.`)}>
                      <FlaskConical className="w-4 h-4 mr-1.5" /> Collect samples
                    </Button>
                  )}
                  {o.items.map((item) => (
                    <ItemPanel
                      key={item.id}
                      item={item}
                      template={catalogue.find((c) => c.id === item.investigationId)}
                      canWrite={hasPermission('LAB.WRITE')}
                      canVerify={hasPermission('LAB.VERIFY')}
                      onSave={(results, comment) => call(`/lab/items/${item.id}/results`, 'PUT', { results, comment }, `Results saved for ${item.testName}. A second person must verify them.`)}
                      onVerify={() => call(`/lab/items/${item.id}/verify`, 'POST', {}, `${item.testName} verified and released.`)}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}

function ItemPanel({
  item,
  template,
  canWrite,
  canVerify,
  onSave,
  onVerify,
}: {
  item: LabItemRow;
  template?: CatalogueTest;
  canWrite: boolean;
  canVerify: boolean;
  onSave: (results: Array<{ parameter: string; value: string; unit: string | null }>, comment: string | null) => Promise<boolean>;
  onVerify: () => void;
}) {
  const params = template?.parameters.length ? template.parameters : [{ name: 'Result', unit: null, referenceRange: null }];
  const initial = () => Object.fromEntries(params.map((p) => [p.name, item.results.find((r) => r.parameter === p.name)?.value ?? '']));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [comment, setComment] = useState(item.comment ?? '');
  const editable = canWrite && (item.status === 'COLLECTED' || item.status === 'RESULTED');

  return (
    <div className="border border-slate-100 rounded-lg p-3">
      <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
        <div className="font-semibold text-sm">
          {item.testName} <span className="text-xs text-slate-500">{item.specimenType?.toLowerCase()}</span>
        </div>
        <div className="flex gap-2 items-center">
          {item.sampleBarcode && <span className="font-mono text-xs bg-slate-900 text-white px-2 py-0.5 rounded">{item.sampleBarcode}</span>}
          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${ITEM_STYLE[item.status]}`}>{item.status}</span>
        </div>
      </div>

      {(item.status === 'VERIFIED' || (item.status === 'RESULTED' && !editable)) && (
        <table className="w-full text-sm mb-2">
          <tbody>
            {item.results.map((r) => (
              <tr key={r.parameter} className="border-t border-slate-50">
                <td className="py-1 pr-2">{r.parameter}</td>
                <td className={`py-1 pr-2 ${FLAG_STYLE[r.flag]}`}>{r.value} {r.unit} {FLAG_LABEL[r.flag] && <span className="text-xs">({FLAG_LABEL[r.flag]})</span>}</td>
                <td className="py-1 text-xs text-slate-500">{r.referenceRange}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {editable && (
        <div className="space-y-2">
          <div className="grid md:grid-cols-2 gap-2">
            {params.map((p) => {
              const flagged = item.results.find((r) => r.parameter === p.name);
              return (
                <label key={p.name} className="text-sm">
                  <span className="block text-xs font-semibold text-slate-600">
                    {p.name} {p.unit && <span className="font-normal">({p.unit})</span>} {p.referenceRange && <span className="font-normal text-slate-400">ref {p.referenceRange}</span>}
                  </span>
                  <input
                    aria-label={p.name}
                    value={values[p.name] ?? ''}
                    onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}
                    className={`w-full border rounded-lg px-3 py-1.5 ${flagged && flagged.flag !== 'NORMAL' ? 'border-amber-400' : 'border-slate-200'}`}
                  />
                </label>
              );
            })}
          </div>
          <input aria-label="Comment" placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm" />
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                onSave(
                  params.filter((p) => (values[p.name] ?? '').trim()).map((p) => ({ parameter: p.name, value: values[p.name].trim(), unit: p.unit })),
                  comment.trim() || null
                )
              }
            >
              Save results
            </Button>
            {item.status === 'RESULTED' && canVerify && (
              <Button size="sm" variant="outline" onClick={onVerify}>
                <CheckCircle2 className="w-4 h-4 mr-1.5" /> Verify & release
              </Button>
            )}
          </div>
        </div>
      )}
      {!editable && item.status === 'RESULTED' && canVerify && (
        <Button size="sm" variant="outline" onClick={onVerify}>
          <CheckCircle2 className="w-4 h-4 mr-1.5" /> Verify & release
        </Button>
      )}
      {item.comment && item.status === 'VERIFIED' && <p className="text-xs text-slate-600">Comment: {item.comment}</p>}
    </div>
  );
}
