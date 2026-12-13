import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { Appointment, AppNotification } from '../../lib/types';
import { AppointmentCard } from '../../components/AppointmentCard';
import { Banner, Body, Button, Card, Loading, Screen, Subtitle, Title, colors } from '../../components/ui';

export default function Home() {
  const router = useRouter();
  const { profile } = useAuth();
  const [upcoming, setUpcoming] = useState<Appointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [unread, setUnread] = useState(0);

  const load = useCallback(async () => {
    try {
      setError(null);
      setUpcoming(await api<Appointment[]>('/me/appointments?scope=upcoming'));
      const n = await api<AppNotification[]>('/me/notifications');
      setUnread(n.filter((x) => !x.read).length);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load appointments');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
    >
      <Title>Namaste{profile ? `, ${profile.fullName.split(' ')[0]}` : ''}</Title>
      {profile && (
        <Card style={{ backgroundColor: colors.primary, borderColor: colors.primary }}>
          <Text style={{ color: '#CFE0F5', fontSize: 13 }}>Your hospital ID (UHID)</Text>
          <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', letterSpacing: 0.5, marginTop: 2 }} selectable>
            {profile.uhid}
          </Text>
          <Text style={{ color: '#CFE0F5', fontSize: 13, marginTop: 6 }}>Show this at the registration counter.</Text>
        </Card>
      )}
      <Button title="Book an appointment" onPress={() => router.push('/book')} />
      <Button title={unread ? `Notifications (${unread} new)` : 'Notifications'} variant="secondary" onPress={() => router.push('/notifications')} />
      <Button title="My bills and payments" variant="secondary" onPress={() => router.push('/bills')} />
      <Button title="My hospital stays" variant="secondary" onPress={() => router.push('/stays')} />
      <Subtitle>Upcoming</Subtitle>
      {error && <Banner>{error}</Banner>}
      {!upcoming && !error && <Loading />}
      {upcoming?.length === 0 && (
        <Card>
          <Body muted>You have no upcoming appointments.</Body>
        </Card>
      )}
      {upcoming?.map((a) => <AppointmentCard key={a.id} appt={a} />)}
      {profile && profile.allergies.length > 0 && (
        <View>
          <Subtitle>Recorded allergies</Subtitle>
          <Card>
            {profile.allergies.map((a) => (
              <Body key={a.allergen}>
                • {a.allergen} ({a.severity.toLowerCase().replace('_', ' ')})
              </Body>
            ))}
          </Card>
        </View>
      )}
    </Screen>
  );
}
