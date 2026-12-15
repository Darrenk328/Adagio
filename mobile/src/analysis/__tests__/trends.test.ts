import {
  TREND,
  dayNumber,
  findTrends,
  isoWeek,
  localYmd,
  personalBests,
  shortDate,
  trendInsightCandidates,
  trendInsights,
  trendRunsFromRecords,
  weekStart,
  weeklyAggregates,
  ymdFromDayNumber,
  ymdKey,
  type TrendRun,
  type Ymd,
} from '../trends';
import { steady } from './helpers';

const ymd = (y: number, m: number, d: number): Ymd => ({ y, m, d });
const TODAY = ymd(2026, 11, 17); // a Tuesday

let nextId = 0;
/** A run boiled down by hand: 30 minutes, all moving, single target 170. */
function run(day: Ymd, over: Partial<TrendRun> = {}): TrendRun {
  nextId += 1;
  const movingSec = over.movingSec ?? 1800;
  const inZonePct = over.inZonePct === undefined ? 70 : over.inZonePct;
  return {
    id: `r${String(nextId).padStart(3, '0')}`,
    day,
    sport: 'run',
    durationSec: movingSec,
    movingSec,
    avgCadence: 168,
    inZonePct,
    inZoneSec: inZonePct == null ? 0 : (movingSec * inZonePct) / 100,
    zoneSec: inZonePct == null ? 0 : movingSec,
    longestInZoneSec: 300,
    driftPer10Min: null,
    target: 170,
    ...over,
  };
}

describe('calendar days and weeks', () => {
  test('weeks start on Monday', () => {
    expect(weekStart(ymd(2026, 11, 17))).toEqual(ymd(2026, 11, 16)); // Tuesday
    expect(weekStart(ymd(2026, 11, 16))).toEqual(ymd(2026, 11, 16)); // Monday
    expect(weekStart(ymd(2026, 11, 22))).toEqual(ymd(2026, 11, 16)); // Sunday
    expect(weekStart(ymd(2026, 11, 23))).toEqual(ymd(2026, 11, 23));
  });

  test('weeks cross month and year ends', () => {
    expect(weekStart(ymd(2026, 12, 1))).toEqual(ymd(2026, 11, 30));
    expect(weekStart(ymd(2027, 1, 1))).toEqual(ymd(2026, 12, 28));
    expect(weekStart(ymd(2024, 3, 1))).toEqual(ymd(2024, 2, 26)); // leap year
  });

  test('ISO week numbers', () => {
    expect(isoWeek(ymd(2026, 11, 17))).toEqual({ year: 2026, week: 47 });
    expect(isoWeek(ymd(2027, 1, 1))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(ymd(2024, 12, 30))).toEqual({ year: 2025, week: 1 });
    expect(isoWeek(ymd(2026, 1, 1))).toEqual({ year: 2026, week: 1 });
  });

  test('clock-change days are still exactly one day long', () => {
    // US clocks: forward on 8 March 2026, back on 1 November 2026.
    // UK clocks: forward on 29 March 2026, back on 25 October 2026.
    for (const [a, b] of [
      [ymd(2026, 3, 7), ymd(2026, 3, 9)],
      [ymd(2026, 10, 31), ymd(2026, 11, 2)],
      [ymd(2026, 3, 28), ymd(2026, 3, 30)],
      [ymd(2026, 10, 24), ymd(2026, 10, 26)],
    ]) {
      expect(dayNumber(b) - dayNumber(a)).toBe(2);
    }
    expect(weekStart(ymd(2026, 3, 8))).toEqual(ymd(2026, 3, 2));
    expect(weekStart(ymd(2026, 3, 9))).toEqual(ymd(2026, 3, 9));
    expect(weekStart(ymd(2026, 11, 1))).toEqual(ymd(2026, 10, 26));
    expect(weekStart(ymd(2026, 11, 2))).toEqual(ymd(2026, 11, 2));
  });

  test('day numbers round-trip for every day of two years', () => {
    const start = dayNumber(ymd(2026, 1, 1));
    for (let n = start; n < start + 731; n++) expect(dayNumber(ymdFromDayNumber(n))).toBe(n);
  });

  test('local day comes from the local clock, late at night included', () => {
    expect(localYmd(new Date(2026, 2, 8, 23, 30).getTime())).toEqual(ymd(2026, 3, 8));
    expect(localYmd(new Date(2026, 10, 1, 0, 30).getTime())).toEqual(ymd(2026, 11, 1));
  });

  test('keys and labels', () => {
    expect(ymdKey(ymd(2026, 3, 9))).toBe('2026-03-09');
    expect(shortDate(ymd(2026, 11, 9))).toBe('9 Nov');
  });
});

