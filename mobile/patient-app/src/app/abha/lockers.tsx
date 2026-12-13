import React, { useCallback, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { abhaApi, errorText, formatIsoDate, HI_TYPE_LABELS } from '../../lib/abha';
import { Banner, Body, Button, Card, Loading, Row, Screen, StatusPill, Subtitle, colors } from '../../components/ui';
import { InfoNote } from '../../components/abha';

interface Locker { lockerId: string; name: string; active: boolean; createdAt: string | null; ours: boolean }
interface Available { id: string; name: string; city: string | null; ours: boolean }
interface Settings {
  lockerId: string;
  name: string;
  active: boolean;
  subscriptions: { id: string; status: string; purpose: string; grantedAt: string | null; sources: { hip: string; hiTypes: string[]; categories: string[] }[] }[];
  autoApprovals: { id: string; active: boolean; hiuId: string; createdAt: string | null; allHips: boolean; hiTypes: string[] }[];
}

/** P4 health locker: set this hospital up as the person's locker, see lockers and their settings. */
export default function Lockers() {
  const router = useRouter();
  const [mine, setMine] = useState<Locker[] | null>(null);
  const [available, setAvailable] = useState<Available[] | null>(null);
  const [settings, setSettings] = useState<Record<string, Settings>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    abhaApi<Locker[]>('/lockers')
      .then(async (l) => {
        setMine(l);
        const all: Record<string, Settings> = {};
        for (const x of l) {
          try {
            all[x.lockerId] = await abhaApi<Settings>(`/lockers/${encodeURIComponent(x.lockerId)}`);
          } catch {
            // Settings are optional detail; the list still shows.
          }
        }
        setSettings(all);
      })
      .catch((e) => setError(errorText(e)));
    abhaApi<Available[]>('/lockers/available').then(setAvailable).catch(() => setAvailable([]));
  }, []);
  useFocusEffect(load);

  const setUp = () =>
    Alert.alert(
      'Set up your health locker?',
      'This hospital will keep a copy of your records: it subscribes to your ABHA address, and consent requests from the locker are approved automatically. You can turn this off at any time.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Set up',
          onPress: async () => {
            setBusy(true);
            setError(null);
            try {
              await abhaApi('/lockers/setup', { method: 'POST' });
              setDone('Your health locker is set up. New records will be kept for you automatically.');
              load();
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );

  const toggleAuto = async (lockerId: string, aid: string, on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await abhaApi(`/auto-approvals/${encodeURIComponent(aid)}/${on ? 'enable' : 'disable'}`, { method: 'POST' });
      setSettings((s) => ({ ...s, [lockerId]: { ...s[lockerId]!, autoApprovals: s[lockerId]!.autoApprovals.map((a) => (a.id === aid ? { ...a, active: on } : a)) } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const hasOurs = mine?.some((l) => l.ours);
  const ours = available?.find((a) => a.ours);

  return (
    <Screen refreshing={false} onRefresh={load}>
      <InfoNote>A health locker keeps your records safe in one place. When a hospital adds a record, the locker is told and fetches it with your standing consent.</InfoNote>
      {error && <Banner>{error}</Banner>}
      {done && <Banner kind="success">{done}</Banner>}
      {!mine && !error && <Loading />}
      {mine && !hasOurs && (
        <Card>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{ours?.name ?? 'This hospital’s health locker'}</Text>
          <Body muted>Keep your records from every linked hospital in this app.</Body>
          <Button title="Set up as my health locker" onPress={setUp} loading={busy} />
        </Card>
      )}
      {mine && mine.length > 0 && <Subtitle>My lockers</Subtitle>}
      {mine?.map((l) => {
        const s = settings[l.lockerId];
        return (
          <Card key={l.lockerId}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 }}>{l.name}</Text>
              <StatusPill label={l.active ? 'Active' : 'Inactive'} tone={l.active ? 'success' : 'muted'} />
            </View>
            <Row label="Set up on" value={formatIsoDate(l.createdAt)} />
            {s?.subscriptions.map((sub) => (
              <View key={sub.id} style={{ marginTop: 6 }}>
                <Body style={{ fontWeight: '600' }}>Subscription · {sub.status.toLowerCase()}</Body>
                {sub.sources.map((x, i) => (
                  <Body key={i} muted style={{ fontSize: 13 }}>
                    {x.hip}: {x.categories.map((c) => (c === 'LINK' ? 'new visits' : 'new records')).join(', ')}
                  </Body>
                ))}
                <Button title="Manage subscription" variant="secondary" onPress={() => router.push({ pathname: '/abha/subscription/[id]', params: { id: sub.id, kind: 'subscription', hiuId: l.lockerId } })} />
              </View>
            ))}
            {s?.autoApprovals.map((a) => (
              <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '600', color: colors.text }}>Auto-approve consent requests</Text>
                  <Body muted style={{ fontSize: 13 }}>
                    {a.allHips ? 'All hospitals' : 'Chosen hospitals'} · {a.hiTypes.length ? a.hiTypes.map((t) => HI_TYPE_LABELS[t] ?? t).join(', ') : 'All records'}
                  </Body>
                </View>
                <Switch value={a.active} onValueChange={(v) => toggleAuto(l.lockerId, a.id, v)} disabled={busy} accessibilityLabel="Auto-approve consent requests" />
              </View>
            ))}
          </Card>
        );
      })}
      {available && available.filter((a) => !a.ours).length > 0 && (
        <>
          <Subtitle>Other health lockers on ABDM</Subtitle>
          {available
            .filter((a) => !a.ours)
            .map((a) => (
              <Card key={a.id}>
                <Text style={{ fontWeight: '600', color: colors.text }}>{a.name}</Text>
                <Body muted style={{ fontSize: 13 }}>{[a.city, a.id].filter(Boolean).join(' · ')}</Body>
              </Card>
            ))}
        </>
      )}
      <Button title="My health records" variant="secondary" onPress={() => router.push('/abha/records')} />
    </Screen>
  );
}
