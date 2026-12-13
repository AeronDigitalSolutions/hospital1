'use client';

import React, { useState } from 'react';
import { Button } from '@chikitsaalye/ui';
import { useAuth } from '../context/AuthContext';
import { apiJson, inr, type InvoiceView } from '../lib/api';
import { IndianRupee } from 'lucide-react';

/** Counter payment for one bill: cash, card or UPI (card/UPI need the transaction reference). */
export function CollectPayment({ invoice, onPaid, onError }: { invoice: InvoiceView; onPaid: (inv: InvoiceView) => void; onError: (m: string | null) => void }) {
  const { apiFetch } = useAuth();
  const [amount, setAmount] = useState(String(invoice.balanceDue));
  const [method, setMethod] = useState<'CASH' | 'CARD' | 'UPI'>('CASH');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => `col-${crypto.randomUUID()}`);
  if (invoice.balanceDue <= 0 || invoice.status === 'CANCELLED') return null;

  const submit = async () => {
    onError(null);
    setBusy(true);
    try {
      const inv = await apiJson<InvoiceView>(apiFetch, `/billing/invoices/${invoice.id}/payments`, {
        method: 'POST',
        json: { amount: Number(amount), method, reference: method === 'CASH' ? null : reference },
        headers: { 'X-Idempotency-Key': key },
      });
      setKey(`col-${crypto.randomUUID()}`);
      setAmount(String(inv.balanceDue));
      setReference('');
      onPaid(inv);
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-end gap-2 p-3 bg-slate-50 rounded-lg">
      <div className="text-sm font-semibold mr-2">Due {inr(invoice.balanceDue)}</div>
      <label className="text-xs">Amount
        <input aria-label="Amount to collect" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="block w-28 border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
      </label>
      <label className="text-xs">Mode
        <select aria-label="Payment mode" value={method} onChange={(e) => setMethod(e.target.value as any)} className="block border border-slate-200 rounded-lg px-2 py-1.5 text-sm">
          <option value="CASH">Cash</option>
          <option value="UPI">UPI</option>
          <option value="CARD">Card</option>
        </select>
      </label>
      {method !== 'CASH' && (
        <label className="text-xs">RRN / UTR
          <input aria-label="Transaction reference" value={reference} onChange={(e) => setReference(e.target.value)} className="block w-40 border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
        </label>
      )}
      <Button variant="primary" size="sm" disabled={busy} onClick={submit}>
        <IndianRupee className="w-4 h-4 mr-1" /> {busy ? 'Saving…' : 'Collect'}
      </Button>
    </div>
  );
}
