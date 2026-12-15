/**
 * Structured workouts: the data model and the pure helpers around it.
 *
 * A structured workout is a named list of steps ("warm up 5 minutes, then
 * 6 x 1 minute fast / 2 minutes easy, then cool down"). Each step lasts a
 * set time OR a set distance, and may have a cadence target.
 *
 * Nothing in this file touches React, the phone or the clock, so all of it
 * can be tested with Jest.
 */
import type { Segment } from '../types/workout';

// ---- Types ----

export type StepKind = 'warmup' | 'work' | 'recovery' | 'cooldown';
export type Sport = 'run' | 'bike';
/** Which distance unit to show: miles or kilometres (same as PaceUnit elsewhere). */
export type DistanceUnits = 'mi' | 'km';

export type StepDuration = { type: 'time'; seconds: number } | { type: 'distance'; meters: number };

/**
 * Filled in by expandSteps() only: says which round of a repeat block this
 * copy of the step belongs to ("round 2 of 6"). Never saved to disk.
 */
export type RepeatGroupInfo = { blockId: string; round: number; of: number };

export type WorkoutStep = {
  id: string;
  kind: StepKind;
  /** Optional custom name ("Hill"). When missing, a name is made from `kind`. */
  label?: string;
  duration: StepDuration;
  /** Steps (or pedal turns) per minute to aim for. null = "no target, easy". */
  cadenceTarget: number | null;
  /** How far off target is still "on target" for this step, if different from the runner's usual. */
  toleranceOverride?: number;
  repeatGroup?: RepeatGroupInfo;
};

/** "Do these steps N times." Kept simple: a repeat can't contain another repeat. */
export type RepeatBlock = { type: 'repeat'; id: string; times: number; steps: WorkoutStep[] };

/** One row of a workout: a plain step, or a repeat block. */
export type WorkoutItem = WorkoutStep | RepeatBlock;

export type StructuredWorkout = {
  id: string;
  name: string;
  description: string;
  sport: Sport;
  steps: WorkoutItem[];
  /** True for the sample workouts that ship with the app (can't be deleted). */
  builtIn?: boolean;
  /** Unix ms. */
  createdAt: number;
  updatedAt: number;
};

/**
 * A step after repeats have been flattened out. `index` is its place in the
 * flat list; `interval` numbers the "work" steps ("Interval 3 of 6").
 */
export type ExpandedStep = WorkoutStep & {
  /** The id of the step this was copied from (the `id` here is made unique per round). */
  sourceId: string;
  index: number;
  interval?: { number: number; of: number };
};

export function isRepeatBlock(item: WorkoutItem): item is RepeatBlock {
  return (item as RepeatBlock).type === 'repeat';
}

// ---- Limits (used by validation and by the editor) ----

export const LIMITS = {
  maxStepSeconds: 6 * 60 * 60,
  maxStepMeters: 100_000,
  minRepeat: 2,
  maxRepeat: 50,
  maxExpandedSteps: 200,
  maxNameLength: 60,
  cadence: { run: { min: 100, max: 240 }, bike: { min: 30, max: 160 } },
  tolerance: { min: 1, max: 30 },
} as const;

/** Used to guess how long a distance step takes when no pace is given: 6:00 per km, an easy jog. */
export const DEFAULT_PACE_SEC_PER_KM = 360;
export const METERS_PER_MILE = 1609.344;

// ---- Ids ----

export function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---- Expanding repeats ----

/** A whole number of repeats we can safely loop over, even if the data is odd. */
function safeTimes(times: number): number {
  if (!Number.isFinite(times)) return 1;
  return Math.max(1, Math.min(LIMITS.maxRepeat, Math.floor(times)));
}

/**
 * Flattens a workout into the plain list of steps the runner actually does,
 * in order. A repeat of 6 x (fast, easy) becomes 12 steps. Each copy gets its
 * own id and remembers which round it is.
 */
