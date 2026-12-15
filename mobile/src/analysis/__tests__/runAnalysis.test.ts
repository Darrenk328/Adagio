import {
  DROP_MIN_SEC,
  analyzeRecord,
  analyzeRun,
  bucketSamples,
  chartSeries,
  chooseBucketCount,
  cleanSamples,
  paceSummary,
  segmentWindows,
  targetAt,
  timeTicks,
  typicalIntervalSec,
  zoneTime,
} from '../runAnalysis';
import { runInput, seeded, steady } from './helpers';

const seg = (id: string, durationSec: number, target: number, label = id) => ({ id, label, durationSec, target });

describe('empty and broken input', () => {
  test('no samples: no data, zeros, nothing throws', () => {
    const a = analyzeRun(runInput([], 0));
    expect(a.hasData).toBe(false);
    expect(a.movingSec).toBe(0);
    expect(a.avgCadence).toBeNull();
    expect(a.drift.slopePer10Min).toBeNull();
    expect(a.drift.confident).toBe(false);
    expect(a.longestInZoneSec).toBe(0);
    expect(a.pace).toBeNull();
  });

  test('a run with a duration but no readings is all "no data"', () => {
    const a = analyzeRun(runInput([], 600));
    expect(a.hasData).toBe(false);
    expect(a.noDataSec).toBe(600);
    expect(a.zone).toEqual(expect.objectContaining({ totalSec: 0, inPct: 0, belowPct: 0, abovePct: 0 }));
  });

  test('rubbish readings are dropped and the rest are put in time order', () => {
    const cleaned = cleanSamples([
      { t: 2, cadence: 170 },
      { t: NaN, cadence: 170 },
      { t: 1, cadence: Infinity },
      { t: 0, cadence: 168 },
      { t: -1, cadence: 170 },
    ]);
    expect(cleaned).toEqual([
      { t: 0, cadence: 168 },
      { t: 2, cadence: 170 },
    ]);
    expect(cleanSamples(undefined)).toEqual([]);
  });

  test('the input samples are never changed', () => {
    const samples = [
      { t: 5, cadence: 170 },
      { t: 0, cadence: 160 },
    ];
    const copy = JSON.parse(JSON.stringify(samples));
    analyzeRun(runInput(samples, 10));
    chartSeries(runInput(samples, 10));
    expect(samples).toEqual(copy);
  });

  test('a single reading is handled', () => {
    const a = analyzeRun(runInput([{ t: 3, cadence: 171 }], 10));
    expect(a.hasData).toBe(true);
    expect(a.avgCadence).toBe(171);
    expect(a.movingSec).toBe(1);
    expect(a.drift.confident).toBe(false);
  });

  test('a duration shorter than the last reading is stretched to fit the readings', () => {
    const a = analyzeRun(runInput(steady(0, 100, 170), 50));
    expect(a.durationSec).toBeGreaterThanOrEqual(99);
    expect(a.movingSec).toBe(100);
  });
});

