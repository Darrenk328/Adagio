import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import {
  STRAVA_APP_RETURN_URL,
  STRAVA_CONNECT_URL,
  StravaUnauthorizedError,
  deauthorizeStrava,
  getStravaUpload,
  refreshStravaTokens,
  startStravaUpload,
  type StravaTokens,
  type UploadResult,
} from '../api/strava';
import { useWorkoutHistory, type WorkoutRecord } from '../workout/WorkoutHistoryContext';
import { MIN_RUNNING_CADENCE } from '../cadence/cadenceCoach';
import { activityOf } from '../activity/activity';

/**
 * Strava connection + uploads.
 *
 * Tokens live only in the phone's secure storage; the client secret never
 * leaves the backend (it does the code exchange and refreshes). Uploads go
 * through the backend too, which builds the TCX file.
 *
 * Scope of what Adagio uploads: Apple Watch / iPhone / no-cadence-source
 * runs that have a timestamped phone-GPS route. Garmin runs are never
 * uploaded: Garmin Connect's own Strava sync already sends them, and a
 * second copy would be a duplicate.
 */

export type StravaAthlete = { id: string; firstname: string; lastname: string };

export type Eligibility = { ok: true } | { ok: false; reason: string };

type StravaState = {
  isLoading: boolean;
  connected: boolean;
  athlete: StravaAthlete | null;
  /** Off by default. When on, eligible runs upload as soon as they end. */
  autoUpload: boolean;
  setAutoUpload: (value: boolean) => Promise<void>;
  /** Opens Strava's consent page in an in-app browser. */
  connect: () => Promise<{ ok: boolean; error?: string }>;
  /** Revokes Adagio's access on Strava and forgets the tokens. */
  disconnect: () => Promise<void>;
  eligibility: (record: WorkoutRecord | undefined) => Eligibility;
  /** Uploads (or resumes checking) a saved workout; progress lands in its record's `strava` field.
   * Pass the record too when it was saved a moment ago (not yet in state). */
  uploadWorkout: (workoutId: string, justSaved?: WorkoutRecord) => Promise<void>;
};

const StravaContext = createContext<StravaState | undefined>(undefined);

const KEYS = {
  access: 'adagio_strava_access_token',
  refresh: 'adagio_strava_refresh_token',
  expiresAt: 'adagio_strava_expires_at',
  athlete: 'adagio_strava_athlete',
  autoUpload: 'adagio_strava_auto_upload',
};
const CREDIT = 'Recorded with Adagio';

/** Shown when Strava's connected-athlete cap is reached (Strava hasn't reviewed the app yet). */
export const STRAVA_LIMITED_BETA_MESSAGE =
  'Strava uploads are a limited beta for now: Adagio has reached the number of Strava accounts it can connect until Strava reviews the app. Your runs are still saved in Adagio, and you can try again later.';
