import { MIN_CUE_INTERVAL_MS, coachReading, initialCoachState, type CoachCue } from '../../cadence/cadenceCoach';
import {
  ALL_CUE_IDS,
  DEFAULT_MIN_GAP_MS,
  HARD_MIN_GAP_MS,
  MAX_CUE_WORDS,
  coachStep,
  cueCount,
  cueText,
  effectiveGapMs,
  initialLiveCoachState,
  wordCount,
  type LiveCoachConfig,
  type LiveCoachState,
  type LiveCue,
  type LiveReading,
} from '../liveCoach';

// A realistic clock start, so nothing accidentally depends on time starting at 0.
const T0 = 1_700_000_000_000;

const CADENCE: LiveCoachConfig = { cadence: { target: 170, tolerance: 5 } };
const ALL: LiveCoachConfig = {
  cadence: { target: 170, tolerance: 5 },
  pace: { targetSeconds: 540 },
  heartRate: { lowBpm: 140, highBpm: 159 },
};

/** Plays a whole run: one reading per second, `readingAt(second)` says what arrived. */
function play(seconds: number, readingAt: (sec: number) => LiveReading, config: LiveCoachConfig, stepSec = 1) {
  let state: LiveCoachState | null = null;
  const cues: (LiveCue & { sec: number })[] = [];
  for (let sec = 0; sec < seconds; sec += stepSec) {
    const r = coachStep(state, readingAt(sec), config, T0 + sec * 1000);
    state = r.state;
    if (r.cue) cues.push({ ...r.cue, sec });
  }
  return { cues, state: state as LiveCoachState, ids: cues.map((c) => c.id), secs: cues.map((c) => c.sec) };
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o as object).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

describe('rate limit', () => {
  test('no cue in the first 60 seconds, however far off target', () => {
    const { secs } = play(60, () => ({ cadence: 150 }), CADENCE);
    expect(secs).toEqual([]);
  });

  test('the first cue comes as soon as the warm-up ends', () => {
    const { cues } = play(70, () => ({ cadence: 150 }), CADENCE);
    expect(cues.map((c) => [c.sec, c.id])).toEqual([[60, 'cadence.faster']]);
  });

  test('default spacing is 25 seconds', () => {
    const { secs } = play(120, () => ({ cadence: 150 }), CADENCE);
    expect(secs).toEqual([60, 85]);
    expect(DEFAULT_MIN_GAP_MS).toBe(25_000);
  });

  test('the gap can be made longer', () => {
    const { secs } = play(200, () => ({ cadence: 150 }), { ...CADENCE, minGapMs: 40_000 });
    expect(secs).toEqual([60, 100]);
  });

  test('the gap can never be set under the 20-second hard minimum', () => {
    expect(effectiveGapMs({ minGapMs: 1000 })).toBe(HARD_MIN_GAP_MS);
    expect(effectiveGapMs({ minGapMs: 22_000 })).toBe(22_000);
    expect(effectiveGapMs({})).toBe(25_000);
    expect(effectiveGapMs({ minGapMs: NaN })).toBe(25_000);
    const { secs } = play(120, () => ({ cadence: 150 }), { ...CADENCE, minGapMs: 0 });
    expect(secs).toEqual([60, 80]);
  });

  test.each([1, 2, 3, 4, 5, 6])('random three-signal run %i: never two cues within 25 s, none in the first minute', (seed) => {
    const rand = seeded(seed);
    let cadence = 170;
    let pace = 540;
    let hr = 150;
    const { cues } = play(
      1800,
      (sec) => {
        if (sec % 20 === 0) {
          cadence = 150 + Math.floor(rand() * 40);
          pace = 480 + Math.floor(rand() * 120);
          hr = 130 + Math.floor(rand() * 45);
        }
        return { cadence, paceSeconds: pace, heartRateBpm: hr };
      },
      { ...ALL, heartRate: { lowBpm: 140, highBpm: 159, cueWhenBelow: true } },
    );
    expect(cues.length).toBeGreaterThan(10);
    expect(cues[0].sec).toBeGreaterThanOrEqual(60);
    for (let i = 1; i < cues.length; i++) expect(cues[i].sec - cues[i - 1].sec).toBeGreaterThanOrEqual(25);
    for (const c of cues) expect(c.text.split(' ').length).toBeLessThanOrEqual(8);
  });

  test('at most one cue per step even when all three signals want one', () => {
    const { cues } = play(61, () => ({ cadence: 150, paceSeconds: 600, heartRateBpm: 175 }), ALL);
    expect(cues).toHaveLength(1);
  });
});

