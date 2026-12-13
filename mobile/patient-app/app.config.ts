import type { ExpoConfig } from 'expo/config';

/**
 * Store identity and server address come from environment variables so the same code can
 * be built for staging and production. Set them in eas.json (per build profile) or in the
 * EAS project's environment variables.
 */
const APP_ID = process.env.APP_ID || 'in.chikitsaalye.patient'; // Play Store package / iOS bundle id. Cannot change after first release.
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000';
const IS_PRODUCTION = process.env.APP_ENV === 'production';

if (IS_PRODUCTION && !API_URL.startsWith('https://')) {
  throw new Error('Production builds must use an https:// EXPO_PUBLIC_API_URL');
}

const config: ExpoConfig = {
  name: process.env.APP_NAME || 'Chikitsaalye',
  slug: 'chikitsaalye-patient',
  scheme: 'chikitsaalye',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  runtimeVersion: { policy: 'appVersion' },
  ios: {
    bundleIdentifier: APP_ID,
    buildNumber: '1',
    supportsTablet: true,
    config: {
      // Only standard HTTPS is used, which is exempt from US export-compliance paperwork.
      usesNonExemptEncryption: false,
    },
    infoPlist: {
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
    },
  },
  android: {
    package: APP_ID,
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#0B5CAD',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    // Only the camera is used (Scan & Share QR); block permissions libraries might add implicitly.
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.RECORD_AUDIO',
    ],
    predictiveBackGestureEnabled: false,
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    [
      'expo-camera',
      {
        cameraPermission: 'The camera is used only to scan a hospital’s Scan & Share QR code.',
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    ['expo-notifications', { color: '#0B5CAD' }],
    [
      'expo-splash-screen',
      { image: './assets/splash-icon.png', imageWidth: 160, resizeMode: 'contain', backgroundColor: '#0B5CAD' },
    ],
  ],
  extra: {
    apiUrl: API_URL,
    privacyPolicyUrl: process.env.PRIVACY_POLICY_URL || `${API_URL}/privacy`,
    hospitalName: process.env.HOSPITAL_NAME || 'UPUMS Hospital, Saifai',
    supportPhone: process.env.SUPPORT_PHONE || '',
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
  owner: process.env.EXPO_OWNER || undefined,
};

export default config;
