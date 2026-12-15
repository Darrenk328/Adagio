import { initialSegmentClock, tickSegment, viewSegment, type SegmentClock } from '../segmentProgress';
import type { Segment } from '../../types/workout';

const timed = (id: string, durationSec: number): Segment => ({ id, label: id, durationSec, target: 170 });
const byDistance = (id: string, meters: number, estimateSec: number): Segment => ({ id, label: id, durationSec: estimateSec, target: 180, distanceMeters: meters });

/** Runs `seconds` ticks; `distanceAt(t)` is the total distance after t seconds (or null). */
function run(segments: Segment[], seconds: number, distanceAt: (t: number) => number | null = () => null, start = initialSegmentClock(distanceAt(0))) {
  let clock: SegmentClock = start;
  const changes: { t: number; index: number }[] = [];
  for (let t = 1; t <= seconds; t++) {
    const next = tickSegment(segments, clock, distanceAt(t));
    if (next.index !== clock.index) changes.push({ t, index: next.index });
    clock = next;
  }
  return { clock, changes };
}

describe('timed segments', () => {
  const segments = [timed('a', 60), timed('b', 30), timed('c', 10)];

  it('moves on exactly when each segment has run its time', () => {
    const { clock, changes } = run(segments, 100);
    expect(changes).toEqual([{ t: 60, index: 1 }, { t: 90, index: 2 }]);
    expect(clock.complete).toBe(true);
    expect(clock.index).toBe(2);
  });

  it('counts down for the screen', () => {
    const { clock } = run(segments, 45);
    expect(viewSegment(segments, clock, null)).toEqual({ remainingSec: 15, remainingMeters: null });
  });

  it('does nothing once complete, and nothing with no segments', () => {
    const done = run(segments, 200).clock;
    expect(tickSegment(segments, done, null)).toBe(done);
    const empty = initialSegmentClock();
    expect(tickSegment([], empty, null)).toBe(empty);
  });
});

describe('distance segments', () => {
  const segments = [timed('warm', 60), byDistance('rep', 400, 144), timed('cool', 30)];
  const steady = (mps: number) => (t: number) => t * mps;

  it('ends the segment when the distance is covered, not when the estimate runs out', () => {
    // 4 m/s: the 400 m rep takes 100 s (the estimate was 144 s).
    const { changes } = run(segments, 400, steady(4));
    expect(changes).toEqual([{ t: 60, index: 1 }, { t: 160, index: 2 }]);
  });

  it('waits for a slow runner past the estimate', () => {
    // 2 m/s: 400 m takes 200 s.
    const { changes } = run(segments, 400, steady(2));
    expect(changes[1]).toEqual({ t: 260, index: 2 });
  });

  it('measures from where the segment began, not from the start of the run', () => {
    const { clock } = run(segments, 110, steady(4)); // 50 s into the rep: 200 m covered
    expect(viewSegment(segments, clock, 110 * 4)).toMatchObject({ remainingMeters: 200 });
    expect(viewSegment(segments, clock, 110 * 4).remainingSec).toBe(50);
  });

  it('falls back to the estimated time when there is no distance at all', () => {
    const { changes } = run(segments, 400);
    expect(changes).toEqual([{ t: 60, index: 1 }, { t: 204, index: 2 }]);
  });

  it('starts measuring if distance turns up part-way through', () => {
    // No GPS for the first 80 s, then 4 m/s from zero.
    const distanceAt = (t: number) => (t < 80 ? null : (t - 80) * 4);
    const { changes } = run(segments, 400, distanceAt);
    // Rep began at t=60 with no distance; measuring starts at t=80 and needs 400 m: 100 s more.
    expect(changes[1]).toEqual({ t: 180, index: 2 });
  });

  it('never goes backwards when the distance resets', () => {
    const distanceAt = (t: number) => (t < 100 ? t * 4 : 0); // GPS reset to zero
    const { clock } = run(segments, 120, distanceAt);
    expect(clock.index).toBe(1);
    expect(viewSegment(segments, clock, 0).remainingMeters).toBe(400);
  });

  it('a workout that ends on a distance segment completes', () => {
    const { clock } = run([byDistance('only', 100, 36)], 30, steady(5));
    expect(clock.complete).toBe(true);
  });
});

describe('review fixes', () => {
  const { resumeSegment, barProgress, STALLED_METERS, MAX_ESTIMATE_FACTOR } = require('../segmentProgress');
  const dist = (meters: number, durationSec: number) => ({ target: 170, durationSec, distanceMeters: meters }) as never;
  const timed = (durationSec: number) => ({ target: 170, durationSec }) as never;

  it('a distance step with a distance that never moves ends on its time estimate', () => {
    const segments = [dist(400, 120), timed(60)];
    let clock = initialSegmentClock(0);
    for (let i = 0; i < 119; i++) clock = tickSegment(segments, clock, 0);
    expect(clock.index).toBe(0);
    clock = tickSegment(segments, clock, 0);
    expect(clock.index).toBe(1);
  });

  it('a slow runner still gets the whole distance, up to the cap', () => {
    const segments = [dist(400, 120), timed(60)];
    let clock = initialSegmentClock(0);
    // 1 m/s: past the estimate at 120 s with 120 m covered, so it carries on.
    for (let t = 1; t <= 200; t++) clock = tickSegment(segments, clock, t);
    expect(clock.index).toBe(0);
    for (let t = 201; t <= 120 * MAX_ESTIMATE_FACTOR; t++) clock = tickSegment(segments, clock, Math.min(t, 300));
    expect(clock.index).toBe(1);
    expect(STALLED_METERS).toBeGreaterThan(0);
  });

  it('a total that drops below the start is measured from the new total', () => {
    const segments = [dist(100, 60), timed(60)];
    let clock = initialSegmentClock(500);
    clock = tickSegment(segments, clock, 2); // source reset
    expect(clock.startDistance).toBe(2);
    clock = tickSegment(segments, clock, 103);
    expect(clock.index).toBe(1);
  });

  it('ground covered while paused does not count', () => {
    const clock = { index: 0, elapsedSec: 10, startDistance: 100, complete: false };
    expect(resumeSegment(clock, 150, 180).startDistance).toBe(130);
    expect(resumeSegment(clock, 150, 150)).toBe(clock);
    expect(resumeSegment(clock, null, 180)).toBe(clock);
  });

  it('the bar follows the clock', () => {
    const segments = [timed(60), dist(400, 120)];
    const first = { index: 0, elapsedSec: 30, startDistance: 0, complete: false };
    const a = barProgress(segments, first, viewSegment(segments, first, 50));
    expect(a).toMatchObject({ stepIndex: 0, unit: 'seconds', stepRemaining: 30, stepFraction: 0.5, finished: false });
    const second = { index: 1, elapsedSec: 20, startDistance: 100, complete: false };
    const b = barProgress(segments, second, viewSegment(segments, second, 200));
    expect(b).toMatchObject({ stepIndex: 1, unit: 'meters', stepRemaining: 300, stepFraction: 0.25 });
    expect(b.overallFraction).toBeCloseTo((60 + 30) / 180);
    const done = barProgress(segments, { ...second, complete: true }, { remainingSec: 0, remainingMeters: null });
    expect(done).toMatchObject({ stepIndex: 2, finished: true, overallFraction: 1 });
  });
});