describe('priorities', () => {
  test('heart rate above the zone is said first', () => {
    const { cues } = play(61, () => ({ cadence: 185, paceSeconds: 480, heartRateBpm: 175 }), ALL);
    expect(cues[0]).toEqual(expect.objectContaining({ id: 'hr.high', signal: 'heartRate', kind: 'slower', text: 'Heart rate is above your zone. Ease off.' }));
  });

  test('then cadence, then pace, each waiting its turn', () => {
    const { ids, secs } = play(600, () => ({ cadence: 185, paceSeconds: 480, heartRateBpm: 175 }), ALL);
    expect(ids).toEqual(['hr.high', 'hr.high', 'cadence.slower', 'cadence.slower', 'pace.slower', 'pace.slower']);
    expect(secs).toEqual([60, 85, 110, 135, 160, 185]);
  });

  test('cadence beats pace when both are off', () => {
    const { ids } = play(120, () => ({ cadence: 150, paceSeconds: 600 }), ALL);
    expect(ids).toEqual(['cadence.faster', 'cadence.faster', 'pace.faster']);
  });

  test('never "speed up" while heart rate is above the zone', () => {
    const { ids } = play(400, () => ({ cadence: 150, paceSeconds: 600, heartRateBpm: 175 }), ALL);
    expect(ids).toEqual(['hr.high', 'hr.high']);
  });

  test('once heart rate is back in the zone the "speed up" cues may come', () => {
    const { ids } = play(200, (sec) => ({ cadence: 150, heartRateBpm: sec < 100 ? 175 : 150 }), ALL);
    expect(ids.slice(0, 3)).toEqual(['hr.high', 'hr.high', 'cadence.faster']);
  });

  test('"back on target" is the lowest priority', () => {
    // Cadence is cued, comes back; at the moment "back on target" is due, pace is also off.
    // Pace gets its two cues first; only then is there room for the good news.
    const { ids, secs } = play(200, (sec) => ({ cadence: sec < 65 ? 150 : 170, paceSeconds: sec < 80 ? 540 : 600 }), ALL);
    expect(ids).toEqual(['cadence.faster', 'pace.faster', 'pace.faster', 'cadence.onTarget']);
    expect(secs).toEqual([60, 85, 110, 135]);
  });

  test('heart rate below the zone is silent unless switched on', () => {
    expect(play(200, () => ({ heartRateBpm: 120 }), ALL).ids).toEqual([]);
    const on = play(100, () => ({ heartRateBpm: 120 }), { heartRate: { lowBpm: 140, highBpm: 159, cueWhenBelow: true } });
    expect(on.cues[0]).toEqual(expect.objectContaining({ id: 'hr.low', kind: 'faster', text: 'Heart rate is below your zone.' }));
  });
});

