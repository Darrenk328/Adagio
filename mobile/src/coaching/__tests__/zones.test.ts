import {
  AGE_ESTIMATE_LABEL,
  HR_ZONES_NOTE,
  classifyHr,
  classifyPace,
  estimateMaxHrFromAge,
  hrTargetRange,
  hrVsRange,
  hrZones,
  isPlausibleHr,
  paceVsTarget,
  paceZones,
  resolveMaxHr,
} from '../zones';

describe('maximum heart rate', () => {
  test('220 minus age', () => {
    expect(estimateMaxHrFromAge(16)).toBe(204);
    expect(estimateMaxHrFromAge(40)).toBe(180);
  });

  test('ages we do not believe give null', () => {
    expect(estimateMaxHrFromAge(3)).toBeNull();
    expect(estimateMaxHrFromAge(140)).toBeNull();
    expect(estimateMaxHrFromAge(NaN)).toBeNull();
    expect(estimateMaxHrFromAge('16')).toBeNull();
  });

  test('a measured maximum wins over the age estimate', () => {
    expect(resolveMaxHr({ age: 40, measuredMaxHr: 192 })).toEqual({ maxHr: 192, source: 'measured', label: 'Your measured maximum' });
  });

  test('the age estimate is always labelled as a rough estimate', () => {
    const r = resolveMaxHr({ age: 40 });
    expect(r).toEqual({ maxHr: 180, source: 'ageEstimate', label: AGE_ESTIMATE_LABEL });
    expect(r?.label).toMatch(/rough estimate/i);
  });

  test('a typo for the measured maximum falls back to age; nothing usable gives null', () => {
    expect(resolveMaxHr({ age: 40, measuredMaxHr: 19 })?.source).toBe('ageEstimate');
    expect(resolveMaxHr({ measuredMaxHr: 500 })).toBeNull();
    expect(resolveMaxHr({})).toBeNull();
  });

  test('the note says it is not medical advice and to stop for pain', () => {
    expect(HR_ZONES_NOTE).toMatch(/not medical advice/);
    expect(HR_ZONES_NOTE).toMatch(/stop if you feel pain/);
  });
});

describe('heart-rate zones', () => {
  const zones = hrZones(200);

  test('five zones as percentages of the maximum', () => {
    expect(zones.map((z) => [z.zone, z.lowBpm, z.highBpm])).toEqual([
      [1, 100, 119],
      [2, 120, 139],
      [3, 140, 159],
      [4, 160, 179],
      [5, 180, 200],
    ]);
    expect(zones.map((z) => z.name)).toEqual(['Very easy', 'Easy', 'Steady', 'Hard', 'Very hard']);
  });

  test('zones never overlap or leave a hole, whatever the maximum', () => {
    for (let max = 150; max <= 215; max++) {
      const z = hrZones(max);
      for (let i = 1; i < z.length; i++) expect(z[i].lowBpm).toBe(z[i - 1].highBpm + 1);
      expect(z[4].highBpm).toBe(max);
    }
  });

  test('classifying a reading', () => {
    expect(classifyHr(90, zones)).toBe(0);
    expect(classifyHr(100, zones)).toBe(1);
    expect(classifyHr(139, zones)).toBe(2);
    expect(classifyHr(140, zones)).toBe(3);
    expect(classifyHr(200, zones)).toBe(5);
    expect(classifyHr(212, zones)).toBe(5);
  });

  test('glitches and missing values are not classified', () => {
    expect(classifyHr(0, zones)).toBeNull();
    expect(classifyHr(400, zones)).toBeNull();
    expect(classifyHr(null, zones)).toBeNull();
    expect(classifyHr(150, [])).toBeNull();
    expect(isPlausibleHr(150)).toBe(true);
    expect(isPlausibleHr(NaN)).toBe(false);
    expect(hrZones(0)).toEqual([]);
  });

  test('below / in / above a target zone, ends included', () => {
    const range = hrTargetRange(zones, 3)!;
    expect(range).toEqual({ lowBpm: 140, highBpm: 159 });
    expect(hrVsRange(139, range)).toBe('below');
    expect(hrVsRange(140, range)).toBe('in');
    expect(hrVsRange(159, range)).toBe('in');
    expect(hrVsRange(160, range)).toBe('above');
    expect(hrVsRange(undefined, range)).toBeNull();
    expect(hrTargetRange([], 3)).toBeNull();
  });
});

describe('pace zones', () => {
  test('five bands around the target, 15 s either side by default', () => {
    const z = paceZones(540);
    expect(z.map((x) => x.id)).toEqual(['muchFaster', 'faster', 'onPace', 'slower', 'muchSlower']);
    expect(z[2]).toEqual({ id: 'onPace', name: 'On pace', fastestSec: 525, slowestSec: 555 });
    expect(z[0].fastestSec).toBeNull();
    expect(z[4]).toEqual(expect.objectContaining({ fastestSec: 585, slowestSec: null }));
    expect(paceZones(0)).toEqual([]);
  });

  test('a smaller number of seconds is a faster pace', () => {
    expect(classifyPace(540, 540)).toBe('onPace');
    expect(classifyPace(555, 540)).toBe('onPace');
    expect(classifyPace(556, 540)).toBe('slower');
    expect(classifyPace(586, 540)).toBe('muchSlower');
    expect(classifyPace(524, 540)).toBe('faster');
    expect(classifyPace(490, 540)).toBe('muchFaster');
  });

  test('custom tolerance and unusable readings', () => {
    expect(classifyPace(560, 540, 30)).toBe('onPace');
    expect(classifyPace(0, 540)).toBeNull();
    expect(classifyPace(null, 540)).toBeNull();
    expect(classifyPace(540, 0)).toBeNull();
  });

  test('three-way answer', () => {
    expect(paceVsTarget(600, 540)).toBe('slower');
    expect(paceVsTarget(545, 540)).toBe('onPace');
    expect(paceVsTarget(480, 540)).toBe('faster');
    expect(paceVsTarget(Infinity, 540)).toBeNull();
  });
});
