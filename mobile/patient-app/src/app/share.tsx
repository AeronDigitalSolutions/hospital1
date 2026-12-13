import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * Deep link for Scan & Share: chikitsaalye://share?hip-id=X&counter-id=Y opens the share
 * screen with the hospital already filled in.
 */
export default function ShareLink() {
  const q = useLocalSearchParams<{ 'hip-id'?: string; 'counter-id'?: string }>();
  const hip = q['hip-id'] ?? '';
  const code = hip ? `${hip}${q['counter-id'] ? `:${q['counter-id']}` : ''}` : undefined;
  return <Redirect href={{ pathname: '/abha/share', params: code ? { code } : {} }} />;
}
