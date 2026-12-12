import Constants from 'expo-constants';

/**
 * API base URL, e.g. https://hms.example.org. Set EXPO_PUBLIC_API_URL when building
 * (see eas.json). Production builds must use HTTPS.
 */
export const API_URL: string =
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ||
  process.env.EXPO_PUBLIC_API_URL ||
  'http://localhost:4000';

export const PRIVACY_POLICY_URL: string =
  (Constants.expoConfig?.extra?.privacyPolicyUrl as string | undefined) || `${API_URL}/privacy`;

export const HOSPITAL_NAME: string =
  (Constants.expoConfig?.extra?.hospitalName as string | undefined) || 'Chikitsaalye Hospital';

export const SUPPORT_PHONE: string = (Constants.expoConfig?.extra?.supportPhone as string | undefined) || '';
