import {
  bikeCadenceReducer,
  bikeCadenceTick,
  DEFAULT_BIKE_CADENCE_OPTIONS,
  initialBikeCadenceState,
  median,
  reduceBikeTimeline,
  type BikeCadenceReading,
} from '../coastingAwareCadence';
import { coachReading, initialCoachState, type CoachCue } from '../../cadence/cadenceCoach';

/** One reading a second, starting at t = 0 s. */
function everySecond(readings: (number | 'coast')[], startMs = 0): (BikeCadenceReading & { atMs: number })[] {
  return readings.map((r, i) => ({
    atMs: startMs + i * 1000,
    rpm: r === 'coast' ? 0 : r,
    coasting: r === 'coast',
  }));
}

describe('median', () => {
  it('works for odd, even and empty lists', () => {
    expect(median([])).toBeNull();
    expect(median([80])).toBe(80);
    expect(median([90, 70, 80])).toBe(80);
    expect(median([70, 80, 90, 100])).toBe(85);
  });
});

describe('bikeCadenceReducer', () => {
  it('starts with nothing to show and nothing to coach', () => {
    const s = initialBikeCadenceState();
    expect(s.phase).toBe('coasting');
    expect(s.displayRpm).toBeNull();
    expect(s.cueRpm).toBeNull();
  });

  it('holds cues back for the first 5 seconds of pedalling', () => {
    const states = reduceBikeTimeline(everySecond([80, 82, 84, 85, 85, 85, 85]));
    expect(states.map((s) => s.phase)).toEqual([
      'settling', 'settling', 'settling', 'settling', 'settling', 'pedalling', 'pedalling',
    ]);
    expect(states.slice(0, 5).every((s) => s.cueRpm === null)).toBe(true);
    expect(states[5].cueRpm).toBe(85);
    // The number on screen is there from the first reading.
    expect(states[0].displayRpm).toBe(80);
  });

  it('coasting gives display 0 and no cue reading', () => {
    const states = reduceBikeTimeline(everySecond([85, 85, 85, 85, 85, 85, 'coast', 'coast']));
    expect(states[5].cueRpm).toBe(85);
    expect(states[6]).toMatchObject({ phase: 'coasting', displayRpm: 0, cueRpm: null, pedallingSinceMs: null });
    expect(states[7].cueRpm).toBeNull();
  });

  it('rpm 0 without the flag, and a crawl below 20 rpm, also count as coasting', () => {
    let s = initialBikeCadenceState();
    s = bikeCadenceReducer(s, { rpm: 0 }, 0);
    expect(s.phase).toBe('coasting');
    s = bikeCadenceReducer(s, { rpm: 15 }, 1000);
    expect(s.phase).toBe('coasting');
    s = bikeCadenceReducer(s, { rpm: NaN }, 2000);
    expect(s.phase).toBe('coasting');
  });

  it('the coasting flag wins even if an rpm is still attached', () => {
    const s = bikeCadenceReducer(initialBikeCadenceState(), { rpm: 85, coasting: true }, 0);
    expect(s.phase).toBe('coasting');
    expect(s.displayRpm).toBe(0);
  });

  it('after a stop light, needs 5 more seconds of pedalling before cues resume', () => {
    const states = reduceBikeTimeline(
      everySecond([85, 85, 85, 85, 85, 85, 'coast', 'coast', 'coast', 40, 55, 70, 80, 85, 85, 85]),
    );
    // Index 9 is the first pedal stroke after the light (t = 9 s).
    expect(states[9].phase).toBe('settling');
    expect(states.slice(9, 14).every((s) => s.cueRpm === null)).toBe(true);
    // t = 14 s: five seconds after t = 9 s.
    expect(states[14].phase).toBe('pedalling');
    expect(states[14].cueRpm).not.toBeNull();
  });

  it('smooths with the median of the last 5: one wild reading is ignored', () => {
    const states = reduceBikeTimeline(everySecond([85, 85, 85, 85, 85, 85, 140, 85, 85]));
    expect(states[6].cueRpm).toBe(85);
    expect(states[8].cueRpm).toBe(85);
  });

  it('a real change comes through after 3 of 5 readings', () => {
    const states = reduceBikeTimeline(everySecond([85, 85, 85, 85, 85, 85, 70, 70, 70]));
    expect(states[6].cueRpm).toBe(85);
    expect(states[7].cueRpm).toBe(85);
    expect(states[8].cueRpm).toBe(70);
  });

  it('does not use readings from before a coast in the median', () => {
    const states = reduceBikeTimeline(everySecond([100, 100, 100, 100, 100, 100, 'coast', 60]));
    expect(states[7].displayRpm).toBe(60);
    expect(states[7].recent).toEqual([60]);
  });

  it('a long silence (sensor dropped out) starts the stretch over', () => {
    let s = initialBikeCadenceState();
    for (let t = 0; t <= 6000; t += 1000) s = bikeCadenceReducer(s, { rpm: 85 }, t);
    expect(s.phase).toBe('pedalling');
    s = bikeCadenceReducer(s, { rpm: 60 }, 20_000);
    expect(s.phase).toBe('settling');
    expect(s.cueRpm).toBeNull();
    expect(s.recent).toEqual([60]);
  });

  it('does not change the state it is given', () => {
    const before = bikeCadenceReducer(initialBikeCadenceState(), { rpm: 85 }, 0);
    const copy = JSON.parse(JSON.stringify(before));
    bikeCadenceReducer(before, { rpm: 90 }, 1000);
    expect(before).toEqual(copy);
  });

  it('options can be changed', () => {
    const options = { ...DEFAULT_BIKE_CADENCE_OPTIONS, resumeAfterMs: 2000, medianWindow: 1 };
    const states = reduceBikeTimeline(everySecond([80, 90, 100]), options);
    expect(states.map((s) => s.cueRpm)).toEqual([null, null, 100]);
  });
});

