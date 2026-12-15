import {
  addDays,
  daysBetween,
  formatDayLong,
  formatDayShort,
  isValidYmd,
  localYmd,
  makeYmd,
  monthGrid,
  nextMonday,
  parseYmd,
  weekdayIndex,
  weekdayName,
  ymdFromMs,
} from '../model';

describe('parsing dates', () => {
  it('reads a normal date', () => {
    expect(parseYmd('2026-11-17')).toEqual({ year: 2026, month: 11, day: 17 });
  });

  it.each(['2026-02-30', '2026-13-01', '2026-00-10', '2026-1-5', '17-11-2026', '', 'tomorrow', '2026-11-17T00:00:00Z'])('rejects %p', (bad) => {
    expect(parseYmd(bad)).toBeNull();
    expect(isValidYmd(bad)).toBe(false);
  });

  it.each([null, undefined, 20261117, {}])('rejects the non-string %p', (bad) => {
    expect(isValidYmd(bad)).toBe(false);
  });

  it('knows leap days', () => {
    expect(isValidYmd('2028-02-29')).toBe(true);
    expect(isValidYmd('2027-02-29')).toBe(false);
  });

  it('pads numbers', () => {
    expect(makeYmd(2026, 3, 8)).toBe('2026-03-08');
  });
});

describe('adding days', () => {
  it('moves forwards and backwards', () => {
    expect(addDays('2026-11-17', 1)).toBe('2026-11-18');
    expect(addDays('2026-11-17', -17)).toBe('2026-10-31');
    expect(addDays('2026-11-17', 0)).toBe('2026-11-17');
  });

  it('crosses months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-28', 2)).toBe('2028-03-01');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });

  // The days the clocks change are 23 or 25 hours long. Adding 24 hours of
  // milliseconds to local midnight would land on the wrong date on one of them.
  it.each([
    ['US spring forward', '2026-03-07', '2026-03-08', '2026-03-09'],
    ['US fall back', '2026-10-31', '2026-11-01', '2026-11-02'],
    ['UK spring forward', '2026-03-28', '2026-03-29', '2026-03-30'],
    ['UK fall back', '2026-10-24', '2026-10-25', '2026-10-26'],
  ])('steps one day at a time across %s', (_name, before, changeDay, after) => {
    expect(addDays(before, 1)).toBe(changeDay);
    expect(addDays(changeDay, 1)).toBe(after);
    expect(addDays(after, -2)).toBe(before);
    expect(daysBetween(before, after)).toBe(2);
  });

  it('gives every date exactly once over two years', () => {
    let date = '2026-01-01';
    const seen = new Set<string>();
    for (let i = 0; i < 731; i++) {
      expect(seen.has(date)).toBe(false);
      seen.add(date);
      expect(daysBetween('2026-01-01', date)).toBe(i);
      date = addDays(date, 1);
    }
    expect(date).toBe('2028-01-02');
  });

  it('seven days later is always the same weekday', () => {
    for (let i = 0; i < 60; i++) {
      const date = addDays('2026-02-20', i * 7);
      expect(weekdayIndex(date)).toBe(weekdayIndex('2026-02-20'));
    }
  });
});

describe('weekdays', () => {
  it('uses Monday = 0', () => {
    expect(weekdayIndex('2026-11-16')).toBe(0); // a Monday
    expect(weekdayName('2026-11-17')).toBe('Tuesday');
    expect(weekdayIndex('2026-11-22')).toBe(6); // Sunday
    expect(weekdayName('1969-12-31')).toBe('Wednesday'); // before 1970 still works
  });

  it('finds next Monday (never today)', () => {
    expect(nextMonday('2026-11-17')).toBe('2026-11-23');
    expect(nextMonday('2026-11-22')).toBe('2026-11-23');
    expect(nextMonday('2026-11-23')).toBe('2026-11-30');
  });

  it('formats dates for people', () => {
    expect(formatDayShort('2026-11-19')).toBe('Thu 19 Nov');
    expect(formatDayLong('2026-11-19')).toBe('Thursday 19 November');
    expect(formatDayShort('nope')).toBe('');
  });
});

describe('local dates from clock times', () => {
  it('uses the local calendar day, even late at night', () => {
    expect(localYmd(new Date(2026, 10, 17, 23, 59, 59))).toBe('2026-11-17');
    expect(localYmd(new Date(2026, 10, 18, 0, 0, 1))).toBe('2026-11-18');
  });

  it('converts Unix ms', () => {
    expect(ymdFromMs(new Date(2026, 2, 8, 6, 30).getTime())).toBe('2026-03-08');
  });
});

describe('month grid', () => {
  it('lays out November 2026 (starts on a Sunday)', () => {
    const rows = monthGrid(2026, 11);
    expect(rows[0]).toEqual([null, null, null, null, null, null, '2026-11-01']);
    expect(rows[1][0]).toBe('2026-11-02');
    expect(rows.every((r) => r.length === 7)).toBe(true);
    expect(rows.flat().filter(Boolean)).toHaveLength(30);
  });

  it('lays out a leap February', () => {
    const days = monthGrid(2028, 2).flat().filter(Boolean);
    expect(days).toHaveLength(29);
    expect(days[28]).toBe('2028-02-29');
  });

  it('puts every date under its own weekday', () => {
    for (const row of monthGrid(2027, 5)) row.forEach((date, col) => date && expect(weekdayIndex(date)).toBe(col));
  });
});
