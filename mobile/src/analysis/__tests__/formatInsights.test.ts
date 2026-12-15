import { BODY_NOTE, chartTableRows, describeChart, durationWords, formatClock, signed } from '../format';
import { INSIGHT, MAX_INSIGHTS, pickInsights, runInsightCandidates, runInsights, type Insight } from '../insights';
import { analyzeRun, chartSeries } from '../runAnalysis';
import { runInput, steady } from './helpers';

const seg = (id: string, durationSec: number, target: number, label = id) => ({ id, label, durationSec, target });

describe('format', () => {
  test('clock times', () => {
    expect(formatClock(307)).toBe('5:07');
    expect(formatClock(3729)).toBe('1:02:09');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(NaN)).toBe('0:00');
  });

  test('durations in words', () => {
    expect(durationWords(45)).toBe('45 seconds');
    expect(durationWords(1)).toBe('1 second');
    expect(durationWords(60)).toBe('1 minute');
    expect(durationWords(1920)).toBe('32 minutes');
    expect(durationWords(3600)).toBe('1 hour');
    expect(durationWords(3900)).toBe('1 hour 5 minutes');
  });

  test('signed numbers use a real minus sign and never say +0', () => {
    expect(signed(3)).toBe('+3');
    expect(signed(-3)).toBe('−3');
    expect(signed(0.2)).toBe('0');
    expect(signed(-1.26, 1)).toBe('−1.3');
  });

  test('chart description: the sentence VoiceOver reads', () => {
    const samples = [...steady(0, 1344, (t) => 168 + (t % 7)), ...steady(1344, 1920, 160)];
    const text = describeChart(analyzeRun(runInput(samples, 1920)), 'spm');
    expect(text).toBe('Cadence over 32 minutes: mostly 160 to 173 steps per minute, target 170. In zone 70% of the time, below 30%, above 0%.');
  });

  test('chart description for intervals, stops and dropouts', () => {
    const samples = [...steady(0, 300, 160), ...steady(300, 400, 0), ...steady(500, 600, 180)];
    const a = analyzeRun(runInput(samples, 600, { segments: [seg('a', 300, 160), seg('b', 300, 180)], targetCadence: undefined }));
    const text = describeChart(a, 'spm');
    expect(text).toContain('2 intervals with their own targets');
    expect(text).toContain('Stopped for 2 minutes.');
    expect(text).toContain('No readings for 2 minutes.');
  });

  test('chart description with no data and with one steady value', () => {
    expect(describeChart(analyzeRun(runInput([], 0)))).toBe('No cadence readings were saved for this workout.');
    expect(describeChart(analyzeRun(runInput(steady(0, 600, 85), 600, { targetCadence: undefined, minActiveCadence: 20 })), 'rpm')).toBe(
      'Cadence over 10 minutes: mostly 85 revolutions per minute.',
    );
  });

  test('table rows: the chart as text', () => {
    const samples = [...steady(0, 600, 170), ...steady(600, 900, 0), ...steady(1000, 1200, 181)];
    const rows = chartTableRows(chartSeries(runInput(samples, 1200)), 'spm', 12);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toEqual({ key: '0', time: '0:00 to 1:40', cadence: '170 spm', zone: 'In zone', spoken: '0:00 to 1:40: 170 steps per minute, in zone.' });
    expect(rows[7].cadence).toBe('Stopped');
    expect(rows[9]).toEqual(expect.objectContaining({ cadence: 'No data', zone: '', spoken: '15:00 to 16:40: No data.' }));
    expect(rows[11]).toEqual(expect.objectContaining({ cadence: '181 spm', zone: 'Above zone' }));
    expect(rows[11].time).toBe('18:20 to 20:00');
  });

  test('table rows never outnumber the buckets, and an empty chart has none', () => {
    expect(chartTableRows(chartSeries(runInput(steady(0, 10, 170), 10)))).toHaveLength(5);
    expect(chartTableRows(chartSeries(runInput([], 0)))).toEqual([]);
  });
});

