import { generatePlan } from '../generators';
import {
  MIN_LINK_FRACTION,
  addDays,
  allSessions,
  findSession,
  findSessionForRun,
  hardDaysInARow,
  isTraining,
  moveSession,
  nextSession,
  planEndDate,
  planProgress,
  planReducer,
  runDate,
  sessionDate,
  sessionMinutes,
  sessionSeconds,
  sessionTitle,
  todaysSession,
  weekForDate,
  weekMinutes,
  type TrainingPlan,
} from '../model';

const START = '2026-11-23'; // a Monday
const NOW = 1_800_000_000_000;

/** Cadence Builder, 4 weeks, 3 days: cadence on days 0 and 4, easy on day 2. */
function makePlan(): TrainingPlan {
  const result = generatePlan({ goal: 'cadence', startDate: START, baseCadence: 170, daysPerWeek: 3, weeks: 4, now: 1 });
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}
/** Local noon on a date, as Unix ms (noon keeps clear of midnight in any time zone). */
const noon = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
};

describe('where things are', () => {
  const plan = makePlan();

  it('dates sessions from the start date', () => {
    expect(sessionDate(plan, 0, 0)).toBe('2026-11-23');
    expect(sessionDate(plan, 1, 4)).toBe('2026-12-04');
    expect(planEndDate(plan)).toBe('2026-12-20');
  });

  it('numbers weeks, clamping outside the plan', () => {
    expect(weekForDate(plan, '2026-11-22')).toEqual({ state: 'before', weekIndex: 0, weekNumber: 1 });
    expect(weekForDate(plan, '2026-11-23')).toEqual({ state: 'during', weekIndex: 0, weekNumber: 1 });
    expect(weekForDate(plan, '2026-11-29')).toEqual({ state: 'during', weekIndex: 0, weekNumber: 1 });
    expect(weekForDate(plan, '2026-11-30')).toEqual({ state: 'during', weekIndex: 1, weekNumber: 2 });
    expect(weekForDate(plan, '2026-12-20')).toEqual({ state: 'during', weekIndex: 3, weekNumber: 4 });
    expect(weekForDate(plan, '2026-12-21')).toEqual({ state: 'after', weekIndex: 3, weekNumber: 4 });
  });

  it('numbers weeks from a mid-week start too', () => {
    const wed = { ...plan, startDate: '2026-11-25' };
    expect(weekForDate(wed, '2026-12-01').weekNumber).toBe(1);
    expect(weekForDate(wed, '2026-12-02').weekNumber).toBe(2);
  });

  it('lists every day once, in date order', () => {
    const all = allSessions(plan);
    expect(all).toHaveLength(28);
    all.forEach((s, i) => expect(s.date).toBe(addDays(START, i)));
  });

  it("finds today's session, or null on a rest day", () => {
    expect(todaysSession(plan, '2026-11-23')?.session.kind).toBe('cadence');
    expect(todaysSession(plan, '2026-11-24')).toBeNull();
    expect(todaysSession(plan, '2026-11-25')?.session.kind).toBe('easy');
    expect(todaysSession(plan, '2026-11-01')).toBeNull();
    expect(todaysSession(plan, '2027-01-01')).toBeNull();
  });

  it('finds the next session still to do, never today', () => {
    expect(nextSession(plan, '2026-11-23')?.date).toBe('2026-11-25');
    expect(nextSession(plan, '2026-11-20')?.date).toBe('2026-11-23');
    expect(nextSession(plan, '2026-12-18')).toBeNull();
    const skippedWed = planReducer(plan, { type: 'markSkipped', sessionId: 'w1-d2' }, NOW);
    expect(nextSession(skippedWed, '2026-11-23')?.date).toBe('2026-11-27');
  });

  it('measures sessions and weeks', () => {
    const first = plan.weeks[0].sessions[0];
    expect(sessionSeconds(first)).toBe(25 * 60);
    expect(sessionMinutes(first)).toBe(25);
    expect(sessionTitle(first)).toBe('Cadence blocks');
    expect(sessionTitle(plan.weeks[0].sessions[1])).toBe('Rest day');
    expect(sessionMinutes(plan.weeks[0].sessions[1])).toBe(0);
    expect(weekMinutes(plan.weeks[0])).toBe(75);
  });
});