describe('moving, stopped and gaps', () => {
  test('constant cadence: all moving, nothing stopped', () => {
    const a = analyzeRun(runInput(steady(0, 1200, 170), 1200));
    expect(a.movingSec).toBe(1200);
    expect(a.stoppedSec).toBe(0);
    expect(a.noDataSec).toBe(0);
    expect(a.avgCadence).toBe(170);
    expect(a.medianCadence).toBe(170);
    expect(a.spreadIqr).toBe(0);
  });

  test('a stoplight is "stopped" time and is left out of the averages', () => {
    const samples = [...steady(0, 60, 170), ...steady(60, 90, 0), ...steady(90, 150, 170)];
    const a = analyzeRun(runInput(samples, 150));
    expect(a.movingSec).toBe(120);
    expect(a.stoppedSec).toBe(30);
    expect(a.avgCadence).toBe(170);
    expect(a.minCadence).toBe(170);
  });

  test('a sensor dropout is "no data", not a held cadence', () => {
    const samples = [...steady(0, 100, 170), ...steady(200, 300, 170)];
    const a = analyzeRun(runInput(samples, 300));
    expect(a.movingSec).toBe(200);
    expect(a.noDataSec).toBe(100);
    expect(a.zone?.inSec).toBe(200);
  });

  test('uneven readings are weighted by the seconds they stood for', () => {
    // 170 for 5 s, 160 for 1 s, 170 for 1 s.
    const a = analyzeRun(runInput([{ t: 0, cadence: 170 }, { t: 5, cadence: 160 }, { t: 6, cadence: 170 }], 7));
    expect(a.avgCadence).toBe(168.6);
    expect(a.zone).toEqual(expect.objectContaining({ inSec: 6, belowSec: 1, inPct: 86, belowPct: 14, abovePct: 0 }));
  });

  test('typical interval ignores gaps', () => {
    expect(typicalIntervalSec([...steady(0, 20, 170, 2), ...steady(500, 520, 170, 2)])).toBe(2);
    expect(typicalIntervalSec([])).toBe(1);
  });

  test('cycling uses the bike minimum (20 rpm), not the running 60', () => {
    const samples = steady(0, 600, 50);
    const ride = analyzeRecord({ samples, durationSec: 600, unit: 'rpm', tolerance: 5, targetCadence: 50 });
    const run = analyzeRecord({ samples, durationSec: 600, unit: 'spm', tolerance: 5, targetCadence: 50 });
    expect(ride.movingSec).toBe(600);
    expect(ride.zone?.inPct).toBe(100);
    expect(run.movingSec).toBe(0);
    expect(run.stoppedSec).toBe(600);
    expect(run.hasData).toBe(false);
  });

  test('coasting on a bike (0 rpm) is stopped time', () => {
    const samples = [...steady(0, 300, 85), ...steady(300, 360, 0), ...steady(360, 600, 85)];
    const a = analyzeRecord({ samples, durationSec: 600, unit: 'RPM', tolerance: 5, targetCadence: 85 });
    expect(a.stoppedSec).toBe(60);
    expect(a.avgCadence).toBe(85);
  });
});

describe('time in the target zone', () => {
  const samples = [...steady(0, 60, 170), ...steady(60, 90, 160), ...steady(90, 100, 180)];

  test('in / below / above in seconds and per cent', () => {
    const a = analyzeRun(runInput(samples, 100));
    expect(a.zone).toEqual({ inSec: 60, belowSec: 30, aboveSec: 10, totalSec: 100, inPct: 60, belowPct: 30, abovePct: 10 });
  });

  test('the edge of the tolerance counts as in the zone', () => {
    const a = analyzeRun(runInput([...steady(0, 50, 165), ...steady(50, 100, 175)], 100));
    expect(a.zone?.inPct).toBe(100);
  });

  test('no target means no zone numbers at all', () => {
    const a = analyzeRun(runInput(samples, 100, { targetCadence: undefined }));
    expect(a.zone).toBeNull();
    expect(a.target).toBeNull();
    expect(a.longestInZoneSec).toBe(0);
  });

  test('percentages always add up to exactly 100', () => {
    expect(zoneTime(1, 1, 1)).toEqual(expect.objectContaining({ inPct: 34, belowPct: 33, abovePct: 33 }));
    const rand = seeded(7);
    for (let i = 0; i < 200; i++) {
      const z = zoneTime(rand() * 1000, rand() * 1000, rand() * 1000);
      expect(z.inPct + z.belowPct + z.abovePct).toBe(100);
    }
    expect(zoneTime(0, 0, 0).inPct).toBe(0);
  });

  test('longest streak in the zone', () => {
    const a = analyzeRun(runInput(samples, 100));
    expect(a.longestInZoneSec).toBe(60);
  });

  test('a dropout breaks the streak', () => {
    const a = analyzeRun(runInput([...steady(0, 100, 170), ...steady(200, 350, 170)], 350));
    expect(a.longestInZoneSec).toBe(150);
  });

  test('standing still breaks the streak', () => {
    const a = analyzeRun(runInput([...steady(0, 40, 170), ...steady(40, 45, 0), ...steady(45, 70, 170)], 70));
    expect(a.longestInZoneSec).toBe(40);
  });

  test('drops below the zone: only dips that last count', () => {
    const samples2 = [
      ...steady(0, 30, 170),
      ...steady(30, 30 + DROP_MIN_SEC - 2, 150), // too short to count
      ...steady(33, 60, 170),
      ...steady(60, 70, 150), // one
      ...steady(70, 100, 170),
      ...steady(100, 112, 155), // two
      ...steady(112, 130, 185), // above is not a drop
    ];
    expect(analyzeRun(runInput(samples2, 130)).dropsBelow).toBe(2);
  });

  test('slowing to a stop is not counted as a drop', () => {
    const samples2 = [...steady(0, 30, 170), { t: 30, cadence: 120 }, { t: 31, cadence: 80 }, ...steady(32, 60, 0), ...steady(60, 90, 170)];
    expect(analyzeRun(runInput(samples2, 90)).dropsBelow).toBe(0);
  });
});

