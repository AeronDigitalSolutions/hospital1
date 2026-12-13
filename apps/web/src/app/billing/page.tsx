'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { CollectPayment } from '../../components/CollectPayment';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, inr, todayLocal, type InvoiceView, type AdmissionView } from '../../lib/api';
import { AlertCircle, Receipt, Search, Undo2, BarChart3, Printer, XCircle, BedDouble } from 'lucide-react';

interface Charge {
  source: string;
  sourceRefId: string;
  description: string;
  date: string;
  unitPrice: number;
  schemePrice: number | null;
  quantity: number;
  priced: boolean;
}
interface PatientHit {
  id: string;
  uhid: string;
  fullName: string;
  ageYears: number;
  gender: string;
  primaryPhone: string | null;
}
interface DailyReport {
  date: string;
  invoicesRaised: number;
  totalCollected: number;
  totalRefunded: number;
  net: number;
  byMethod: Record<string, { payments: number; refunds: number; count: number }>;
  byCollector: Array<{ userId: string; name: string; payments: number; refunds: number }>;
}

const STATUS_STYLE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-800',
  PARTIALLY_PAID: 'bg-blue-50 text-blue-700',
  PAID: 'bg-emerald-50 text-emerald-700',
  CANCELLED: 'bg-slate-100 text-slate-500',
};

const TABS = [
  { id: 'counter', label: 'Billing counter', icon: Receipt },
  { id: 'refunds', label: 'Refunds due', icon: Undo2 },
  { id: 'inpatients', label: 'Inpatients', icon: BedDouble },
  { id: 'report', label: 'Daily collection', icon: BarChart3 },
] as const;

export default function BillingPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('counter');
  return (
    <ProtectedRoute requiredPermissions={['BILLING.READ']}>
      <PageContainer
        title="Billing & Counters"
        subtitle="Bill consultations, tests and imaging at tariff rates, collect payments, and settle refunds."
        breadcrumbs={[{ label: 'Billing', current: true }]}
      >
        <div role="tablist" className="flex flex-wrap gap-2 mb-4 print:hidden">
          {TABS.map((t) => (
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
        {tab === 'counter' && <Counter />}
        {tab === 'refunds' && <RefundsDue />}
        {tab === 'inpatients' && <Inpatients />}
        {tab === 'report' && <Report />}
      </PageContainer>
    </ProtectedRoute>
  );
}

/** Admitted patients: deposits, running estimate, and final bills once the doctor initiates discharge. */
function Inpatients() {
  const { apiFetch } = useAuth();
  const [rows, setRows] = useState<AdmissionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiJson<AdmissionView[]>(apiFetch, '/ipd/admissions')
      .then((r) => setRows(r.filter((a) => a.status === 'ADMITTED' || a.status === 'DISCHARGE_INITIATED')))
      .catch((e) => setError(e.message));
  }, [apiFetch]);
  const ready = (rows ?? []).filter((a) => a.status === 'DISCHARGE_INITIATED');
  const others = (rows ?? []).filter((a) => a.status === 'ADMITTED');
  const row = (a: AdmissionView) => (
    <li key={a.id}>
      <a href={`/ipd/${a.id}?tab=bill`} className="flex flex-wrap justify-between gap-2 p-3 bg-white border border-slate-200 rounded-xl hover:border-blue-300">
        <span>
          <b>{a.patient.name}</b> <span className="font-mono text-xs text-slate-500">{a.patient.uhid}</span>
          <span className="block text-xs text-slate-500">{a.admissionNumber} · {a.ward.name}, {a.bed.name} · day {a.lengthOfStayDays}{a.schemeCode ? ` · ${a.schemeCode}` : ''}</span>
        </span>
        <span className="text-right text-xs">
          <span className="block">Deposits {inr(a.depositTotal)}</span>
          <span className={`font-semibold ${a.finalInvoiceId ? 'text-emerald-700' : a.status === 'DISCHARGE_INITIATED' ? 'text-amber-700' : 'text-slate-500'}`}>
            {a.finalInvoiceId ? 'Final bill ready' : a.status === 'DISCHARGE_INITIATED' ? 'Prepare final bill' : 'Admitted'}
          </span>
        </span>
      </a>
    </li>
  );
  return (
    <div className="space-y-4">
      <Alert error={error} notice={null} />
      <section aria-label="Ready for final bill" className="space-y-2">
        <h2 className="font-semibold text-slate-900">Discharge in progress ({ready.length})</h2>
        {ready.length === 0 && <p className="text-sm text-slate-500">No discharges waiting for billing.</p>}
        <ul className="space-y-2">{ready.map(row)}</ul>
      </section>
      <section aria-label="Admitted patients" className="space-y-2">
        <h2 className="font-semibold text-slate-900">Admitted ({others.length}) — collect deposits</h2>
        <ul className="space-y-2">{others.map(row)}</ul>
      </section>
    </div>
  );
}