describe('bikeCadenceTick', () => {
  it('clears a frozen number when the sensor goes silent', () => {
    let s = initialBikeCadenceState();
    for (let t = 0; t <= 6000; t += 1000) s = bikeCadenceReducer(s, { rpm: 85 }, t);
    expect(bikeCadenceTick(s, 8000)).toBe(s); // still fresh
    const stale = bikeCadenceTick(s, 12_000);
    expect(stale).toMatchObject({ phase: 'coasting', displayRpm: null, cueRpm: null });
    expect(bikeCadenceTick(stale, 13_000)).toBe(stale);
  });
  it('does nothing before the first reading', () => {
    const s = initialBikeCadenceState();
    expect(bikeCadenceTick(s, 99_999)).toBe(s);
  });
});

describe('with the real coach (cadenceCoach.ts)', () => {
  /** Runs a ride through the reducer and the coach, like the engine will. */
  function cuesFor(readings: (number | 'coast')[], target = 85, tolerance = 5): (CoachCue | null)[] {
    const coach = initialCoachState();
    let bike = initialBikeCadenceState();
    const start = 1_000_000; // the coach treats time 0 as "a cue was just given"
    return everySecond(readings, start).map((r) => {
      bike = bikeCadenceReducer(bike, r, r.atMs);
      if (bike.cueRpm == null) {
        coach.driftCount = 0; // what resetStreaks() does
        coach.inRangeCount = 0;
        return null;
      }
      return coachReading(coach, bike.cueRpm, target, tolerance, r.atMs);
    });
  }

  it('never says "spin faster" on a long downhill coast', () => {
    const ride: (number | 'coast')[] = [85, 85, 85, 85, 85, 85, 85, ...Array(60).fill('coast')];
    expect(cuesFor(ride).every((c) => c === null)).toBe(true);
  });

  it('never nags during the spin-up from a stop', () => {
    const cues = cuesFor(['coast', 'coast', 30, 45, 60, 70, 78, 84, 85, 85, 85, 85]);
    expect(cues.every((c) => c === null)).toBe(true);
  });

  it('does cue when the rider really is pedalling too slowly', () => {
    const cues = cuesFor(Array(12).fill(70));
    expect(cues.filter((c) => c === 'faster')).toHaveLength(1);
    // Settle for 5 s, then 3 off-target readings: the cue lands at t = 7 s.
    expect(cues.indexOf('faster')).toBe(7);
  });

  it('cues "slower" for spinning too fast, then "back on target"', () => {
    const cues = cuesFor([...Array(10).fill(100), ...Array(8).fill(85)]);
    expect(cues).toContain('slower');
    expect(cues).toContain('onTarget');
    expect(cues.indexOf('onTarget')).toBeGreaterThan(cues.indexOf('slower'));
  });
});
