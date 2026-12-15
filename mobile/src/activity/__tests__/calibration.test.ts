import { calibrationProgress, measureComfortable, timeLeftText, type CalibrationReading } from '../calibration';

/** One reading every `step` seconds for two minutes. */
function walk(valueAt: (t: number) => number, step = 3): CalibrationReading[] {
  const out: CalibrationReading[] = [];
  for (let t = 0; t <= 120; t += step) out.push({ t, value: valueAt(t) });
  return out;
}

describe('comfortable-pace calibration', () => {
  test('a steady walk gives that rhythm', () => {
    const result = measureComfortable(walk(() => 104), 'walk');
    expect(result).toMatchObject({ ok: true, comfortable: 104 });
  });

  test('the slow start is left out', () => {
    // 80 for the first 20 seconds, then 106.
    const result = measureComfortable(walk((t) => (t < 20 ? 80 : 106)), 'walk');
    expect(result).toMatchObject({ ok: true, comfortable: 106 });
  });

  test('a pause to cross the road does not move the answer', () => {
    const result = measureComfortable(walk((t) => (t >= 60 && t < 75 ? 0 : 98)), 'walk');
    expect(result).toMatchObject({ ok: true, comfortable: 98 });
  });

  test('one wild reading does not move the answer (median, not average)', () => {
    const readings = walk(() => 100);
    readings[20].value = 139;
    readings[25].value = 131;
    expect(measureComfortable(readings, 'walk')).toMatchObject({ ok: true, comfortable: 100 });
  });

  test('reports the middle half of the readings as low and high', () => {
    const result = measureComfortable(walk((t) => 96 + (t % 9)), 'walk');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.low).toBeLessThanOrEqual(result.comfortable);
      expect(result.high).toBeGreaterThanOrEqual(result.comfortable);
      expect(result.high - result.low).toBeLessThanOrEqual(8);
    }
  });

  test('too few readings: asks to try again, never guesses', () => {
    const result = measureComfortable([{ t: 30, value: 100 }, { t: 40, value: 101 }], 'walk');
    expect(result).toMatchObject({ ok: false, reason: 'tooFew', readings: 2 });
  });

  test('no sensor at all', () => {
    expect(measureComfortable([], 'walk')).toMatchObject({ ok: false, reason: 'tooFew', readings: 0 });
  });

  test('a rhythm outside the activity range is refused', () => {
    // 150 steps a minute is not a recovery walk; something is wrong (running, or the wrong sensor).
    expect(measureComfortable(walk(() => 150), 'recovery')).toMatchObject({ ok: false, reason: 'outOfRange' });
  });

  test('recovery accepts a slow walk that walking mode also accepts', () => {
    expect(measureComfortable(walk(() => 62), 'recovery')).toMatchObject({ ok: true, comfortable: 62 });
    expect(measureComfortable(walk(() => 62), 'walk')).toMatchObject({ ok: true, comfortable: 62 });
  });

  test('gentle cycling uses pedal turns', () => {
    expect(measureComfortable(walk(() => 58), 'cycle', { gentle: true })).toMatchObject({ ok: true, comfortable: 58 });
    // 110 is a fine standard ride but not a gentle one.
    expect(measureComfortable(walk(() => 110), 'cycle', { gentle: true })).toMatchObject({ ok: false, reason: 'outOfRange' });
    expect(measureComfortable(walk(() => 110), 'cycle')).toMatchObject({ ok: true, comfortable: 110 });
  });

  test('progress and time left', () => {
    expect(calibrationProgress(0)).toBe(0);
    expect(calibrationProgress(60)).toBe(0.5);
    expect(calibrationProgress(500)).toBe(1);
    expect(timeLeftText(0)).toBe('2 minutes left');
    expect(timeLeftText(40)).toBe('1 minute 20 seconds left');
    expect(timeLeftText(119)).toBe('1 second left');
    expect(timeLeftText(120)).toBe('Done');
  });
});

describe('tapping in time (no watch or sensor)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { tempoFromTaps } = require('../calibration') as typeof import('../calibration');
  const taps = (count: number, gapMs: number, jitter = 0) => Array.from({ length: count }, (_, i) => i * gapMs + (i % 2 === 0 ? jitter : -jitter));

  test('steady taps give the rhythm', () => {
    expect(tempoFromTaps(taps(12, 600))).toBe(100);
    expect(tempoFromTaps(taps(12, 1000))).toBe(60);
  });

  test('slightly uneven taps still give the right answer', () => {
    expect(tempoFromTaps(taps(16, 600, 25))).toBeGreaterThanOrEqual(92);
    expect(tempoFromTaps(taps(16, 600, 25))).toBeLessThanOrEqual(110);
  });

  test('a pause in the middle and a double tap are ignored', () => {
    const t = [0, 600, 1200, 1800, 2400, 2450, 3000, 9000, 9600, 10200, 10800, 11400];
    expect(tempoFromTaps(t)).toBe(100);
  });

  test('too few taps: no answer yet', () => {
    expect(tempoFromTaps([])).toBeNull();
    expect(tempoFromTaps(taps(5, 600))).toBeNull();
  });
});
