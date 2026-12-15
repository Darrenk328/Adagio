import { requireOptionalNativeModule } from 'expo-modules-core';

// Thin wrapper over RunSyncModule.swift. Optional: builds without the native
// module (or Expo Go) simply skip iCloud sync instead of crashing.

export type SaveResult = {
  ok: boolean;
  /** Keep the run queued and try again later (offline, not signed in to iCloud, …). */
  retry: boolean;
  code: string;
};

/** Field names and types match what adagiorunning.com reads from the "Run" record. */
export type RunFields = {
  /** Unix ms when the run started (stored as a Date). */
  date: number;
  /** Seconds. */
  duration: number;
  /** Metres. Left out when the run has no measured distance. */
  distance?: number;
  /** Steps per minute. */
  avgCadence?: number;
  targetBPM?: number;
  /** One reading every ~5 seconds. */
  cadence?: number[];
  /** "Title — Artist". */
  songs?: string[];
  /** Pulse (Haptic) Mode: 1 on, 0 off. */
  haptic: 0 | 1;
  source: 'iPhone' | 'Watch' | 'Garmin';
};

const nativeModule = requireOptionalNativeModule('RunSync');

export function isAvailable(): boolean {
  return nativeModule != null;
}

/** The CloudKit environment this build writes to (Xcode builds: development; TestFlight/App Store: production). */
export function environment(): 'development' | 'production' | 'unknown' {
  try {
    return nativeModule?.environment?.() ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function saveRun(recordName: string, fields: RunFields): Promise<SaveResult> {
  if (!nativeModule) return { ok: false, retry: false, code: 'unavailable' };
  return nativeModule.saveRun(recordName, fields);
}
