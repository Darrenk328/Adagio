// The real file on the iPhone for the sync store. Kept in its own tiny file
// so the pure logic (and its Jest tests) never has to load expo-file-system.

import * as FileSystem from 'expo-file-system';
import { filePersistence, type Persistence } from './localStore';

/** In the app's documents folder, next to workout-history.json. Not secret, so not SecureStore. */
export const SYNC_STORE_FILE = `${FileSystem.documentDirectory}sync-store.json`;

export function expoFilePersistence(uri: string = SYNC_STORE_FILE): Persistence {
  return filePersistence(FileSystem, uri);
}
