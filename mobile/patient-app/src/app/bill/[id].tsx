import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { api, ApiError } from '../../lib/api';
import { apiOrSaved } from '../../lib/useCached';
import { SyncNote } from '../../components/offline';
import type { Bill } from '../../lib/types';
import { Banner, Body, Button, Card, Loading, Row, Screen, StatusPill, Subtitle, colors } from '../../components/ui';
import { BILL_STATUS, rupees } from '../../lib/format';

export default function BillDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [bill, setBill] = useState<Bill | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [saved, setSaved] = useState<{ offline: boolean; savedAt: number | null }>({ offline: false, savedAt: null });

  const load = useCallback(async () => {
    try {
      const r = await apiOrSaved<Bill>(`/me/bills/${id}`);
      setBill(r.data);
      setSaved({ offline: r.offline, savedAt: r.savedAt });
      return r.offline ? null : r.data;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the bill');
      return null;
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  /** Opens the gateway's secure page; the server learns the result from the gateway, then we re-check. */
  const pay = async () => {
    setError(null);
    setPaying(true);
    try {
      const start = await api<{ paymentUrl: string; returnUrl: string }>(`/me/bills/${id}/payment`, { method: 'POST', json: {} });
      await WebBrowser.openAuthSessionAsync(start.paymentUrl, start.returnUrl);
      for (let i = 0; i < 6; i++) {
        const b = await load();
        if (!b || b.balanceDue <= 0) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Payment could not be started');
    } finally {
      setPaying(false);
    }
  };

  if (!bill) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;
  const st = BILL_STATUS[bill.status];

  return (
    <Screen>
      <SyncNote offline={saved.offline} savedAt={saved.savedAt} />
      {error && <Banner>{error}</Banner>}
      <Card style={{ alignItems: 'center' }}>
        <Text style={{ color: colors.muted }}>{bill.invoiceNumber}</Text>
        <Text style={{ fontSize: 36, fontWeight: '800', color: colors.text, marginVertical: 4 }}>{rupees(bill.payableAmount)}</Text>
        <View style={{ alignSelf: 'center' }}>
          <StatusPill label={st.label} tone={st.tone} />
        </View>
      </Card>

      <Subtitle>Items</Subtitle>
      <Card>
        {bill.items.map((i) => (
          <View key={i.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 8 }}>
            <Text style={{ flex: 1, color: colors.text }}>
              {i.description}
              {i.quantity > 1 ? ` × ${i.quantity}` : ''}
            </Text>
            <Text style={{ color: colors.text, fontVariant: ['tabular-nums'] }}>{rupees(i.total)}</Text>
          </View>
        ))}
        <Row label="Total" value={rupees(bill.totalAmount)} />
        {bill.discountAmount > 0 && <Row label="Discount" value={`− ${rupees(bill.discountAmount)}`} />}
        {bill.schemeCoveredAmount > 0 && <Row label={`Covered by ${bill.schemeCode}`} value={`− ${rupees(bill.schemeCoveredAmount)}`} />}
        <Row label="Payable" value={rupees(bill.payableAmount)} />
        <Row label="Paid" value={rupees(bill.paidAmount - bill.refundedAmount)} />
        {bill.balanceDue > 0 && <Row label="Balance due" value={rupees(bill.balanceDue)} />}
      </Card>

      {bill.refundDue > 0 && <Banner kind="info">{`${rupees(bill.refundDue)} will be refunded to you. Please contact the billing counter.`}</Banner>}

      {bill.balanceDue > 0 && bill.onlinePaymentEnabled && <Button title={`Pay ${rupees(bill.balanceDue)} online`} onPress={pay} loading={paying} />}
      {bill.balanceDue > 0 && !bill.onlinePaymentEnabled && <Body muted>Please pay at the hospital counter.</Body>}

      {bill.payments.length > 0 && (
        <>
          <Subtitle>Receipts</Subtitle>
          <Card>
            {bill.payments.map((p) => (
              <Row
                key={p.receiptNumber}
                label={`${p.type === 'REFUND' ? 'Refund' : 'Paid'} · ${new Date(p.paidAt).toLocaleDateString()} · ${p.receiptNumber}`}
                value={`${p.type === 'REFUND' ? '− ' : ''}${rupees(p.amount)}`}
              />
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
