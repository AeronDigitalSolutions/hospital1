import React, { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useCached } from '../../lib/useCached';
import { SyncNote } from '../../components/offline';
import type { Appointment } from '../../lib/types';
import { AppointmentCard } from '../../components/AppointmentCard';
import { Banner, Body, Button, Card, Chip, Loading, Screen } from '../../components/ui';

export default function Appointments() {
  const router = useRouter();
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const q = useCached<Appointment[]>(`/me/appointments?scope=${scope}`);
  const { data: items, error } = q;

  return (
    <Screen refreshing={false} onRefresh={q.refresh}>
      <SyncNote offline={q.offline} savedAt={q.savedAt} />
      <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        <Chip label="Upcoming" selected={scope === 'upcoming'} onPress={() => setScope('upcoming')} />
        <Chip label="Past" selected={scope === 'past'} onPress={() => setScope('past')} />
      </View>
      {error && <Banner>{error}</Banner>}
      {!items && !error && <Loading />}
      {items?.length === 0 && (
        <Card>
          <Body muted>{scope === 'upcoming' ? 'No upcoming appointments.' : 'No past appointments yet.'}</Body>
        </Card>
      )}
      {items?.map((a) => <AppointmentCard key={a.id} appt={a} />)}
      {scope === 'upcoming' && <Button title="Book an appointment" onPress={() => router.push('/book')} />}
    </Screen>
  );
}
