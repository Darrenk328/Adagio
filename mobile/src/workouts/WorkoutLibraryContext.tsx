import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system';
import { buildSampleWorkouts, DEFAULT_BASE_CADENCE } from './builtIn';
import { buildSampleRides, DEFAULT_BASE_RPM } from './bikeBuiltIn';
import { FEATURES } from '../featureFlags';
import type { StructuredWorkout } from './model';
import { duplicateWorkout, parseLibrary, removeWorkout, serialiseLibrary, upsertWorkout, WorkoutSaveError } from './serialisation';

/**
 * The runner's workout library: the built-in samples plus the workouts they
 * saved themselves.
 *
 * Saved workouts live in a JSON file in the app's documents folder, the
 * same way workout history does (they aren't secret, and a file has no
 * size worries). The built-in samples are never written to the file: they
 * are rebuilt from the runner's base cadence each time.
 */
type WorkoutLibraryState = {
  /** Saved workouts first (newest first), then the built-in samples. */
  workouts: StructuredWorkout[];
  /** Just the runner's own workouts. */
  saved: StructuredWorkout[];
  builtIns: StructuredWorkout[];
  isLoading: boolean;
  /** The base cadence the built-in targets were worked out from. */
  baseCadence: number;
  getWorkout: (id: string) => StructuredWorkout | undefined;
  /**
   * Adds a new workout or replaces the saved one with the same id. Saving a built-in saves a copy instead.
   * Rejects with a WorkoutSaveError (plain message) if the library is full or the file couldn't be written;
   * `duplicate` and `deleteWorkout` reject the same way.
   */
  saveWorkout: (workout: StructuredWorkout) => Promise<StructuredWorkout>;
  /** Makes an editable copy ("Pyramid copy") of any workout, built-in or saved. */
  duplicate: (id: string) => Promise<StructuredWorkout | null>;
  /** Deletes a saved workout. Built-ins can't be deleted: returns false and does nothing. */
  deleteWorkout: (id: string) => Promise<boolean>;
};

const WorkoutLibraryContext = createContext<WorkoutLibraryState | undefined>(undefined);

const LIBRARY_FILE = `${FileSystem.documentDirectory}structured-workouts.json`;

async function readLibrary(): Promise<StructuredWorkout[]> {
  try {
    const info = await FileSystem.getInfoAsync(LIBRARY_FILE);
    if (!info.exists) return [];
    const parsed = parseLibrary(await FileSystem.readAsStringAsync(LIBRARY_FILE));
    if (parsed.dropped > 0) console.warn(`[WorkoutLibrary] skipped ${parsed.dropped} unreadable workout(s)`);
    return parsed.workouts;
  } catch (err) {
    console.error('[WorkoutLibrary] failed to read library:', err);
    return [];
  }
}

export function WorkoutLibraryProvider({
  children,
  baseCadence = DEFAULT_BASE_CADENCE,
}: {
  children: React.ReactNode;
  /** The runner's usual cadence; the built-in workouts set their targets from it. */
  baseCadence?: number;
}) {
  const [saved, setSaved] = useState<StructuredWorkout[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Mirror of `saved` for the writers below, so back-to-back saves build on
  // the latest list without waiting for a re-render (same as workout history).
  const latest = useRef<StructuredWorkout[]>([]);
  latest.current = saved;

  useEffect(() => {
    readLibrary().then((workouts) => {
      latest.current = workouts;
      setSaved(workouts);
      setIsLoading(false);
    });
  }, []);

  // Runs first, then the cycling workouts (2.0).
  const builtIns = useMemo(() => [...buildSampleWorkouts(baseCadence), ...(FEATURES.cycling ? buildSampleRides() : [])], [baseCadence]);
  const workouts = useMemo(() => [...saved, ...builtIns], [saved, builtIns]);

  // The list on screen only changes once the file is written: a failed write
  // is reported to the caller (it rejects), never shown as saved.
  const persist = useCallback(async (next: StructuredWorkout[]) => {
    const previous = latest.current;
    latest.current = next;
    try {
      await FileSystem.writeAsStringAsync(LIBRARY_FILE, serialiseLibrary(next));
    } catch (err) {
      console.error('[WorkoutLibrary] failed to write library:', err);
      // Undo, unless a later save has already built on this one.
      if (latest.current === next) latest.current = previous;
      throw new WorkoutSaveError('Your workouts couldn’t be saved on this iPhone. Please try again.');
    }
    setSaved(latest.current);
  }, []);

  const allNames = useCallback(() => [...latest.current, ...builtIns].map((w) => w.name), [builtIns]);

  const saveWorkout = useCallback(
    async (workout: StructuredWorkout) => {
      // A built-in can't be overwritten: saving one keeps the edits as a copy.
      const toSave =
        workout.builtIn || builtIns.some((b) => b.id === workout.id)
          ? { ...duplicateWorkout(workout, allNames()), steps: workout.steps }
          : workout;
      const next = upsertWorkout(latest.current, toSave);
      await persist(next);
      return next.find((w) => w.id === toSave.id) ?? toSave;
    },
    [persist, builtIns, allNames],
  );

  const duplicate = useCallback(
    async (id: string) => {
      const original = [...latest.current, ...builtIns].find((w) => w.id === id);
      if (!original) return null;
      const copy = duplicateWorkout(original, allNames());
      await persist(upsertWorkout(latest.current, copy));
      return copy;
    },
    [persist, builtIns, allNames],
  );

  const deleteWorkout = useCallback(
    async (id: string) => {
      if (!latest.current.some((w) => w.id === id)) return false; // built-in or unknown
      await persist(removeWorkout(latest.current, id));
      return true;
    },
    [persist],
  );

  const getWorkout = useCallback((id: string) => workouts.find((w) => w.id === id), [workouts]);

  const value = useMemo(
    () => ({ workouts, saved, builtIns, isLoading, baseCadence, getWorkout, saveWorkout, duplicate, deleteWorkout }),
    [workouts, saved, builtIns, isLoading, baseCadence, getWorkout, saveWorkout, duplicate, deleteWorkout],
  );

  return <WorkoutLibraryContext.Provider value={value}>{children}</WorkoutLibraryContext.Provider>;
}

export function useWorkoutLibrary(): WorkoutLibraryState {
  const ctx = useContext(WorkoutLibraryContext);
  if (!ctx) throw new Error('useWorkoutLibrary must be used within a WorkoutLibraryProvider');
  return ctx;
}