describe('weekly aggregates', () => {
  test('eight weeks, oldest first, ending with this week, empty weeks included', () => {
    const weeks = weeklyAggregates([], TODAY);
    expect(weeks).toHaveLength(8);
    expect(weeks[7].key).toBe('2026-11-16');
    expect(weeks[0].key).toBe('2026-09-28');
    expect(weeks.every((w) => w.runs === 0 && w.totalSec === 0 && w.avgCadence === null && w.inZonePct === null)).toBe(true);
  });

  test('runs land in the right week, Sunday and Monday on different sides', () => {
    const weeks = weeklyAggregates([run(ymd(2026, 11, 15)), run(ymd(2026, 11, 16)), run(ymd(2026, 11, 17))], TODAY, 2);
    expect(weeks.map((w) => w.runs)).toEqual([1, 2]);
    expect(weeks[1].label).toBe('16 Nov');
  });

  test('totals, weighted cadence, pooled zone share and median drift', () => {
    const weeks = weeklyAggregates(
      [
        run(ymd(2026, 11, 16), { movingSec: 600, avgCadence: 160, inZonePct: 50, driftPer10Min: -6 }),
        run(ymd(2026, 11, 17), { movingSec: 1800, avgCadence: 172, inZonePct: 90, driftPer10Min: -2 }),
        run(ymd(2026, 11, 17), { movingSec: 600, avgCadence: null, inZonePct: null, driftPer10Min: -1 }),
      ],
      TODAY,
      1,
    );
    expect(weeks[0]).toEqual(
      expect.objectContaining({ runs: 3, totalSec: 3000, movingSec: 3000, avgCadence: 169, inZonePct: 80, driftPer10Min: -2 }),
    );
  });

  test('runs outside the window are ignored', () => {
    const weeks = weeklyAggregates([run(ymd(2026, 1, 5)), run(ymd(2026, 11, 24))], TODAY, 4);
    expect(weeks.reduce((a, w) => a + w.runs, 0)).toBe(0);
  });

  test('a week that contains a clock change still gets all seven days', () => {
    const days = [26, 27, 28, 29, 30, 31].map((d) => run(ymd(2026, 10, d)));
    const weeks = weeklyAggregates([...days, run(ymd(2026, 11, 1))], ymd(2026, 11, 1), 1);
    expect(weeks[0].key).toBe('2026-10-26');
    expect(weeks[0].runs).toBe(7);
  });
});

