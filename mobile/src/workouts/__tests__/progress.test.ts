import { expandSteps, type WorkoutStep } from '../model';
import { initialProgressState, workoutProgress, type ProgressState } from '../progress';

const time = (id: string, seconds: number): WorkoutStep => ({ id, kind: 'work', duration: { type: 'time', seconds }, cadenceTarget: 170 });
const dist = (id: string, meters: number): WorkoutStep => ({ id, kind: 'work', duration: { type: 'distance', meters }, cadenceTarget: 170 });

/** Feeds a list of [elapsedSec, distanceMeters] ticks through, carrying the state like the app does. */
function run(steps: WorkoutStep[], ticks: [number, number][], paceSecPerKm?: number) {
  let state: ProgressState = initialProgressState();
  let last = workoutProgress(steps, { elapsedSec: 0, distanceMeters: 0 }, state, { paceSecPerKm });
  for (const [elapsedSec, distanceMeters] of ticks) {
    last = workoutProgress(steps, { elapsedSec, distanceMeters }, state, { paceSecPerKm });
    state = last.state;
  }
  return last;
}

describe('time-only workouts', () => {
  const steps = [time('a', 60), time('b', 120), time('c', 20)];

  it('starts at the first step', () => {
    const p = workoutProgress(steps, { elapsedSec: 0, distanceMeters: 0 });
    expect(p).toMatchObject({ stepIndex: 0, unit: 'seconds', stepElapsed: 0, stepRemaining: 60, stepFraction: 0, overallFraction: 0, finished: false });
    expect(p.step?.id).toBe('a');
    expect(p.nextStep?.id).toBe('b');
  });

  it('tracks the middle of a step', () => {
    const p = workoutProgress(steps, { elapsedSec: 30, distanceMeters: 100 });
    expect(p).toMatchObject({ stepIndex: 0, stepElapsed: 30, stepRemaining: 30, stepFraction: 0.5 });
    expect(p.overallFraction).toBeCloseTo(30 / 200);
  });

  it('is still in the step one tick before the boundary', () => {
    const p = workoutProgress(steps, { elapsedSec: 59.999, distanceMeters: 0 });
    expect(p.stepIndex).toBe(0);
    expect(p.stepRemaining).toBeCloseTo(0.001);
  });

  it('moves to the next step at the exact boundary instant', () => {
    const p = workoutProgress(steps, { elapsedSec: 60, distanceMeters: 0 });
    expect(p).toMatchObject({ stepIndex: 1, stepElapsed: 0, stepRemaining: 120, stepFraction: 0 });
    expect(p.overallFraction).toBeCloseTo(60 / 200);
  });

  it('works without any saved state (time-only is a pure function of the clock)', () => {
    const p = workoutProgress(steps, { elapsedSec: 185, distanceMeters: 0 });
    expect(p).toMatchObject({ stepIndex: 2, stepElapsed: 5, stepRemaining: 15 });
    expect(p.nextStep).toBeNull();
  });

  it('gives the same answer tick by tick as in one jump', () => {
    const ticks: [number, number][] = Array.from({ length: 185 }, (_, i) => [i + 1, (i + 1) * 3]);
    const stepped = run(steps, ticks);
    const jumped = workoutProgress(steps, { elapsedSec: 185, distanceMeters: 555 });
    expect(stepped.stepIndex).toBe(jumped.stepIndex);
    expect(stepped.stepElapsed).toBe(jumped.stepElapsed);
    expect(stepped.overallFraction).toBeCloseTo(jumped.overallFraction);
  });

  it('does not drift when a tick arrives late', () => {
    // The tick lands at 61.5 s: step b began at 60, so 1.5 s of it are gone.
    const p = run(steps, [[59, 0], [61.5, 0]]);
    expect(p).toMatchObject({ stepIndex: 1, stepElapsed: 1.5, stepRemaining: 118.5 });
  });

  it('skips several steps after a long gap', () => {
    const p = run(steps, [[10, 0], [190, 0]]);
    expect(p).toMatchObject({ stepIndex: 2, stepElapsed: 10 });
  });

  it('finishes at the exact end', () => {
    const p = workoutProgress(steps, { elapsedSec: 200, distanceMeters: 0 });
    expect(p).toMatchObject({ finished: true, stepIndex: 3, step: null, nextStep: null, stepRemaining: 0, stepFraction: 1, overallFraction: 1 });
  });

  it('stays finished afterwards', () => {
    const p = run(steps, [[200, 0], [500, 9999], [501, 9999]]);
    expect(p.finished).toBe(true);
    expect(p.overallFraction).toBe(1);
    expect(p.state.stepIndex).toBe(3);
  });

  it('has no next step on the last step', () => {
    expect(workoutProgress(steps, { elapsedSec: 199, distanceMeters: 0 }).nextStep).toBeNull();
  });
});

