import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, ApiError } from '../lib/api';
import type { Bill } from '../lib/types';
import { Banner, Body, Card, Loading, Screen, StatusPill, colors } from '../components/ui';
import { BILL_STATUS, rupees } from '../lib/format';

export default function BillsScreen() {
  const router = useRouter();
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      api<Bill[]>('/me/bills')
        .then(setBills)
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your bills'));
    }, [])
  );

  const due = (bills ?? []).reduce((s, b) => s + b.balanceDue, 0);
  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      {!bills && !error && <Loading />}
      {due > 0 && <Banner kind="warning">{`You have ${rupees(due)} to pay.`}</Banner>}
      {bills?.length === 0 && <Card><Body muted>No bills yet.</Body></Card>}
      {bills?.map((b) => (
        <Card key={b.id} onPress={() => router.push(`/bill/${b.id}`)} accessibilityLabel={`Bill ${b.invoiceNumber}, ${BILL_STATUS[b.status].label}, ${rupees(b.payableAmount)}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontWeight: '700', color: colors.text, fontSize: 15 }}>{rupees(b.payableAmount)}</Text>
            <StatusPill label={BILL_STATUS[b.status].label} tone={BILL_STATUS[b.status].tone} />
          </View>
          <Body muted>{b.items.map((i) => i.description).slice(0, 2).join(', ')}{b.items.length > 2 ? ` +${b.items.length - 2} more` : ''}</Body>
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{b.invoiceNumber} · {new Date(b.createdAt).toLocaleDateString()}</Text>
        </Card>
      ))}
    </Screen>
  );
}
