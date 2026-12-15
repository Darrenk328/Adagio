// Adapters: turn the data the app already has into sync records, and back.
//
// IMPORTANT: nothing here changes how the app stores things today. The
// existing contexts (WorkoutHistoryContext, PulseSettingsContext,
// SettingsContext, WorkoutLibraryContext) stay the source of truth. These
// are pure functions that translate between "the shape a context holds" and
// "the envelope the sync layer moves around".
//
// Collections:
//   runs      one record per finished workout (id = the history record's id)
//   settings  one record per settings blob: id 'pulse' and id 'app'
//   workouts  one record per saved structured workout (built-ins never sync)
//   plans     one record per training plan (a generic pass-through until
//             the plans feature settles on its shape)
//
// Reading back is defensive: records come from a server, so anything that
// doesn't look right is skipped or replaced by the default rather than
// trusted.

import type { WorkoutRecord } from '../workout/WorkoutHistoryContext';
import type { PulseSettings } from '../pulse/PulseSettingsContext';
import type { CadenceSource } from '../settings/SettingsContext';
import type { StructuredWorkout } from '../workouts/model';
import { parseLibrary, serialiseLibrary } from '../workouts/serialisation';
import type { LocalStore } from './localStore';
import { type Collection, isValidId, makeRecord, sameContent, type SyncRecord } from './records';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const live = <T>(records: readonly SyncRecord[], collection: Collection): SyncRecord<T>[] =>
  records.filter((r) => r.collection === collection && !r.deleted && r.data !== null) as SyncRecord<T>[];

// ---------------------------------------------------------------------
// runs
// ---------------------------------------------------------------------

/**
 * When a run last changed. A run is written once when it ends; the only
 * later change is its Strava upload state, which carries its own time.
 */
export function runUpdatedAt(run: WorkoutRecord): number {
  return Math.round(Math.max(run.endedAt, run.strava?.attemptedAt ?? 0));
}

/**
 * A run as it should travel. A Strava upload that is still "uploading" is
 * this phone's business in progress, not a fact: it is left out so another
 * device never shows a spinner that will never finish.
 */
export function runToRecord(run: WorkoutRecord): SyncRecord<WorkoutRecord> {
  const { strava, ...rest } = run;
  const data: WorkoutRecord = strava && strava.status !== 'uploading' ? { ...rest, strava } : rest;
  return makeRecord('runs', run.id, data, runUpdatedAt(run));
}

export function runsToRecords(runs: readonly WorkoutRecord[]): SyncRecord<WorkoutRecord>[] {
  return runs.filter((run) => isValidId(run.id)).map(runToRecord);
}

function looksLikeRun(data: unknown): data is WorkoutRecord {
  return (
    isObject(data) &&
    typeof data.id === 'string' &&
    finite(data.endedAt) &&
    finite(data.durationSec) &&
    Array.isArray(data.samples) &&
    Array.isArray(data.songs) &&
    typeof data.playlistName === 'string'
  );
}

/** Records back to the list WorkoutHistoryContext holds: newest first, tombstones and junk left out. */
export function recordsToRuns(records: readonly SyncRecord[]): WorkoutRecord[] {
  return live<unknown>(records, 'runs')
    .filter((r) => looksLikeRun(r.data) && r.data.id === r.id)
    .map((r) => r.data as WorkoutRecord)
    .sort((a, b) => b.endedAt - a.endedAt);
}

// ---------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------

export const PULSE_SETTINGS_ID = 'pulse';
export const APP_SETTINGS_ID = 'app';

const METRONOME_MODES: PulseSettings['metronome'][] = ['off', 'guide', 'continuous'];
const CADENCE_SOURCES: CadenceSource[] = ['none', 'garmin', 'healthkit', 'appleWatch', 'bleSensor'];

export function pulseSettingsToRecord(settings: PulseSettings, updatedAt: number): SyncRecord<PulseSettings> {
  return makeRecord('settings', PULSE_SETTINGS_ID, { ...settings }, updatedAt);
}

/**
 * Pulse settings from a record. Every field is checked against the default's
 * type; anything missing or odd falls back to the default, and unknown
 * fields (from a newer app version) are dropped. Returns null when there is
 * no such record.
 *
 * `defaults` is passed in (DEFAULT_PULSE_SETTINGS) so this file stays free
 * of React imports.
 */
export function pulseSettingsFromRecords(records: readonly SyncRecord[], defaults: PulseSettings): PulseSettings | null {
  const record = live<unknown>(records, 'settings').find((r) => r.id === PULSE_SETTINGS_ID);
  if (!record || !isObject(record.data)) return null;
  const data = record.data;
  const out: Record<string, unknown> = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof PulseSettings)[]) {
    const value = data[key];
    const fallback = defaults[key];
    if (typeof fallback === 'boolean' && typeof value === 'boolean') out[key] = value;
    else if (typeof fallback === 'number' && finite(value)) out[key] = value;
  }
  out.metronome = METRONOME_MODES.includes(data.metronome as PulseSettings['metronome']) ? data.metronome : defaults.metronome;
  return out as PulseSettings;
}

/** The two values SettingsContext keeps. */
export type AppSettingsBlob = { defaultTolerance: number; cadenceSource: CadenceSource };

export function appSettingsToRecord(settings: AppSettingsBlob, updatedAt: number): SyncRecord<AppSettingsBlob> {
  return makeRecord('settings', APP_SETTINGS_ID, { defaultTolerance: settings.defaultTolerance, cadenceSource: settings.cadenceSource }, updatedAt);
}

