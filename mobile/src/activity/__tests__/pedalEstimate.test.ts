import { PEDAL_ESTIMATE, appendSamples, estimateRpm, type MotionSample } from '../pedalEstimate';

// A made-up random number generator with a fixed seed, so the tests give the same answer every time.
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  };
}

/** A thigh swinging at `rpm`: gravity moves between the axes once per turn. */
function pedalling(rpm: number, options: { seconds?: number; rate?: number; noise?: number; harmonic?: number; seed?: number } = {}): MotionSample[] {
  const { seconds = 10, rate = 25, noise = 0.03, harmonic = 0.2, seed = 1 } = options;
  const rand = seeded(seed);
  const out: MotionSample[] = [];
  const w = (2 * Math.PI * rpm) / 60;
  for (let i = 0; i < seconds * rate; i += 1) {
    const t = 100 + i / rate;
    out.push({
      t,
      x: 0.35 * Math.sin(w * t) + harmonic * 0.35 * Math.sin(2 * w * t + 0.6) + noise * rand(),
      y: -0.9 + 0.2 * Math.cos(w * t) + noise * rand(),
      z: 0.1 + 0.1 * Math.sin(w * t + 1) + noise * rand(),
    });
  }
  return out;
}

describe('pedal speed from a phone on the leg', () => {
  test('finds steady pedalling across the whole range, within 2 turns a minute', () => {
    for (const rpm of [40, 50, 55, 60, 65, 70, 80, 90, 100, 110]) {
      const found = estimateRpm(pedalling(rpm));
      expect(found).not.toBeNull();
      expect(Math.abs((found as number) - rpm)).toBeLessThanOrEqual(2);
    }
  });

  test('copes with a noisy signal and a strong second bump in each turn', () => {
    const found = estimateRpm(pedalling(62, { noise: 0.15, harmonic: 0.6, seed: 7 }));
    expect(Math.abs((found as number) - 62)).toBeLessThanOrEqual(3);
  });

  test('works at other sensor rates', () => {
    expect(Math.abs((estimateRpm(pedalling(60, { rate: 50 })) as number) - 60)).toBeLessThanOrEqual(2);
    expect(Math.abs((estimateRpm(pedalling(60, { rate: 20 })) as number) - 60)).toBeLessThanOrEqual(2);
  });

  test('says nothing when the leg is still', () => {
    const rand = seeded(3);
    const still = Array.from({ length: 250 }, (_, i) => ({ t: i / 25, x: 0.005 * rand(), y: -1 + 0.005 * rand(), z: 0.005 * rand() }));
    expect(estimateRpm(still)).toBeNull();
  });

  test('says nothing for shaking with no rhythm (a bumpy road, a phone in a bag)', () => {
    const rand = seeded(11);
    const bumps = Array.from({ length: 250 }, (_, i) => ({ t: i / 25, x: 0.6 * rand(), y: -1 + 0.6 * rand(), z: 0.6 * rand() }));
    expect(estimateRpm(bumps)).toBeNull();
  });

  test('says nothing until it has a few seconds of readings', () => {
    expect(estimateRpm([])).toBeNull();
    expect(estimateRpm(pedalling(60, { seconds: 3 }))).toBeNull();
    expect(estimateRpm(pedalling(60, { seconds: PEDAL_ESTIMATE.minWindowSec + 1 }))).not.toBeNull();
  });

  test('never reports a speed outside its range', () => {
    for (const rpm of [10, 20, 160, 200]) {
      const found = estimateRpm(pedalling(rpm));
      if (found != null) {
        expect(found).toBeGreaterThanOrEqual(PEDAL_ESTIMATE.minRpm);
        expect(found).toBeLessThanOrEqual(PEDAL_ESTIMATE.maxRpm);
      }
    }
  });

  test('follows a change of speed once the old readings have gone', () => {
    const slow = pedalling(50, { seconds: 10 });
    const lastT = slow[slow.length - 1].t;
    const fast = pedalling(80, { seconds: 10 }).map((s) => ({ ...s, t: s.t - 100 + lastT + 0.04 }));
    expect(Math.abs((estimateRpm([...slow, ...fast]) as number) - 80)).toBeLessThanOrEqual(2);
  });
});

describe('the buffer of readings', () => {
  test('keeps only the last few seconds and skips damaged readings', () => {
    let buffer: MotionSample[] = [];
    for (let second = 0; second < 30; second += 1) {
      const t = Array.from({ length: 25 }, (_, i) => second + i / 25);
      buffer = appendSamples(buffer, { t, x: t.map(() => 0), y: t.map(() => -1), z: t.map(() => 0) });
    }
    expect(buffer[buffer.length - 1].t - buffer[0].t).toBeLessThanOrEqual(PEDAL_ESTIMATE.windowSec + 1);
    expect(buffer.length).toBeLessThan(260);
    const withBad = appendSamples([], { t: [1, 2, NaN], x: [0, NaN, 0], y: [0, 0, 0], z: [0, 0, 0] });
    expect(withBad).toHaveLength(1);
    expect(appendSamples([], { t: [], x: [], y: [], z: [] })).toEqual([]);
  });
});