export function expandSteps(workout: Pick<StructuredWorkout, 'steps'>): ExpandedStep[] {
  const flat: Omit<ExpandedStep, 'index' | 'interval'>[] = [];
  for (const item of workout.steps) {
    if (isRepeatBlock(item)) {
      const times = safeTimes(item.times);
      for (let round = 1; round <= times; round++) {
        for (const step of item.steps) {
          flat.push({
            ...step,
            id: `${step.id}#${round}`,
            sourceId: step.id,
            repeatGroup: { blockId: item.id, round, of: times },
          });
        }
      }
    } else {
      const { repeatGroup: _ignored, ...plain } = item;
      flat.push({ ...plain, sourceId: item.id });
    }
  }
  const workCount = flat.filter((s) => s.kind === 'work').length;
  let workSeen = 0;
  return flat.map((step, index) => {
    if (step.kind !== 'work') return { ...step, index };
    workSeen += 1;
    return { ...step, index, interval: { number: workSeen, of: workCount } };
  });
}

// ---- Totals ----

function validLength(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** How many seconds a step takes. Distance steps are a guess from the pace. */
export function estimateStepSeconds(step: Pick<WorkoutStep, 'duration'>, paceSecPerKm = DEFAULT_PACE_SEC_PER_KM): number {
  if (step.duration.type === 'time') return validLength(step.duration.seconds);
  const pace = Number.isFinite(paceSecPerKm) && paceSecPerKm > 0 ? paceSecPerKm : DEFAULT_PACE_SEC_PER_KM;
  return (validLength(step.duration.meters) / 1000) * pace;
}

/**
 * Total time for the workout, in whole seconds. Exact for time-only
 * workouts; for distance steps it is an estimate from `paceSecPerKm`.
 */
export function estimateTotalSeconds(workout: Pick<StructuredWorkout, 'steps'>, paceSecPerKm = DEFAULT_PACE_SEC_PER_KM): number {
  return Math.round(expandSteps(workout).reduce((sum, step) => sum + estimateStepSeconds(step, paceSecPerKm), 0));
}

export function hasDistanceSteps(workout: Pick<StructuredWorkout, 'steps'>): boolean {
  return expandSteps(workout).some((s) => s.duration.type === 'distance');
}

/**
 * Distance we know for sure: the sum of the distance steps. `allKnown` is
 * true only when every step is a distance step (time steps cover an unknown
 * distance, because that depends on how fast the runner goes).
 */
export function totalDistance(workout: Pick<StructuredWorkout, 'steps'>): { knownMeters: number; allKnown: boolean } {
  const steps = expandSteps(workout);
  let knownMeters = 0;
  let allKnown = steps.length > 0;
  for (const step of steps) {
    if (step.duration.type === 'distance') knownMeters += validLength(step.duration.meters);
    else allKnown = false;
  }
  return { knownMeters, allKnown };
}

// ---- Formatting ----

/** "1:05" or "1:02:05": a running clock. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** "5 min", "1 min 30 s", "45 s", "1 h 5 min": short, for cards and lists. */
export function formatDurationShort(totalSeconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} h`);
  if (m > 0) parts.push(`${m} min`);
  if (sec > 0 && h === 0) parts.push(`${sec} s`);
  return parts.length > 0 ? parts.join(' ') : '0 s';
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** "5 minutes", "1 minute 30 seconds": full words, for speech and VoiceOver. */
export function formatDurationSpoken(totalSeconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(plural(h, 'hour'));
  if (m > 0) parts.push(plural(m, 'minute'));
  if (sec > 0 && h === 0) parts.push(plural(sec, 'second'));
  return parts.length > 0 ? parts.join(' ') : '0 seconds';
}

/** Trims "1.50" to "1.5" and "2.00" to "2". */
function trimNumber(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

/** "400 m", "1.5 km", "0.25 mi". Kilometre users see metres under 1 km, like a track. */
export function formatDistance(meters: number, units: DistanceUnits): string {
  const m = Math.max(0, Number.isFinite(meters) ? meters : 0);
  if (units === 'mi') return `${trimNumber(m / METERS_PER_MILE, 2)} mi`;
  if (m < 1000) return `${Math.round(m)} m`;
  return `${trimNumber(m / 1000, 2)} km`;
}

/** "400 metres", "1.5 kilometres", "0.25 miles": full words, for speech and VoiceOver. */
export function formatDistanceSpoken(meters: number, units: DistanceUnits): string {
  const m = Math.max(0, Number.isFinite(meters) ? meters : 0);
  if (units === 'mi') {
    const miles = Number((m / METERS_PER_MILE).toFixed(2));
    return `${miles} ${miles === 1 ? 'mile' : 'miles'}`;
  }
  if (m < 1000) {
    const metres = Math.round(m);
    return `${metres} ${metres === 1 ? 'metre' : 'metres'}`;
  }
  const km = Number((m / 1000).toFixed(2));
  return `${km} ${km === 1 ? 'kilometre' : 'kilometres'}`;
}

export function formatStepLength(duration: StepDuration, units: DistanceUnits): string {
  return duration.type === 'time' ? formatDurationShort(duration.seconds) : formatDistance(duration.meters, units);
}

function spokenStepLength(duration: StepDuration, units: DistanceUnits): string {
  return duration.type === 'time' ? formatDurationSpoken(duration.seconds) : formatDistanceSpoken(duration.meters, units);
}

export function cadenceUnit(sport: Sport): string {
  return sport === 'bike' ? 'rpm' : 'spm';
}

function spokenCadenceUnit(sport: Sport): string {
  return sport === 'bike' ? 'revolutions per minute' : 'steps per minute';
}

export const KIND_NAME: Record<StepKind, string> = {
  warmup: 'Warm-up',
  work: 'Interval',
  recovery: 'Recovery',
  cooldown: 'Cool-down',
};

/**
 * The name of a step: "Warm-up", "Interval 3 of 6", "Recovery".
 * A custom label wins ("Hill"), and inside a repeat it gets its round
 * ("Hill 2 of 4"). Plain steps (not yet expanded) just get the kind name.
 */
export function stepLabel(step: WorkoutStep | ExpandedStep): string {
  const custom = step.label?.trim();
  if (custom) {
    return step.repeatGroup && step.kind === 'work'
      ? `${custom} ${step.repeatGroup.round} of ${step.repeatGroup.of}`
      : custom;
  }
  if (step.kind === 'work') {
    const interval = (step as ExpandedStep).interval;
    // A workout with one long "work" step ("20 minutes steady") isn't really intervals.
    if (interval && interval.of === 1) return 'Main set';
    if (interval) return `Interval ${interval.number} of ${interval.of}`;
  }
  return KIND_NAME[step.kind];
}

/** For the screen: "1 min at 178 spm", "5 min, easy", "400 m at 180 spm". */
export function describeStep(step: WorkoutStep, units: DistanceUnits, sport: Sport = 'run'): string {
  const length = formatStepLength(step.duration, units);
  if (step.cadenceTarget === null) return `${length}, easy`;
  return `${length} at ${Math.round(step.cadenceTarget)} ${cadenceUnit(sport)}`;
}

/**
 * describeStep for VoiceOver, in full words so nothing is spelled out letter
 * by letter: "1 minute at 178 steps per minute", "5 minutes, easy".
 */
export function describeStepSpoken(step: WorkoutStep, units: DistanceUnits, sport: Sport = 'run'): string {
  const length = spokenStepLength(step.duration, units);
  if (step.cadenceTarget === null) return `${length}, easy`;
  return `${length} at ${Math.round(step.cadenceTarget)} ${spokenCadenceUnit(sport)}`;
}

/** How a step name is said out loud ("Cool-down" reads better as "Cool down"). */
function spokenLabel(step: WorkoutStep | ExpandedStep): string {
  if (step.label?.trim()) return stepLabel(step);
  if (step.kind === 'warmup') return 'Warm up';
  if (step.kind === 'cooldown') return 'Cool down';
  return stepLabel(step);
}

/**
 * What the app says when a step starts:
 *   "Interval 2 of 6. 2 minutes at 178 steps per minute."
 *   "Cool down. 5 minutes, easy."
 * Pass `next` to also say what comes after: "... Next: recovery, 2 minutes."
 * Written as full words (no "spm", no "min") so the voice reads it properly.
 */
export function spokenStepCue(
  step: WorkoutStep | ExpandedStep,
  next?: WorkoutStep | ExpandedStep | null,
  options: { units?: DistanceUnits; sport?: Sport } = {},
): string {
  const units = options.units ?? 'km';
  const sport = options.sport ?? 'run';
  const length = spokenStepLength(step.duration, units);
  const target =
    step.cadenceTarget === null ? `${length}, easy.` : `${length} at ${Math.round(step.cadenceTarget)} ${spokenCadenceUnit(sport)}.`;
  let cue = `${spokenLabel(step)}. ${target}`;
  if (next) {
    const nextName = spokenLabel(next);
    cue += ` Next: ${nextName.charAt(0).toLowerCase()}${nextName.slice(1)}, ${spokenStepLength(next.duration, units)}.`;
  }
  return cue;
}

/**
 * One line that describes the whole workout in words, for cards and as the
 * text alternative to the coloured step strip:
 *   "Warm-up 5 min, 6 × (Interval 1 min, Recovery 2 min), Cool-down 5 min"
 */
export function summariseShape(workout: Pick<StructuredWorkout, 'steps'>, units: DistanceUnits): string {
  const one = (s: WorkoutStep) => `${s.label?.trim() || KIND_NAME[s.kind]} ${formatStepLength(s.duration, units)}`;
  return workout.steps
    .map((item) => (isRepeatBlock(item) ? `${safeTimes(item.times)} × (${item.steps.map(one).join(', ')})` : one(item)))
    .join(', ');
}

// ---- Validation ----

export type ValidationIssue = {
  /** Which step or repeat block the problem is in (missing = the workout itself). */
  itemId?: string;
  field: 'name' | 'steps' | 'duration' | 'cadence' | 'tolerance' | 'repeat';
  /** Plain English, ready to show under the field. */
  message: string;
};

function validateStep(step: WorkoutStep, sport: Sport, issues: ValidationIssue[]) {
  const d = step.duration;
  if (d.type === 'time') {
    if (!Number.isFinite(d.seconds) || d.seconds <= 0) {
      issues.push({ itemId: step.id, field: 'duration', message: 'Enter a time longer than zero, like 1:30.' });
    } else if (d.seconds > LIMITS.maxStepSeconds) {
      issues.push({ itemId: step.id, field: 'duration', message: 'A step can be 6 hours at most.' });
    }
  } else if (!Number.isFinite(d.meters) || d.meters <= 0) {
    issues.push({ itemId: step.id, field: 'duration', message: 'Enter a distance longer than zero.' });
  } else if (d.meters > LIMITS.maxStepMeters) {
    issues.push({ itemId: step.id, field: 'duration', message: 'A step can be 100 km at most.' });
  }

  if (step.cadenceTarget !== null) {
    const { min, max } = LIMITS.cadence[sport];
    if (!Number.isFinite(step.cadenceTarget) || step.cadenceTarget < min || step.cadenceTarget > max) {
      issues.push({
        itemId: step.id,
        field: 'cadence',
        message: `Enter a cadence between ${min} and ${max} ${cadenceUnit(sport)}, or turn the target off.`,
      });
    }
  }

  if (step.toleranceOverride !== undefined) {
    const { min, max } = LIMITS.tolerance;
    if (!Number.isFinite(step.toleranceOverride) || step.toleranceOverride < min || step.toleranceOverride > max) {
      issues.push({ itemId: step.id, field: 'tolerance', message: `Tolerance must be between ${min} and ${max}.` });
    }
  }
}

/** Checks a workout before saving or starting it. `ok` is true when there is nothing to fix. */
export function validateWorkout(workout: StructuredWorkout): { ok: boolean; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const name = workout.name.trim();
  if (!name) issues.push({ field: 'name', message: 'Give the workout a name.' });
  else if (name.length > LIMITS.maxNameLength) {
    issues.push({ field: 'name', message: `Keep the name under ${LIMITS.maxNameLength} characters.` });
  }

  if (workout.steps.length === 0) issues.push({ field: 'steps', message: 'Add at least one step.' });

  let expandedCount = 0;
  for (const item of workout.steps) {
    if (isRepeatBlock(item)) {
      const timesOk = Number.isInteger(item.times) && item.times >= LIMITS.minRepeat && item.times <= LIMITS.maxRepeat;
      if (!timesOk) {
        issues.push({
          itemId: item.id,
          field: 'repeat',
          message: `Repeat between ${LIMITS.minRepeat} and ${LIMITS.maxRepeat} times.`,
        });
      }
      if (item.steps.length === 0) {
        issues.push({ itemId: item.id, field: 'repeat', message: 'A repeat needs at least one step inside it.' });
      }
      item.steps.forEach((s) => validateStep(s, workout.sport, issues));
      expandedCount += item.steps.length * safeTimes(item.times);
    } else {
      validateStep(item, workout.sport, issues);
      expandedCount += 1;
    }
  }
  if (expandedCount > LIMITS.maxExpandedSteps) {
    issues.push({
      field: 'steps',
      message: `This workout has ${expandedCount} steps once repeats are counted. Keep it to ${LIMITS.maxExpandedSteps} or fewer.`,
    });
  }
  return { ok: issues.length === 0, issues };
}

// ---- Running on today's engine ----

export type ToSegmentsResult =
  | {
      ok: true;
      segments: Segment[];
      /** Things today's engine will quietly ignore or change; worth telling the runner. */
      warnings: string[];
    }
  | { ok: false; reason: 'empty'; message: string };

/**
 * Converts a workout into the `Segment[]` that useWorkoutEngine runs.
 *
 * - Timed steps become timed segments.
 * - Distance steps become segments that end by distance (the engine uses
 *   phone GPS or the watch's distance). They also carry an estimated time,
 *   which the engine falls back to when it has no distance at all.
 * - "No target, easy" steps are marked `easy`: no speed up / slow down
 *   cues. `easyCadence` (the runner's usual cadence) is only what the
 *   metronome plays during them.
 * - A step's own tolerance is carried through.
 */
export function toSegments(
  workout: StructuredWorkout,
  options: { easyCadence: number; paceSecPerKm?: number },
): ToSegmentsResult {
  const steps = expandSteps(workout);
  if (steps.length === 0) {
    return { ok: false, reason: 'empty', message: 'This workout has no steps yet.' };
  }
  const pace = options.paceSecPerKm && options.paceSecPerKm > 0 ? options.paceSecPerKm : DEFAULT_PACE_SEC_PER_KM;
  const warnings: string[] = [];
  const distanceCount = steps.filter((s) => s.duration.type === 'distance').length;
  if (distanceCount > 0) {
    warnings.push(
      `${plural(distanceCount, 'step')} ${distanceCount === 1 ? 'is' : 'are'} measured by distance, which needs GPS (iPhone location or a watch). ` +
        'Without it, those steps run for an estimated time.',
    );
  }
  const segments: Segment[] = steps.map((step) => {
    const segment: Segment = {
      id: step.id,
      label: stepLabel(step),
      durationSec:
        step.duration.type === 'time'
          ? Math.max(1, Math.round(step.duration.seconds))
          : Math.max(1, Math.round((step.duration.meters / 1000) * pace)),
      target: Math.round(step.cadenceTarget ?? options.easyCadence),
    };
    if (step.duration.type === 'distance') segment.distanceMeters = step.duration.meters;
    if (step.cadenceTarget === null) segment.easy = true;
    if (step.toleranceOverride !== undefined) segment.tolerance = step.toleranceOverride;
    return segment;
  });
  return { ok: true, segments, warnings };
}