export function appSettingsFromRecords(records: readonly SyncRecord[], defaults: AppSettingsBlob): AppSettingsBlob | null {
  const record = live<unknown>(records, 'settings').find((r) => r.id === APP_SETTINGS_ID);
  if (!record || !isObject(record.data)) return null;
  const { defaultTolerance, cadenceSource } = record.data;
  return {
    defaultTolerance: finite(defaultTolerance) && defaultTolerance >= 0 && defaultTolerance <= 50 ? defaultTolerance : defaults.defaultTolerance,
    cadenceSource: CADENCE_SOURCES.includes(cadenceSource as CadenceSource) ? (cadenceSource as CadenceSource) : defaults.cadenceSource,
  };
}

// ---------------------------------------------------------------------
// workouts (saved structured workouts)
// ---------------------------------------------------------------------

/**
 * Saved workouts as records. Built-in samples are skipped (every phone has
 * them already). Goes through serialiseLibrary so the record holds exactly
 * what the library file would: no display-only fields.
 */
export function workoutsToRecords(workouts: readonly StructuredWorkout[]): SyncRecord<StructuredWorkout>[] {
  const saved = (JSON.parse(serialiseLibrary([...workouts])) as { workouts: StructuredWorkout[] }).workouts;
  return saved.filter((w) => isValidId(w.id)).map((w) => makeRecord('workouts', w.id, w, Math.round(w.updatedAt)));
}

/**
 * Records back to workouts, through the library's own parser, so a record
 * from the server gets exactly the same checking as the file on disk.
 * Most recently changed first.
 */
export function recordsToWorkouts(records: readonly SyncRecord[], now: number = Date.now()): StructuredWorkout[] {
  const out: StructuredWorkout[] = [];
  for (const record of live<unknown>(records, 'workouts')) {
    const parsed = parseLibrary(JSON.stringify([record.data]), now).workouts[0];
    // The parser invents an id when one is missing; only accept the record's own.
    if (parsed && parsed.id === record.id) out.push(parsed);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

// ---------------------------------------------------------------------
// plans (generic until the plans feature fixes its shape)
// ---------------------------------------------------------------------

/** Anything with an id. `updatedAt` (Unix ms) is used when present. */
export type PlanLike = { id: string; updatedAt?: number } & Record<string, unknown>;

export function plansToRecords<T extends PlanLike>(plans: readonly T[], now: number = Date.now()): SyncRecord<T>[] {
  return plans.filter((p) => isObject(p) && isValidId(p.id)).map((p) => makeRecord('plans', p.id, p, finite(p.updatedAt) && p.updatedAt > 0 ? Math.round(p.updatedAt) : now));
}

export function recordsToPlans<T extends PlanLike = PlanLike>(records: readonly SyncRecord[]): T[] {
  return live<unknown>(records, 'plans')
    .filter((r) => isObject(r.data) && r.data.id === r.id)
    .map((r) => r.data as T);
}

// ---------------------------------------------------------------------
// Feeding a context's data into the local store
// ---------------------------------------------------------------------

export type ReconcilePlan = {
  /** Records that are new or changed and should be put() into the store. */
  puts: SyncRecord[];
  /** Ids in the store that the app no longer has: remove() them (leaves tombstones). */
  removes: string[];
};

/**
 * Compare what the store holds for one collection with what the app holds
 * now, and say what to do about it. Pure.
 *
 *   removeMissing - true: anything the app no longer has is deleted
 *                   everywhere. Use for workouts, plans and settings.
 *                   false: missing just means "not on this phone". USE FALSE
 *                   FOR RUNS: the history file only keeps the newest 50, and
 *                   a run falling off the end of that list must not delete
 *                   it from the account. Deleting a run on purpose should
 *                   call store.remove('runs', id) directly.
 */
export function planReconcile(
  stored: readonly SyncRecord[],
  current: readonly SyncRecord[],
  { removeMissing }: { removeMissing: boolean },
): ReconcilePlan {
  const storedById = new Map(stored.map((r) => [r.id, r]));
  const currentIds = new Set(current.map((r) => r.id));
  const puts = current.filter((record) => {
    const existing = storedById.get(record.id);
    if (!existing) return true;
    // Deleted (here or on another device) at or after this item's last
    // change: the delete stands. Only a LATER edit brings it back.
    if (existing.deleted) return record.updatedAt > existing.updatedAt;
    return !sameContent(existing, record);
  });
  const removes = removeMissing ? stored.filter((r) => !r.deleted && !currentIds.has(r.id)).map((r) => r.id) : [];
  return { puts, removes };
}

/**
 * Do it: bring one collection of the store in line with the app's data.
 * Returns how many records were written and removed. Calling it again with
 * the same data does nothing (so it is safe to call on every change).
 *
 * A record the server deleted (a tombstone in the store) is NOT brought
 * back just because this phone still has the item: the caller should first
 * apply pulled changes to its context (see the notes file), then reconcile.
 */
export async function reconcileCollection(
  store: LocalStore,
  collection: Collection,
  current: readonly SyncRecord[],
  options: { removeMissing: boolean },
): Promise<{ written: number; removed: number }> {
  const stored = store.list(collection, { includeDeleted: true });
  const { puts, removes } = planReconcile(stored, current.filter((r) => r.collection === collection), options);
  for (const record of puts) await store.put(collection, record.id, record.data as object, record.updatedAt);
  for (const id of removes) await store.remove(collection, id);
  return { written: puts.length, removed: removes.length };
}