describe('intervals (per-segment targets)', () => {
  const segments = [seg('a', 60, 160, 'Easy'), seg('b', 60, 180, 'Fast')];
  // Easy interval held; fast interval run at 170 (under its zone); then 30 s after the plan ended.
  const samples = [...steady(0, 60, 160), ...steady(60, 150, 170)];

  test('segment windows run back to back from zero', () => {
    expect(segmentWindows(segments).map((w) => [w.startSec, w.endSec])).toEqual([
      [0, 60],
      [60, 120],
    ]);
    expect(segmentWindows(undefined)).toEqual([]);
  });

  test('the target follows the interval, and stops when the plan ends', () => {
    const w = segmentWindows(segments);
    expect(targetAt(10, 999, w).target).toBe(160);
    expect(targetAt(60, 999, w).target).toBe(180);
    expect(targetAt(120, 999, w).target).toBeNull();
    expect(targetAt(10, 170, []).target).toBe(170);
    expect(targetAt(10, undefined, []).target).toBeNull();
  });

  test('zone time per interval', () => {
    const a = analyzeRun(runInput(samples, 150, { segments, targetCadence: undefined }));
    expect(a.segments).toHaveLength(2);
    expect(a.segments[0].zone).toEqual(expect.objectContaining({ inSec: 60, inPct: 100 }));
    expect(a.segments[1].zone).toEqual(expect.objectContaining({ belowSec: 60, belowPct: 100 }));
    expect(a.segments[0].avgCadence).toBe(160);
    expect(a.segments[1].avgCadence).toBe(170);
  });

  test('the whole-run zone only counts time that had a target', () => {
    const a = analyzeRun(runInput(samples, 150, { segments, targetCadence: undefined }));
    expect(a.zone).toEqual(expect.objectContaining({ inSec: 60, belowSec: 60, totalSec: 120, inPct: 50, belowPct: 50 }));
    expect(a.movingSec).toBe(150);
    expect(a.target).toBeNull();
  });

  test('a reading never leaks across an interval boundary', () => {
    // One reading every 8 s. The reading at t=56 would normally stand for
    // 8 s, but only 4 s of that is inside interval 1, so it is cut there.
    // The other 4 s is not handed to interval 2 (nobody measured it there).
    const a = analyzeRun(runInput(steady(0, 120, 160, 8), 120, { segments, targetCadence: undefined }));
    expect(a.segments[0].movingSec).toBe(60);
    expect(a.segments[1].movingSec).toBe(56);
  });

  test('segments win over a single target', () => {
    const a = analyzeRun(runInput(samples, 150, { segments, targetCadence: 170 }));
    expect(a.segments[0].zone.inPct).toBe(100);
    expect(a.target).toBeNull();
  });

  test('drift on intervals is measured against each interval target', () => {
    // Planned: 10 min at 180 then 10 min at 160, both held exactly. The raw
    // cadence falls by 20, but the runner did not tire at all.
    const plan = [seg('a', 600, 180), seg('b', 600, 160)];
    const a = analyzeRun(runInput([...steady(0, 600, 180), ...steady(600, 1200, 160)], 1200, { segments: plan, targetCadence: undefined }));
    expect(a.drift.relativeToTarget).toBe(true);
    expect(a.drift.slopePer10Min).toBe(0);
    expect(a.drift.thirds).toEqual([0, 0, 0]);
    expect(a.drift.direction).toBe('steady');
  });
});

