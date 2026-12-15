import { wordingProblems } from '../../safety/copy';
import { PROGRESSION } from '../../safety/gentleDefaults';
import {
  MOVE_PLAN_TEMPLATES,
  answerStepUp,
  makeEasier,
  movePlanTemplate,
  parseMovePlan,
  rollForward,
  sessionsInWeek,
  startMovePlan,
  viewMovePlan,
  type MovePlanState,
} from '../movePlans';

const day = (d: number, hour = 10) => new Date(2026, 11, d, hour); // December 2026
const walk = (d: number, minutes = 6) => ({ endedAt: day(d).getTime(), durationSec: minutes * 60, activity: 'walk' as const });

describe('the plan templates', () => {
  test('grow slowly: never more than the allowed minutes from one level to the next', () => {
    for (const t of MOVE_PLAN_TEMPLATES) {
      const most = PROGRESSION.maxAddMinutesPerWeek[t.family];
      for (let i = 1; i < t.levels.length; i += 1) {
        const add = t.levels[i] - t.levels[i - 1];
        expect(add).toBeGreaterThan(0);
        expect(add).toBeLessThanOrEqual(most);
      }
    }
  });

  test('always leave at least two rest days', () => {
    for (const t of MOVE_PLAN_TEMPLATES) expect(7 - t.sessionsPerWeek).toBeGreaterThanOrEqual(PROGRESSION.minRestDaysPerWeek);
  });

  test('the 20-minute walking plan runs from 5 to 20 minutes, 2 at a time', () => {
    const t = movePlanTemplate('walk-build-20')!;
    expect(t.levels[0]).toBe(5);
    expect(t.levels[t.levels.length - 1]).toBe(20);
  });

  test('the direction’s cycling plans exist, and recovery programmes are marked as samples', () => {
    const names = MOVE_PLAN_TEMPLATES.map((t) => t.name);
    for (const n of ['Easy spin', 'Build endurance', 'Recovery ride', 'Mix it up']) expect(names).toContain(n);
    for (const t of MOVE_PLAN_TEMPLATES.filter((x) => x.family === 'recovery')) expect(t.sample).toBe(true);
  });

  test('the rotation matches the sessions in a week, and wording is wellness only', () => {
    for (const t of MOVE_PLAN_TEMPLATES) {
      if (t.rotation.length > 1) expect(t.rotation.length).toBe(t.sessionsPerWeek);
      expect(wordingProblems(`${t.name}. ${t.blurb}`)).toEqual([]);
    }
  });

  test('ids are unique', () => {
    expect(new Set(MOVE_PLAN_TEMPLATES.map((t) => t.id)).size).toBe(MOVE_PLAN_TEMPLATES.length);
  });
});