describe('no nagging', () => {
  test('a higher-priority cue cannot sneak back in after one other cue', () => {
    // Heart rate stays high the whole time: it is said twice and then left alone,
    // even though cadence cues are given in between.
    const { ids } = play(600, () => ({ cadence: 185, heartRateBpm: 175 }), ALL);
    expect(ids).toEqual(['hr.high', 'hr.high', 'cadence.slower', 'cadence.slower']);
  });

  test('the same cue is given twice, then waits for a change', () => {
    const { ids, secs } = play(600, () => ({ cadence: 150 }), CADENCE);
    expect(ids).toEqual(['cadence.faster', 'cadence.faster']);
    expect(secs).toEqual([60, 85]);
  });

  test('maxRepeats is configurable', () => {
    expect(play(200, () => ({ cadence: 150 }), { ...CADENCE, maxRepeats: 1 }).ids).toEqual(['cadence.faster']);
    expect(play(140, () => ({ cadence: 150 }), { ...CADENCE, maxRepeats: 4 }).ids).toHaveLength(4);
  });

  test('"back on target" only after an off-target cue was really given', () => {
    // Always in range: nothing to come back from.
    expect(play(300, () => ({ cadence: 171 }), CADENCE).ids).toEqual([]);
    // Off target only during the warm-up (the cue was held back), then fine.
    expect(play(300, (sec) => ({ cadence: sec < 40 ? 150 : 170 }), CADENCE).ids).toEqual([]);
  });

  test('"back on target" comes once, after the gap', () => {
    const { cues } = play(300, (sec) => ({ cadence: sec < 70 ? 150 : 170 }), CADENCE);
    expect(cues.map((c) => [c.sec, c.id, c.kind])).toEqual([
      [60, 'cadence.faster', 'faster'],
      [85, 'cadence.onTarget', 'onTarget'],
    ]);
  });

  test('a stale "back on target" is dropped if they have drifted off again', () => {
    // Back in range at 70 s but off again by 80 s, before the 85 s slot.
    const { ids } = play(100, (sec) => ({ cadence: sec < 70 || sec >= 80 ? 150 : 170 }), CADENCE);
    expect(ids).toEqual(['cadence.faster', 'cadence.faster']);
  });

  test('coming back into range counts as a change: the cue may be used again', () => {
    // Two cues (60, 85), back in range 95–100 (too soon for "back on target"), then off again.
    const { ids, secs } = play(160, (sec) => ({ cadence: sec >= 95 && sec < 100 ? 170 : 150 }), CADENCE);
    expect(ids).toEqual(['cadence.faster', 'cadence.faster', 'cadence.faster', 'cadence.faster']);
    expect(secs).toEqual([60, 85, 110, 135]);
  });

  test('a different cue in between also counts as a change', () => {
    const { ids } = play(170, (sec) => ({ cadence: sec < 100 ? 150 : 190 }), CADENCE);
    expect(ids).toEqual(['cadence.faster', 'cadence.faster', 'cadence.slower', 'cadence.slower']);
  });

  test('heart rate: above, eased off, back in zone', () => {
    const { ids } = play(200, (sec) => ({ heartRateBpm: sec < 70 ? 170 : 150 }), { heartRate: { lowBpm: 140, highBpm: 159 } });
    expect(ids).toEqual(['hr.high', 'hr.inZone']);
  });
});

describe('missing signals', () => {
  test('cadence only: heart rate and pace readings are ignored without a target for them', () => {
    const { ids } = play(100, () => ({ cadence: 171, paceSeconds: 900, heartRateBpm: 199 }), CADENCE);
    expect(ids).toEqual([]);
  });

  test('a configured signal that never reports is simply silent', () => {
    const { ids } = play(100, () => ({ cadence: 150 }), ALL);
    expect(ids).toEqual(['cadence.faster', 'cadence.faster']);
  });

  test('no config at all: no cues, no crash', () => {
    expect(play(100, () => ({ cadence: 150, paceSeconds: 600, heartRateBpm: 180 }), {}).ids).toEqual([]);
    expect(coachStep(undefined, {}, {}, T0).cue).toBeNull();
  });

  test('standing still (below the minimum cadence) gives no cues', () => {
    expect(play(200, () => ({ cadence: 0 }), CADENCE).ids).toEqual([]);
    expect(play(200, () => ({ cadence: 55 }), CADENCE).ids).toEqual([]);
  });

  test('cycling uses the bike minimum and bike words', () => {
    const bike: LiveCoachConfig = { sport: 'bike', cadence: { target: 85, tolerance: 5 } };
    const { cues } = play(70, () => ({ cadence: 50 }), bike);
    expect(cues[0]).toEqual(expect.objectContaining({ id: 'cadence.faster', text: 'Spin faster.' }));
    expect(play(200, () => ({ cadence: 10 }), bike).ids).toEqual([]);
  });

  test('a lost signal (null) starts its streak over; "nothing new" (undefined) does not', () => {
    const at = (sec: number) => T0 + sec * 1000;
    const cfg = { ...CADENCE, warmupMs: 0 };
    let s = coachStep(null, { cadence: 150 }, cfg, at(0)).state;
    s = coachStep(s, { cadence: 150 }, cfg, at(1)).state;
    const lost = coachStep(s, { cadence: null }, cfg, at(2)).state;
    expect(coachStep(lost, { cadence: 150 }, cfg, at(3)).cue).toBeNull();
    const nothingNew = coachStep(s, {}, cfg, at(2)).state;
    expect(coachStep(nothingNew, { cadence: 150 }, cfg, at(3)).cue?.id).toBe('cadence.faster');
  });

  test('pausing starts every streak over and is always silent', () => {
    const at = (sec: number) => T0 + sec * 1000;
    const cfg = { ...ALL, warmupMs: 0 };
    let s = coachStep(null, { cadence: 150, heartRateBpm: 175 }, cfg, at(0)).state;
    s = coachStep(s, { cadence: 150, heartRateBpm: 175 }, cfg, at(1)).state;
    const paused = coachStep(s, { cadence: 150, heartRateBpm: 175, paused: true }, cfg, at(2));
    expect(paused.cue).toBeNull();
    s = paused.state;
    expect(coachStep(s, { cadence: 150, heartRateBpm: 175 }, cfg, at(3)).cue).toBeNull();
  });

  test('glitch readings are treated as lost, not as off target', () => {
    const cfg: LiveCoachConfig = { ...ALL, warmupMs: 0 };
    expect(play(100, () => ({ heartRateBpm: 0, paceSeconds: -5, cadence: NaN }), cfg).ids).toEqual([]);
    expect(play(100, () => ({ heartRateBpm: 999 }), cfg).ids).toEqual([]);
  });
});

