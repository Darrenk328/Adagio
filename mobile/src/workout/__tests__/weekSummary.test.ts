import { formatTotalTime, groupByMonth, startOfWeek, summariseWeek } from '../weekSummary';
import type { WorkoutRecord } from '../WorkoutHistoryContext';

const run = (endedAt: Date, durationSec: number, cadences: number[], unit = 'spm') =>
  ({ id: String(endedAt.getTime()), endedAt: endedAt.getTime(), durationSec, unit, samples: cadences.map((cadence) => ({ cadence })) }) as unknown as WorkoutRecord;

describe('week summary', () => {
  const wednesday = new Date(2026, 10, 18, 12, 0); // Wed 18 Nov 2026

  it('starts the week on Monday, also on a Sunday', () => {
    expect(startOfWeek(wednesday).toDateString()).toBe(new Date(2026, 10, 16).toDateString());
    expect(startOfWeek(new Date(2026, 10, 22, 23, 0)).toDateString()).toBe(new Date(2026, 10, 16).toDateString());
    expect(startOfWeek(new Date(2026, 10, 16, 0, 0)).toDateString()).toBe(new Date(2026, 10, 16).toDateString());
  });

  it('counts only this week, and ignores standing readings', () => {
    const records = [
      run(new Date(2026, 10, 17, 8), 1800, [170, 172, 30, 168]),
      run(new Date(2026, 10, 16, 0, 30), 600, [180]),
      run(new Date(2026, 10, 15, 23), 3600, [150]), // Sunday: last week
    ];
    expect(summariseWeek(records, wednesday)).toEqual({ runs: 2, totalSec: 2400, averageCadence: Math.round((170 + 172 + 168 + 180) / 4) });
  });

  it('counts rides in runs and time but not in cadence', () => {
    const s = summariseWeek([run(new Date(2026, 10, 17, 8), 1200, [85, 90], 'RPM')], wednesday);
    expect(s).toEqual({ runs: 1, totalSec: 1200, averageCadence: null });
  });

  it('handles an empty week', () => {
    expect(summariseWeek([], wednesday)).toEqual({ runs: 0, totalSec: 0, averageCadence: null });
  });

  it('formats time', () => {
    expect(formatTotalTime(0)).toBe('0 min');
    expect(formatTotalTime(2520)).toBe('42 min');
    expect(formatTotalTime(3900)).toBe('1 h 5 min');
  });

  it('groups by month, newest first', () => {
    const groups = groupByMonth([run(new Date(2026, 9, 3), 1, []), run(new Date(2026, 10, 2), 1, []), run(new Date(2026, 10, 9), 1, [])]);
    expect(groups.map((g) => g.key)).toEqual(['2026-11', '2026-10']);
    expect(groups[0].records).toHaveLength(2);
    expect(groups[0].records[0].endedAt).toBeGreaterThan(groups[0].records[1].endedAt);
  });
});
