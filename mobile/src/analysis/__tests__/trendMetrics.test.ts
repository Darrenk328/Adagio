import { describeTrendChart, formatWeekValue, spokenWeekValue, trendScale, weekValue } from '../trendMetrics';
import { weeklyAggregates, type TrendRun, type Ymd } from '../trends';

const day = (m: number, d: number): Ymd => ({ y: 2026, m, d });
const run = (id: string, when: Ymd, avgCadence: number, inZonePct: number): TrendRun => ({
  id,
  day: when,
  sport: 'run',
  durationSec: 1800,
  movingSec: 1800,
  avgCadence,
  inZonePct,
  inZoneSec: 18 * inZonePct,
  zoneSec: 1800,
  longestInZoneSec: 0,
  driftPer10Min: null,
  target: 170,
});
const weeks = weeklyAggregates([run('a', day(11, 3), 165, 60), run('b', day(11, 17), 169, 75), run('c', day(11, 17), 169, 75)], day(11, 17), 4);

describe('trend chart values and words', () => {
  test('a week with no runs has no value, which is different from zero', () => {
    expect(weeks.map((w) => weekValue(w, 'cadence'))).toEqual([null, 165, null, 169]);
    expect(weeks.map((w) => weekValue(w, 'runs'))).toEqual([null, 1, null, 2]);
    expect(weeks.map((w) => weekValue(w, 'time'))).toEqual([null, 1800, null, 3600]);
    expect(weeks.map((w) => weekValue(w, 'inZone'))).toEqual([null, 60, null, 75]);
  });

  test('short labels', () => {
    expect(formatWeekValue(169.4, 'cadence')).toBe('169');
    expect(formatWeekValue(74.6, 'inZone')).toBe('75%');
    expect(formatWeekValue(5520, 'time')).toBe('1:32:00');
    expect(formatWeekValue(null, 'runs')).toBe('–');
  });

  test('spoken values', () => {
    expect(spokenWeekValue(169, 'cadence')).toBe('169 steps per minute');
    expect(spokenWeekValue(85, 'cadence', 'revolutions per minute')).toBe('85 revolutions per minute');
    expect(spokenWeekValue(1, 'runs')).toBe('1 workout');
    expect(spokenWeekValue(null, 'time')).toBe('no workouts');
    expect(spokenWeekValue(null, 'inZone')).toBe('no data');
  });

  test('cadence bars do not start at zero; the others do', () => {
    expect(trendScale([165, 169, null], 'cadence')).toEqual({ min: 160, max: 170 });
    expect(trendScale([60, 75], 'inZone')).toEqual({ min: 0, max: 100 });
    expect(trendScale([1800, 3600], 'time')).toEqual({ min: 0, max: 3600 });
    expect(trendScale([null, null], 'cadence')).toEqual({ min: 0, max: 1 });
  });

  test('one sentence for the whole chart', () => {
    expect(describeTrendChart(weeks, 'cadence')).toBe(
      'Average cadence by week, last 4 weeks: 165 steps per minute in the week of 2 Nov, 169 steps per minute in the week of 16 Nov.',
    );
    expect(describeTrendChart(weeklyAggregates([], day(11, 17), 4), 'runs')).toBe('Workouts by week, last 4 weeks: nothing recorded yet.');
    expect(describeTrendChart(weeklyAggregates([run('a', day(11, 17), 170, 80)], day(11, 17), 4), 'inZone')).toBe(
      'Time in target zone by week, last 4 weeks: 80 percent in zone in the week of 16 Nov.',
    );
  });
});