describe('cue words and counting', () => {
  test('every cue is 8 words or fewer, in every combination', () => {
    const configs: LiveCoachConfig[] = [{}, CADENCE, ALL, { ...ALL, sport: 'bike' }, { ...CADENCE, sport: 'bike' }];
    for (const config of configs) {
      for (const id of ALL_CUE_IDS) {
        const text = cueText(id, config);
        expect(wordCount(text)).toBeGreaterThan(0);
        expect(wordCount(text)).toBeLessThanOrEqual(MAX_CUE_WORDS);
      }
    }
  });

  test('cadence-only running says exactly what the app says today', () => {
    expect(cueText('cadence.faster', CADENCE)).toBe('Pick up the pace a bit.');
    expect(cueText('cadence.slower', CADENCE)).toBe('Ease off the pace a bit.');
    expect(cueText('cadence.onTarget', CADENCE)).toBe('Back on target');
  });

  test('with pace coached too, cadence cues talk about steps so the two cannot be confused', () => {
    expect(cueText('cadence.faster', ALL)).toBe('Quicker, shorter steps.');
    expect(cueText('pace.faster', ALL)).toBe('Pick up the pace a bit.');
    expect(cueText('cadence.onTarget', ALL)).toBe('Cadence back on target.');
    expect(cueText('pace.onTarget', ALL)).toBe('Pace back on target.');
  });

  test('words can be replaced', () => {
    expect(cueText('hr.high', { texts: { 'hr.high': 'Ease off a little.' } })).toBe('Ease off a little.');
  });

  test('cue ids are counted locally in the state', () => {
    const { state } = play(200, () => ({ cadence: 185, paceSeconds: 480, heartRateBpm: 175 }), ALL);
    expect(cueCount(state, 'hr.high')).toBe(2);
    expect(cueCount(state, 'cadence.slower')).toBe(2);
    expect(cueCount(state, 'pace.slower')).toBe(2);
    expect(cueCount(state, 'pace.faster')).toBe(0);
  });

  test('the step is pure: the state passed in is never changed', () => {
    let state = deepFreeze(initialLiveCoachState());
    for (let sec = 0; sec < 200; sec++) {
      const r = coachStep(state, { cadence: 150, paceSeconds: 600, heartRateBpm: sec % 50 < 25 ? 175 : 150 }, ALL, T0 + sec * 1000);
      state = deepFreeze(r.state);
    }
    expect(state.lastCueAtMs).not.toBeNull();
  });

  test('same inputs, same outputs', () => {
    const reading = (sec: number): LiveReading => ({ cadence: sec % 90 < 45 ? 150 : 172, heartRateBpm: 150 + (sec % 40) });
    expect(play(600, reading, ALL).cues).toEqual(play(600, reading, ALL).cues);
  });

  test('the state survives being saved as JSON and loaded again', () => {
    const a = play(100, () => ({ cadence: 150 }), CADENCE).state;
    const b = JSON.parse(JSON.stringify(a)) as LiveCoachState;
    expect(coachStep(b, { cadence: 190 }, CADENCE, T0 + 200_000)).toEqual(coachStep(a, { cadence: 190 }, CADENCE, T0 + 200_000));
  });
});