describe('cadence drift', () => {
  test('constant cadence: zero drift, confident, steady', () => {
    const a = analyzeRun(runInput(steady(0, 1200, 170), 1200));
    expect(a.drift.slopePer10Min).toBe(0);
    expect(a.drift.confident).toBe(true);
    expect(a.drift.direction).toBe('steady');
    expect(a.drift.thirds).toEqual([170, 170, 170]);
    expect(a.drift.firstToLastChange).toBe(0);
    expect(a.drift.relativeToTarget).toBe(false);
  });

  test('a straight-line fall gives exactly that slope', () => {
    // 180 falling by 0.01 spm every second = 6 spm every 10 minutes.
    const a = analyzeRun(runInput(steady(0, 1200, (t) => 180 - 0.01 * t), 1200, { targetCadence: 175 }));
    expect(a.drift.slopePer10Min).toBeCloseTo(-6, 6);
    expect(a.drift.slopeLowPer10Min).toBeCloseTo(-6, 6);
    expect(a.drift.slopeHighPer10Min).toBeCloseTo(-6, 6);
    expect(a.drift.confident).toBe(true);
    expect(a.drift.direction).toBe('falling');
  });

  test('the same fall split by thirds', () => {
    const a = analyzeRun(runInput(steady(0, 1200, (t) => 180 - 0.01 * t), 1200));
    // Mean of each third: 180 − 0.01 × (middle of the third).
    expect(a.drift.thirds).toEqual([178, 174, 170]);
    expect(a.drift.firstToLastChange).toBe(-8);
  });

  test('a straight-line rise is "rising"', () => {
    const a = analyzeRun(runInput(steady(0, 1800, (t) => 160 + 0.005 * t), 1800));
    expect(a.drift.slopePer10Min).toBeCloseTo(3, 6);
    expect(a.drift.direction).toBe('rising');
  });

  test('the slope is the same when readings come every 5 s instead of every second', () => {
    const a = analyzeRun(runInput(steady(0, 1200, (t) => 180 - 0.01 * t, 5), 1200));
    expect(a.drift.slopePer10Min).toBeCloseTo(-6, 6);
    expect(a.drift.confident).toBe(true);
  });

  test('short runs (under 10 minutes) are never confident, even with a clear fall', () => {
    const a = analyzeRun(runInput(steady(0, 540, (t) => 180 - 0.02 * t), 540));
    expect(a.drift.slopePer10Min).toBeCloseTo(-12, 6);
    expect(a.drift.confident).toBe(false);
    expect(a.drift.direction).toBe('unclear');
  });

  test('too few readings: not confident', () => {
    // 20 minutes on the clock but only one reading a minute.
    const a = analyzeRun(runInput(steady(0, 1200, (t) => 180 - 0.01 * t, 60), 1200));
    expect(a.drift.confident).toBe(false);
  });

  test('sparse noisy readings: low confidence, direction unclear', () => {
    const rand = seeded(42);
    const a = analyzeRun(runInput(steady(0, 720, () => 170 + Math.round((rand() - 0.5) * 30), 10), 720));
    expect(a.drift.points).toBeGreaterThanOrEqual(30);
    expect(a.drift.confident).toBe(false);
    expect(a.drift.direction).toBe('unclear');
    expect((a.drift.slopeHighPer10Min as number) - (a.drift.slopeLowPer10Min as number)).toBeGreaterThan(6);
  });

  test('a real fall still shows through heavy noise on a long run', () => {
    const rand = seeded(3);
    const a = analyzeRun(runInput(steady(0, 2400, (t) => 180 - 0.01 * t + (rand() - 0.5) * 16), 2400));
    expect(a.drift.confident).toBe(true);
    expect(a.drift.direction).toBe('falling');
    expect(a.drift.slopePer10Min as number).toBeGreaterThan(-7.5);
    expect(a.drift.slopePer10Min as number).toBeLessThan(-4.5);
  });

  test('one stoplight and one sprint do not change the slope', () => {
    const samples = steady(0, 1200, (t) => (t >= 300 && t < 330 ? 0 : t >= 700 && t < 715 ? 200 : 170));
    const a = analyzeRun(runInput(samples, 1200));
    expect(a.drift.slopePer10Min).toBe(0);
    expect(a.drift.direction).toBe('steady');
  });

  test('a gap in the middle does not break the fit', () => {
    const f = (t: number) => 180 - 0.01 * t;
    const a = analyzeRun(runInput([...steady(0, 500, f), ...steady(700, 1500, f)], 1500));
    expect(a.drift.slopePer10Min).toBeCloseTo(-6, 6);
    expect(a.noDataSec).toBe(200);
  });

  test('a third with no moving data is null and the result is not confident', () => {
    const a = analyzeRun(runInput([...steady(0, 800, 170), ...steady(800, 1200, 0)], 1200));
    expect(a.drift.thirds[2]).toBeNull();
    expect(a.drift.firstToLastChange).toBeNull();
    expect(a.drift.confident).toBe(false);
  });
});

