import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, ApiError } from '../lib/api';
import type { Admission } from '../lib/types';
import { Banner, Body, Card, Loading, Screen, StatusPill, colors } from '../components/ui';
import { ADMISSION_STATUS } from '../lib/format';

export default function StaysScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<Admission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      api<Admission[]>('/me/admissions')
        .then(setRows)
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your hospital stays'));
    }, [])
  );
  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      {!rows && !error && <Loading />}
      {rows?.length === 0 && <Card><Body muted>You have no hospital stays.</Body></Card>}
      {rows?.map((a) => {
        const st = ADMISSION_STATUS[a.status] ?? ADMISSION_STATUS.ADMITTED;
        return (
          <Card key={a.id} onPress={() => router.push(`/admission/${a.id}`)} accessibilityLabel={`Hospital stay ${a.admissionNumber}, ${st.label}`}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontWeight: '700', color: colors.text, fontSize: 15, flex: 1 }}>{a.ward.name} · {a.bed.name}</Text>
              <StatusPill label={st.label} tone={st.tone} />
            </View>
            <Body muted>{a.reason}</Body>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
              {a.admissionNumber} · {new Date(a.admissionDate).toLocaleDateString()}
              {a.dischargeDate ? ` – ${new Date(a.dischargeDate).toLocaleDateString()}` : ` · day ${a.lengthOfStayDays}`}
            </Text>
          </Card>
        );
      })}
    </Screen>
  );
}
