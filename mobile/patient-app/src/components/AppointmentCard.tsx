import React from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { Appointment } from '../lib/types';
import { formatDate, formatTime, STATUS_LABEL } from '../lib/format';
import { Card, StatusPill, colors } from './ui';

const tone = (s: Appointment['status']) =>
  s === 'COMPLETED' ? 'success' : s === 'CANCELLED' || s === 'NO_SHOW' ? 'muted' : s === 'SCHEDULED' ? 'info' : 'warning';

export function AppointmentCard({ appt }: { appt: Appointment }) {
  const router = useRouter();
  return (
    <Card
      onPress={() => router.push(`/appointment/${appt.id}`)}
      accessibilityLabel={`${appt.doctor.name}, ${formatDate(appt.date)} at ${formatTime(appt.time)}, token ${appt.tokenNumber}, ${STATUS_LABEL[appt.status]}`}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{appt.doctor.name}</Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>{appt.doctor.departmentName}</Text>
          <Text style={{ color: colors.text, marginTop: 8, fontWeight: '600' }}>
            {formatDate(appt.date)} · {formatTime(appt.time)}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>Token</Text>
          <Text style={{ fontSize: 26, fontWeight: '800', color: colors.primary }}>{appt.tokenNumber}</Text>
        </View>
      </View>
      <View style={{ marginTop: 10 }}>
        <StatusPill label={STATUS_LABEL[appt.status]} tone={tone(appt.status)} />
      </View>
    </Card>
  );
}
