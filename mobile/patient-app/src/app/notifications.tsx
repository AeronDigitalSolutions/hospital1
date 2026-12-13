import React from 'react';
import { Text, View } from 'react-native';
import { useCached } from '../lib/useCached';
import { sendOrQueue } from '../lib/outbox';
import { OutboxNote, SyncNote } from '../components/offline';
import type { AppNotification } from '../lib/types';
import { routeForNotification } from '../lib/push';
import { Banner, Body, Button, Card, Loading, Screen, colors } from '../components/ui';

export default function NotificationsScreen() {
  const q = useCached<AppNotification[]>('/me/notifications');
  const { data: items, error } = q;
  const load = q.refresh;

  const open = async (n: AppNotification) => {
    if (!n.read) sendOrQueue({ path: `/me/notifications/${n.id}/read`, method: 'POST', json: {}, label: 'Mark notification read' }).catch(() => {});
    routeForNotification(n.data ?? undefined);
  };

  return (
    <Screen refreshing={false} onRefresh={load}>
      <SyncNote offline={q.offline} savedAt={q.savedAt} />
      <OutboxNote />
      {error && <Banner>{error}</Banner>}
      {!items && !error && <Loading />}
      {items?.length === 0 && <Card><Body muted>No notifications yet.</Body></Card>}
      {items && items.some((n) => !n.read) && (
        <Button title="Mark all as read" variant="secondary" onPress={async () => { await sendOrQueue({ path: '/me/notifications/all/read', method: 'POST', json: {}, label: 'Mark all notifications read' }).catch(() => {}); load(); }} />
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
