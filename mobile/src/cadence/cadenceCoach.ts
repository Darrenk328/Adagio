// The one place that decides when a runner gets a coaching cue. Spoken
// nudges, Pulse Mode haptics and the on-screen cue banner all listen to the
// same decisions, so they can never disagree. Pure (no React, no timers) so
// it can be exercised outside the app.

/** 'faster' / 'slower': off target. 'onTarget': back in range after one of those. */
export type CoachCue = 'faster' | 'slower' | 'onTarget';

// 3+ consecutive drifting readings before cueing, and never more than once
// per ~25 s even if drift persists. Starting defaults per the original
// nudge plan; expect to tune both after real on-run testing.
export const CONSECUTIVE_DRIFT_THRESHOLD = 3;
export const MIN_CUE_INTERVAL_MS = 25_000;
/** In-range readings in a row before "back on target", so one lucky reading doesn't count. */
export const BACK_ON_TARGET_READINGS = 2;
/** Below this the runner is standing or walking (Garmin reports 0 at a stoplight): no cues. */
export const MIN_RUNNING_CADENCE = 60;
/** "On pace" band for pace coaching, seconds per mile/km (same as the live card). */
export const PACE_TOLERANCE_SEC = 15;

/**
 * What the coach compares. Cadence: value = spm. Pace: value = −seconds per
 * unit (negated so that "higher = faster" holds for both, and a value below
 * target always means "speed up").
 */
export type CoachMetric = { value: number; target: number; tolerance: number };

export type CoachState = {
  driftCount: number;
  inRangeCount: number;
  lastCueAt: number;
  /** Set after a faster/slower cue until the runner is back in range. */
  awaitingReturn: boolean;
};

export function initialCoachState(): CoachState {
  return { driftCount: 0, inRangeCount: 0, lastCueAt: 0, awaitingReturn: false };
}

/**
 * Feeds one reading in (see CoachMetric; called with cadence or −pace);
 * returns the cue to give now, if any. Mutates `state`.
 */
export function coachReading(
  state: CoachState,
  cadence: number,
  target: number,
  tolerance: number,
  now: number,
): CoachCue | null {
  const diff = cadence - target;

  if (Math.abs(diff) <= tolerance) {
    state.driftCount = 0;
    state.inRangeCount += 1;
    if (state.awaitingReturn && state.inRangeCount >= BACK_ON_TARGET_READINGS) {
      state.awaitingReturn = false;
      return 'onTarget';
    }
    return null;
  }

  state.inRangeCount = 0;
  state.driftCount += 1;
  if (state.driftCount < CONSECUTIVE_DRIFT_THRESHOLD) return null;
  if (now - state.lastCueAt < MIN_CUE_INTERVAL_MS) return null;

  state.lastCueAt = now;
  state.driftCount = 0;
  state.awaitingReturn = true;
  return diff < 0 ? 'faster' : 'slower';
}

/** Readings stop counting (paused, no data, target cleared): start the streaks over. */
export function resetStreaks(state: CoachState): void {
  state.driftCount = 0;
  state.inRangeCount = 0;
}

// ---------------------------------------------------------------------------
// Visual zone: what colour the screen shows right now. Separate from cues
// (which are throttled) so the screen always reflects the latest readings,
// with a little hysteresis so it doesn't flicker at the edge of the range.

export type CadenceZone = 'none' | 'onTarget' | 'tooSlow' | 'tooFast';

/** Readings in a new zone before the screen changes colour. */
export const ZONE_CHANGE_READINGS = 2;

export type ZoneState = { zone: CadenceZone; candidate: CadenceZone; candidateCount: number };

export function initialZoneState(): ZoneState {
  return { zone: 'none', candidate: 'none', candidateCount: 0 };
}

export function zoneFor(cadence: number, target: number, tolerance: number): CadenceZone {
  const diff = cadence - target;
  if (Math.abs(diff) <= tolerance) return 'onTarget';
  return diff < 0 ? 'tooSlow' : 'tooFast';
}

/** Returns the (possibly unchanged) zone after this reading. Mutates `state`. */
export function zoneReading(state: ZoneState, cadence: number, target: number, tolerance: number): CadenceZone {
  const next = zoneFor(cadence, target, tolerance);
  if (next === state.zone) {
    state.candidate = next;
    state.candidateCount = 0;
    return state.zone;
  }
  // First reading ever: show it straight away rather than sitting on "none".
  if (state.zone === 'none') {
    state.zone = next;
    state.candidate = next;
    state.candidateCount = 0;
    return state.zone;
  }
  if (next === state.candidate) {
    state.candidateCount += 1;
  } else {
    state.candidate = next;
    state.candidateCount = 1;
  }
  if (state.candidateCount >= ZONE_CHANGE_READINGS) {
    state.zone = next;
    state.candidateCount = 0;
  }
  return state.zone;
}
