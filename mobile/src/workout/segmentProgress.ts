import type { Segment } from '../types/workout';

/** What the engine remembers about the segment it is in. */
export type SegmentClock = {
  index: number;
  /** Seconds spent in this segment so far. */
  elapsedSec: number;
  /** Total distance (metres) when this segment began; null if no distance was known then. */
  startDistance: number | null;
  /** Every segment is done. */
  complete: boolean;
};

export function initialSegmentClock(distance: number | null = null): SegmentClock {
  return { index: 0, elapsedSec: 0, startDistance: distance, complete: false };
}

export type SegmentView = {
  /** Seconds left (timed segments, and distance segments running on their time estimate). */
  remainingSec: number;
  /** Metres left, for a distance segment that has a distance to measure with; otherwise null. */
  remainingMeters: number | null;
};

/** Whether this segment is being measured by distance right now. */
function byDistance(segment: Segment, clock: SegmentClock, distance: number | null): boolean {
  return segment.distanceMeters != null && distance != null && clock.startDistance != null;
}

/** Less than this covered by the time the estimate is up = the distance isn't working. */
export const STALLED_METERS = 10;
/** A distance step ends after this many times its estimated time, however little was covered. */
export const MAX_ESTIMATE_FACTOR = 6; // the estimate is an easy jog (6:00 per km), so 6x still covers a slow walk

/**
 * Coming back from a pause: distance covered while paused (walking to a
 * crossing) must not count towards the current segment.
 */
export function resumeSegment(clock: SegmentClock, distanceAtPause: number | null, distanceNow: number | null): SegmentClock {
  if (clock.startDistance == null || distanceAtPause == null || distanceNow == null) return clock;
  const moved = distanceNow - distanceAtPause;
  return moved > 0 ? { ...clock, startDistance: clock.startDistance + moved } : clock;
}

/**
 * One second of a running workout: moves the segment clock on, and to the
 * next segment when this one is finished.
 *
 * - A timed segment ends by the clock.
 * - A distance segment ends when the distance covered since it began
 *   reaches its length. `distance` is the run's total so far (phone GPS or
 *   the watch). If there is no distance at all, the segment ends after its
 *   estimated time instead, so a workout never gets stuck.
 * - A distance reading that jumps backwards (GPS reset) never counts as
 *   negative progress.
 *
 * Pure: the same inputs always give the same answer, and it is not called
 * while the workout is paused, so pausing changes nothing.
 */
export function tickSegment(segments: readonly Segment[], clock: SegmentClock, distance: number | null): SegmentClock {
  if (clock.complete || segments.length === 0) return clock;
  const segment = segments[clock.index];
  if (!segment) return { ...clock, complete: true };

  // Distance became available part-way through: start measuring from here.
  // A total that dropped below where this segment began (the watch app
  // restarted, or the source changed) starts the measuring again from there.
  let startDistance = clock.startDistance ?? distance;
  if (startDistance != null && distance != null && distance < startDistance) startDistance = distance;
  const next: SegmentClock = { ...clock, elapsedSec: clock.elapsedSec + 1, startDistance };

  let finished: boolean;
  if (byDistance(segment, next, distance)) {
    const covered = Math.max(0, distance! - next.startDistance!);
    finished =
      covered >= segment.distanceMeters! ||
      // The distance isn't moving at all (treadmill, no GPS signal): fall back to the time estimate.
      (covered < STALLED_METERS && next.elapsedSec >= segment.durationSec) ||
      // Whatever happens, a step never lasts more than a few times its estimate.
      next.elapsedSec >= segment.durationSec * MAX_ESTIMATE_FACTOR;
  } else {
    finished = next.elapsedSec >= segment.durationSec;
  }
  if (!finished) return next;

  const nextIndex = clock.index + 1;
  if (nextIndex >= segments.length) return { ...next, complete: true };
  return { index: nextIndex, elapsedSec: 0, startDistance: distance, complete: false };
}

/** What to show for the current segment. */
export function viewSegment(segments: readonly Segment[], clock: SegmentClock, distance: number | null): SegmentView {
  const segment = segments[clock.index];
  if (!segment || clock.complete) return { remainingSec: 0, remainingMeters: null };
  if (byDistance(segment, clock, distance)) {
    const covered = Math.max(0, distance! - clock.startDistance!);
    const remainingMeters = Math.max(0, segment.distanceMeters! - covered);
    // A rough time, from how fast this segment has gone so far (or its estimate).
    const speed = clock.elapsedSec > 5 && covered > 5 ? covered / clock.elapsedSec : segment.distanceMeters! / segment.durationSec;
    return { remainingSec: Math.max(0, Math.round(remainingMeters / speed)), remainingMeters };
  }
  return { remainingSec: Math.max(0, segment.durationSec - clock.elapsedSec), remainingMeters: null };
}

/**
 * The same position, in the shape the step progress bar draws (see
 * workouts/progress.ts), so the bar and the cues can never disagree about
 * which step the runner is in. `stepCount` steps match `segments` one to one.
 */
export function barProgress(
  segments: readonly Segment[],
  clock: SegmentClock,
  view: SegmentView,
): { stepIndex: number; unit: 'seconds' | 'meters'; stepElapsed: number; stepRemaining: number; stepFraction: number; overallFraction: number; finished: boolean } {
  const total = segments.reduce((sum, seg) => sum + seg.durationSec, 0) || 1;
  const segment = segments[clock.index];
  if (clock.complete || !segment) {
    return { stepIndex: segments.length, unit: 'seconds', stepElapsed: 0, stepRemaining: 0, stepFraction: 1, overallFraction: 1, finished: true };
  }
  const byMeters = view.remainingMeters != null && segment.distanceMeters != null;
  const size = byMeters ? segment.distanceMeters! : segment.durationSec;
  const stepRemaining = byMeters ? view.remainingMeters! : view.remainingSec;
  const stepFraction = size > 0 ? Math.min(1, Math.max(0, 1 - stepRemaining / size)) : 1;
  const before = segments.slice(0, clock.index).reduce((sum, seg) => sum + seg.durationSec, 0);
  return {
    stepIndex: clock.index,
    unit: byMeters ? 'meters' : 'seconds',
    stepElapsed: size - stepRemaining,
    stepRemaining,
    stepFraction,
    overallFraction: Math.min(1, (before + stepFraction * segment.durationSec) / total),
    finished: false,
  };
}
