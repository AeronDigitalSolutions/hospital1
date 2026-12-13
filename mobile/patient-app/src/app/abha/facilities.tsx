import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { abhaApi, errorText, HI_TYPE_LABELS, useAbhaCached } from '../../lib/abha';
import { SyncNote } from '../../components/offline';
import { Banner, Body, Button, Card, Loading, Screen, colors } from '../../components/ui';
import { InfoNote } from '../../components/abha';

interface Facility { hipId: string; hipName: string; patientReference: string | null; careContexts: { referenceNumber: string; display: string; hiType: string | null }[] }

/** P2 Linked facilities with "Pull records" (P3: consent request as HIU, then the data transfer). */
export default function Facilities() {
  const router = useRouter();
  const q = useAbhaCached<Facility[]>('/links');
  const list = q.data;
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? q.error;
  const [pulled, setPulled] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = q.refresh;

  const pull = async (f: Facility) => {
    setBusy(f.hipId);
    setError(null);
    try {
      await abhaApi('/records/pull', {
        method: 'POST',
        json: { hipId: f.hipId, careContexts: f.patientReference ? f.careContexts.map((c) => ({ patientReference: f.patientReference, careContextReference: c.referenceNumber })) : [] },
      });
      setPulled((p) => ({ ...p, [f.hipId]: 'Request sent. Approve it under Consents (it is approved automatically if you set up a health locker).' }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen refreshing={false} onRefresh={load}>
      <SyncNote offline={q.offline} savedAt={q.savedAt} />
      {error && <Banner>{error}</Banner>}
      <InfoNote>Fetching records may take some time: the hospital sends them after you approve the request. They then appear in My health records.</InfoNote>
      {!list && !error && <Loading />}
      {list?.length === 0 && (
        <Card>
          <Body muted>No hospital is linked to your ABHA yet.</Body>
          <Button title="Link my health records" onPress={() => router.push('/abha/link')} />
        </Card>
      )}
      {list?.map((f) => (
        <Card key={f.hipId}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{f.hipName}</Text>
          <Body muted>{f.careContexts.length} linked record{f.careContexts.length === 1 ? '' : 's'}</Body>
          <View style={{ marginTop: 6 }}>
            {f.careContexts.slice(0, 12).map((c) => (
              <Text key={c.referenceNumber} style={{ color: colors.text, fontSize: 14, paddingVertical: 2 }}>
                • {c.display}
                {c.hiType ? <Text style={{ color: colors.muted }}> ({HI_TYPE_LABELS[c.hiType] ?? c.hiType})</Text> : null}
              </Text>
            ))}
          </View>
          {pulled[f.hipId] ? <Banner kind="success">{pulled[f.hipId]}</Banner> : <Button title="Pull records" variant="secondary" onPress={() => pull(f)} loading={busy === f.hipId} />}
        </Card>
      ))}
      <Button title="Link more records" variant="secondary" onPress={() => router.push('/abha/link')} />
      <Button title="My health records" onPress={() => router.push('/abha/records')} />
    </Screen>
  );
}
