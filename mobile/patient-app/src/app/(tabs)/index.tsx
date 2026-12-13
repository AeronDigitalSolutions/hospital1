import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useCached } from '../../lib/useCached';
import { OutboxNote, SyncNote } from '../../components/offline';
import { useAuth } from '../../lib/auth';
import type { Appointment, AppNotification } from '../../lib/types';
import { AppointmentCard } from '../../components/AppointmentCard';
import { Banner, Body, Button, Card, Loading, Screen, Subtitle, Title, colors } from '../../components/ui';

export default function Home() {
  const router = useRouter();
  const { profile } = useAuth();
  const appts = useCached<Appointment[]>('/me/appointments?scope=upcoming');
  const notes = useCached<AppNotification[]>('/me/notifications');
  const upcoming = appts.data;
  const error = appts.error;
  const unread = (notes.data ?? []).filter((x) => !x.read).length;
  const [refreshing, setRefreshing] = useState(false);
  const load = async () => {
    await Promise.all([appts.refresh(), notes.refresh()]);
  };

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
    >
      <SyncNote offline={appts.offline} savedAt={appts.savedAt} />
      <OutboxNote />
      <Title>Namaste{profile ? `, ${profile.fullName.split(' ')[0]}` : ''}</Title>
      {profile && (
        <Card
          style={{ backgroundColor: colors.primary, borderColor: colors.primary }}
          onPress={() => router.push('/hospitals')}
          accessibilityLabel={`${profile.hospital?.name ?? 'Your hospital'}, UHID ${profile.uhid}. Tap for My hospitals`}
        >
          {profile.hospital ? <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700', marginBottom: 4 }}>{profile.hospital.name}</Text> : null}
          <Text style={{ color: '#CFE0F5', fontSize: 13 }}>Your hospital ID (UHID)</Text>
          <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', letterSpacing: 0.5, marginTop: 2 }} selectable>
            {profile.uhid}
          </Text>
          <Text style={{ color: '#CFE0F5', fontSize: 13, marginTop: 6 }}>Show this at the registration counter. Tap to switch hospital.</Text>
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