describe('progress', () => {
  const plan = makePlan();
  const done = (p: TrainingPlan, id: string) => planReducer(p, { type: 'markDone', sessionId: id }, NOW);
  const skip = (p: TrainingPlan, id: string) => planReducer(p, { type: 'markSkipped', sessionId: id }, NOW);

  it('starts empty', () => {
    expect(planProgress(plan, '2026-11-23')).toMatchObject({
      total: 12, done: 0, skipped: 0, remaining: 12, percentDone: 0, streak: 0,
      thisWeek: { done: 0, total: 3 }, weekNumber: 1, totalWeeks: 4, state: 'in-progress',
    });
  });

  it('says not-started before the first day', () => {
    const p = planProgress(plan, '2026-11-20');
    expect(p.state).toBe('not-started');
    expect(p.thisWeek).toEqual({ done: 0, total: 0 });
  });

  it('counts done, skipped and this week', () => {
    const p = planProgress(skip(done(done(plan, 'w1-d0'), 'w1-d2'), 'w1-d4'), '2026-11-28');
    expect(p).toMatchObject({ done: 2, skipped: 1, remaining: 9, percentDone: 17, thisWeek: { done: 2, total: 3 } });
  });

  it('counts a streak back from the newest due session', () => {
    let p = done(done(plan, 'w1-d0'), 'w1-d2');
    expect(planProgress(p, '2026-11-26').streak).toBe(2);
    // Friday's session is today and still open: the streak holds.
    expect(planProgress(p, '2026-11-27').streak).toBe(2);
    // The day after, it was missed: the streak is over.
    expect(planProgress(p, '2026-11-28').streak).toBe(0);
    p = done(p, 'w1-d4');
    expect(planProgress(p, '2026-11-28').streak).toBe(3);
  });

  it('a skip breaks the streak', () => {
    const p = done(skip(done(plan, 'w1-d0'), 'w1-d2'), 'w1-d4');
    expect(planProgress(p, '2026-11-28').streak).toBe(1);
  });

  it('says ended after the last day with sessions open, complete when none are', () => {
    expect(planProgress(plan, '2026-12-25').state).toBe('ended');
    let p = plan;
    for (const s of allSessions(plan)) if (isTraining(s.session)) p = done(p, s.session.id);
    const progress = planProgress(p, '2026-12-25');
    expect(progress).toMatchObject({ state: 'complete', percentDone: 100, streak: 12, remaining: 0 });
  });
});

