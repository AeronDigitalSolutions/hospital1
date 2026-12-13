import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { abhaApi, errorText, formatIsoDate, HI_TYPE_LABELS, useAbha } from '../../lib/abha';
import { Banner, Body, Card, Loading, Screen, StatusPill, Subtitle, colors } from '../../components/ui';
import { statusLabel, statusTone } from '../../components/abha';

interface Rec { id: string; hipId: string | null; receivedAt: string; date: string | null; availableUntil: string | null; summary: { title: string; facility: string | null; attachments: number } }
interface Data { requests: { id: string; status: string; source: string; hipId: string | null; hiTypes: string[]; createdAt: string; lastError: string | null }[]; records: Rec[] }

/** P3: records fetched into the app, newest first. */
export default function Records() {
  const router = useRouter();
  const { active } = useAbha();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    abhaApi<Data>(`/records${active ? `?abhaAddress=${encodeURIComponent(active.abhaAddress)}` : ''}`)
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [active]);
  useFocusEffect(load);

  const waiting = data?.requests.filter((r) => ['SENDING', 'REQUESTED'].includes(r.status)) ?? [];
  return (
    <Screen refreshing={false} onRefresh={load}>
      {error && <Banner>{error}</Banner>}
      {!data && !error && <Loading />}
      {waiting.length > 0 && (
        <Banner kind="info">
          {waiting.length} request{waiting.length === 1 ? ' is' : 's are'} waiting for your approval under Consents. Records arrive after approval.
        </Banner>
      )}
      {data?.records.length === 0 && (
        <Card>
          <Body muted>No records fetched yet. Open Linked facilities and tap “Pull records”.</Body>
        </Card>
      )}
      {data?.records.map((r) => (
        <Card key={r.id} onPress={() => router.push(`/abha/record/${r.id}`)} accessibilityLabel={`Open ${r.summary.title}`}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{r.summary.title}</Text>
          <Body muted>{[r.summary.facility ?? r.hipId, formatIsoDate(r.date ?? r.receivedAt)].filter(Boolean).join(' · ')}</Body>
          {r.summary.attachments > 0 && <Body muted style={{ fontSize: 13 }}>{r.summary.attachments} attachment{r.summary.attachments === 1 ? '' : 's'}</Body>}
          {r.availableUntil && <Body muted style={{ fontSize: 12 }}>Available until {formatIsoDate(r.availableUntil)}</Body>}
        </Card>
      ))}
      {data && data.requests.length > 0 && (
        <>
          <Subtitle>Requests</Subtitle>
          {data.requests.slice(0, 20).map((r) => (
            <Card key={r.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', color: colors.text, flex: 1 }}>{r.hipId ?? 'All linked hospitals'}</Text>
                <StatusPill label={statusLabel(r.status)} tone={statusTone(r.status)} />
              </View>
              <Body muted style={{ fontSize: 13 }}>
                {r.source === 'SUBSCRIPTION' ? 'Health locker' : 'You asked'} · {formatIsoDate(r.createdAt)} · {r.hiTypes.map((t) => HI_TYPE_LABELS[t] ?? t).join(', ')}
              </Body>
              {r.lastError ? <Body muted style={{ fontSize: 12, color: colors.danger }}>{r.lastError}</Body> : null}
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