describe('trend findings', () => {
  // The 4-week span ending in the week of 17 Nov: early = 26 Oct to 8 Nov, late = 9 Nov to 22 Nov.
  const early = [ymd(2026, 10, 27), ymd(2026, 11, 3)];
  const late = [ymd(2026, 11, 10), ymd(2026, 11, 17)];

  test('"cadence is up 4 spm over the last 4 weeks"', () => {
    const runs = [...early.map((d) => run(d, { avgCadence: 165 })), ...late.map((d) => run(d, { avgCadence: 169 }))];
    const f = findTrends(runs, TODAY).find((x) => x.metric === 'cadence');
    expect(f).toEqual(expect.objectContaining({ direction: 'up', change: 4, from: 165, to: 169, weeks: 4 }));
    expect(f?.text).toBe('Your average cadence is up 4 spm over the last 4 weeks.');
  });

  test('a fall is reported the same plain way', () => {
    const runs = [...early.map((d) => run(d, { avgCadence: 172 })), ...late.map((d) => run(d, { avgCadence: 167 }))];
    expect(findTrends(runs, TODAY)[0].text).toBe('Your average cadence is down 5 spm over the last 4 weeks.');
  });

  test('small changes are noise, not progress', () => {
    const runs = [...early.map((d) => run(d, { avgCadence: 166 })), ...late.map((d) => run(d, { avgCadence: 166 + TREND.cadence - 1 }))];
    expect(findTrends(runs, TODAY)).toEqual([]);
  });

  test('too few runs: nothing is claimed', () => {
    const runs = [run(early[0], { avgCadence: 160 }), run(late[0], { avgCadence: 175 })];
    expect(findTrends(runs, TODAY)).toEqual([]);
  });

  test('all the runs in one half: nothing to compare', () => {
    const runs = [run(late[0], { avgCadence: 160 }), run(late[1], { avgCadence: 175 }), run(late[1], { avgCadence: 175 })];
    expect(findTrends(runs, TODAY)).toEqual([]);
  });

  test('runs older than the span are left out', () => {
    const runs = [run(ymd(2026, 9, 1), { avgCadence: 150 }), run(ymd(2026, 9, 2), { avgCadence: 150 }), run(late[0], { avgCadence: 175 })];
    expect(findTrends(runs, TODAY)).toEqual([]);
  });

  test('time in zone going up', () => {
    const runs = [...early.map((d) => run(d, { inZonePct: 60 })), ...late.map((d) => run(d, { inZonePct: 75 }))];
    const f = findTrends(runs, TODAY).find((x) => x.metric === 'inZone');
    expect(f?.text).toBe('You are spending more time in your target zone: 60% to 75% over the last 4 weeks.');
  });

  test('time in zone going down is said gently', () => {
    const runs = [...early.map((d) => run(d, { inZonePct: 80 })), ...late.map((d) => run(d, { inZonePct: 60 }))];
    const f = findTrends(runs, TODAY).find((x) => x.metric === 'inZone');
    expect(f?.direction).toBe('down');
    expect(f?.text).toContain('went from 80% to 60%');
  });

  test('a 5-point wobble in zone time is not reported', () => {
    const runs = [...early.map((d) => run(d, { inZonePct: 70 })), ...late.map((d) => run(d, { inZonePct: 75 }))];
    expect(findTrends(runs, TODAY)).toEqual([]);
  });

  test('drift trend: cadence holding up better late in runs', () => {
    const runs = [...early.map((d) => run(d, { driftPer10Min: -6 })), ...late.map((d) => run(d, { driftPer10Min: -2 }))];
    const f = findTrends(runs, TODAY).find((x) => x.metric === 'drift');
    expect(f).toEqual(expect.objectContaining({ direction: 'up', change: 4 }));
    expect(f?.text).toContain('holding up better late in your runs');
  });

  test('rides and runs are never mixed', () => {
    const runs = [
      ...early.map((d) => run(d, { avgCadence: 165 })),
      ...late.map((d) => run(d, { avgCadence: 85, sport: 'bike' })),
      run(late[0], { avgCadence: 166 }),
    ];
    expect(findTrends(runs, TODAY, 'run')).toEqual([]);
    expect(findTrends(runs, TODAY, 'bike')).toEqual([]);
  });
});

describe('personal bests', () => {
  const a = run(ymd(2026, 10, 1), { inZoneSec: 900, longestInZoneSec: 400, inZonePct: 50, avgCadence: 166, durationSec: 1800 });
  const b = run(ymd(2026, 10, 8), { inZoneSec: 1500, longestInZoneSec: 350, inZonePct: 83, avgCadence: 169, durationSec: 1800 });
  const short = run(ymd(2026, 10, 9), { movingSec: 120, durationSec: 120, inZoneSec: 120, inZonePct: 100, avgCadence: 170, longestInZoneSec: 120 });
  const bests = personalBests([a, b, short]);

  test('most time in zone and longest streak', () => {
    expect(bests.mostTimeInZone).toEqual({ runId: b.id, day: b.day, value: 1500 });
    expect(bests.longestStreak).toEqual({ runId: a.id, day: a.day, value: 400 });
  });

  test('a two-minute run cannot set the percentage bests', () => {
    expect(bests.bestInZonePct?.runId).toBe(b.id);
    expect(bests.closestToTarget).toEqual(expect.objectContaining({ runId: b.id, value: 1, avgCadence: 169, target: 170 }));
  });

  test('longest run, ties go to whoever did it first', () => {
    expect(bests.longestRun?.runId).toBe(a.id);
  });

  test('no runs: every best is null', () => {
    expect(personalBests([])).toEqual({ mostTimeInZone: null, longestStreak: null, bestInZonePct: null, closestToTarget: null, longestRun: null });
    expect(personalBests([a, b], 'bike').longestRun).toBeNull();
  });
});

