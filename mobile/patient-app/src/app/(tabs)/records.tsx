import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import type { Prescription, Visit } from '../../lib/types';
import { formatInstantDate, titleCase } from '../../lib/format';
import { Banner, Body, Card, Chip, Loading, Screen, StatusPill, colors } from '../../components/ui';

export default function Records() {
  const router = useRouter();
  const [tab, setTab] = useState<'visits' | 'prescriptions'>('visits');
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [rx, setRx] = useState<Prescription[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      setError(null);
      Promise.all([api<Visit[]>('/me/visits'), api<Prescription[]>('/me/prescriptions')])
        .then(([v, p]) => {
          setVisits(v);
          setRx(p);
        })
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load records'));
    }, [])
  );

  return (
    <Screen>
      <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        <Chip label="Visits" selected={tab === 'visits'} onPress={() => setTab('visits')} />
        <Chip label="Prescriptions" selected={tab === 'prescriptions'} onPress={() => setTab('prescriptions')} />
      </View>
      {error && <Banner>{error}</Banner>}
      {!visits && !error && <Loading />}

      {tab === 'visits' &&
        visits?.map((v) => (
          <Card key={v.id} onPress={() => router.push(`/visit/${v.id}`)} accessibilityLabel={`${titleCase(v.type)} visit on ${formatInstantDate(v.date)}`}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{v.department}</Text>
            <Body muted>
              {formatInstantDate(v.date)} · {titleCase(v.type)}
              {v.doctorName ? ` · ${v.doctorName}` : ''}
            </Body>
            <Body style={{ marginTop: 4 }}>{v.reasonForVisit}</Body>
            <View style={{ marginTop: 8 }}>
              <StatusPill label={titleCase(v.status)} tone={v.status === 'COMPLETED' ? 'success' : 'info'} />
            </View>
          </Card>
        ))}
      {tab === 'visits' && visits?.length === 0 && (
        <Card>
          <Body muted>No visits yet.</Body>
        </Card>
      )}

      {tab === 'prescriptions' &&
        rx?.map((p) => (
          <Card key={p.id} onPress={() => router.push(`/visit/${p.encounterId}`)} accessibilityLabel={`Prescription ${p.prescriptionNumber}`}>
            <Text style={{ fontWeight: '700', color: colors.text }}>
              {formatInstantDate(p.createdAt)} · {p.prescriptionNumber}
            </Text>
            {p.items.map((i, idx) => (
              <Body key={idx}>
                • {i.medicineName} {i.dosage} — {i.frequency} for {i.durationDays} day{i.durationDays === 1 ? '' : 's'}
              </Body>
            ))}
          </Card>
        ))}
      {tab === 'prescriptions' && rx?.length === 0 && (
        <Card>
          <Body muted>No prescriptions yet.</Body>
        </Card>
      )}
    </Screen>
  );
}
