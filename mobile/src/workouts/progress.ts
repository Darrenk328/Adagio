/**
 * Where is the runner in the workout right now?
 *
 * `workoutProgress` is a pure function: give it the flat step list, the
 * totals so far (active seconds and metres) and the small state object it
 * handed back last time, and it tells you the current step, how much is
 * left, and how far through the whole workout you are.
 *
 * Why a state object at all? A time step ends by the clock, but a distance
 * step ends whenever the runner has covered its length, so where step 4
 * begins depends on how fast steps 1-3 were run. The state remembers "the
 * clock and the distance when the current step began". It holds totals
 * only (never wall-clock times), so pausing is safe: while paused the
 * totals don't change, and neither does the answer.
 */
import { DEFAULT_PACE_SEC_PER_KM, estimateStepSeconds, type WorkoutStep } from './model';

export type ProgressTotals = {
  /** Active (un-paused) seconds since the workout began. */
  elapsedSec: number;
  /** Metres covered since the workout began. */
  distanceMeters: number;
};

export type ProgressState = {
  stepIndex: number;
  /** Totals at the moment the current step began. */
  stepStartElapsedSec: number;
  stepStartDistanceMeters: number;
};

export type WorkoutProgress<S extends WorkoutStep = WorkoutStep> = {
  /** Index of the current step. Equals `steps.length` once the workout is finished. */
  stepIndex: number;
  /** The current step, or null when finished. */
  step: S | null;
  /** Which unit stepElapsed / stepRemaining are in. */
  unit: 'seconds' | 'meters';
  stepElapsed: number;
  stepRemaining: number;
  /** 0 to 1 through the current step. */
  stepFraction: number;
  /** 0 to 1 through the whole workout (distance steps weighted by their estimated time). */
  overallFraction: number;
  finished: boolean;
  nextStep: S | null;
  /** Keep this and pass it back in next time. */
  state: ProgressState;
};

export function initialProgressState(): ProgressState {
  return { stepIndex: 0, stepStartElapsedSec: 0, stepStartDistanceMeters: 0 };
}

function num(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function stepLength(step: WorkoutStep): number {
  const raw = step.duration.type === 'time' ? step.duration.seconds : step.duration.meters;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function workoutProgress<S extends WorkoutStep>(
  steps: readonly S[],
  totals: ProgressTotals,
  previous: ProgressState = initialProgressState(),
  options: { paceSecPerKm?: number } = {},
): WorkoutProgress<S> {
  const elapsed = num(totals.elapsedSec);
  const distance = num(totals.distanceMeters);

  let index = Math.min(steps.length, Math.max(0, Math.floor(num(previous.stepIndex))));
  // If the totals went backwards (a GPS reset, say), never let "since the
  // step began" go negative: treat the step as starting at the new total.
  let startElapsed = Math.min(num(previous.stepStartElapsedSec), elapsed);
  let startDistance = Math.min(num(previous.stepStartDistanceMeters), distance);

  // Move forward past every step that is complete. A step that reaches its
  // exact length is complete (at 60.0 s of a 60 s step you are in the next
  // one). Zero-length or broken steps are skipped straight away, so they can
  // never trap the workout or divide by zero. The loop always ends because
  // `index` only goes up.
  while (index < steps.length) {
    const step = steps[index];
    const length = stepLength(step);
    if (step.duration.type === 'time') {
      if (elapsed - startElapsed < length) break;
      // The next step starts exactly when this one's time ran out, so a late
      // tick doesn't make the workout drift. We can't know the distance at
      // that exact instant, so "now" is the best answer.
      startElapsed += length;
      startDistance = distance;
    } else {
      if (distance - startDistance < length) break;
      startDistance += length;
      startElapsed = elapsed;
    }
    index += 1;
  }

  const state: ProgressState = { stepIndex: index, stepStartElapsedSec: startElapsed, stepStartDistanceMeters: startDistance };

  if (index >= steps.length) {
    return {
      stepIndex: steps.length,
      step: null,
      unit: 'seconds',
      stepElapsed: 0,
      stepRemaining: 0,
      stepFraction: 1,
      overallFraction: 1,
      finished: true,
      nextStep: null,
      state,
    };
  }

  const step = steps[index];
  const length = stepLength(step); // > 0 here: zero-length steps were skipped above
  const isTime = step.duration.type === 'time';
  const stepElapsed = Math.min(length, isTime ? elapsed - startElapsed : distance - startDistance);
  const stepFraction = clamp01(stepElapsed / length);

  // Overall: each step counts for its (estimated) time, so a mixed workout
  // still gets one sensible bar. For time-only workouts this is exactly
  // elapsed / total.
  const pace = options.paceSecPerKm ?? DEFAULT_PACE_SEC_PER_KM;
  let done = 0;
  let total = 0;
  steps.forEach((s, i) => {
    const weight = estimateStepSeconds(s, pace);
    total += weight;
    if (i < index) done += weight;
    else if (i === index) done += weight * stepFraction;
  });

  return {
    stepIndex: index,
    step,
    unit: isTime ? 'seconds' : 'meters',
    stepElapsed,
    stepRemaining: length - stepElapsed,
    stepFraction,
    overallFraction: total > 0 ? clamp01(done / total) : 0,
    finished: false,
    nextStep: steps[index + 1] ?? null,
    state,
  };
}
