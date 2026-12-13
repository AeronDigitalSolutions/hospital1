'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, inr, type InvoiceView } from '../../lib/api';
import { CollectPayment } from '../../components/CollectPayment';
import { AlertCircle, Pill, RefreshCw, Search, PackagePlus, Undo2, Boxes } from 'lucide-react';

interface QueueItem {
  prescriptionItemId: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  durationDays: number;
  instructions: string | null;
  dispenseStatus: string;
  matchedMedicineId: string | null;
  matchedName: string | null;
  available: number;
  suggestedQuantity: number | null;
}
interface QueueRow {
  prescriptionId: string;
  prescriptionNumber: string;
  createdAt: string;
  patient: { id: string; uhid: string; name: string; allergies: string[] };
  items: QueueItem[];
  /** Set when the patient is admitted: issue to the ward, charged to the stay's final bill. */
  inpatient?: { admissionNumber: string; ward: string; bed: string } | null;
  /** Open emergency case: issued to the department, billed with the case. */
  emergency?: { caseNumber: string; bed: string | null } | null;
}
interface StockRow {
  medicineId: string;
  code: string;
  name: string;
  dosageForm: string;
  isNarcotic: boolean;
  reorderLevel: number;
  quantityAvailable: number;
  quantityExpired: number;
  quantityExpiringSoon: number;
  lowStock: boolean;
  batches: Array<{ id: string; batchNumber: string; expiryDate: string; quantityOnHand: number; mrp: number; expired: boolean; expiringSoon: boolean }>;
}
interface DispenseView {
  id: string;
  dispenseNumber: string;
  status: string;
  totalAmount: number;
  invoiceId: string | null;
  items: Array<{ id: string; medicineName: string; batchNumber: string; expiryDate: string | null; quantity: number; returnedQuantity: number; unitPrice: number; totalPrice: number }>;
  invoice?: InvoiceView | null;
}

const TABS = [
  { id: 'queue', label: 'Dispense', icon: Pill },
  { id: 'stock', label: 'Stock', icon: Boxes },
  { id: 'receive', label: 'Receive stock', icon: PackagePlus },
  { id: 'returns', label: 'Returns', icon: Undo2 },
] as const;

export default function PharmacyPage() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('queue');
  const tabs = TABS.filter((t) => t.id !== 'receive' || hasPermission('PHARMACY.INVENTORY'));
  return (
    <ProtectedRoute requiredPermissions={['PHARMACY.READ']}>
      <PageContainer
        title="Pharmacy"
        subtitle="Dispense against prescriptions (earliest expiry first), manage batches and expiry, and take returns."
        breadcrumbs={[{ label: 'Pharmacy', current: true }]}
      >
        <div role="tablist" className="flex flex-wrap gap-2 mb-4">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold border ${tab === t.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
            >
              <t.icon className="w-4 h-4" /> {t.label}
            </button>
          ))}
        </div>
        {tab === 'queue' && <DispenseQueue />}
        {tab === 'stock' && <StockView />}
        {tab === 'receive' && <ReceiveStock />}
        {tab === 'returns' && <Returns />}
      </PageContainer>
    </ProtectedRoute>
  );
}