describe('moving a session', () => {
  const plan = makePlan();

  it('swaps with the rest day it lands on', () => {
    const result = moveSession(plan, 'w1-d2', 1, NOW);
    if (!result.ok) throw new Error(result.message);
    const week = result.plan.weeks[0];
    expect(week.sessions.find((s) => s.id === 'w1-d2')?.dayOffset).toBe(1);
    expect(week.sessions.find((s) => s.id === 'w1-d1')?.dayOffset).toBe(2);
    expect(week.sessions.map((s) => s.dayOffset)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(result.plan.updatedAt).toBe(NOW);
    expect(result.warning).toBeUndefined();
  });

  it('leaves the other weeks and the original plan alone', () => {
    const before = JSON.stringify(plan);
    const result = moveSession(plan, 'w1-d2', 6, NOW);
    expect(result.ok && result.plan.weeks[1]).toBe(plan.weeks[1]);
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('swaps two training sessions', () => {
    const result = moveSession(plan, 'w1-d0', 2, NOW);
    if (!result.ok) throw new Error(result.message);
    expect(findSession(result.plan, 'w1-d0')?.date).toBe('2026-11-25');
    expect(findSession(result.plan, 'w1-d2')?.date).toBe('2026-11-23');
  });

  it('warns about two hard days in a row, but still moves', () => {
    const result = moveSession(plan, 'w1-d0', 3, NOW); // cadence next to Friday's cadence
    expect(result.ok && result.warning).toMatch(/back-to-back/);
    expect(result.ok && hardDaysInARow(result.plan)).toEqual([['w1-d0', 'w1-d4']]);
  });

  it('warns across a week boundary', () => {
    const result = moveSession(plan, 'w1-d4', 6, NOW); // Sunday, the day before week 2's Monday session
    expect(result.ok && result.warning).toBeTruthy();
  });

  it('does nothing when the day is the same', () => {
    const result = moveSession(plan, 'w1-d2', 2, NOW);
    expect(result.ok && result.plan).toBe(plan);
  });

  it.each([-1, 7, 1.5, NaN])('refuses day %p', (day) => {
    expect(moveSession(plan, 'w1-d2', day, NOW)).toMatchObject({ ok: false, reason: 'bad-day' });
  });

  it('refuses unknown sessions and rest days', () => {
    expect(moveSession(plan, 'nope', 1, NOW)).toMatchObject({ ok: false, reason: 'not-found' });
    expect(moveSession(plan, 'w1-d1', 3, NOW)).toMatchObject({ ok: false, reason: 'not-found' });
  });

  it('refuses to move a finished session, or onto one', () => {
    const done = planReducer(plan, { type: 'markDone', sessionId: 'w1-d0' }, NOW);
    expect(moveSession(done, 'w1-d0', 1, NOW)).toMatchObject({ ok: false, reason: 'not-planned' });
    expect(moveSession(done, 'w1-d2', 0, NOW)).toMatchObject({ ok: false, reason: 'day-taken' });
  });

  it('a freshly made plan has no hard days in a row', () => {
    expect(hardDaysInARow(plan)).toEqual([]);
  });
});

describe('reducer: done, skipped, undo', () => {
  const plan = makePlan();

  it('marks done with a time and an optional run', () => {
    const next = planReducer(plan, { type: 'markDone', sessionId: 'w1-d0', runId: 'run-1' }, NOW);
    expect(findSession(next, 'w1-d0')?.session).toMatchObject({ status: 'done', completedAt: NOW, completedRunId: 'run-1' });
    expect(next.updatedAt).toBe(NOW);
    expect(findSession(plan, 'w1-d0')?.session.status).toBe('planned'); // the old plan is untouched
  });

  it('marks skipped and clears any run link', () => {
    const done = planReducer(plan, { type: 'markDone', sessionId: 'w1-d0', runId: 'run-1' }, NOW);
    const skipped = planReducer(done, { type: 'markSkipped', sessionId: 'w1-d0', note: ' Busy day ' }, NOW);
    const session = findSession(skipped, 'w1-d0')?.session;
    expect(session).toMatchObject({ status: 'skipped', note: 'Busy day' });
    expect(session).not.toHaveProperty('completedRunId');
    expect(session).not.toHaveProperty('completedAt');
  });

  it('undo puts a session back to planned', () => {
    const done = planReducer(plan, { type: 'markDone', sessionId: 'w1-d0', runId: 'run-1' }, NOW);
    const undone = planReducer(done, { type: 'undo', sessionId: 'w1-d0' }, NOW + 1);
    expect(findSession(undone, 'w1-d0')?.session).toEqual(findSession(plan, 'w1-d0')?.session);
    const skipped = planReducer(plan, { type: 'markSkipped', sessionId: 'w1-d2' }, NOW);
    expect(findSession(planReducer(skipped, { type: 'undo', sessionId: 'w1-d2' }, NOW)!, 'w1-d2')?.session.status).toBe('planned');
  });

  it('returns the same plan object when nothing changes', () => {
    expect(planReducer(plan, { type: 'markDone', sessionId: 'nope' }, NOW)).toBe(plan);
    expect(planReducer(plan, { type: 'undo', sessionId: 'w1-d0' }, NOW)).toBe(plan);
    expect(planReducer(plan, { type: 'markDone', sessionId: 'w1-d1' }, NOW)).toBe(plan); // a rest day
    expect(planReducer(plan, { type: 'markSkipped', sessionId: 'w1-d1' }, NOW)).toBe(plan);
    expect(planReducer(plan, { type: 'move', sessionId: 'w1-d2', dayOffset: 9 }, NOW)).toBe(plan);
    const done = planReducer(plan, { type: 'markDone', sessionId: 'w1-d0' }, NOW);
    expect(planReducer(done, { type: 'markDone', sessionId: 'w1-d0' }, NOW + 5)).toBe(done);
  });

  it('moves through the reducer too', () => {
    const next = planReducer(plan, { type: 'move', sessionId: 'w1-d2', dayOffset: 1 }, NOW);
    expect(findSession(next, 'w1-d2')?.date).toBe('2026-11-24');
  });
});

describe('linking a finished run', () => {
  const plan = makePlan();
  const monday = noon('2026-11-23');

  it('links a run on the right day and marks the session done', () => {
    const next = planReducer(plan, { type: 'linkRun', run: { id: 'run-9', startedAtMs: monday, durationSec: 24 * 60 } }, NOW);
    expect(findSession(next, 'w1-d0')?.session).toMatchObject({ status: 'done', completedRunId: 'run-9', completedAt: NOW });
  });

  it('works out the day from the end time for older records', () => {
    const run = { id: 'run-old', endedAt: monday + 1500 * 1000, durationSec: 1500 };
    expect(runDate(run)).toBe('2026-11-23');
    expect(findSessionForRun(plan, run)?.session.id).toBe('w1-d0');
  });

  it('uses the START day for a run that crosses midnight', () => {
    const lateStart = new Date(2026, 10, 23, 23, 50).getTime();
    expect(runDate({ id: 'r', startedAtMs: lateStart, endedAt: lateStart + 1800_000, durationSec: 1800 })).toBe('2026-11-23');
  });

  it('ignores runs on a rest day or outside the plan', () => {
    expect(findSessionForRun(plan, { id: 'r', startedAtMs: noon('2026-11-24'), durationSec: 1500 })).toBeNull();
    expect(findSessionForRun(plan, { id: 'r', startedAtMs: noon('2026-10-01'), durationSec: 1500 })).toBeNull();
  });

  it('ignores a run far shorter than planned, takes one just long enough', () => {
    const planned = 25 * 60;
    expect(findSessionForRun(plan, { id: 'r', startedAtMs: monday, durationSec: planned * MIN_LINK_FRACTION - 1 })).toBeNull();
    expect(findSessionForRun(plan, { id: 'r', startedAtMs: monday, durationSec: planned * MIN_LINK_FRACTION })).not.toBeNull();
  });

  it('ignores broken runs', () => {
    expect(findSessionForRun(plan, { id: 'r', durationSec: 1500 })).toBeNull();
    expect(findSessionForRun(plan, { id: '', startedAtMs: monday, durationSec: 1500 })).toBeNull();
    expect(findSessionForRun(plan, { id: 'r', startedAtMs: monday, durationSec: NaN })).toBeNull();
    expect(planReducer(plan, { type: 'linkRun', run: { id: 'r', durationSec: 0 } }, NOW)).toBe(plan);
  });

  it('never links the same run twice, or to a session already done', () => {
    const run = { id: 'run-9', startedAtMs: monday, durationSec: 1500 };
    const once = planReducer(plan, { type: 'linkRun', run }, NOW);
    expect(planReducer(once, { type: 'linkRun', run }, NOW)).toBe(once);
    expect(planReducer(once, { type: 'linkRun', run: { ...run, id: 'run-10' } }, NOW)).toBe(once);
  });

  it('links to a skipped session (the runner changed their mind)', () => {
    const skipped = planReducer(plan, { type: 'markSkipped', sessionId: 'w1-d0' }, NOW);
    expect(findSessionForRun(skipped, { id: 'r', startedAtMs: monday, durationSec: 1500 })?.session.id).toBe('w1-d0');
  });

  it('with several sessions on one day, picks the closest duration', () => {
    // Put a second, longer session on Monday by hand (60 minutes).
    const long = { ...plan.weeks[0].sessions[2], id: 'extra', dayOffset: 0 };
    long.workout = { ...long.workout!, id: 'extra-w', steps: [{ id: 'x', kind: 'work' as const, duration: { type: 'time' as const, seconds: 3600 }, cadenceTarget: null }] };
    const doubled: TrainingPlan = { ...plan, weeks: [{ ...plan.weeks[0], sessions: [...plan.weeks[0].sessions, long] }, ...plan.weeks.slice(1)] };
    expect(findSessionForRun(doubled, { id: 'a', startedAtMs: monday, durationSec: 26 * 60 })?.session.id).toBe('w1-d0');
    expect(findSessionForRun(doubled, { id: 'b', startedAtMs: monday, durationSec: 55 * 60 })?.session.id).toBe('extra');
    // After the first is linked, the next run can only go to the one that is left.
    const first = planReducer(doubled, { type: 'linkRun', run: { id: 'b', startedAtMs: monday, durationSec: 55 * 60 } }, NOW);
    expect(findSessionForRun(first, { id: 'c', startedAtMs: monday, durationSec: 50 * 60 })?.session.id).toBe('w1-d0');
  });
});