const POLL_INTERVAL_MS = 2000;
const POLL_ATTEMPTS = 20;
// Refresh when the access token has less than this left.
const REFRESH_MARGIN_SEC = 5 * 60;
// Launch-time retries only look at recent runs.
const RETRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function randomState(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/** Parses the backend's adagio://strava-auth#k=v&... redirect. */
function parseFragment(url: string): Record<string, string> {
  const fragment = url.split('#')[1] ?? '';
  const out: Record<string, string> = {};
  for (const pair of fragment.split('&')) {
    if (!pair) continue;
    const [k, v = ''] = pair.split('=');
    out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
  }
  return out;
}

function timestampedPoints(record: WorkoutRecord) {
  return (record.route ?? []).filter(
    (p): p is [number, number, number, number | null] => p.length >= 3 && typeof p[2] === 'number',
  );
}

/** A ride is a workout measured in RPM. */
function isRide(record: WorkoutRecord): boolean {
  return record.unit?.toLowerCase() === 'rpm';
}

function buildDescription(record: WorkoutRecord): string {
  const ride = isRide(record);
  const cadences = record.samples.map((s) => s.cadence).filter((c) => c >= (ride ? 20 : MIN_RUNNING_CADENCE));
  const parts: string[] = [];
  if (cadences.length) {
    parts.push(`Avg cadence ${Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length)} ${ride ? 'rpm' : 'spm'}`);
  }
  if (record.songs.length) {
    parts.push(`${record.songs.length} ${record.songs.length === 1 ? 'song' : 'songs'} matched to my ${ride ? 'pedalling' : 'running'} cadence`);
  }
  return [`${CREDIT} 🎵`, parts.join(' · ')].filter(Boolean).join('\n');
}

export function StravaProvider({ children }: { children: React.ReactNode }) {
  const { workouts, updateWorkout } = useWorkoutHistory();
  const [isLoading, setIsLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [athlete, setAthlete] = useState<StravaAthlete | null>(null);
  const [autoUpload, setAutoUploadState] = useState(false);

  // Latest workouts for async upload code (avoids stale closures).
  const workoutsRef = useRef(workouts);
  workoutsRef.current = workouts;
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    (async () => {
      const [refresh, athleteJson, auto] = await Promise.all([
        SecureStore.getItemAsync(KEYS.refresh),
        SecureStore.getItemAsync(KEYS.athlete),
        SecureStore.getItemAsync(KEYS.autoUpload),
      ]);
      setConnected(!!refresh);
      if (athleteJson) {
        try {
          setAthlete(JSON.parse(athleteJson));
        } catch {
          // ignore a corrupt cache
        }
      }
      setAutoUploadState(auto === '1');
      setIsLoading(false);
    })();
  }, []);

  const storeTokens = useCallback(async (tokens: StravaTokens) => {
    await SecureStore.setItemAsync(KEYS.access, tokens.access_token);
    await SecureStore.setItemAsync(KEYS.refresh, tokens.refresh_token);
    await SecureStore.setItemAsync(KEYS.expiresAt, String(tokens.expires_at));
  }, []);

  const forget = useCallback(async () => {
    await Promise.all(Object.values(KEYS).filter((k) => k !== KEYS.autoUpload).map((k) => SecureStore.deleteItemAsync(k)));
    setConnected(false);
    setAthlete(null);
  }, []);

  /** A usable access token, refreshing through the backend when needed. */
  const getAccessToken = useCallback(
    async (forceRefresh = false): Promise<string> => {
      const [access, refresh, expiresAt] = await Promise.all([
        SecureStore.getItemAsync(KEYS.access),
        SecureStore.getItemAsync(KEYS.refresh),
        SecureStore.getItemAsync(KEYS.expiresAt),
      ]);
      if (!refresh) throw new StravaUnauthorizedError();
      const fresh = access && expiresAt && Number(expiresAt) - Date.now() / 1000 > REFRESH_MARGIN_SEC;
      if (fresh && !forceRefresh) return access!;
      try {
        const tokens = await refreshStravaTokens(refresh);
        await storeTokens(tokens);
        return tokens.access_token;
      } catch (err) {
        if (err instanceof StravaUnauthorizedError) await forget();
        throw err;
      }
    },
    [forget, storeTokens],
  );

  const connect = useCallback(async () => {
    const state = randomState();
    const result = await WebBrowser.openAuthSessionAsync(
      `${STRAVA_CONNECT_URL}?state=${state}`,
      STRAVA_APP_RETURN_URL,
    );
    if (result.type !== 'success') return { ok: false };
    const params = parseFragment(result.url);
    if (params.state !== state) return { ok: false, error: 'Strava sign-in didn’t complete. Please try again.' };
    if (params.error) {
      if (params.error === 'access_denied') return { ok: false };
      if (params.error === 'missing_scope') {
        return { ok: false, error: 'Adagio needs permission to upload activities. Connect again and leave that box ticked.' };
      }
      if (params.error === 'athlete_limit') {
        return { ok: false, error: STRAVA_LIMITED_BETA_MESSAGE };
      }
      return { ok: false, error: 'Couldn’t connect to Strava. Please try again.' };
    }
    if (!params.access_token || !params.refresh_token || !params.expires_at) {
      return { ok: false, error: 'Couldn’t connect to Strava. Please try again.' };
    }
    await storeTokens({
      access_token: params.access_token,
      refresh_token: params.refresh_token,
      expires_at: Number(params.expires_at),
    });
    const who: StravaAthlete = { id: params.athlete_id ?? '', firstname: params.firstname ?? '', lastname: params.lastname ?? '' };
    await SecureStore.setItemAsync(KEYS.athlete, JSON.stringify(who));
    setAthlete(who);
    setConnected(true);
    return { ok: true };
  }, [storeTokens]);

  const disconnect = useCallback(async () => {
    try {
      const token = await getAccessToken();
      await deauthorizeStrava(token);
    } catch {
      // Already revoked or offline: forgetting locally is what matters; the
      // athlete can also revoke from Strava's My Apps settings.
    }
    await forget();
  }, [forget, getAccessToken]);

  const setAutoUpload = useCallback(async (value: boolean) => {
    setAutoUploadState(value);
    await SecureStore.setItemAsync(KEYS.autoUpload, value ? '1' : '0');
  }, []);

  const eligibility = useCallback((record: WorkoutRecord | undefined): Eligibility => {
    if (!record) return { ok: false, reason: 'Workout not saved.' };
    // Only runs and rides go to Strava. A walk or recovery session measured
    // in steps would otherwise be uploaded as a run, and those stay on the
    // phone unless the person shares them themselves.
    const kind = activityOf(record);
    if (kind !== 'run' && kind !== 'cycle') {
      return { ok: false, reason: 'Strava uploads are for runs and rides.' };
    }
    if (record.cadenceSource === 'garmin') {
      return { ok: false, reason: 'Garmin runs reach Strava through Garmin Connect’s own sync.' };
    }
    if (!record.startedAtMs || timestampedPoints(record).length < 2) {
      return {
        ok: false,
        reason:
          (record.route?.length ?? 0) >= 2
            ? 'This run was recorded before Strava uploads were added, so it can’t be uploaded.'
            : 'No GPS route was recorded for this workout.',
      };
    }
    return { ok: true };
  }, []);

  const uploadWorkout = useCallback(
    async (workoutId: string, justSaved?: WorkoutRecord) => {
      if (inFlight.current.has(workoutId)) return;
      const record = workoutsRef.current.find((w) => w.id === workoutId) ?? justSaved;
      if (!eligibility(record).ok || !record) return;
      inFlight.current.add(workoutId);

      const save = (patch: Partial<NonNullable<WorkoutRecord['strava']>>) =>
        updateWorkout(workoutId, {
          strava: { ...workoutsRef.current.find((w) => w.id === workoutId)?.strava, ...patch, attemptedAt: Date.now() } as WorkoutRecord['strava'],
        });

      // With one refresh-and-retry on a rejected token.
      const withToken = async <T,>(call: (token: string) => Promise<T>): Promise<T> => {
        try {
          return await call(await getAccessToken());
        } catch (err) {
          if (!(err instanceof StravaUnauthorizedError)) throw err;
          return call(await getAccessToken(true));
        }
      };

      try {
        let result: UploadResult;
        const existingUploadId = record.strava?.status === 'uploading' ? record.strava.uploadId : undefined;
        if (existingUploadId) {
          await save({ status: 'uploading', error: undefined });
          result = await withToken((token) => getStravaUpload(token, existingUploadId));
        } else {
          await save({ status: 'uploading', error: undefined, uploadId: undefined, activityId: undefined });
          result = await withToken((token) =>
            startStravaUpload(token, {
              workoutId,
              startedAtMs: record.startedAtMs!,
              durationSec: record.durationSec,
              points: timestampedPoints(record),
              samples: record.samples.map((s) => ({ t: s.t, cadence: s.cadence })),
              name: isRide(record) ? 'Ride with Adagio' : 'Run with Adagio',
              description: buildDescription(record),
              sport: isRide(record) ? 'bike' : 'run',
            }),
          );
        }

        for (let i = 0; result.status === 'processing' && i < POLL_ATTEMPTS; i++) {
          await save({ status: 'uploading', uploadId: result.uploadId });
          await sleep(POLL_INTERVAL_MS);
          const uploadId = result.uploadId!;
          result = await withToken((token) => getStravaUpload(token, uploadId));
        }

        if (result.status === 'processing') {
          // Strava is slow today; keep the upload id so the next attempt resumes polling.
          await save({ status: 'uploading', uploadId: result.uploadId });
        } else if (result.status === 'failed') {
          await save({ status: 'failed', uploadId: result.uploadId, error: result.error ?? 'Strava couldn’t process the file.' });
        } else {
          await save({ status: result.status, uploadId: result.uploadId, activityId: result.activityId });
        }
      } catch (err) {
        await save({
          status: 'failed',
          error:
            err instanceof StravaUnauthorizedError
              ? 'Strava access ended. Reconnect Strava in Settings.'
              : err instanceof Error
                ? err.message
                : 'Upload failed.',
        });
      } finally {
        inFlight.current.delete(workoutId);
      }
    },
    [eligibility, getAccessToken, updateWorkout],
  );

  // With auto-upload on, retry recent runs whose upload failed or was cut
  // short (app closed mid-upload) once per launch.
  const retriedOnLaunch = useRef(false);
  useEffect(() => {
    if (isLoading || !connected || !autoUpload || retriedOnLaunch.current || workouts.length === 0) return;
    retriedOnLaunch.current = true;
    const cutoff = Date.now() - RETRY_WINDOW_MS;
    for (const w of workouts) {
      if (w.endedAt < cutoff || !w.strava) continue;
      if (w.strava.status === 'failed' || w.strava.status === 'uploading') void uploadWorkout(w.id);
    }
  }, [isLoading, connected, autoUpload, workouts, uploadWorkout]);

  const value = useMemo(
    () => ({ isLoading, connected, athlete, autoUpload, setAutoUpload, connect, disconnect, eligibility, uploadWorkout }),
    [isLoading, connected, athlete, autoUpload, setAutoUpload, connect, disconnect, eligibility, uploadWorkout],
  );

  return <StravaContext.Provider value={value}>{children}</StravaContext.Provider>;
}

export function useStrava(): StravaState {
  const ctx = useContext(StravaContext);
  if (!ctx) throw new Error('useStrava must be used within StravaProvider');
  return ctx;
}