describe('pace summary', () => {
  test('phone GPS distance wins: pace is time over distance', () => {
    const p = paceSummary(runInput(steady(0, 1500, 170), 1500, { gpsDistanceMeters: 5000, paceUnit: 'km', targetPaceSeconds: 290 }));
    expect(p).toEqual(expect.objectContaining({ distanceMeters: 5000, distanceSource: 'gps', avgPaceSeconds: 300, vsTargetSeconds: 10 }));
  });

  test('watch distance is last minus first', () => {
    const samples = steady(0, 900, 170).map((s) => ({ ...s, distanceMeters: 100 + (s.t / 899) * 3000 }));
    const p = paceSummary(runInput(samples, 900, { paceUnit: 'km' }));
    expect(p?.distanceSource).toBe('watch');
    expect(p?.distanceMeters).toBe(3000);
    expect(p?.avgPaceSeconds).toBe(300);
  });

  test('speed readings alone give an estimate', () => {
    const samples = steady(0, 101, 170).map((s) => ({ ...s, speedMps: 3 }));
    const p = paceSummary(runInput(samples, 100, { paceUnit: 'km' }));
    expect(p?.distanceSource).toBe('estimate');
    expect(p?.distanceMeters).toBe(300);
    expect(p?.avgPaceSeconds).toBe(333);
    expect(p?.avgMovingSpeedMps).toBe(3);
  });

  test('miles are the default unit', () => {
    const p = paceSummary(runInput([], 1609.344 / 3, { gpsDistanceMeters: 1609.344 }));
    expect(p?.paceUnit).toBe('mi');
    expect(p?.avgPaceSeconds).toBe(536);
    expect(p?.targetPaceSeconds).toBeNull();
    expect(p?.vsTargetSeconds).toBeNull();
  });

  test('no speed and no distance: no pace summary', () => {
    expect(paceSummary(runInput(steady(0, 100, 170), 100))).toBeNull();
    expect(analyzeRun(runInput(steady(0, 100, 170), 100)).pace).toBeNull();
  });
});

