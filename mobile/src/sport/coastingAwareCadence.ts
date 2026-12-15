// Bike readings are not like running readings: riders stop pedalling all
// the time (downhill, at a red light, into a corner) and that is not a
// mistake to be coached. This small reducer sits between the crank sensor
// and the coach and decides which readings the coach is allowed to see.
//
// Rules:
//  1. Coasting (rpm 0, or the sensor's `coasting` flag) never produces a
//     cue. No "Spin faster" while freewheeling downhill.
//  2. After coasting, the rider must pedal for a few seconds before cues
//     come back, so the spin-up from a stop light isn't nagged either.
//  3. The rpm handed to the coach is the median of the last few readings,
//     so one odd packet can't trigger a cue.
//
// Pure: no timers, no React. Give it each reading plus the time; it gives
// back the new state.

export type BikePhase =
  /** Not pedalling (or no reading yet). */
  | 'coasting'
  /** Pedalling again, but not for long enough to coach yet. */
  | 'settling'
  /** Pedalling steadily: cues allowed. */
  | 'pedalling';

export type BikeCadenceOptions = {
  /** Seconds of non-stop pedalling before cues resume, in ms. */
  resumeAfterMs: number;
  /** How many recent readings the median looks at. */
  medianWindow: number;
  /** Below this the rider counts as not pedalling. */
  minPedallingRpm: number;
  /** A gap this long between readings means the sensor dropped out: start over. */
  staleAfterMs: number;
};

export const DEFAULT_BIKE_CADENCE_OPTIONS: BikeCadenceOptions = {
  resumeAfterMs: 5_000,
  medianWindow: 5,
  // The sensor itself reports 0 below about 20 rpm (3 s between crank turns).
  minPedallingRpm: 20,
  // The sensor module sends at least one event a second.
  staleAfterMs: 5_000,
};

export type BikeCadenceState = {
  phase: BikePhase;
  /** Recent pedalling readings, oldest first (at most medianWindow). */
  recent: readonly number[];
  /** When this stretch of pedalling started; null while coasting. */
  pedallingSinceMs: number | null;
  /** When the last reading of any kind arrived; null before the first. */
  lastReadingAtMs: number | null;
  /** Smoothed rpm to SHOW (0 while coasting, null before any reading). */
  displayRpm: number | null;
  /**
   * Smoothed rpm to COACH with: a number only in the 'pedalling' phase.
   * null means "give the coach no reading" (and reset its streaks).
   */
  cueRpm: number | null;
};

export type BikeCadenceReading = { rpm: number; coasting?: boolean };

export function initialBikeCadenceState(): BikeCadenceState {
  return { phase: 'coasting', recent: [], pedallingSinceMs: null, lastReadingAtMs: null, displayRpm: null, cueRpm: null };
}

/** Middle value (average of the two middle values for an even count). Empty gives null. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Feed one sensor reading in; get the next state back. Does not change `state`. */
export function bikeCadenceReducer(
  state: BikeCadenceState,
  reading: BikeCadenceReading,
  nowMs: number,
  options: BikeCadenceOptions = DEFAULT_BIKE_CADENCE_OPTIONS,
): BikeCadenceState {
  const rpm = Number.isFinite(reading.rpm) ? reading.rpm : 0;
  const isCoasting = reading.coasting === true || rpm < options.minPedallingRpm;

  if (isCoasting) {
    return { phase: 'coasting', recent: [], pedallingSinceMs: null, lastReadingAtMs: nowMs, displayRpm: 0, cueRpm: null };
  }

  // A long silence (sensor out of range, app asleep) breaks the stretch:
  // the old readings say nothing about now.
  const stale = state.lastReadingAtMs != null && nowMs - state.lastReadingAtMs > options.staleAfterMs;
  const continuing = state.pedallingSinceMs != null && !stale;

  const pedallingSinceMs = continuing ? state.pedallingSinceMs! : nowMs;
  const window = Math.max(1, Math.floor(options.medianWindow));
  const recent = [...(continuing ? state.recent : []), rpm].slice(-window);
  const smoothed = Math.round(median(recent)!);
  const settled = nowMs - pedallingSinceMs >= options.resumeAfterMs;

  return {
    phase: settled ? 'pedalling' : 'settling',
    recent,
    pedallingSinceMs,
    lastReadingAtMs: nowMs,
    displayRpm: smoothed,
    cueRpm: settled ? smoothed : null,
  };
}

/**
 * Call on a timer (or before reading the state) so a sensor that goes
 * completely silent doesn't leave the last rpm on screen for ever.
 */
export function bikeCadenceTick(
  state: BikeCadenceState,
  nowMs: number,
  options: BikeCadenceOptions = DEFAULT_BIKE_CADENCE_OPTIONS,
): BikeCadenceState {
  if (state.lastReadingAtMs == null || nowMs - state.lastReadingAtMs <= options.staleAfterMs) return state;
  if (state.displayRpm == null) return state; // already cleared
  return { ...initialBikeCadenceState(), lastReadingAtMs: state.lastReadingAtMs };
}

/** Runs a whole timeline through the reducer (tests, and replaying a ride). */
export function reduceBikeTimeline(
  timeline: readonly (BikeCadenceReading & { atMs: number })[],
  options: BikeCadenceOptions = DEFAULT_BIKE_CADENCE_OPTIONS,
): BikeCadenceState[] {
  const states: BikeCadenceState[] = [];
  let state = initialBikeCadenceState();
  for (const r of timeline) {
    state = bikeCadenceReducer(state, r, r.atMs, options);
    states.push(state);
  }
  return states;
}