describe('distance steps', () => {
  const steps = [dist('a', 400), dist('b', 200)];

  it('counts metres, not seconds', () => {
    const p = run(steps, [[30, 100]]);
    expect(p).toMatchObject({ stepIndex: 0, unit: 'meters', stepElapsed: 100, stepRemaining: 300, stepFraction: 0.25 });
  });

  it('does not end by the clock, however long it takes', () => {
    const p = run(steps, [[10_000, 399.9]]);
    expect(p.stepIndex).toBe(0);
  });

  it('ends at the exact distance', () => {
    const p = run(steps, [[90, 399], [91, 400]]);
    expect(p).toMatchObject({ stepIndex: 1, stepElapsed: 0, stepRemaining: 200 });
  });

  it('carries extra metres into the next step', () => {
    const p = run(steps, [[90, 395], [92, 406]]);
    expect(p).toMatchObject({ stepIndex: 1, stepElapsed: 6, stepRemaining: 194 });
  });

  it('finishes when the last distance is covered', () => {
    const p = run(steps, [[90, 400], [140, 600]]);
    expect(p.finished).toBe(true);
  });

  it('weights the overall bar by estimated time', () => {
    // 400 m and 200 m at any pace: two thirds of the way after the first step.
    const p = run(steps, [[90, 400]]);
    expect(p.overallFraction).toBeCloseTo(2 / 3);
  });
});

describe('mixed time and distance', () => {
  // 60 s warm-up, 400 m effort, 30 s recovery, 200 m effort.
  const steps = [time('warm', 60), dist('run1', 400), time('rec', 30), dist('run2', 200)];

  it('starts measuring a distance step from where the runner was when it began', () => {
    const p = run(steps, [[59, 150], [60, 152], [61, 155]]);
    // Step 2 began at 152 m, so only 3 m of it are done, not 155.
    expect(p).toMatchObject({ stepIndex: 1, unit: 'meters', stepElapsed: 3, stepRemaining: 397 });
  });

  it('starts a time step from the moment the distance step ended', () => {
    const p = run(steps, [[60, 150], [200, 550], [210, 580]]);
    // The 400 m ended at 200 s, so the 30 s recovery has had 10 s.
    expect(p).toMatchObject({ stepIndex: 2, unit: 'seconds', stepElapsed: 10, stepRemaining: 20 });
  });

  it('runs the whole workout to the end', () => {
    const p = run(steps, [[60, 150], [200, 550], [230, 620], [290, 819], [291, 821]]);
    expect(p.finished).toBe(true);
    expect(p.overallFraction).toBe(1);
  });

  it('is the last step just before the end', () => {
    const p = run(steps, [[60, 150], [200, 550], [230, 620], [290, 819]]);
    expect(p).toMatchObject({ stepIndex: 3, stepElapsed: 199, stepRemaining: 1, finished: false });
    expect(p.nextStep).toBeNull();
  });

  it('is pause-safe: the same totals give the same answer, again and again', () => {
    let state = initialProgressState();
    const feed = (elapsedSec: number, distanceMeters: number) => {
      const p = workoutProgress(steps, { elapsedSec, distanceMeters }, state);
      state = p.state;
      return p;
    };
    feed(60, 150);
    const before = feed(100, 300);
    // Paused: the engine's clock and distance stand still for a while.
    const during = [feed(100, 300), feed(100, 300), feed(100, 300)];
    during.forEach((p) => expect(p).toEqual(before));
    // Resumed.
    expect(feed(101, 304)).toMatchObject({ stepIndex: 1, stepElapsed: 154 });
  });

  it('does not change the state object it was given', () => {
    const state = Object.freeze(initialProgressState());
    const p = workoutProgress(steps, { elapsedSec: 70, distanceMeters: 200 }, state);
    expect(state).toEqual({ stepIndex: 0, stepStartElapsedSec: 0, stepStartDistanceMeters: 0 });
    expect(p.state).not.toBe(state);
  });

  it('uses the pace to weight distance steps in the overall bar', () => {
    // At 5:00/km: 60 + 120 + 30 + 60 = 270 s estimated. After the warm-up: 60/270.
    const p = run(steps, [[60, 150]], 300);
    expect(p.overallFraction).toBeCloseTo(60 / 270);
  });

  it('never moves the overall bar backwards during a normal run', () => {
    let state = initialProgressState();
    let lastFraction = 0;
    for (let t = 1; t <= 400; t++) {
      const p = workoutProgress(steps, { elapsedSec: t, distanceMeters: t * 2.8 }, state);
      state = p.state;
      expect(p.overallFraction).toBeGreaterThanOrEqual(lastFraction);
      lastFraction = p.overallFraction;
    }
    expect(lastFraction).toBe(1);
  });
});

