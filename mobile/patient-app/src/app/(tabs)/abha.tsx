import React, { useCallback, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { abhaApi, useAbha, useAbhaCached, type PhrProfile } from '../../lib/abha';
import { SyncNote } from '../../components/offline';
import { Banner, Body, Button, Card, Loading, Screen, StatusPill, Subtitle, Title, colors } from '../../components/ui';
import { MenuRow } from '../../components/abha';

/** ABHA hub: sign in / create an ABHA address, then everything ABDM (P1-P4). */
export default function AbhaHome() {
  const router = useRouter();
  const { ready, active, profiles, switchTo, signOut } = useAbha();
  const pq = useAbhaCached<PhrProfile>('/profile');
  const profile = pq.data;
  const [pending, setPending] = useState<{ consents: number; subscriptions: number }>({ consents: 0, subscriptions: 0 });
  const error = pq.error;

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      Promise.all([abhaApi<unknown[]>('/consents/requests?status=REQUESTED'), abhaApi<unknown[]>('/subscriptions/requests?status=REQUESTED')])
        .then(([c, s]) => setPending({ consents: c.length, subscriptions: s.length }))
        .catch(() => undefined);
    }, [active])
  );

  if (!ready) return <Screen><Loading /></Screen>;

  if (!active) {
    return (
      <Screen>
        <Title>Your ABHA</Title>
        <Body muted>
          ABHA (Ayushman Bharat Health Account) lets you keep health records from any hospital in one place, and decide who can see them.
        </Body>
        <Button title="Sign in with ABHA" onPress={() => router.push('/abha/login')} />
        <Button title="Create a new ABHA address" variant="secondary" onPress={() => router.push('/abha/register')} />
        {profiles.length > 0 && (
          <>
            <Subtitle>Profiles on this phone</Subtitle>
            {profiles.map((p) => (
              <Card
                key={p.abhaAddress}
                onPress={async () => {
                  if (!(await switchTo(p.abhaAddress))) router.push({ pathname: '/abha/login', params: { address: p.abhaAddress } });
                }}
                accessibilityLabel={`Use ${p.name}`}
              >
                <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>{p.name}</Text>
                <Body muted>{p.abhaAddress}</Body>
              </Card>
            ))}
          </>
        )}
      </Screen>
    );
  }

  return (
    <Screen refreshing={false} onRefresh={pq.refresh}>
      <SyncNote offline={pq.offline} savedAt={pq.savedAt} />
      <Card>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>{profile?.fullName ?? active.name}</Text>
        <Body muted>{active.abhaAddress}</Body>
        {profile ? (
          <View style={{ marginTop: 8 }}>
            <StatusPill label={profile.kycVerified ? 'KYC verified' : 'Self-declared'} tone={profile.kycVerified ? 'success' : 'warning'} />
          </View>
        ) : null}
      </Card>
      {error && <Banner>{error}</Banner>}

      <Card style={{ paddingVertical: 0 }}>
        <MenuRow icon="link-outline" title="Link my health records" subtitle="Find your records at a hospital or health programme" onPress={() => router.push('/abha/link')} />
        <MenuRow icon="business-outline" title="Linked facilities" subtitle="Hospitals linked to your ABHA; pull records" onPress={() => router.push('/abha/facilities')} />
        <MenuRow icon="folder-open-outline" title="My health records" subtitle="Records fetched into this app" onPress={() => router.push('/abha/records')} />
        <MenuRow icon="shield-checkmark-outline" title="Consents" subtitle="Who asked for your records, and what you allowed" badge={pending.consents || null} onPress={() => router.push('/abha/consents')} />
        <MenuRow icon="notifications-outline" title="Subscriptions" subtitle="Apps that want to know about new records" badge={pending.subscriptions || null} onPress={() => router.push('/abha/subscriptions')} />
        <MenuRow icon="file-tray-full-outline" title="Health locker" subtitle="Keep your records safe with a locker" onPress={() => router.push('/abha/lockers')} />
        <MenuRow icon="qr-code-outline" title="Scan & Share" subtitle="Share your profile at a hospital counter" onPress={() => router.push('/abha/share')} />
        <MenuRow icon="person-outline" title="ABHA profile and settings" subtitle="Card, QR, edit, link ABHA number, password" onPress={() => router.push('/abha/profile')} />
      </Card>

      <Subtitle>Profiles</Subtitle>
      {profiles
        .filter((p) => p.abhaAddress !== active.abhaAddress)
        .map((p) => (
          <Card
            key={p.abhaAddress}
            onPress={async () => {
              if (!(await switchTo(p.abhaAddress))) router.push({ pathname: '/abha/login', params: { address: p.abhaAddress } });
            }}
            accessibilityLabel={`Switch to ${p.name}`}
          >
            <Text style={{ fontWeight: '600', color: colors.text }}>Switch to {p.name}</Text>
            <Body muted>{p.abhaAddress}</Body>
          </Card>
        ))}
      <Button title="Add another ABHA profile" variant="secondary" onPress={() => router.push('/abha/login')} />
      <Button
        title="Sign out of this ABHA"
        variant="secondary"
        onPress={() =>
          Alert.alert('Sign out', `Sign out of ${active.abhaAddress} on this phone?`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
          ])
        }
      />
    </Screen>
  );
}
