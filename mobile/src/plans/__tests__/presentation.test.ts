import { generatePlan } from '../generators';
import { allSessions, isTraining, planReducer, type TrainingPlan } from '../model';
import { calendarCellLabel, dayCellLabel, nextLine, planShapeLabel, progressLine, sessionDurationText, sessionLine, todaySummary } from '../presentation';

const NOW = 1_800_000_000_000;
function make(goal: 'cadence' | '5k' = 'cadence', daysPerWeek = 3): TrainingPlan {
  const result = generatePlan({ goal, startDate: '2026-11-23', baseCadence: 170, daysPerWeek, weeks: 4, now: 1 });
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}
const plan = make();
const [mon, tue, wed] = plan.weeks[0].sessions;
const done = (p: TrainingPlan, id: string) => planReducer(p, { type: 'markDone', sessionId: id }, NOW);

describe('session text', () => {
  it('shows a name and minutes', () => {
    expect(sessionLine(mon)).toBe('Cadence blocks, 25 min');
    expect(sessionLine(tue)).toBe('Rest day');
    expect(sessionDurationText(tue)).toBe('');
  });
});

describe('day cell labels for VoiceOver', () => {
  it('reads weekday, kind, minutes and status as one sentence', () => {
    const p = done(plan, wed.id);
    expect(dayCellLabel('2026-11-25', p.weeks[0].sessions[2], '2026-11-26')).toBe('Wednesday, easy run, 25 minutes, done');
    expect(dayCellLabel('2026-11-23', mon, '2026-11-20')).toBe('Monday, cadence session, 25 minutes');
  });

  it('says today, skipped and missed', () => {
    expect(dayCellLabel('2026-11-23', mon, '2026-11-23')).toBe('Today, Monday, cadence session, 25 minutes');
    const skipped = planReducer(plan, { type: 'markSkipped', sessionId: mon.id }, NOW).weeks[0].sessions[0];
    expect(dayCellLabel('2026-11-23', skipped, '2026-11-24')).toBe('Monday, cadence session, 25 minutes, skipped');
    expect(dayCellLabel('2026-11-23', mon, '2026-11-24')).toBe('Monday, cadence session, 25 minutes, missed');
  });

  it('reads rest days, goal-day notes and empty days', () => {
    expect(dayCellLabel('2026-11-24', tue, '2026-11-23')).toBe('Tuesday, rest day');
    expect(dayCellLabel('2026-11-24', null, '2026-11-23')).toBe('Tuesday, nothing planned');
    const fiveK = make('5k');
    const goalDay = fiveK.weeks[7].sessions[6];
    expect(dayCellLabel('2027-01-17', goalDay, '2026-11-23')).toMatch(/^Sunday, rest day, Goal day: your 5K/);
  });

  it('reads cross-training without a duration', () => {
    const cross = make('5k', 4).weeks[0].sessions[5];
    expect(dayCellLabel('2026-11-28', cross, '2026-11-23')).toBe('Saturday, cross-training');
  });

  it('uses the full date in the month view', () => {
    expect(calendarCellLabel('2026-11-25', wed, '2026-11-23')).toBe('Wednesday 25 November, easy run, 25 minutes');
    expect(calendarCellLabel('2026-11-23', mon, '2026-11-23')).toBe('Today, Monday 23 November, cadence session, 25 minutes');
  });
});

describe("today's card", () => {
  it("shows today's session", () => {
    const s = todaySummary(plan, '2026-11-23');
    expect(s).toMatchObject({ type: 'session', heading: "Today's session", line: 'Cadence blocks, 25 min' });
    expect(s.type === 'session' && s.dated.session.id).toBe('w1-d0');
  });

  it('shows a rest day with what is next', () => {
    expect(todaySummary(plan, '2026-11-24')).toMatchObject({ type: 'rest', heading: 'Rest day', line: 'Next: Tomorrow · Easy run, 25 min' });
    expect(todaySummary(plan, '2026-11-28')).toMatchObject({ type: 'rest', line: 'Next: Monday · Cadence blocks, 28 min' });
  });

  it('after finishing today, points at the next one', () => {
    expect(todaySummary(done(plan, 'w1-d0'), '2026-11-23')).toMatchObject({ type: 'finished-today', heading: 'Done for today', line: 'Next: Wednesday · Easy run, 25 min' });
    const skipped = planReducer(plan, { type: 'markSkipped', sessionId: 'w1-d0' }, NOW);
    expect(todaySummary(skipped, '2026-11-23').heading).toBe('Skipped today');
  });

  it('before the plan starts, says when', () => {
    expect(todaySummary(plan, '2026-11-10')).toMatchObject({ type: 'rest', heading: 'Cadence Builder starts Monday 23 November', line: 'Next: Monday 23 November · Cadence blocks, 25 min' });
  });

  it('shows the goal-day note on the last day', () => {
    expect(todaySummary(make('5k'), '2027-01-17')).toMatchObject({ type: 'rest', heading: 'Today' });
    expect(todaySummary(make('5k'), '2027-01-17').line).toMatch(/^Goal day/);
  });

  it('says complete when nothing is left, and finished when the dates ran out', () => {
    let all = plan;
    for (const s of allSessions(plan)) if (isTraining(s.session)) all = done(all, s.session.id);
    expect(todaySummary(all, '2026-12-20')).toMatchObject({ type: 'complete', heading: 'Plan complete' });
    expect(todaySummary(plan, '2027-02-01')).toMatchObject({ type: 'rest', heading: 'Plan finished', next: null });
  });

  it('nextLine copes with nothing next', () => {
    expect(nextLine(null, '2026-11-23')).toBe('No more sessions in this plan.');
  });
});

describe('progress and shape lines', () => {
  it('describes each state', () => {
    expect(progressLine(plan, '2026-11-10')).toBe('Starts Monday 23 November · 4 weeks');
    expect(progressLine(done(plan, 'w1-d0'), '2026-11-24')).toBe('Week 1 of 4 · 1 of 3 sessions this week');
    expect(progressLine(plan, '2027-01-01')).toMatch(/last week has passed · 12 left/);
  });

  it('puts the plan shape in words', () => {
    expect(planShapeLabel(plan)).toBe('Running minutes each week: 75, 81, 85, 85.');
  });
});
