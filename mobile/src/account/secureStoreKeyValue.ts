/**
 * The real KeyValueStore: the iPhone keychain, through expo-secure-store
 * (already used by the rest of the app for small settings).
 * Kept in its own file so the pure logic never imports React Native.
 */
import * as SecureStore from 'expo-secure-store';
import type { KeyValueStore } from './types';

export const secureStoreKeyValue: KeyValueStore = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
};
