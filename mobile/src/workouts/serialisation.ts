/**
 * Saving and loading the workout library: pure helpers (no file access
 * here, so Jest can test them). WorkoutLibraryContext does the actual
 * reading and writing.
 *
 * The file looks like { "version": 1, "workouts": [ ... ] }. Only the
 * runner's own workouts are saved; the built-in samples are rebuilt each
 * launch from their base cadence.
 *
 * Loading never throws. Anything that doesn't look right is repaired if
 * that is safe, or dropped (and counted) if not, so one bad entry can't
 * take the whole library with it.
 */
import {
  isRepeatBlock,
  newId,
  type RepeatBlock,
  type Sport,
  type StepDuration,
  type StepKind,
  type StructuredWorkout,
  type WorkoutItem,
  type WorkoutStep,
} from './model';

export const LIBRARY_VERSION = 1;
/** Plenty for a phone, and keeps the file small. */
export const MAX_SAVED_WORKOUTS = 100;

type LibraryFile = { version: number; workouts: StructuredWorkout[] };

const KINDS: StepKind[] = ['warmup', 'work', 'recovery', 'cooldown'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseDuration(raw: unknown): StepDuration | null {
  if (!isObject(raw)) return null;
  if (raw.type === 'time' && finite(raw.seconds) && raw.seconds > 0) return { type: 'time', seconds: raw.seconds };
  if (raw.type === 'distance' && finite(raw.meters) && raw.meters > 0) return { type: 'distance', meters: raw.meters };
  return null;
}

function parseStep(raw: unknown): WorkoutStep | null {
  if (!isObject(raw)) return null;
  // Version 0 (the first draft of this feature) stored `durationSec` and
  // `target` like the old Segment type. Read those too.
  const duration = parseDuration(raw.duration) ?? (finite(raw.durationSec) && raw.durationSec > 0 ? { type: 'time' as const, seconds: raw.durationSec } : null);
  if (!duration) return null;
  const kind = KINDS.includes(raw.kind as StepKind) ? (raw.kind as StepKind) : 'work';
  const rawTarget = raw.cadenceTarget !== undefined ? raw.cadenceTarget : raw.target;
  const step: WorkoutStep = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId('step'),
    kind,
    duration,
    cadenceTarget: finite(rawTarget) && rawTarget > 0 ? rawTarget : null,
  };
  if (typeof raw.label === 'string' && raw.label.trim()) step.label = raw.label;
  if (finite(raw.toleranceOverride) && raw.toleranceOverride > 0) step.toleranceOverride = raw.toleranceOverride;
  // repeatGroup is only ever filled in by expandSteps(); never load it from disk.
  return step;
}

function parseItem(raw: unknown): WorkoutItem | null {
  if (isObject(raw) && raw.type === 'repeat') {
    if (!Array.isArray(raw.steps)) return null;
    const steps = raw.steps.map(parseStep).filter((s): s is WorkoutStep => s !== null);
    if (steps.length === 0) return null;
    const block: RepeatBlock = {
      type: 'repeat',
      id: typeof raw.id === 'string' && raw.id ? raw.id : newId('rep'),
      times: finite(raw.times) ? Math.max(1, Math.floor(raw.times)) : 2,
      steps,
    };
    return block;
  }
  return parseStep(raw);
}

function parseWorkout(raw: unknown, now: number): StructuredWorkout | null {
  if (!isObject(raw) || !Array.isArray(raw.steps)) return null;
  if (raw.builtIn === true) return null; // built-ins are never stored
  const steps = raw.steps.map(parseItem).filter((s): s is WorkoutItem => s !== null);
  if (steps.length === 0) return null;
  const sport: Sport = raw.sport === 'bike' ? 'bike' : 'run';
  const createdAt = finite(raw.createdAt) ? raw.createdAt : now;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId('workout'),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Untitled workout',
    description: typeof raw.description === 'string' ? raw.description : '',
    sport,
    steps,
    createdAt,
    updatedAt: finite(raw.updatedAt) ? raw.updatedAt : createdAt,
  };
}

/** Text to write to the file. Built-ins and expand-only fields are left out. */
export function serialiseLibrary(workouts: StructuredWorkout[]): string {
  const stripStep = ({ repeatGroup: _drop, ...rest }: WorkoutStep): WorkoutStep => rest;
  const saved = workouts
    .filter((w) => !w.builtIn)
    .slice(0, MAX_SAVED_WORKOUTS)
    .map((w) => ({
      ...w,
      steps: w.steps.map((item) => (isRepeatBlock(item) ? { ...item, steps: item.steps.map(stripStep) } : stripStep(item))),
    }));
  const file: LibraryFile = { version: LIBRARY_VERSION, workouts: saved };
  return JSON.stringify(file);
}