describe('run insights', () => {
  const ids = (list: Insight[]) => list.map((i) => i.id);

  test('a clear fall in the last third gives the "shorter, quicker steps" tip first', () => {
    const a = analyzeRun(runInput(steady(0, 1200, (t) => 180 - 0.01 * t), 1200, { targetCadence: 174 }));
    const out = runInsights(a, 'run');
    expect(out[0].id).toBe('run.driftDown');
    expect(out[0].text).toBe('Your cadence dropped about 8 spm in the last third. Shorter, quicker steps when you tire can help hold it.');
  });

  test('cycling gets cycling words and rpm', () => {
    const a = analyzeRun(runInput(steady(0, 1200, (t) => 95 - 0.01 * t), 1200, { targetCadence: 90, minActiveCadence: 20 }));
    const text = runInsights(a, 'bike')[0].text;
    expect(text).toContain('8 rpm');
    expect(text).toContain('easier gear');
    expect(text).not.toContain('steps');
  });

  test('holding the zone is praised', () => {
    const out = runInsights(analyzeRun(runInput(steady(0, 1200, 170), 1200)));
    expect(ids(out)).toEqual(['run.held', 'run.driftSteady', 'run.streak']);
    expect(out[0].text).toBe('You held your target zone for 100% of the run. That is steady work.');
  });

  test('mostly under the zone suggests an idea, without blame', () => {
    const out = runInsightCandidates(analyzeRun(runInput([...steady(0, 500, 160), ...steady(500, 1000, 170)], 1000)));
    const below = out.find((i) => i.id === 'run.mostlyBelow');
    expect(below?.text).toContain('under your target zone for about 50% of the run');
    expect(below?.kind).toBe('tip');
  });

  test('mostly above the zone suggests a higher target', () => {
    const out = runInsightCandidates(analyzeRun(runInput(steady(0, 900, 182), 900)));
    expect(out.find((i) => i.id === 'run.mostlyAbove')?.text).toContain('a slightly higher target may suit you');
  });

  test('many short dips are mentioned', () => {
    const samples = steady(0, 1200, (t) => (t % 200 >= 100 && t % 200 < 110 ? 155 : 170));
    const a = analyzeRun(runInput(samples, 1200));
    expect(a.dropsBelow).toBe(6);
    expect(runInsightCandidates(a).find((i) => i.id === 'run.drops')?.text).toContain('dipped below the zone 6 times');
  });

  test('the interval that was hardest to hold is named', () => {
    const segments = [seg('a', 300, 160, 'Easy'), seg('b', 300, 180, 'Fast')];
    const a = analyzeRun(runInput([...steady(0, 300, 160), ...steady(300, 600, 172)], 600, { segments, targetCadence: undefined }));
    expect(runInsightCandidates(a).find((i) => i.id === 'run.weakSegment')?.text).toBe('Interval 2 (Fast) was the hardest to hold: 0% in the zone.');
  });

  test('no data and short runs say so plainly', () => {
    expect(ids(runInsights(analyzeRun(runInput([], 0))))).toEqual(['run.noData']);
    expect(ids(runInsightCandidates(analyzeRun(runInput(steady(0, 200, 170), 200))))).toContain('run.short');
  });

  test('a lot of standing is explained', () => {
    const a = analyzeRun(runInput([...steady(0, 600, 170), ...steady(600, 900, 0)], 900));
    expect(runInsightCandidates(a).find((i) => i.id === 'run.stopped')?.text).toContain('5 minutes of this run was standing or walking');
  });

  test('never more than three, most important first, same answer every time', () => {
    const a = analyzeRun(runInput(steady(0, 1800, (t) => 182 - 0.012 * t), 1800, { targetCadence: 178 }));
    const all = runInsightCandidates(a);
    const picked = runInsights(a);
    expect(picked.length).toBeLessThanOrEqual(MAX_INSIGHTS);
    expect(picked.map((p) => p.priority)).toEqual([...picked.map((p) => p.priority)].sort((x, y) => y - x));
    expect(pickInsights([...all].reverse())).toEqual(picked);
  });

  test('pickInsights drops duplicates and honours the limit', () => {
    const mk = (id: string, priority: number): Insight => ({ id, priority, text: id, kind: 'info' });
    expect(pickInsights([mk('a', 1), mk('b', 9), mk('b', 9), mk('c', 5), mk('d', 7)]).map((i) => i.id)).toEqual(['b', 'd', 'c']);
    expect(pickInsights([mk('b', 5), mk('a', 5)]).map((i) => i.id)).toEqual(['a', 'b']);
    expect(pickInsights([mk('a', 1)], 0)).toEqual([]);
  });

  test('wording is never judgemental or medical', () => {
    const runs = [
      runInput([], 0),
      runInput(steady(0, 200, 150), 200),
      runInput(steady(0, 1800, (t) => 182 - 0.012 * t), 1800),
      runInput(steady(0, 1800, (t) => 160 + 0.012 * t), 1800),
      runInput(steady(0, 1200, (t) => (t % 200 < 110 && t % 200 >= 100 ? 150 : 170)), 1200),
      runInput([...steady(0, 600, 190), ...steady(600, 1200, 0)], 1200),
    ];
    const banned = /\b(bad|poor|fail|failed|should have|wrong|lazy|injur\w*|medical|doctor|diagnos\w*|unhealthy|dangerous)\b/i;
    for (const sport of ['run', 'bike'] as const) {
      for (const r of runs) {
        for (const i of runInsightCandidates(analyzeRun(r), sport)) expect(i.text).not.toMatch(banned);
      }
    }
    expect(BODY_NOTE).toMatch(/stop if you feel pain/);
    expect(INSIGHT.driftDrop).toBeGreaterThan(0);
  });
});
