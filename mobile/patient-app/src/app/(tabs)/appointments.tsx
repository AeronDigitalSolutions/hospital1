import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import type { Appointment } from '../../lib/types';
import { AppointmentCard } from '../../components/AppointmentCard';
import { Banner, Body, Button, Card, Chip, Loading, Screen } from '../../components/ui';

export default function Appointments() {
  const router = useRouter();
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const [items, setItems] = useState<Appointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (s: 'upcoming' | 'past') => {
    setItems(null);
    setError(null);
    try {
      setItems(await api<Appointment[]>(`/me/appointments?scope=${s}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load appointments');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(scope);
    }, [load, scope])
  );

  return (
    <Screen>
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
