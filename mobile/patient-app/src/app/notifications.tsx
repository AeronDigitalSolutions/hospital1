import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, ApiError } from '../lib/api';
import type { AppNotification } from '../lib/types';
import { routeForNotification } from '../lib/push';
import { Banner, Body, Button, Card, Loading, Screen, colors } from '../components/ui';

export default function NotificationsScreen() {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api<AppNotification[]>('/me/notifications'));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load notifications');
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const open = async (n: AppNotification) => {
    if (!n.read) api(`/me/notifications/${n.id}/read`, { method: 'POST', json: {} }).catch(() => {});
    routeForNotification(n.data ?? undefined);
  };

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      {!items && !error && <Loading />}
      {items?.length === 0 && <Card><Body muted>No notifications yet.</Body></Card>}
      {items && items.some((n) => !n.read) && (
        <Button title="Mark all as read" variant="secondary" onPress={async () => { await api('/me/notifications/all/read', { method: 'POST', json: {} }); load(); }} />
      )}
      <View style={{ height: 8 }} />
      {items?.map((n) => (
        <Card key={n.id} onPress={() => open(n)} accessibilityLabel={`${n.read ? '' : 'Unread. '}${n.title}. ${n.body}`} style={!n.read ? { borderColor: colors.primary } : undefined}>
          <Text style={{ fontWeight: n.read ? '500' : '700', color: colors.text, fontSize: 15 }}>{n.title}</Text>
          <Body muted>{n.body}</Body>
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{new Date(n.createdAt).toLocaleString()}</Text>
        </Card>
      ))}
    </Screen>
  );
}