describe('chart buckets', () => {
  test('bucket count: up to 120, never narrower than two readings', () => {
    expect(chooseBucketCount(1200, 1)).toBe(120);
    expect(chooseBucketCount(7200, 1)).toBe(120);
    expect(chooseBucketCount(100, 1)).toBe(50);
    expect(chooseBucketCount(60, 5)).toBe(6);
    expect(chooseBucketCount(1, 5)).toBe(1);
    expect(chooseBucketCount(0, 1)).toBe(0);
  });

  test('evenly spaced points from even readings', () => {
    const b = bucketSamples(steady(0, 1200, 170), 1200, 120, 60);
    expect(b).toHaveLength(120);
    expect(b[0]).toEqual({ index: 0, tStart: 0, tEnd: 10, cadence: 170, min: 170, max: 170, count: 10, state: 'moving' });
    expect(b[119].tEnd).toBe(1200);
    expect(b.every((x) => x.state === 'moving' && x.count === 10)).toBe(true);
  });

  test('a bucket averages its moving readings and keeps min and max', () => {
    const b = bucketSamples([{ t: 0, cadence: 160 }, { t: 1, cadence: 170 }, { t: 2, cadence: 0 }, { t: 3, cadence: 180 }], 4, 1, 60);
    expect(b[0]).toEqual(expect.objectContaining({ cadence: 170, min: 160, max: 180, count: 4, state: 'moving' }));
  });

  test('gaps are kept as gaps', () => {
    const b = bucketSamples([...steady(0, 100, 170), ...steady(200, 300, 170)], 300, 30, 60);
    expect(b.slice(0, 10).every((x) => x.state === 'moving')).toBe(true);
    expect(b.slice(10, 20).every((x) => x.state === 'gap' && x.cadence === null)).toBe(true);
    expect(b.slice(20).every((x) => x.state === 'moving')).toBe(true);
  });

  test('stopped time is marked as stopped, with no cadence', () => {
    const b = bucketSamples([...steady(0, 50, 170), ...steady(50, 100, 0)], 100, 10, 60);
    expect(b[4].state).toBe('moving');
    expect(b[5]).toEqual(expect.objectContaining({ state: 'stopped', cadence: null }));
  });

  test('a bucket between two close readings is filled in, not left as a hole', () => {
    // Readings every 4 s, buckets 2 s wide: every other bucket has no reading.
    const b = bucketSamples(steady(0, 41, (t) => 160 + t, 4), 40, 20, 60);
    expect(b[1]).toEqual(expect.objectContaining({ state: 'moving', count: 0, cadence: 163 }));
    expect(b.filter((x) => x.state === 'gap')).toHaveLength(0);
  });

  test('no duration or no buckets gives an empty list', () => {
    expect(bucketSamples(steady(0, 10, 170), 0, 10, 60)).toEqual([]);
    expect(bucketSamples(steady(0, 10, 170), 10, 0, 60)).toEqual([]);
  });

  test('time ticks use round steps and start at zero', () => {
    expect(timeTicks(1920)).toEqual([0, 600, 1200, 1800]);
    expect(timeTicks(45)).toEqual([0, 10, 20, 30, 40]);
    expect(timeTicks(300)).toEqual([0, 60, 120, 180, 240, 300]);
    expect(timeTicks(0)).toEqual([0]);
  });
});

describe('chart series', () => {
  test('single target: one band, zones per bucket, rounded axis', () => {
    const samples = [...steady(0, 600, 170), ...steady(600, 900, 160), ...steady(900, 1200, 181)];
    const s = chartSeries(runInput(samples, 1200));
    expect(s.buckets).toHaveLength(120);
    expect(s.bands).toEqual([{ tStart: 0, tEnd: 1200, target: 170, low: 165, high: 175 }]);
    expect(s.buckets[0].zone).toBe('in');
    expect(s.buckets[70].zone).toBe('below');
    expect(s.buckets[110].zone).toBe('above');
    expect(s.yMin).toBe(155);
    expect(s.yMax).toBe(185);
    expect(s.ticks[0]).toBe(0);
  });

  test('intervals: one band per interval, none after the plan ends', () => {
    const segments = [seg('a', 300, 160), seg('b', 300, 180)];
    const s = chartSeries(runInput(steady(0, 900, 170), 900, { segments, targetCadence: undefined }));
    expect(s.bands.map((b) => [b.tStart, b.tEnd, b.target])).toEqual([
      [0, 300, 160],
      [300, 600, 180],
    ]);
    expect(s.buckets[0].zone).toBe('above');
    expect(s.buckets[50].zone).toBe('below');
    expect(s.buckets[s.buckets.length - 1]).toEqual(expect.objectContaining({ zone: 'none', target: null }));
  });

  test('a plan longer than the run is cut off at the end of the run', () => {
    const s = chartSeries(runInput(steady(0, 400, 170), 400, { segments: [seg('a', 300, 160), seg('b', 300, 180), seg('c', 300, 170)], targetCadence: undefined }));
    expect(s.bands).toHaveLength(2);
    expect(s.bands[1].tEnd).toBe(400);
  });

  test('no target: no bands and no zones, but still a chart', () => {
    const s = chartSeries(runInput(steady(0, 300, 170), 300, { targetCadence: undefined }));
    expect(s.bands).toEqual([]);
    expect(s.buckets.every((b) => b.zone === 'none')).toBe(true);
    expect(s.yMax).toBeGreaterThan(s.yMin);
  });

  test('an empty run gives an empty, drawable series', () => {
    const s = chartSeries(runInput([], 0));
    expect(s.buckets).toEqual([]);
    expect(s.yMax).toBeGreaterThan(s.yMin);
    expect(s.ticks).toEqual([0]);
  });
});

