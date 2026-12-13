import React from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { formatIsoDate, useAbhaCached } from '../../../lib/abha';
import { SyncNote } from '../../../components/offline';
import { Banner, Body, Card, Loading, Row, Screen, Subtitle, colors } from '../../../components/ui';

interface Detail {
  id: string;
  hipId: string | null;
  receivedAt: string;
  availableUntil: string | null;
  summary: { title: string; date: string | null; facility: string | null; sections: { title: string; items: string[] }[]; attachments: number };
  bundle: any;
}

/** One fetched health record (FHIR document), shown as its sections; attachments are listed. */
export default function RecordDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useAbhaCached<Detail>(id ? `/records/${id}` : null);
  const expired = Boolean(q.data?.availableUntil && new Date(q.data.availableUntil).getTime() <= Date.now());
  const r = expired ? null : q.data;
  const error = expired ? 'This record is no longer available: the consent to keep it has ended.' : q.error;

  if (error) return <Screen><Banner>{error}</Banner></Screen>;
  if (!r) return <Screen><Loading /></Screen>;

  const attachments: { title: string; contentType: string }[] = (Array.isArray(r.bundle?.entry) ? r.bundle.entry : [])
    .map((e: any) => e.resource)
    .flatMap((res: any) =>
      res?.resourceType === 'DocumentReference'
        ? (res.content ?? []).map((c: any) => ({ title: c.attachment?.title ?? res.description ?? 'Document', contentType: c.attachment?.contentType ?? '' }))
        : res?.resourceType === 'Binary'
          ? [{ title: 'Attachment', contentType: res.contentType ?? '' }]
          : []
    );

  return (
    <Screen>
      <SyncNote offline={q.offline} savedAt={q.savedAt} />
      <Text style={{ fontSize: 20, fontWeight: '700', color: colors.text }}>{r.summary.title}</Text>
      <Card>
        <Row label="Hospital" value={r.summary.facility ?? r.hipId} />
        <Row label="Date" value={formatIsoDate(r.summary.date)} />
        <Row label="Received" value={formatIsoDate(r.receivedAt)} />
        <Row label="Available until" value={formatIsoDate(r.availableUntil)} />
      </Card>
      {r.summary.sections.map((s, i) => (
        <View key={`${s.title}-${i}`}>
          <Subtitle>{s.title}</Subtitle>
          <Card>
            {s.items.length ? s.items.map((it, j) => <Body key={j}>• {it}</Body>) : <Body muted>Nothing recorded</Body>}
          </Card>
        </View>
      ))}
      {attachments.length > 0 && (
        <>
          <Subtitle>Attachments</Subtitle>
          <Card>
            {attachments.map((a, i) => (
              <Row key={i} label={a.title} value={a.contentType.replace('application/', '').toUpperCase() || 'File'} />
            ))}
            <Body muted style={{ fontSize: 13, marginTop: 6 }}>Attachments are kept with the record; ask the hospital for a printed copy if you need one.</Body>
          </Card>
        </>
      )}
    </Screen>
  );
}
