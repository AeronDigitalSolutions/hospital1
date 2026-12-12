import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * Secret storage: iOS Keychain / Android Keystore via SecureStore on devices.
 * The browser fallback exists only so the app can be smoke-tested on the web; the web
 * build is not a supported way to use the app.
 */
export const secureStorage = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === 'web') return globalThis.sessionStorage?.getItem(key) ?? null;
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string): Promise<void> {
    if (Platform.OS === 'web') return void globalThis.sessionStorage?.setItem(key, value);
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  },
  async remove(key: string): Promise<void> {
    if (Platform.OS === 'web') return void globalThis.sessionStorage?.removeItem(key);
    await SecureStore.deleteItemAsync(key);
  },
};
