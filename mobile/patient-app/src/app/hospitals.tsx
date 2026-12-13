import React, { useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, newIdempotencyKey } from '../lib/api';
import { useAuth } from '../lib/auth';
import { chooseHospital } from '../lib/hospital';
import { useCached } from '../lib/useCached';
import { SyncNote } from '../components/offline';
import type { MyHospitals } from '../lib/types';
import { Banner, Body, Button, Card, Loading, Screen, StatusPill, Subtitle, colors } from '../components/ui';

/**
 * "My hospitals": one account for the person, a registration (UHID) at each hospital they use.
 * Choosing a hospital makes every screen (appointments, records, bills) that hospital's.
 */
export default function HospitalsScreen() {
  const router = useRouter();
  const { profile, reloadProfile } = useAuth();
  const q = useCached<MyHospitals>('/me/hospitals');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currentId = profile?.hospital?.id ?? q.data?.current ?? null;
  const mine = (q.data?.hospitals ?? []).filter((h) => h.registered);
  const others = (q.data?.hospitals ?? []).filter((h) => !h.registered);

  const open = async (id: string) => {
    setError(null);
    setBusy(id);
    try {
      await chooseHospital(id);
      await reloadProfile();
      router.replace('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this hospital');
    } finally {
      setBusy(null);
    }
  };

  const register = (id: string, name: string) =>
    Alert.alert(`Register at ${name}?`, 'A patient number (UHID) will be created there with your name, date of birth and mobile. You can then book and see records at this hospital too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Register',
        onPress: async () => {
          setError(null);
          setBusy(id);
          try {
            await api(`/me/hospitals/${encodeURIComponent(id)}/register`, { method: 'POST', headers: { 'X-Idempotency-Key': newIdempotencyKey() } });
            await q.refresh();
            await open(id);
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not register');
            setBusy(null);
          }
        },
      },
    ]);

  return (
    <Screen refreshing={false} onRefresh={q.refresh}>
      <SyncNote offline={q.offline} savedAt={q.savedAt} />
      {(error || q.error) && <Banner>{error || q.error}</Banner>}
      {!q.data && !q.error && <Loading />}

      {mine.length > 0 && <Subtitle>Registered</Subtitle>}
      {mine.map((h) => {
        const here = h.id === currentId;
        return (
          <Card key={h.id} onPress={here ? undefined : () => open(h.id)} accessibilityLabel={`${h.name}, UHID ${h.uhid}${here ? ', open now' : ''}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {h.logoUrl ? <Image source={{ uri: h.logoUrl }} style={{ width: 36, height: 36, borderRadius: 6 }} accessibilityIgnoresInvertColors /> : null}
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: colors.text, fontSize: 15 }}>{h.name}</Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  UHID {h.uhid}
                  {h.city ? ` · ${h.city}` : ''}
                </Text>
              </View>
              {here ? <StatusPill label="Open" tone="success" /> : busy === h.id ? <StatusPill label="Opening…" tone="muted" /> : null}
            </View>
          </Card>
        );
      })}

      {others.length > 0 && (
        <>
          <Subtitle>Other hospitals</Subtitle>
          <Body muted style={{ fontSize: 13 }}>Hospitals on Chikitsaalye where you have no patient number yet.</Body>
          {others.map((h) => (
            <Card key={h.id}>
              <Text style={{ fontWeight: '700', color: colors.text, fontSize: 15 }}>{h.name}</Text>
              {h.city ? <Body muted>{h.city}</Body> : null}
              {h.selfRegistrationAllowed ? (
                <Button title={busy === h.id ? 'Registering…' : 'Register here'} variant="secondary" disabled={Boolean(busy)} onPress={() => register(h.id, h.name)} />
              ) : (
                <Body muted style={{ fontSize: 13 }}>Register at this hospital's registration desk; it will then appear here.</Body>
              )}
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
