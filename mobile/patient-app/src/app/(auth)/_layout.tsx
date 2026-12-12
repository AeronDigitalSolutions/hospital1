import { Stack } from 'expo-router';
import { colors } from '../../components/ui';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: '#fff',
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      <Stack.Screen name="verify" options={{ title: 'Verify number' }} />
      <Stack.Screen name="register" options={{ title: 'Your details' }} />
    </Stack>
  );
}