function Alert({ error, notice }: { error: string | null; notice: string | null }) {
  return (
    <>
      {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2 mb-3"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
      {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm mb-3">{notice}</div>}
    </>
  );
}

function DispenseQueue() {
  const { apiFetch, hasPermission } = useAuth();
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [bill, setBill] = useState<InvoiceView | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiJson<QueueRow[]>(apiFetch, `/pharmacy/queue?search=${encodeURIComponent(search.trim())}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, search]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    apiJson<StockRow[]>(apiFetch, '/pharmacy/stock').then(setStock).catch(() => {});
  }, [apiFetch, rows]);

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
          <input aria-label="Search prescriptions" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search UHID or patient name" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
        </div>
        <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh</Button>
      </div>
      <Alert error={error} notice={notice} />
      {bill && hasPermission('BILLING.COLLECT') && bill.balanceDue > 0 && (
        <CollectPayment
          invoice={bill}
          onError={setError}
          onPaid={(inv) => {
            setBill(inv);
            setNotice(`Payment received for ${inv.invoiceNumber}. Receipt ${inv.payments[inv.payments.length - 1]?.receiptNumber}.`);
          }}
        />
      )}
      {rows?.length === 0 && <div className="p-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">No prescriptions waiting.</div>}
      {rows?.map((r) => (
        <div key={r.prescriptionId} className="bg-white border border-slate-200 rounded-xl">
          <button type="button" onClick={() => setOpen(open === r.prescriptionId ? null : r.prescriptionId)} className="w-full flex flex-wrap justify-between gap-2 p-4 text-left">
            <div>
              <div className="font-semibold text-slate-900">{r.patient.name} <span className="font-mono text-xs text-slate-500">{r.patient.uhid}</span></div>
              <div className="text-xs text-slate-500">{r.prescriptionNumber} · {new Date(r.createdAt).toLocaleString()} · {r.items.length} medicine(s)</div>
            </div>
            <div className="flex flex-wrap gap-2 self-center">
              {r.emergency && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">Emergency · {r.emergency.caseNumber}{r.emergency.bed ? `, ${r.emergency.bed}` : ''}</span>}
              {r.inpatient && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">Inpatient · {r.inpatient.ward}, {r.inpatient.bed}</span>}
              {r.patient.allergies.length > 0 && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">Allergy: {r.patient.allergies.join(', ')}</span>}
            </div>
          </button>
          {open === r.prescriptionId && (
            <DispenseForm
              row={r}
              stock={stock}
              canDispense={hasPermission('PHARMACY.DISPENSE')}
              onDone={(d) => {
                setNotice(
                  d.invoice
                    ? `${d.dispenseNumber} dispensed. Bill ${d.invoice.invoiceNumber}: ${inr(d.invoice.payableAmount)} to collect.`
                    : r.emergency
                      ? `${d.dispenseNumber} issued to Emergency. Charged to case ${r.emergency.caseNumber}.`
                      : `${d.dispenseNumber} issued to ${r.inpatient?.ward ?? 'the ward'}. Charged to admission ${r.inpatient?.admissionNumber ?? ''}.`
                );
                setBill(d.invoice ?? null);
                setOpen(null);
                load();
              }}
              onError={setError}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function DispenseForm({ row, stock, canDispense, onDone, onError }: { row: QueueRow; stock: StockRow[]; canDispense: boolean; onDone: (d: DispenseView) => void; onError: (m: string | null) => void }) {
  const { apiFetch } = useAuth();
  const pending = row.items.filter((i) => i.dispenseStatus !== 'DISPENSED');
  const [lines, setLines] = useState(() =>
    Object.fromEntries(pending.map((i) => [i.prescriptionItemId, { medicineId: i.matchedMedicineId ?? '', quantity: String(i.suggestedQuantity ?? '') }]))
  );
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => `dsp-${crypto.randomUUID()}`);
  const set = (id: string, patch: Partial<{ medicineId: string; quantity: string }>) => setLines((l) => ({ ...l, [id]: { ...l[id], ...patch } }));

  const submit = async () => {
    onError(null);
    const payload = pending
      .map((i) => ({ prescriptionItemId: i.prescriptionItemId, medicineId: lines[i.prescriptionItemId].medicineId, quantity: Number(lines[i.prescriptionItemId].quantity || 0) }))
      .filter((l) => l.quantity > 0);
    if (payload.some((l) => !l.medicineId)) return onError('Choose the stock item for each medicine you are dispensing');
    if (payload.length === 0) return onError('Enter a quantity for at least one medicine');
    setBusy(true);
    try {
      onDone(await apiJson<DispenseView>(apiFetch, `/pharmacy/prescriptions/${row.prescriptionId}/dispense`, { method: 'POST', json: { lines: payload }, headers: { 'X-Idempotency-Key': key } }));
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-slate-100 p-4 space-y-3">
      {row.inpatient && <p className="text-xs text-indigo-700">Admitted ({row.inpatient.admissionNumber}). Quantities suggest one day's supply; the cost goes on the final bill.</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1">Prescribed</th>
            <th>Stock item</th>
            <th className="w-24">Qty</th>
          </tr>
        </thead>
        <tbody>
          {pending.map((i) => {
            const sel = stock.find((s) => s.medicineId === lines[i.prescriptionItemId].medicineId);
            return (
              <tr key={i.prescriptionItemId} className="border-t border-slate-100 align-top">
                <td className="py-2 pr-2">
                  <div className="font-semibold">{i.medicineName}</div>
                  <div className="text-xs text-slate-500">{i.dosage} · {i.frequency} · {i.durationDays} days{i.instructions ? ` · ${i.instructions}` : ''}</div>
                </td>
                <td className="py-2 pr-2">
                  <select aria-label={`Stock item for ${i.medicineName}`} value={lines[i.prescriptionItemId].medicineId} onChange={(e) => set(i.prescriptionItemId, { medicineId: e.target.value })} className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm">
                    <option value="">— not dispensing —</option>
                    {stock.map((s) => (
                      <option key={s.medicineId} value={s.medicineId}>{s.name} ({s.quantityAvailable} in stock)</option>
                    ))}
                  </select>
                  {sel && sel.quantityAvailable === 0 && <div className="text-xs text-rose-600 mt-1">Out of stock</div>}
                  {sel?.isNarcotic && <div className="text-xs text-amber-700 mt-1">Controlled drug: entry is recorded in the audit register</div>}
                </td>
                <td className="py-2">
                  <input aria-label={`Quantity of ${i.medicineName}`} type="number" min={0} value={lines[i.prescriptionItemId].quantity} onChange={(e) => set(i.prescriptionItemId, { quantity: e.target.value })} className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {canDispense && (
        <Button variant="primary" size="sm" disabled={busy} onClick={submit}>
          <Pill className="w-4 h-4 mr-1.5" /> {busy ? 'Dispensing…' : row.emergency ? 'Issue to emergency' : row.inpatient ? 'Issue to ward' : 'Dispense and bill'}
        </Button>
      )}
    </div>
  );
}

function StockView() {
  const { apiFetch, hasPermission } = useAuth();
  const [search, setSearch] = useState('');
  const [alerts, setAlerts] = useState(false);
  const [rows, setRows] = useState<StockRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setRows(await apiJson<StockRow[]>(apiFetch, `/pharmacy/stock?search=${encodeURIComponent(search.trim())}&alerts=${alerts}`));
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, search, alerts]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const writeOff = async (batchId: string, qty: number, label: string) => {
    const reason = window.prompt(`Write off ${qty} from batch ${label}. Reason:`, 'Expired');
    if (!reason) return;
    setError(null);
    try {
      await apiJson(apiFetch, `/pharmacy/stock/batches/${batchId}/adjust`, { method: 'POST', json: { quantity: -qty, type: 'EXPIRY_WRITE_OFF', reason } });
      setNotice(`Batch ${label} written off.`);
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
          <input aria-label="Search medicines" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search medicine name or code" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
        </div>
        <label className="text-sm flex items-center gap-1.5"><input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} /> Only alerts (low, expiring, expired)</label>
      </div>
      <Alert error={error} notice={notice} />
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr><th className="p-2">Medicine</th><th className="p-2">Usable</th><th className="p-2">Batches (expiry · qty · MRP)</th></tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.medicineId} className="border-t border-slate-100 align-top">
                <td className="p-2">
                  <div className="font-semibold">{r.name}</div>
                  <div className="text-xs text-slate-500">{r.code} · {r.dosageForm}{r.isNarcotic ? ' · controlled' : ''}</div>
                </td>
                <td className="p-2">
                  <span className={r.lowStock ? 'text-rose-700 font-bold' : ''}>{r.quantityAvailable}</span>
                  {r.lowStock && <div className="text-xs text-rose-600">Reorder (level {r.reorderLevel})</div>}
                </td>
                <td className="p-2 space-y-1">
                  {r.batches.length === 0 && <span className="text-xs text-slate-400">No stock</span>}
                  {r.batches.map((b) => (
                    <div key={b.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono">{b.batchNumber}</span>
                      <span className={b.expired ? 'text-rose-700 font-bold' : b.expiringSoon ? 'text-amber-700 font-semibold' : 'text-slate-600'}>
                        {b.expiryDate}{b.expired ? ' EXPIRED' : b.expiringSoon ? ' (expiring soon)' : ''}
                      </span>
                      <span>· {b.quantityOnHand} · {inr(b.mrp)}</span>
                      {b.expired && hasPermission('PHARMACY.INVENTORY') && (
                        <button type="button" onClick={() => writeOff(b.id, b.quantityOnHand, b.batchNumber)} className="text-rose-700 underline">Write off</button>
                      )}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const emptyLine = () => ({ medicineId: '', batchNumber: '', expiryDate: '', quantity: '', mrp: '', purchasePrice: '' });

function ReceiveStock() {
  const { apiFetch } = useAuth();
  const [meds, setMeds] = useState<StockRow[]>([]);
  const [supplier, setSupplier] = useState('');
  const [supplierInvoice, setSupplierInvoice] = useState('');
  const [lines, setLines] = useState([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiJson<StockRow[]>(apiFetch, '/pharmacy/stock').then(setMeds).catch(() => {});
  }, [apiFetch]);
  const set = (i: number, patch: Partial<ReturnType<typeof emptyLine>>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const submit = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiJson<{ grnNumber: string }>(apiFetch, '/pharmacy/stock/receipts', {
        method: 'POST',
        json: {
          supplier,
          supplierInvoice: supplierInvoice || null,
          lines: lines.map((l) => ({ ...l, quantity: Number(l.quantity), mrp: Number(l.mrp), purchasePrice: Number(l.purchasePrice) })),
        },
      });
      setNotice(`Stock received: ${res.grnNumber}`);
      setLines([emptyLine()]);
      setSupplierInvoice('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'border border-slate-200 rounded-lg px-2 py-1.5 text-sm w-full';
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <Alert error={error} notice={notice} />
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-sm">Supplier<input aria-label="Supplier" className={input} value={supplier} onChange={(e) => setSupplier(e.target.value)} /></label>
        <label className="text-sm">Supplier invoice no.<input aria-label="Supplier invoice" className={input} value={supplierInvoice} onChange={(e) => setSupplierInvoice(e.target.value)} /></label>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-2 sm:grid-cols-6 gap-2 border-t border-slate-100 pt-3">
          <select aria-label={`Medicine ${i + 1}`} className={`${input} col-span-2`} value={l.medicineId} onChange={(e) => set(i, { medicineId: e.target.value })}>
            <option value="">Medicine…</option>
            {meds.map((m) => <option key={m.medicineId} value={m.medicineId}>{m.name}</option>)}
          </select>
          <input aria-label={`Batch ${i + 1}`} placeholder="Batch no." className={input} value={l.batchNumber} onChange={(e) => set(i, { batchNumber: e.target.value })} />
          <input aria-label={`Expiry ${i + 1}`} type="date" className={input} value={l.expiryDate} onChange={(e) => set(i, { expiryDate: e.target.value })} />
          <input aria-label={`Quantity ${i + 1}`} type="number" placeholder="Qty" className={input} value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
          <div className="flex gap-1">
            <input aria-label={`MRP ${i + 1}`} type="number" step="0.01" placeholder="MRP" className={input} value={l.mrp} onChange={(e) => set(i, { mrp: e.target.value })} />
            <input aria-label={`Purchase price ${i + 1}`} type="number" step="0.01" placeholder="Cost" className={input} value={l.purchasePrice} onChange={(e) => set(i, { purchasePrice: e.target.value })} />
          </div>
        </div>
      ))}
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, emptyLine()])}>Add line</Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={submit}><PackagePlus className="w-4 h-4 mr-1.5" /> {busy ? 'Saving…' : 'Receive stock'}</Button>
      </div>
      <p className="text-xs text-slate-500">Stock expiring within 30 days, or with a cost above MRP, is refused.</p>
    </div>
  );
}

function Returns() {
  const { apiFetch, hasPermission } = useAuth();
  const [number, setNumber] = useState('');
  const [d, setD] = useState<DispenseView | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const find = async () => {
    setError(null);
    setNotice(null);
    try {
      setD(await apiJson<DispenseView>(apiFetch, `/pharmacy/dispenses/${encodeURIComponent(number.trim().toUpperCase())}`));
      setQty({});
    } catch (e: any) {
      setD(null);
      setError(e.message);
    }
  };
  const submit = async () => {
    if (!d) return;
    setError(null);
    try {
      const res = await apiJson<DispenseView>(apiFetch, `/pharmacy/dispenses/${d.id}/return`, {
        method: 'POST',
        json: { reason, lines: Object.entries(qty).map(([dispenseItemId, q]) => ({ dispenseItemId, quantity: Number(q || 0) })).filter((l) => l.quantity > 0) },
      });
      setD(res);
      setQty({});
      const due = res.invoice?.refundDue ?? 0;
      setNotice(due > 0 ? `Return recorded. ${inr(due)} is due back to the patient; a billing supervisor issues the refund.` : 'Return recorded and the bill reduced.');
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex gap-2">
        <input aria-label="Dispense number" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Dispense number, e.g. DSP-2026-000123" className="flex-1 border border-slate-200 rounded-lg px-3 py-2 text-sm" />
        <Button variant="outline" size="sm" onClick={find}>Find</Button>
      </div>
      <Alert error={error} notice={notice} />
      {d && (
        <>
          <div className="text-sm font-semibold">{d.dispenseNumber} · {d.status.replace('_', ' ')} · {inr(d.totalAmount)}</div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500"><th>Medicine</th><th>Batch / expiry</th><th>Given</th><th>Returned</th><th>Return now</th></tr></thead>
            <tbody>
              {d.items.map((i) => (
                <tr key={i.id} className="border-t border-slate-100">
                  <td className="py-1.5">{i.medicineName}</td>
                  <td className="text-xs">{i.batchNumber} · {i.expiryDate}</td>
                  <td>{i.quantity}</td>
                  <td>{i.returnedQuantity}</td>
                  <td>
                    <input aria-label={`Return quantity ${i.medicineName} ${i.batchNumber}`} type="number" min={0} max={i.quantity - i.returnedQuantity} disabled={i.returnedQuantity >= i.quantity} value={qty[i.id] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.value }))} className="w-20 border border-slate-200 rounded-lg px-2 py-1 text-sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {hasPermission('PHARMACY.DISPENSE') && (
            <div className="flex gap-2">
              <input aria-label="Return reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (e.g. medicine stopped by doctor)" className="flex-1 border border-slate-200 rounded-lg px-3 py-2 text-sm" />
              <Button variant="primary" size="sm" onClick={submit}><Undo2 className="w-4 h-4 mr-1.5" /> Record return</Button>
            </div>
          )}
          <p className="text-xs text-slate-500">Unexpired returns go back into the same batch. Expired items are credited but not restocked.</p>
        </>
      )}
    </div>
  );
}
