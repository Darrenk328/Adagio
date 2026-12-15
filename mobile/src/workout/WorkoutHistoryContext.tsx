import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system';
import type { WorkoutSummaryParams } from '../navigation/WorkoutStack';
import { buildDemoHistory, DEMO_HISTORY } from './demoHistory';
import { backfillRunSyncOnce } from '../sync/runSync';
import { migrateActivityField } from '../activity/activity';

/** Where this workout stands with Strava (absent = never attempted). */
export type StravaUploadState = {
  status: 'uploading' | 'done' | 'duplicate' | 'failed';
  /** Strava upload id (string: 64-bit). */
  uploadId?: string;
  /** Strava activity id once processed (or the existing one for duplicates). */
  activityId?: string;
  /** Human-readable reason, for 'failed'. */
  error?: string;
  /** Unix ms of the last attempt. */
  attemptedAt?: number;
};

/** A finished workout as shown on the Home screen's Recent list. */
export type WorkoutRecord = WorkoutSummaryParams & {
  id: string;
  /** Unix ms when the workout was ended. */
  endedAt: number;
  strava?: StravaUploadState;
};

type WorkoutHistoryState = {
  /** Newest first. */
  workouts: WorkoutRecord[];
  isLoading: boolean;
  /** `endedAt`: for a session that finished earlier (a swim sent later by the watch). Default: now. */
  addWorkout: (summary: WorkoutSummaryParams, options?: { endedAt?: number }) => Promise<WorkoutRecord>;
  removeWorkout: (id: string) => Promise<void>;
  /** Shallow-merge fields into a saved workout (e.g. its Strava state). */
  updateWorkout: (id: string, patch: Partial<WorkoutRecord>) => Promise<void>;
};

const WorkoutHistoryContext = createContext<WorkoutHistoryState | undefined>(undefined);

// A JSON file in the app's documents directory rather than SecureStore: a
// run's per-second cadence samples easily exceed SecureStore's ~2 KB value
// guidance, and none of this is secret.
const HISTORY_FILE = `${FileSystem.documentDirectory}workout-history.json`;
// 2.0 "Move Your Way": daily walks fill 50 in under two months, and "Share
// with my care team" needs more history than that.
const MAX_RECORDS = 200;

async function readHistory(): Promise<WorkoutRecord[]> {
  // Development only: made-up runs for the simulator (see demoHistory.ts).
  if (DEMO_HISTORY) return buildDemoHistory();
  try {
    const info = await FileSystem.getInfoAsync(HISTORY_FILE);
    if (!info.exists) return [];
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(HISTORY_FILE));
    // Workouts saved before 2.0 "Move Your Way" have no activity: they
    // become runs (or rides, when measured in RPM). Written back with the
    // next save; nothing else about them changes.
    return Array.isArray(parsed) ? migrateActivityField(parsed as WorkoutRecord[]) : [];
  } catch (err) {
    console.error('[WorkoutHistory] failed to read history:', err);
    return [];
  }
}

async function writeHistory(records: WorkoutRecord[]): Promise<void> {
  if (DEMO_HISTORY) return; // never write demo runs over the real history file
  await FileSystem.writeAsStringAsync(HISTORY_FILE, JSON.stringify(records));
}

export function WorkoutHistoryProvider({ children }: { children: React.ReactNode }) {
  const [workouts, setWorkouts] = useState<WorkoutRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Mirror of `workouts` for the writers below, so back-to-back saves
  // build on the latest list without waiting for a re-render.
  const latest = useRef<WorkoutRecord[]>([]);
  latest.current = workouts;

  useEffect(() => {
    readHistory().then((records) => {
      latest.current = records;
      setWorkouts(records);
      setIsLoading(false);
      // One time per install: past runs to iCloud. Never the made-up demo runs.
      if (!DEMO_HISTORY) void backfillRunSyncOnce(records);
    });
  }, []);

  const persist = useCallback(async (next: WorkoutRecord[]) => {
    latest.current = next;
    setWorkouts(next);
    await writeHistory(next).catch((err) => console.error('[WorkoutHistory] failed to write history:', err));
  }, []);

  const addWorkout = useCallback(
    async (summary: WorkoutSummaryParams, options?: { endedAt?: number }) => {
      const record: WorkoutRecord = {
        ...summary,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        endedAt: options?.endedAt ?? Date.now(),
      };
      // Newest first, also when a session from earlier is added late.
      await persist([record, ...latest.current].sort((a, b) => b.endedAt - a.endedAt).slice(0, MAX_RECORDS));
      return record;
    },
    [persist],
  );

  const removeWorkout = useCallback(
    async (id: string) => {
      await persist(latest.current.filter((w) => w.id !== id));
    },
    [persist],
  );

  const updateWorkout = useCallback(
    async (id: string, patch: Partial<WorkoutRecord>) => {
      await persist(latest.current.map((w) => (w.id === id ? { ...w, ...patch } : w)));
    },
    [persist],
  );

  const value = useMemo(
    () => ({ workouts, isLoading, addWorkout, removeWorkout, updateWorkout }),
    [workouts, isLoading, addWorkout, removeWorkout, updateWorkout],
  );

  return <WorkoutHistoryContext.Provider value={value}>{children}</WorkoutHistoryContext.Provider>;
}

export function useWorkoutHistory(): WorkoutHistoryState {
  const ctx = useContext(WorkoutHistoryContext);
  if (!ctx) throw new Error('useWorkoutHistory must be used within WorkoutHistoryProvider');
  return ctx;
}