describe('cadence only: the same cues as cadenceCoach.ts', () => {
  /** What today's coach says, reading by reading. */
  function today(readings: { sec: number; cadence: number }[], target = 170, tolerance = 5) {
    const s = initialCoachState();
    const out: [number, CoachCue][] = [];
    for (const r of readings) {
      const cue = coachReading(s, r.cadence, target, tolerance, T0 + r.sec * 1000);
      if (cue) out.push([r.sec, cue]);
    }
    return out;
  }

  /**
   * Today's coach plus the one new rule: EVERY cue ("back on target"
   * included) waits until `gapMs` after the previous cue. A cue that has to
   * wait is un-said, so the real coachReading asks again on the next reading.
   */
  function todayWithSpacing(readings: { sec: number; cadence: number }[], gapMs: number, target = 170, tolerance = 5) {
    const s = initialCoachState();
    let lastAny = -Infinity;
    const out: [number, CoachCue][] = [];
    for (const r of readings) {
      const now = T0 + r.sec * 1000;
      const before = { ...s };
      let cue = coachReading(s, r.cadence, target, tolerance, now);
      if (cue && now - lastAny < gapMs) {
        s.awaitingReturn = before.awaitingReturn;
        s.lastCueAt = before.lastCueAt;
        if (cue !== 'onTarget') s.driftCount = before.driftCount + 1;
        cue = null;
      }
      if (cue) {
        lastAny = now;
        out.push([r.sec, cue]);
      }
    }
    return out;
  }

  function live(readings: { sec: number; cadence: number }[], config: LiveCoachConfig) {
    let state: LiveCoachState | null = initialLiveCoachState(T0);
    const out: [number, CoachCue][] = [];
    for (const r of readings) {
      const res = coachStep(state, { cadence: r.cadence }, config, T0 + r.sec * 1000);
      state = res.state;
      if (res.cue) {
        expect(res.cue.signal).toBe('cadence');
        out.push([r.sec, res.cue.kind]);
      }
    }
    return out;
  }

  test('a run whose cues are already 25 s apart: identical to today, default settings', () => {
    // 60 s on target, 26 s slow, 40 s on target, 51 s fast, 60 s on target.
    const readings: { sec: number; cadence: number }[] = [];
    const add = (n: number, cadence: number) => {
      for (let i = 0; i < n; i++) readings.push({ sec: readings.length, cadence });
    };
    add(60, 170);
    add(26, 150);
    add(40, 170);
    add(51, 190);
    add(60, 170);
    const expected = today(readings);
    expect(expected.map((c) => c[1])).toEqual(['faster', 'onTarget', 'slower', 'slower', 'onTarget']);
    expect(live(readings, CADENCE)).toEqual(expected);
  });

  test.each([11, 12, 13, 14, 15, 16, 17, 18])('random run %i: identical to today under the same spacing rule', (seed) => {
    const rand = seeded(seed);
    const readings: { sec: number; cadence: number }[] = [];
    let sec = 0;
    let cadence = 170;
    while (sec < 3600) {
      // Hold a cadence for a random while; readings arrive 1 to 5 s apart.
      if (rand() < 0.08) cadence = [150, 160, 168, 170, 172, 180, 190, 40][Math.floor(rand() * 8)];
      readings.push({ sec, cadence });
      sec += 1 + Math.floor(rand() * 5);
    }
    // Standing readings (40 spm) never reach coachReading in the app; drop them for both sides.
    const moving = readings.filter((r) => r.cadence >= 60);
    const config: LiveCoachConfig = { ...CADENCE, warmupMs: 0, maxRepeats: Infinity };
    const expected = todayWithSpacing(moving, MIN_CUE_INTERVAL_MS);
    expect(expected.length).toBeGreaterThan(20);
    expect(live(moving, config)).toEqual(expected);
  });

  test('the only differences from today are the documented ones', () => {
    // Slow from the very start: today cues at 2 s; the live coach waits out the warm-up.
    const readings = Array.from({ length: 100 }, (_, sec) => ({ sec, cadence: 150 }));
    expect(today(readings).map((c) => c[0])).toEqual([2, 27, 52, 77]);
    expect(live(readings, CADENCE).map((c) => c[0])).toEqual([60, 85]);
  });
});
