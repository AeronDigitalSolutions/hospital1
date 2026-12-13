import React, { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../lib/auth';
import { AbhaProvider } from '../lib/abha';
import { listenForNotificationTaps } from '../lib/push';
import { Loading, colors } from '../components/ui';
import { View } from 'react-native';

function Guard() {
  const { status } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (status !== 'signedIn') return;
    return listenForNotificationTaps();
  }, [status]);

  useEffect(() => {
    if (status === 'loading') return;
    const inAuth = segments[0] === '(auth)';
    if (status === 'signedOut' && !inAuth) router.replace('/sign-in');
    if (status === 'signedIn' && inAuth) router.replace('/');
  }, [status, segments, router]);

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}>
        <Loading />
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '600' },
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="book" options={{ title: 'Book appointment' }} />
      <Stack.Screen name="appointment/[id]" options={{ title: 'Appointment' }} />
      <Stack.Screen name="visit/[id]" options={{ title: 'Visit summary' }} />
      <Stack.Screen name="delete-account" options={{ title: 'Delete account' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
      <Stack.Screen name="bills" options={{ title: 'My bills' }} />
      <Stack.Screen name="hospitals" options={{ title: 'My hospitals' }} />
      <Stack.Screen name="bill/[id]" options={{ title: 'Bill' }} />
      <Stack.Screen name="stays" options={{ title: 'Hospital stays' }} />
      <Stack.Screen name="admission/[id]" options={{ title: 'Hospital stay' }} />
      <Stack.Screen name="report/lab/[id]" options={{ title: 'Lab report' }} />
      <Stack.Screen name="report/imaging/[id]" options={{ title: 'Imaging report' }} />
      <Stack.Screen name="share" options={{ headerShown: false }} />
      <Stack.Screen name="abha/login" options={{ title: 'Sign in with ABHA' }} />
      <Stack.Screen name="abha/register" options={{ title: 'Create ABHA address' }} />
      <Stack.Screen name="abha/profile" options={{ title: 'ABHA profile' }} />
      <Stack.Screen name="abha/link" options={{ title: 'Link my health records' }} />
      <Stack.Screen name="abha/facilities" options={{ title: 'Linked facilities' }} />
      <Stack.Screen name="abha/records" options={{ title: 'My health records' }} />
      <Stack.Screen name="abha/record/[id]" options={{ title: 'Health record' }} />
      <Stack.Screen name="abha/consents" options={{ title: 'Consents' }} />
      <Stack.Screen name="abha/consent/[id]" options={{ title: 'Consent' }} />
      <Stack.Screen name="abha/subscriptions" options={{ title: 'Subscriptions' }} />
      <Stack.Screen name="abha/subscription/[id]" options={{ title: 'Subscription' }} />
      <Stack.Screen name="abha/lockers" options={{ title: 'Health locker' }} />
      <Stack.Screen name="abha/share" options={{ title: 'Scan & Share' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <AbhaProvider>
          <StatusBar style="light" />
          <Guard />
        </AbhaProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