describe('protection against bad input', () => {
  it('finishes an empty workout straight away', () => {
    expect(workoutProgress([], { elapsedSec: 0, distanceMeters: 0 })).toMatchObject({ finished: true, stepIndex: 0, overallFraction: 1 });
  });

  it('skips zero-length steps instead of getting stuck or dividing by zero', () => {
    const steps = [time('zero', 0), dist('zero-d', 0), time('real', 60)];
    const p = workoutProgress(steps, { elapsedSec: 0, distanceMeters: 0 });
    expect(p.stepIndex).toBe(2);
    expect(p.stepFraction).toBe(0);
    expect(Number.isNaN(p.overallFraction)).toBe(false);
  });

  it('skips negative and broken lengths too', () => {
    const steps = [time('neg', -10), dist('nan', NaN), time('inf', Infinity), time('real', 60)];
    expect(workoutProgress(steps, { elapsedSec: 5, distanceMeters: 0 }).step?.id).toBe('real');
  });

  it('finishes a workout made only of zero-length steps', () => {
    expect(workoutProgress([time('a', 0), dist('b', 0)], { elapsedSec: 0, distanceMeters: 0 }).finished).toBe(true);
  });

  it('treats negative or broken totals as zero', () => {
    const steps = [time('a', 60)];
    expect(workoutProgress(steps, { elapsedSec: -5, distanceMeters: NaN })).toMatchObject({ stepIndex: 0, stepElapsed: 0, stepFraction: 0 });
  });

  it('copes with distance jumping backwards (a GPS reset)', () => {
    const steps = [dist('a', 400), dist('b', 400)];
    const p = run(steps, [[100, 400], [110, 430], [111, 5]]);
    expect(p.stepIndex).toBe(1);
    expect(p.stepElapsed).toBeGreaterThanOrEqual(0);
    expect(p.stepFraction).toBeGreaterThanOrEqual(0);
  });

  it('copes with a broken state object', () => {
    const steps = [time('a', 60), time('b', 60)];
    const p = workoutProgress(steps, { elapsedSec: 30, distanceMeters: 0 }, { stepIndex: 99, stepStartElapsedSec: NaN, stepStartDistanceMeters: -4 });
    expect(p.finished).toBe(true);
    const q = workoutProgress(steps, { elapsedSec: 30, distanceMeters: 0 }, { stepIndex: -2, stepStartElapsedSec: NaN, stepStartDistanceMeters: -4 });
    expect(q.stepIndex).toBe(0);
  });

  it('keeps fractions between 0 and 1', () => {
    const steps = [time('a', 60), dist('b', 100)];
    for (const [t, d] of [[0, 0], [59.99, 1e9], [60, 0], [1e9, 50]] as [number, number][]) {
      const p = workoutProgress(steps, { elapsedSec: t, distanceMeters: d });
      expect(p.stepFraction).toBeGreaterThanOrEqual(0);
      expect(p.stepFraction).toBeLessThanOrEqual(1);
      expect(p.overallFraction).toBeGreaterThanOrEqual(0);
      expect(p.overallFraction).toBeLessThanOrEqual(1);
    }
  });
});

describe('with an expanded workout', () => {
  it('keeps the expanded step type, so labels still work', () => {
    const steps = expandSteps({
      steps: [{ type: 'repeat', id: 'r', times: 2, steps: [time('f', 60), { ...time('e', 30), kind: 'recovery' as const }] }],
    });
    const p = workoutProgress(steps, { elapsedSec: 95, distanceMeters: 0 });
    expect(p.step?.interval).toEqual({ number: 2, of: 2 });
    expect(p.nextStep?.kind).toBe('recovery');
  });
});