describe('trend insight sentences', () => {
  test('fewer than three runs: a friendly "not yet"', () => {
    expect(trendInsights([], TODAY)).toEqual([expect.objectContaining({ id: 'trend.needMore', text: 'Trends will show up here after your first few runs.' })]);
    expect(trendInsights([run(TODAY)], TODAY)[0].text).toBe('Trends need a few more runs. 1 saved so far.');
  });

  test('at most three, most relevant first', () => {
    const runs = [
      run(ymd(2026, 10, 27), { avgCadence: 164, inZonePct: 55, inZoneSec: 990, driftPer10Min: -7 }),
      run(ymd(2026, 11, 3), { avgCadence: 165, inZonePct: 60, inZoneSec: 1080, driftPer10Min: -6 }),
      run(ymd(2026, 11, 16), { avgCadence: 169, inZonePct: 80, inZoneSec: 1440, driftPer10Min: -2 }),
      run(ymd(2026, 11, 16), { avgCadence: 170, inZonePct: 82, inZoneSec: 1476, driftPer10Min: -2 }),
      run(ymd(2026, 11, 17), { avgCadence: 170, inZonePct: 85, inZoneSec: 1530, driftPer10Min: -1 }),
    ];
    const all = trendInsightCandidates(runs, TODAY);
    expect(all.map((i) => i.id).sort()).toEqual(['trend.bestZoneTime', 'trend.cadence.up', 'trend.drift.up', 'trend.inZone.up', 'trend.regular']);
    const picked = trendInsights(runs, TODAY);
    expect(picked.map((i) => i.id)).toEqual(['trend.bestZoneTime', 'trend.cadence.up', 'trend.inZone.up']);
    expect(picked[0].text).toBe('New best: 26 minutes in your target zone in one run.');
  });

  test('the order of the saved runs does not change the answer', () => {
    const runs = [
      run(ymd(2026, 10, 27), { avgCadence: 164 }),
      run(ymd(2026, 11, 3), { avgCadence: 165 }),
      run(ymd(2026, 11, 10), { avgCadence: 170 }),
      run(ymd(2026, 11, 17), { avgCadence: 171 }),
    ];
    expect(trendInsights([...runs].reverse(), TODAY)).toEqual(trendInsights(runs, TODAY));
  });

  test('nothing changed: says so instead of inventing progress', () => {
    const runs = [ymd(2026, 10, 27), ymd(2026, 11, 3), ymd(2026, 11, 10)].map((d) => run(d, { inZoneSec: 100, longestInZoneSec: 100 }));
    expect(trendInsights(runs, TODAY).map((i) => i.id)).toEqual(['trend.steady']);
  });

  test('an old personal best is not announced as news', () => {
    const runs = [
      run(ymd(2026, 9, 1), { inZoneSec: 1700 }),
      run(ymd(2026, 9, 2), { inZoneSec: 900 }),
      run(ymd(2026, 9, 3), { inZoneSec: 900 }),
    ];
    expect(trendInsights(runs, TODAY).map((i) => i.id)).not.toContain('trend.bestZoneTime');
  });

  test('ride wording', () => {
    expect(trendInsights([], TODAY, 'bike')[0].text).toBe('Trends will show up here after your first few rides.');
  });
});

describe('from saved workouts', () => {
  const record = (id: string, endedAt: number, cadence: number, extra: object = {}) => ({
    id,
    endedAt,
    unit: 'spm',
    tolerance: 5,
    targetCadence: 170,
    durationSec: 1200,
    samples: steady(0, 1200, cadence),
    ...extra,
  });

  test('each workout is analysed and dated by the day it started', () => {
    const toYmd = (ms: number) => ymdFromDayNumber(Math.floor(ms / 86_400_000));
    const day = dayNumber(ymd(2026, 11, 17)) * 86_400_000;
    const runs = trendRunsFromRecords(
      [record('a', day + 1000, 170), record('b', day + 1000, 150, { startedAtMs: day - 600_000 }), record('c', day, 85, { unit: 'rpm', targetCadence: 85 })],
      toYmd,
    );
    expect(runs[0]).toEqual(
      expect.objectContaining({ id: 'a', day: ymd(2026, 11, 17), sport: 'run', movingSec: 1200, avgCadence: 170, inZonePct: 100, inZoneSec: 1200, driftPer10Min: 0, target: 170 }),
    );
    expect(runs[1]).toEqual(expect.objectContaining({ id: 'b', day: ymd(2026, 11, 16), inZonePct: 0 }));
    expect(runs[2].sport).toBe('bike');
  });

  test('broken records are skipped, empty history is fine', () => {
    expect(trendRunsFromRecords([])).toEqual([]);
    expect(trendRunsFromRecords([record('x', NaN, 170)])).toEqual([]);
    const empty = trendRunsFromRecords([record('y', 0, 170, { samples: [] })]);
    expect(empty[0]).toEqual(expect.objectContaining({ avgCadence: null, inZonePct: null, movingSec: 0 }));
  });
});
