import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { api } from './api';
import { sendOrQueue } from './outbox';

let registeredToken: string | null = null;

// Show notifications while the app is open as well.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Asks permission (once) and registers this device for push notifications with the server.
 * Silently does nothing on simulators, on the web, or when the user declines.
 */
export async function registerForPush(): Promise<void> {
  if (Platform.OS === 'web' || !Device.isDevice) return;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Appointments and reports',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;

    const projectId = (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    // With no signal the registration waits in the outbox and is sent once back online.
    await sendOrQueue({ path: '/me/push-tokens', method: 'POST', json: { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' }, label: 'Turn on notifications' });
    registeredToken = token;
  } catch (e) {
    // Push is optional: the in-app notification list still works.
    console.warn('Push registration skipped:', e instanceof Error ? e.message : e);
  }
}

/** Called before sign-out so this device stops receiving the previous user's notifications. */
export async function unregisterPush(): Promise<void> {
  if (!registeredToken) return;
  try {
    await api('/me/push-tokens', { method: 'DELETE', json: { token: registeredToken, platform: Platform.OS === 'ios' ? 'ios' : 'android' } });
  } catch {
    /* ignore */
  }
  registeredToken = null;
}

/** Opens the right screen when a notification is tapped. */
export function routeForNotification(data: Record<string, unknown> | undefined) {
  if (!data) return;
  if (typeof data.labOrderId === 'string') router.push(`/report/lab/${data.labOrderId}`);
  else if (typeof data.radiologyOrderId === 'string') router.push(`/report/imaging/${data.radiologyOrderId}`);
  else if (typeof data.appointmentId === 'string') router.push(`/appointment/${data.appointmentId}`);
  else if (typeof data.admissionId === 'string') router.push(`/admission/${data.admissionId}`);
  else if (typeof data.encounterId === 'string') router.push(`/visit/${data.encounterId}`);
  else router.push('/notifications');
}

export function listenForNotificationTaps(): () => void {
  if (Platform.OS === 'web') return () => {};
  const sub = Notifications.addNotificationResponseReceivedListener((r) =>
    routeForNotification(r.notification.request.content.data as Record<string, unknown>)
  );
  return () => sub.remove();
}
