import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { abhaApi, errorText, formatIsoDate } from '../../lib/abha';
import { Banner, Body, Card, Chip, Loading, Screen, StatusPill, colors } from '../../components/ui';
import { InfoNote, statusLabel, statusTone } from '../../components/abha';

export interface SubRequest {
  id: string;
  subscriptionId: string | null;
  status: string;
  createdAt: string | null;
  purpose: string;
  purposeCode: string;
  hiu: { id: string; name: string; type: string };
  hips: { id: string; name: string }[];
  categories: string[];
  dateFrom: string | null;
  dateTo: string | null;
  requestType: string;
}

const FILTERS = ['REQUESTED', 'GRANTED', 'DENIED', 'EXPIRED', 'REVOKED'];

/** P3 subscription requests: apps (HIUs, lockers) that want to hear about new visits and records. */
export default function Subscriptions() {
  const router = useRouter();
  const [list, setList] = useState<SubRequest[] | null>(null);
  const [filter, setFilter] = useState('REQUESTED');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    abhaApi<SubRequest[]>('/subscriptions/requests').then(setList).catch((e) => setError(errorText(e)));
  }, []);
  useFocusEffect(load);

  const shown = list?.filter((s) => s.status === filter) ?? null;
  return (
    <Screen refreshing={false} onRefresh={load}>
      <InfoNote>A subscription lets a hospital or health locker know when you have a new visit (LINK) or new records (DATA). It does not share records by itself: that still needs a consent, which you can approve automatically.</InfoNote>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
        {FILTERS.map((f) => (
          <Chip key={f} label={`${statusLabel(f)} (${list?.filter((s) => s.status === f).length ?? 0})`} selected={filter === f} onPress={() => setFilter(f)} />
        ))}
      </View>
      {error && <Banner>{error}</Banner>}
      {!shown && !error && <Loading />}
      {shown?.length === 0 && <Body muted>Nothing here.</Body>}
      {shown?.map((s) => (
        <Card
          key={s.id}
          onPress={() =>
            router.push({
              pathname: '/abha/subscription/[id]',
              params: s.status === 'GRANTED' && s.subscriptionId ? { id: s.subscriptionId, kind: 'subscription', hiuId: s.hiu.id } : { id: s.id, kind: 'request' },
            })
          }
          accessibilityLabel={`Subscription from ${s.hiu.name}`}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 }}>{s.hiu.name}</Text>
            <StatusPill label={statusLabel(s.status)} tone={statusTone(s.status)} />
          </View>
          <Body muted>{s.purpose}{s.hiu.type === 'HEALTH_LOCKER' ? ' · Health locker' : ''}</Body>
          <Body muted style={{ fontSize: 13 }}>
            {s.categories.map((c) => (c === 'LINK' ? 'New visits' : 'New records')).join(' and ')} · {formatIsoDate(s.dateFrom)} – {formatIsoDate(s.dateTo)}
          </Body>
        </Card>
      ))}
    </Screen>
  );
}
