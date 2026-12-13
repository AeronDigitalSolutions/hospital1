import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { abhaApi, errorText, formatIsoDate, HI_TYPE_LABELS } from '../../lib/abha';
import { Banner, Body, Card, Chip, Loading, Screen, StatusPill, colors } from '../../components/ui';
import { statusLabel, statusTone } from '../../components/abha';

export interface ConsentItem {
  id: string;
  status: string;
  createdAt: string | null;
  purpose: string;
  hiu: { id: string; name: string };
  hip: { id: string; name: string } | null;
  requester: string | null;
  hiTypes: string[];
  dateFrom: string | null;
  dateTo: string | null;
  dataEraseAt: string | null;
}

/** P2 consent manager: requests (Requested / Denied / Expired) and approved consents (Granted / Revoked / Expired). */
export default function Consents() {
  const router = useRouter();
  const [tab, setTab] = useState<'requests' | 'approved'>('requests');
  const [requests, setRequests] = useState<ConsentItem[] | null>(null);
  const [artefacts, setArtefacts] = useState<ConsentItem[] | null>(null);
  const [filter, setFilter] = useState<string>('REQUESTED');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    abhaApi<ConsentItem[]>('/consents/requests').then(setRequests).catch((e) => setError(errorText(e)));
    abhaApi<ConsentItem[]>('/consents/artefacts').then(setArtefacts).catch((e) => setError(errorText(e)));
  }, []);
  useFocusEffect(load);

  const filters = tab === 'requests' ? ['REQUESTED', 'DENIED', 'EXPIRED'] : ['GRANTED', 'REVOKED', 'EXPIRED'];
  const source = tab === 'requests' ? requests : artefacts;
  const list = source?.filter((c) => c.status === filter) ?? null;

  return (
    <Screen refreshing={false} onRefresh={load}>
      <View style={{ flexDirection: 'row', marginBottom: 4 }}>
        <Chip label="Requests" selected={tab === 'requests'} onPress={() => { setTab('requests'); setFilter('REQUESTED'); }} />
        <Chip label="Approved" selected={tab === 'approved'} onPress={() => { setTab('approved'); setFilter('GRANTED'); }} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
        {filters.map((f) => (
          <Chip key={f} label={`${statusLabel(f)} (${source?.filter((c) => c.status === f).length ?? 0})`} selected={filter === f} onPress={() => setFilter(f)} />
        ))}
      </View>
      {error && <Banner>{error}</Banner>}
      {!list && !error && <Loading />}
      {list?.length === 0 && <Body muted>Nothing here.</Body>}
      {list?.map((c) => (
        <Card
          key={c.id}
          onPress={() => router.push({ pathname: '/abha/consent/[id]', params: { id: c.id, kind: tab === 'requests' ? 'request' : 'artefact' } })}
          accessibilityLabel={`Consent from ${c.hiu.name}`}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 }}>{c.requester ? `${c.requester}, ${c.hiu.name}` : c.hiu.name}</Text>
            <StatusPill label={statusLabel(c.status)} tone={statusTone(c.status)} />
          </View>
          <Body muted>{c.purpose}</Body>
          <Body muted style={{ fontSize: 13 }}>{c.hiTypes.map((t) => HI_TYPE_LABELS[t] ?? t).join(', ')}</Body>
          <Body muted style={{ fontSize: 13 }}>
            {tab === 'requests' ? `Asked on ${formatIsoDate(c.createdAt)}` : `Records ${formatIsoDate(c.dateFrom)} – ${formatIsoDate(c.dateTo)}`} · Expires {formatIsoDate(c.dataEraseAt)}
          </Body>
        </Card>
      ))}
    </Screen>
  );
}
