import { wordingProblems } from '../../safety/copy';
import { CSV_HEADER, REPORT_FOOTER, buildCareTeamReport, csvField, dateText, reportCsv, reportSessions } from '../careTeamReport';

const now = new Date(2026, 11, 13, 18, 0, 0);
const at = (day: number, hour = 9, minute = 5) => new Date(2026, 11, day, hour, minute).getTime();
const steady = (cadence: number, seconds: number) => Array.from({ length: seconds / 5 + 1 }, (_, i) => ({ t: i * 5, cadence }));

const records = [
  { endedAt: at(12), durationSec: 300, activity: 'recovery' as const, tolerance: 10, targetCadence: 70, samples: steady(70, 300) },
  { endedAt: at(10), durationSec: 600, activity: 'walk' as const, tolerance: 8, targetCadence: 98, samples: steady(100, 600) },
  { endedAt: at(11), durationSec: 420, activity: 'strength' as const, tolerance: 0, samples: [], strength: { tempo: '3-1-1', setsDone: 2, repsDone: 16 }, playlistName: 'Sit to stand' },
  { endedAt: at(11, 17), durationSec: 900, activity: 'cycle' as const, gentle: true, unit: 'rpm', tolerance: 8, targetCadence: 60, samples: steady(60, 900) },
  { endedAt: at(9), durationSec: 1800, unit: 'spm', tolerance: 5, targetCadence: 170, samples: steady(170, 1800) }, // a run
  { endedAt: at(8), durationSec: 1200, unit: 'rpm', tolerance: 5, samples: [] }, // a standard ride
  { endedAt: new Date(2026, 10, 1).getTime(), durationSec: 300, activity: 'walk' as const, tolerance: 8, samples: [] }, // six weeks ago
];

describe('which sessions are in the report', () => {
  test('gentle activities in the period, oldest first; runs and standard rides only when asked', () => {
    const gentle = reportSessions(records, { days: 7, now, include: 'gentle' });
    expect(gentle.map((r) => dateText(r.endedAt))).toEqual(['2026-12-10', '2026-12-11', '2026-12-11', '2026-12-12']);
    expect(reportSessions(records, { days: 7, now, include: 'all' })).toHaveLength(6);
    expect(reportSessions(records, { days: 90, now, include: 'gentle' })).toHaveLength(5);
  });

  test('the period counts whole days, today included', () => {
    const today = [{ endedAt: at(13, 8), durationSec: 300, activity: 'walk' as const, tolerance: 8, samples: [] }];
    expect(reportSessions(today, { days: 7, now, include: 'gentle' })).toHaveLength(1);
    const edge = [{ endedAt: at(7, 0, 0), durationSec: 300, activity: 'walk' as const, tolerance: 8, samples: [] }];
    expect(reportSessions(edge, { days: 7, now, include: 'gentle' })).toHaveLength(1);
    const before = [{ endedAt: at(6, 23, 59), durationSec: 300, activity: 'walk' as const, tolerance: 8, samples: [] }];
    expect(reportSessions(before, { days: 7, now, include: 'gentle' })).toHaveLength(0);
  });
});

describe('the report', () => {
  const report = buildCareTeamReport(records, { days: 7, now, include: 'gentle', name: '  Pat Example ' });

  test('totals, and one line per session with what was measured', () => {
    expect(report.sessions).toBe(4);
    expect(report.totalMinutes).toBe(37);
    expect(report.fileName).toBe('adagio-activity-2026-12-13.csv');
    const lines = report.text.split('\n');
    expect(lines[0]).toBe('Adagio activity summary');
    expect(lines[1]).toBe('For: Pat Example');
    expect(lines[2]).toBe('Period: the last 7 days, to 2026-12-13');
    expect(lines).toContain('4 sessions on 3 days, 37 minutes in total.');
    expect(lines).toContain('2026-12-10 09:05 · Walk · 10 min · 1000 steps · average 100 a minute · 100% in comfortable range');
    expect(lines).toContain('2026-12-11 09:05 · Strength · 7 min · 2 sets, 16 repetitions, count 3-1-1');
    expect(lines).toContain('2026-12-11 17:05 · Gentle ride · 15 min · 900 pedal turns · average 60 a minute · 100% in comfortable range');
    expect(lines[lines.length - 1]).toBe(REPORT_FOOTER);
  });

  test('says what it is and is not: wellness wording, no diagnosis, no advice', () => {
    expect(wordingProblems(report.text.replace(REPORT_FOOTER, ''))).toEqual([]);
    expect(REPORT_FOOTER).toMatch(/general wellness app, not a medical device/);
    expect(report.text).not.toMatch(/symptom|pain|recommend|you should|improv|declin/i);
  });

  test('no name, no "For" line; an empty period says so', () => {
    const empty = buildCareTeamReport([], { days: 30, now, include: 'gentle' });
    expect(empty.text).not.toMatch(/^For:/m);
    expect(empty.text).toContain('No sessions in this period.');
    expect(empty.csv.trim().split('\r\n')).toHaveLength(1);
  });
});

describe('the spreadsheet file', () => {
  test('a header and one row per session, every row the same width', () => {
    const rows = reportCsv(reportSessions(records, { days: 7, now, include: 'gentle' })).trim().split('\r\n');
    expect(rows).toHaveLength(5);
    expect(rows[0].split(',')).toHaveLength(CSV_HEADER.length);
    expect(rows[1]).toBe('2026-12-10,09:05,Walk,10.0,1000,100,98,100,,');
    expect(rows[2]).toBe('2026-12-11,09:05,Strength,7.0,,,,,2,16');
    for (const row of rows) expect(row.split(',')).toHaveLength(CSV_HEADER.length);
  });

  test('fields are quoted safely, and cannot start a spreadsheet formula', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField('@cmd')).toBe("'@cmd");
    expect(csvField(-5)).toBe('-5');
    expect(csvField(null)).toBe('');
  });
});