export type ParsedLibrary = {
  workouts: StructuredWorkout[];
  /** How many entries couldn't be read and were left out. */
  dropped: number;
  /** True when the file was made by a newer app version than this one (we still read what we can). */
  fromNewerVersion: boolean;
};

/**
 * Reads the file's text back into workouts. Understands:
 *  - version 1: { version: 1, workouts: [...] }
 *  - version 0: a bare array of workouts (migrated on the fly)
 * Empty, missing or broken text gives an empty library.
 */
export function parseLibrary(text: string | null | undefined, now: number = Date.now()): ParsedLibrary {
  const empty: ParsedLibrary = { workouts: [], dropped: 0, fromNewerVersion: false };
  if (!text) return empty;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return empty;
  }
  let list: unknown[];
  let version = 0;
  if (Array.isArray(data)) {
    list = data;
  } else if (isObject(data) && Array.isArray(data.workouts)) {
    list = data.workouts;
    version = finite(data.version) ? data.version : LIBRARY_VERSION;
  } else {
    return empty;
  }

  const workouts: StructuredWorkout[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of list) {
    const workout = parseWorkout(raw, now);
    if (!workout || seen.has(workout.id)) {
      dropped += 1;
      continue;
    }
    seen.add(workout.id);
    workouts.push(workout);
  }
  return { workouts: workouts.slice(0, MAX_SAVED_WORKOUTS), dropped, fromNewerVersion: version > LIBRARY_VERSION };
}

// ---- List operations (pure; the provider calls these) ----

/** "Pyramid" -> "Pyramid copy" -> "Pyramid copy 2", avoiding names already in use. */
export function copyName(name: string, existingNames: string[]): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const root = name.trim().replace(/ copy( \d+)?$/i, '') || 'Workout';
  let candidate = `${root} copy`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${root} copy ${n}`;
  return candidate;
}

/**
 * A fresh, editable copy of a workout (built-in or saved): new ids all the
 * way down, a "copy" name, and no builtIn flag.
 */
export function duplicateWorkout(
  workout: StructuredWorkout,
  existingNames: string[],
  now: number = Date.now(),
  makeId: (prefix: string) => string = newId,
): StructuredWorkout {
  const copyStep = ({ repeatGroup: _drop, ...step }: WorkoutStep): WorkoutStep => ({ ...step, id: makeId('step'), duration: { ...step.duration } });
  const { builtIn: _builtIn, ...rest } = workout;
  return {
    ...rest,
    id: makeId('workout'),
    name: copyName(workout.name, existingNames),
    steps: workout.steps.map((item) =>
      isRepeatBlock(item) ? { ...item, id: makeId('rep'), steps: item.steps.map(copyStep) } : copyStep(item),
    ),
    createdAt: now,
    updatedAt: now,
  };
}

/** A save that didn't happen. `message` is plain wording, ready to show the runner. */
export class WorkoutSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkoutSaveError';
  }
}

export const LIBRARY_FULL_MESSAGE = `You have ${MAX_SAVED_WORKOUTS} saved workouts. Delete one to save another.`;

/**
 * Adds a workout to the saved list, or replaces the one with the same id.
 * New workouts go first (newest first). Never stores the builtIn flag.
 *
 * A full library refuses a new workout (throws WorkoutSaveError) rather than
 * quietly dropping the oldest one. Changing an existing workout always works.
 */
export function upsertWorkout(saved: StructuredWorkout[], workout: StructuredWorkout, now: number = Date.now()): StructuredWorkout[] {
  const { builtIn: _builtIn, ...clean } = workout;
  const existing = saved.find((w) => w.id === workout.id);
  const next: StructuredWorkout = { ...clean, createdAt: existing?.createdAt ?? (clean.createdAt || now), updatedAt: now };
  if (existing) return saved.map((w) => (w.id === workout.id ? next : w));
  if (saved.length >= MAX_SAVED_WORKOUTS) throw new WorkoutSaveError(LIBRARY_FULL_MESSAGE);
  return [next, ...saved];
}

export function removeWorkout(saved: StructuredWorkout[], id: string): StructuredWorkout[] {
  return saved.filter((w) => w.id !== id);
}