describe('easy intervals, per-interval tolerance and real start times', () => {
  it('an easy interval is not judged against a target', () => {
    // Warm-up at a relaxed 150, then 10 minutes right on 180.
    const plan = [{ ...seg('warm', 600, 170), easy: true }, seg('work', 600, 180)];
    const a = analyzeRun(runInput([...steady(0, 600, 150), ...steady(600, 1200, 180)], 1200, { segments: plan, targetCadence: undefined }));
    expect(a.zone?.inPct).toBe(100);
    expect(a.zone?.belowSec).toBe(0);
    expect(a.segments[0].zone.totalSec).toBe(0);
    const chart = chartSeries(runInput([...steady(0, 600, 150), ...steady(600, 1200, 180)], 1200, { segments: plan, targetCadence: undefined }));
    expect(chart.bands).toHaveLength(1);
    expect(chart.bands[0].target).toBe(180);
  });

  it("an interval's own tolerance is used", () => {
    const plan = [{ ...seg('wide', 600, 170), tolerance: 12 }];
    const a = analyzeRun(runInput(steady(0, 600, 160), 600, { segments: plan, targetCadence: undefined, tolerance: 5 }));
    expect(a.zone?.inPct).toBe(100);
  });

  it('uses when each interval really began', () => {
    // A distance step estimated at 300 s that really took 500 s.
    const plan = [{ ...seg('a', 300, 160), startedAtSec: 0 }, { ...seg('b', 300, 180), startedAtSec: 500 }];
    const a = analyzeRun(runInput([...steady(0, 500, 160), ...steady(500, 800, 180)], 800, { segments: plan, targetCadence: undefined }));
    expect(a.zone?.inPct).toBe(100);
    expect(a.segments[0].movingSec).toBeGreaterThan(450);
  });
});

describe('interval windows from real start times', () => {
  const { segmentWindows } = require('../runAnalysis');
  const at = (id: string, len: number, startedAtSec?: number, extra: object = {}) => ({ ...seg(id, len, 170), ...(startedAtSec != null ? { startedAtSec } : {}), ...extra });
  const spans = (w: { startSec: number; endSec: number }[]) => w.map((x) => [x.startSec, x.endSec]);

  it('a step that ends early does not hide the next one', () => {
    expect(spans(segmentWindows([at('a', 300, 0), at('b', 300, 200), at('c', 300, 500)], 900))).toEqual([[0, 200], [200, 500], [500, 900]]);
  });

  it('the last step reached runs to the end of the run, or to its recorded end', () => {
    expect(spans(segmentWindows([at('a', 300, 0), at('b', 300, 350)], 1000))).toEqual([[0, 350], [350, 1000]]);
    expect(spans(segmentWindows([at('a', 300, 0), at('b', 300, 350, { endedAtSec: 700 })], 1000))).toEqual([[0, 350], [350, 700]]);
  });

  it('steps never reached get no time', () => {
    const w = segmentWindows([at('a', 300, 0), at('b', 300, 310), at('c', 300)], 400);
    expect(spans(w.slice(0, 2))).toEqual([[0, 310], [310, 400]]);
    expect(w[2].startSec).toBe(Infinity);
  });

  it('older records are laid back to back', () => {
    expect(spans(segmentWindows([at('a', 300), at('b', 200)], 900))).toEqual([[0, 300], [300, 500]]);
  });
});