function Alert({ error, notice }: { error: string | null; notice: string | null }) {
  return (
    <>
      {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
      {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}
    </>
  );
}

function Counter() {
  const { apiFetch, hasPermission } = useAuth();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [charges, setCharges] = useState<Charge[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [schemes, setSchemes] = useState<Array<{ code: string; name: string }>>([]);
  const [scheme, setScheme] = useState('');
  const [discount, setDiscount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [bills, setBills] = useState<InvoiceView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (query.trim().length < 3) return setHits([]);
    const t = setTimeout(() => {
      apiJson<PatientHit[]>(apiFetch, `/patients?search=${encodeURIComponent(query.trim())}&pageSize=8`).then(setHits).catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [query, apiFetch]);
  useEffect(() => {
    apiJson<Array<{ code: string; name: string }>>(apiFetch, '/master-data/schemes').then(setSchemes).catch(() => {});
  }, [apiFetch]);

  const loadPatient = useCallback(async () => {
    if (!patient) return;
    try {
      const [c, b] = await Promise.all([
        apiJson<Charge[]>(apiFetch, `/billing/patients/${patient.id}/unbilled`),
        apiJson<InvoiceView[]>(apiFetch, `/billing/invoices?patientId=${patient.id}`),
      ]);
      setCharges(c);
      setSelected(new Set(c.filter((x) => x.priced).map((x) => `${x.source}:${x.sourceRefId}`)));
      setBills(b);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, patient]);
  useEffect(() => {
    loadPatient();
  }, [loadPatient]);

  const chosen = (charges ?? []).filter((c) => selected.has(`${c.source}:${c.sourceRefId}`));
  const total = chosen.reduce((s, c) => s + (scheme && c.schemePrice !== null ? c.schemePrice : c.unitPrice) * c.quantity, 0);

  const createBill = async () => {
    if (!patient) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const inv = await apiJson<InvoiceView>(apiFetch, '/billing/invoices', {
        method: 'POST',
        json: {
          patientId: patient.id,
          charges: chosen.map((c) => ({ source: c.source, sourceRefId: c.sourceRefId })),
          schemeCode: scheme || null,
          discount: Number(discount) > 0 ? { amount: Number(discount), reason: discountReason } : null,
        },
      });
      setNotice(`Bill ${inv.invoiceNumber} created: ${inr(inv.payableAmount)} payable${inv.schemeCode ? ` (${inv.schemeCode}, cashless)` : ''}.`);
      setDiscount('');
      setDiscountReason('');
      setScheme('');
      loadPatient();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const replaceBill = (inv: InvoiceView) => setBills((bs) => bs.map((b) => (b.id === inv.id ? inv : b)));

  const cancel = async (inv: InvoiceView) => {
    const reason = window.prompt(`Cancel bill ${inv.invoiceNumber}? Reason:`);
    if (!reason) return;
    setError(null);
    try {
      replaceBill(await apiJson<InvoiceView>(apiFetch, `/billing/invoices/${inv.id}/cancel`, { method: 'POST', json: { reason } }));
      setNotice(`Bill ${inv.invoiceNumber} cancelled; its charges can be billed again.`);
      loadPatient();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 print:hidden">
        {patient ? (
          <div className="flex justify-between items-center">
            <div>
              <div className="font-semibold">{patient.fullName} <span className="font-mono text-xs text-slate-500">{patient.uhid}</span></div>
              <div className="text-xs text-slate-500">{patient.ageYears}y {patient.gender.charAt(0)} · {patient.primaryPhone || 'no phone'}</div>
            </div>
            <Button variant="outline" size="sm" onClick={() => { setPatient(null); setCharges(null); setBills([]); setQuery(''); }}>Change patient</Button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input aria-label="Find patient" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find patient by UHID, name or phone" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
            </div>
            {hits.length > 0 && (
              <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {hits.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => { setPatient(p); setHits([]); setNotice(null); setError(null); }} className="w-full text-left px-3 py-2 hover:bg-blue-50 text-sm">
                      <span className="font-semibold">{p.fullName}</span> <span className="text-xs text-slate-500">{p.uhid} · {p.ageYears}y {p.gender.charAt(0)} · {p.primaryPhone || 'no phone'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <Alert error={error} notice={notice} />

      {patient && charges && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 print:hidden">
          <h3 className="font-semibold text-slate-900">Unbilled charges</h3>
          {charges.length === 0 && <p className="text-sm text-slate-500">Nothing to bill.</p>}
          {charges.map((c) => {
            const k = `${c.source}:${c.sourceRefId}`;
            return (
              <label key={k} className={`flex items-center gap-3 text-sm ${c.priced ? '' : 'opacity-60'}`}>
                <input type="checkbox" disabled={!c.priced} checked={selected.has(k)} onChange={(e) => setSelected((s) => { const n = new Set(s); e.target.checked ? n.add(k) : n.delete(k); return n; })} />
                <span className="flex-1">
                  <span className="text-xs font-semibold text-slate-500 mr-1">{c.source}</span> {c.description} <span className="text-xs text-slate-400">{c.date}</span>
                </span>
                <span className="font-mono">{c.priced ? inr(c.unitPrice) : 'No tariff'}</span>
              </label>
            );
          })}
          {charges.some((c) => !c.priced) && <p className="text-xs text-amber-700">Items without a tariff cannot be billed. Ask the administrator to add a rate in Master Data → Tariffs.</p>}
          {charges.length > 0 && (
            <div className="grid sm:grid-cols-3 gap-2 border-t border-slate-100 pt-3">
              <label className="text-xs">Government scheme (cashless)
                <select aria-label="Scheme" value={scheme} onChange={(e) => setScheme(e.target.value)} className="block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm">
                  <option value="">None — self pay</option>
                  {schemes.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </select>
              </label>
              {!scheme && (
                <>
                  <label className="text-xs">Discount (₹)
                    <input aria-label="Discount" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} className="block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
                  </label>
                  <label className="text-xs">Discount reason
                    <input aria-label="Discount reason" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} className="block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
                  </label>
                </>
              )}
            </div>
          )}
          {chosen.length > 0 && hasPermission('BILLING.CREATE') && (
            <div className="flex items-center justify-between">
              <div className="text-sm">
                Total <b>{inr(total)}</b>
                {scheme ? ' · covered by scheme' : Number(discount) > 0 ? ` · payable ${inr(Math.max(0, total - Number(discount)))}` : ''}
              </div>
              <Button variant="primary" size="sm" disabled={busy} onClick={createBill}><Receipt className="w-4 h-4 mr-1.5" /> {busy ? 'Creating…' : 'Create bill'}</Button>
            </div>
          )}
        </div>
      )}

      {patient && bills.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold text-slate-900 print:hidden">Bills</h3>
          {bills.map((b) => (
            <BillCard key={b.id} bill={b} onChange={replaceBill} onCancel={() => cancel(b)} onError={setError} onNotice={setNotice} />
          ))}
        </div>
      )}
    </div>
  );
}

function BillCard({ bill, onChange, onCancel, onError, onNotice }: { bill: InvoiceView; onChange: (b: InvoiceView) => void; onCancel: () => void; onError: (m: string | null) => void; onNotice: (m: string | null) => void }) {
  const { hasPermission } = useAuth();
  const net = bill.paidAmount - bill.refundedAmount;
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 print:break-inside-avoid">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <div className="font-semibold">{bill.invoiceNumber} <span className={`ml-1 text-xs px-2 py-0.5 rounded-full ${STATUS_STYLE[bill.status]}`}>{bill.status.replace('_', ' ')}</span></div>
          <div className="text-xs text-slate-500">{new Date(bill.createdAt).toLocaleString()} · {bill.patient.name} ({bill.patient.uhid})</div>
        </div>
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5 mr-1" /> Print</Button>
          {bill.status !== 'CANCELLED' && net <= 0 && !bill.items.some((i) => i.source === 'PHARMACY') && hasPermission('BILLING.UPDATE') && (
            <Button variant="outline" size="sm" onClick={onCancel}><XCircle className="w-3.5 h-3.5 mr-1" /> Cancel</Button>
          )}
        </div>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {bill.items.map((i) => (
            <tr key={i.id} className="border-t border-slate-100">
              <td className="py-1">{i.description}</td>
              <td className="text-right text-xs text-slate-500">{i.quantity} × {inr(i.unitPrice)}</td>
              <td className="text-right font-mono w-28">{inr(i.total)}</td>
            </tr>
          ))}
          <tr className="border-t border-slate-200"><td colSpan={2} className="text-right pt-1">Total</td><td className="text-right font-mono pt-1">{inr(bill.totalAmount)}</td></tr>
          {bill.discountAmount > 0 && <tr><td colSpan={2} className="text-right">Discount{bill.discountReason ? ` (${bill.discountReason})` : ''}</td><td className="text-right font-mono">−{inr(bill.discountAmount)}</td></tr>}
          {bill.schemeCoveredAmount > 0 && <tr><td colSpan={2} className="text-right">Covered by {bill.schemeCode}</td><td className="text-right font-mono">−{inr(bill.schemeCoveredAmount)}</td></tr>}
          <tr className="font-semibold"><td colSpan={2} className="text-right">Payable</td><td className="text-right font-mono">{inr(bill.payableAmount)}</td></tr>
          {bill.payments.map((p) => (
            <tr key={p.receiptNumber} className="text-xs text-slate-600">
              <td colSpan={2} className="text-right">{p.type === 'REFUND' ? 'Refund' : 'Paid'} {p.receiptNumber} · {p.method.replace('REFUND_', '')}{p.reference ? ` · ${p.reference}` : ''} · {new Date(p.paidAt).toLocaleString()}</td>
              <td className="text-right font-mono">{p.type === 'REFUND' ? '−' : ''}{inr(p.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {bill.cancelReason && <p className="text-xs text-slate-500">Cancelled: {bill.cancelReason}</p>}
      {bill.refundDue > 0 && <p className="text-sm text-amber-700 font-semibold">Refund due to patient: {inr(bill.refundDue)}</p>}
      <div className="print:hidden space-y-2">
        {hasPermission('BILLING.COLLECT') && (
          <CollectPayment invoice={bill} onError={onError} onPaid={(inv) => { onChange(inv); onNotice(`Payment received. Receipt ${inv.payments[inv.payments.length - 1]?.receiptNumber}.`); }} />
        )}
        {hasPermission('BILLING.APPROVE') && net > 0 && <RefundForm bill={bill} onDone={(inv) => { onChange(inv); onNotice(`Refund recorded on ${inv.invoiceNumber}.`); }} onError={onError} />}
      </div>
    </div>
  );
}

function RefundForm({ bill, onDone, onError }: { bill: InvoiceView; onDone: (b: InvoiceView) => void; onError: (m: string | null) => void }) {
  const { apiFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(bill.refundDue || ''));
  const [method, setMethod] = useState('CASH');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  if (!open) return <Button variant="outline" size="sm" onClick={() => setOpen(true)}><Undo2 className="w-3.5 h-3.5 mr-1" /> Refund…</Button>;
  const submit = async () => {
    onError(null);
    try {
      onDone(await apiJson<InvoiceView>(apiFetch, `/billing/invoices/${bill.id}/refunds`, { method: 'POST', json: { amount: Number(amount), method, reason, reference: reference || null } }));
      setOpen(false);
    } catch (e: any) {
      onError(e.message);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-2 p-3 bg-amber-50 rounded-lg">
      <label className="text-xs">Refund amount<input aria-label="Refund amount" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="block w-28 border border-slate-200 rounded-lg px-2 py-1.5 text-sm" /></label>
      <label className="text-xs">Mode
        <select aria-label="Refund mode" value={method} onChange={(e) => setMethod(e.target.value)} className="block border border-slate-200 rounded-lg px-2 py-1.5 text-sm">
          <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="ONLINE">Online (gateway)</option>
        </select>
      </label>
      <label className="text-xs flex-1 min-w-[160px]">Reason<input aria-label="Refund reason" value={reason} onChange={(e) => setReason(e.target.value)} className="block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm" /></label>
      <label className="text-xs">Reference<input aria-label="Refund reference" value={reference} onChange={(e) => setReference(e.target.value)} className="block w-36 border border-slate-200 rounded-lg px-2 py-1.5 text-sm" /></label>
      <Button variant="primary" size="sm" onClick={submit}>Record refund</Button>
      <p className="text-xs text-slate-600 w-full">Online payments must also be refunded in the Razorpay dashboard; enter its refund id as the reference.</p>
    </div>
  );
}

function RefundsDue() {
  const { apiFetch } = useAuth();
  const [rows, setRows] = useState<InvoiceView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    apiJson<InvoiceView[]>(apiFetch, '/billing/invoices?refundDue=true').then(setRows).catch((e) => setError(e.message));
  }, [apiFetch]);
  return (
    <div className="space-y-3">
      <Alert error={error} notice={notice} />
      {rows?.length === 0 && <div className="p-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">No refunds pending.</div>}
      {rows?.map((b) => (
        <BillCard key={b.id} bill={b} onChange={(inv) => setRows((rs) => rs?.map((r) => (r.id === inv.id ? inv : r)).filter((r) => r.refundDue > 0) ?? null)} onCancel={() => {}} onError={setError} onNotice={setNotice} />
      ))}
    </div>
  );
}

function Report() {
  const { apiFetch } = useAuth();
  const [date, setDate] = useState(todayLocal());
  const [r, setR] = useState<DailyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiJson<DailyReport>(apiFetch, `/billing/reports/daily?date=${date}`).then(setR).catch((e) => setError(e.message));
  }, [apiFetch, date]);
  return (
    <div className="space-y-3">
      <div className="flex gap-2 items-center print:hidden">
        <input aria-label="Report date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
        <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5 mr-1" /> Print</Button>
      </div>
      <Alert error={error} notice={null} />
      {r && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Bills raised', String(r.invoicesRaised)],
              ['Collected', inr(r.totalCollected)],
              ['Refunded', inr(r.totalRefunded)],
              ['Net', inr(r.net)],
            ].map(([k, v]) => (
              <div key={k} className="p-3 bg-slate-50 rounded-lg">
                <div className="text-xs text-slate-500">{k}</div>
                <div className="text-lg font-bold" data-testid={`report-${k}`}>{v}</div>
              </div>
            ))}
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th>Mode</th><th className="text-right">Payments</th><th className="text-right">Refunds</th><th className="text-right">Entries</th></tr></thead>
            <tbody>
              {Object.entries(r.byMethod).map(([m, v]) => (
                <tr key={m} className="border-t border-slate-100"><td className="py-1">{m}</td><td className="text-right font-mono">{inr(v.payments)}</td><td className="text-right font-mono">{inr(v.refunds)}</td><td className="text-right">{v.count}</td></tr>
              ))}
            </tbody>
          </table>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th>Cashier</th><th className="text-right">Collected</th><th className="text-right">Refunded</th></tr></thead>
            <tbody>
              {r.byCollector.map((c) => (
                <tr key={c.userId} className="border-t border-slate-100"><td className="py-1">{c.name}</td><td className="text-right font-mono">{inr(c.payments)}</td><td className="text-right font-mono">{inr(c.refunds)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