describe('following a plan', () => {
  const start = () => startMovePlan('walk-gentle-start', day(7)) as MovePlanState;

  test('starts at the first level with nothing done', () => {
    const v = viewMovePlan(start(), [])!;
    expect(v.minutes).toBe(5);
    expect(v).toMatchObject({ done: 0, planned: 3, offerStepUp: null, canMakeEasier: false });
    expect(v.next).toMatchObject({ activity: 'walk', minutes: 5 });
    expect(v.line).toBe('3 sessions this week, whenever suits you.');
  });

  test('counts saved walks in the plan week; other activities and very short sessions do not count', () => {
    const records = [
      walk(7),
      walk(9),
      { endedAt: day(8).getTime(), durationSec: 1800, unit: 'spm' }, // a run
      { endedAt: day(8).getTime(), durationSec: 30, activity: 'walk' as const }, // 30 seconds
      walk(6), // the day before the plan started
      walk(14), // next week
    ];
    expect(sessionsInWeek(movePlanTemplate('walk-gentle-start')!, records, start().weekStart)).toHaveLength(2);
    expect(viewMovePlan(start(), records)!.line).toBe('2 of 3 done this week.');
  });

  test('a step up is offered only after a full week, and only applied if the person says yes', () => {
    let s = start();
    const two = [walk(7), walk(8)];
    expect(viewMovePlan(s, two)!.offerStepUp).toBeNull();
    const three = [...two, walk(10)];
    const v = viewMovePlan(s, three)!;
    expect(v.next).toBeNull();
    expect(v.offerStepUp).toEqual({ addMinutes: 2, toMinutes: 7 });

    // No answer: the next week is the same.
    expect(rollForward(s, day(14)).level).toBe(0);

    // "No thanks": the same, and not asked again this week.
    const no = answerStepUp(s, false);
    expect(viewMovePlan(no, three)!.offerStepUp).toBeNull();
    expect(rollForward(no, day(14)).level).toBe(0);

    // "Yes": still 5 minutes this week, 7 from next week.
    s = answerStepUp(s, true);
    expect(viewMovePlan(s, three)!.minutes).toBe(5);
    expect(viewMovePlan(s, three)!.agreedNext).toBe(7);
    s = rollForward(s, day(14));
    expect(s.level).toBe(1);
    expect(viewMovePlan(s, three)!).toMatchObject({ minutes: 7, done: 0 });
  });

  test('a quiet week (or a month away) changes nothing: no catching up, no going backwards', () => {
    const s = rollForward({ ...start(), level: 2 }, day(7 + 28));
    expect(s.level).toBe(2);
    expect(viewMovePlan(s, [])!.line).toBe('3 sessions this week, whenever suits you.');
  });

  test('however long it has been, an agreed step is one level, never more', () => {
    const s = rollForward({ ...start(), level: 1, nextLevel: 2 }, day(7 + 21));
    expect(s.level).toBe(2);
    expect(s.nextLevel).toBeUndefined();
  });

  test('the same week returns the same object', () => {
    const s = start();
    expect(rollForward(s, day(13, 23))).toBe(s);
    expect(rollForward(s, day(14, 0))).not.toBe(s);
  });

  test('no step up at the top level', () => {
    const top = movePlanTemplate('walk-gentle-start')!.levels.length - 1;
    const v = viewMovePlan({ ...start(), level: top }, [walk(7), walk(8), walk(9)])!;
    expect(v.offerStepUp).toBeNull();
    expect(v.line).toBe('All 3 done this week. Lovely.');
  });

  test('make it easier: one level down, at once, and any agreed step is dropped', () => {
    const s = makeEasier({ ...start(), level: 2, nextLevel: 3 });
    expect(s.level).toBe(1);
    expect(s.nextLevel).toBeUndefined();
    expect(makeEasier(start())).toEqual(start());
  });

  test('a plan that never changes has no step up', () => {
    const s = startMovePlan('cycle-recovery-ride', day(7))!;
    const rides = [7, 9].map((d) => ({ endedAt: day(d).getTime(), durationSec: 600, activity: 'cycle' as const }));
    expect(viewMovePlan(s, rides)!.offerStepUp).toBeNull();
  });
});

describe('Mix it up', () => {
  test('offers each activity in turn, skipping the ones already done this week', () => {
    const s = startMovePlan('mix-it-up', day(7))!;
    expect(viewMovePlan(s, [])!.next).toMatchObject({ activity: 'walk', gentle: true });
    const ride = { endedAt: day(7).getTime(), durationSec: 600, unit: 'rpm' };
    expect(viewMovePlan(s, [ride])!.next!.activity).toBe('walk');
    expect(viewMovePlan(s, [ride, walk(8)])!.next!.activity).toBe('strength');
    const strength = { endedAt: day(9).getTime(), durationSec: 400, activity: 'strength' as const };
    expect(viewMovePlan(s, [ride, walk(8), strength])!.next!.activity).toBe('walk');
    expect(viewMovePlan(s, [ride, walk(8), strength, walk(10)])!.next).toBeNull();
  });
});

describe('saving and loading', () => {
  test('round trip', () => {
    const s = answerStepUp(startMovePlan('walk-build-20', day(7))!, true);
    expect(parseMovePlan(JSON.stringify(s))).toEqual(s);
  });

  test('damaged or unknown data is ignored, never trusted', () => {
    expect(parseMovePlan(null)).toBeNull();
    expect(parseMovePlan('not json')).toBeNull();
    expect(parseMovePlan(JSON.stringify({ templateId: 'gone', level: 0, weekStart: 1 }))).toBeNull();
    const high = parseMovePlan(JSON.stringify({ templateId: 'walk-gentle-start', level: 99, weekStart: 1, nextLevel: 50 }))!;
    const top = movePlanTemplate('walk-gentle-start')!.levels.length - 1;
    expect(high.level).toBe(top);
    // A saved jump of several levels is not honoured.
    const jump = parseMovePlan(JSON.stringify({ templateId: 'walk-gentle-start', level: 0, weekStart: 1, nextLevel: 3 }))!;
    expect(jump.nextLevel).toBeUndefined();
  });
});
