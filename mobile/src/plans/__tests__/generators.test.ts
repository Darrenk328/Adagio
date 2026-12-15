import { expandSteps, toSegments, validateWorkout } from '../../workouts/model';
import {
  CADENCE_LIMITS,
  MAX_WEEKLY_INCREASE,
  PLAN_DISCLAIMER,
  PLAN_DISCLAIMER_SHORT,
  PLAN_GOALS,
  PLAN_TEMPLATES,
  cadenceTargets,
  generatePlan,
  loadFactors,
  quickCadence,
  templateFor,
  type PlanOptions,
  type PlanTemplate,
} from '../generators';
import { allSessions, daysBetween, hardDaysInARow, isHard, isTraining, weekMinutes, type TrainingPlan } from '../model';

const START = '2026-11-23';
const BASES = [120, 150, 163, 170, 178, 184];

function make(options: Partial<PlanOptions> & Pick<PlanOptions, 'goal'>): TrainingPlan {
  const result = generatePlan({ startDate: START, baseCadence: 170, now: 5, ...options });
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}

/** Every template with every allowed days-per-week (and weeks, for Cadence Builder) and a spread of cadences. */
type Case = { name: string; template: PlanTemplate; days: number; weeks: number; base: number; plan: TrainingPlan };
const CASES: Case[] = [];
for (const template of PLAN_TEMPLATES) {
  for (let days = template.daysPerWeek.min; days <= template.daysPerWeek.max; days++) {
    for (let weeks = template.weeks.min; weeks <= template.weeks.max; weeks++) {
      for (const base of BASES) {
        const plan = make({ goal: template.goal, level: template.level ?? undefined, daysPerWeek: days, weeks, baseCadence: base });
        CASES.push({ name: `${template.id} ${weeks}wk ${days}d @${base}`, template, days, weeks, base, plan });
      }
    }
  }
}
const RACE_CASES = CASES.filter((c) => c.template.goal !== 'cadence');
const CADENCE_CASES = CASES.filter((c) => c.template.goal === 'cadence');

describe('every generated plan', () => {
  it('covers all the combinations', () => {
    // 6 race templates x 3 day choices + Cadence Builder 3 lengths x 3 day choices, x 6 cadences.
    expect(CASES).toHaveLength((6 * 3 + 3 * 3) * BASES.length);
  });

  it('has the right number of weeks', () => {
    for (const c of CASES) {
      expect(c.plan.weeks).toHaveLength(c.weeks);
      c.plan.weeks.forEach((w, i) => expect(w.index).toBe(i));
    }
  });

  it('has seven days per week and the right number of training sessions', () => {
    for (const c of CASES) {
      expect(c.plan.daysPerWeek).toBe(c.days);
      for (const week of c.plan.weeks) {
        expect(week.sessions.map((s) => s.dayOffset)).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(week.sessions.filter(isTraining)).toHaveLength(c.days);
      }
    }
  });

  it('gives every session a unique id and starts everything as planned', () => {
    for (const c of CASES) {
      const all = allSessions(c.plan);
      expect(new Set(all.map((s) => s.session.id)).size).toBe(all.length);
      expect(all.every((s) => s.session.status === 'planned')).toBe(true);
    }
  });

  it('gives every workout a unique id', () => {
    for (const c of CASES) {
      const ids = allSessions(c.plan).flatMap((s) => (s.session.workout ? [s.session.workout.id] : []));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('has a workout for every running session and none for rest or cross-training', () => {
    for (const c of CASES) {
      for (const { session } of allSessions(c.plan)) {
        if (session.kind === 'rest' || session.kind === 'cross') expect(session.workout).toBeNull();
        else expect(session.workout).not.toBeNull();
      }
    }
  });

  it('passes validateWorkout for every workout', () => {
    for (const c of CASES) {
      for (const { session } of allSessions(c.plan)) {
        if (!session.workout) continue;
        const check = validateWorkout(session.workout);
        expect({ plan: c.name, session: session.id, issues: check.issues }).toEqual({ plan: c.name, session: session.id, issues: [] });
      }
    }
  });

  it('converts with toSegments for every workout (time-based steps only)', () => {
    for (const c of CASES) {
      for (const { session } of allSessions(c.plan)) {
        if (!session.workout) continue;
        expect(expandSteps(session.workout).every((s) => s.duration.type === 'time')).toBe(true);
        const result = toSegments(session.workout, { easyCadence: c.base });
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.segments.length).toBeGreaterThan(0);
          expect(result.segments.every((s) => s.durationSec >= 30 && Number.isInteger(s.target))).toBe(true);
        }
      }
    }
  });

  it('uses whole minutes, and no session is longer than 2 hours 15', () => {
    for (const c of CASES) {
      for (const { session } of allSessions(c.plan)) {
        if (!session.workout) continue;
        const seconds = expandSteps(session.workout).reduce((sum, s) => sum + (s.duration as { seconds: number }).seconds, 0);
        expect(seconds % 60).toBe(0);
        expect(seconds).toBeGreaterThanOrEqual(15 * 60);
        expect(seconds).toBeLessThanOrEqual(135 * 60);
      }
    }
  });

  it('never sets a cadence target above 190, or below the runner’s own cadence', () => {
    for (const c of CASES) {
      for (const { session } of allSessions(c.plan)) {
        for (const step of session.workout ? expandSteps(session.workout) : []) {
          if (step.cadenceTarget === null) continue;
          expect(Number.isInteger(step.cadenceTarget)).toBe(true);
          expect(step.cadenceTarget).toBeLessThanOrEqual(CADENCE_LIMITS.maxTarget);
          expect(step.cadenceTarget).toBeGreaterThanOrEqual(c.base);
        }
      }
    }
  });

  it('keeps weekly running time within about 10% of the biggest week so far', () => {
    for (const c of CASES) {
      const minutes = c.plan.weeks.map(weekMinutes);
      let peak = minutes[0];
      for (let w = 1; w < minutes.length; w++) {
        // "+ 1": sessions are rounded to whole minutes.
        expect({ plan: c.name, week: w + 1, ok: minutes[w] <= peak * (1 + MAX_WEEKLY_INCREASE) + 1 }).toEqual({ plan: c.name, week: w + 1, ok: true });
        peak = Math.max(peak, minutes[w]);
      }
    }
  });

  it('always has a rest day between two hard sessions', () => {
    for (const c of CASES) {
      const all = allSessions(c.plan);
      const hard = all.filter((s) => isHard(s.session));
      expect(hardDaysInARow(c.plan)).toEqual([]);
      for (let i = 1; i < hard.length; i++) {
        const between = all.filter((s) => daysBetween(hard[i - 1].date, s.date) > 0 && daysBetween(s.date, hard[i].date) > 0);
        expect({ plan: c.name, at: hard[i].session.id, rest: between.some((s) => s.session.kind === 'rest') }).toEqual({ plan: c.name, at: hard[i].session.id, rest: true });
      }
    }
  });

  it('has at least two full rest days every week', () => {
    for (const c of CASES) {
      for (const week of c.plan.weeks) expect(week.sessions.filter((s) => s.kind === 'rest').length).toBeGreaterThanOrEqual(2);
    }
  });

  it('gives every week a focus line and every workout a name and description', () => {
    for (const c of CASES) {
      for (const week of c.plan.weeks) {
        expect(week.focus.length).toBeGreaterThan(10);
        for (const s of week.sessions) {
          if (s.workout) {
            expect(s.workout.name.length).toBeGreaterThan(2);
            expect(s.workout.description.length).toBeGreaterThan(10);
          }
        }
      }
    }
  });

  it('is identical for identical inputs', () => {
    for (const c of CASES) {
      const again = make({ goal: c.template.goal, level: c.template.level ?? undefined, daysPerWeek: c.days, weeks: c.weeks, baseCadence: c.base });
      expect(again).toEqual(c.plan);
      expect(JSON.stringify(again)).toBe(JSON.stringify(c.plan));
    }
  });

  it('changes only ids and timestamps when "now" changes', () => {
    const a = make({ goal: '10k', now: 1 });
    const b = make({ goal: '10k', now: 2 });
    expect(a.id).not.toBe(b.id);
    expect(a.weeks.map(weekMinutes)).toEqual(b.weeks.map(weekMinutes));
  });

  it('makes no medical or injury claims in any wording', () => {
    const banned = ['injur', 'prevent', 'heal', 'medical', 'cure', 'treat', 'safe', 'risk', 'proven', 'guarantee'];
    const seen = new Set<string>();
    for (const c of CASES) {
      seen.add(c.plan.name);
      for (const week of c.plan.weeks) {
        seen.add(week.focus);
        for (const s of week.sessions) {
          if (s.note) seen.add(s.note);
          if (s.workout) seen.add(`${s.workout.name} ${s.workout.description}`);
        }
      }
    }
    for (const t of PLAN_TEMPLATES) seen.add(t.before);
    for (const g of PLAN_GOALS) seen.add(`${g.title} ${g.blurb}`);
    for (const words of seen) for (const word of banned) expect({ words, has: new RegExp(`\\b${word}`, 'i').test(words) }).toEqual({ words, has: false });
  });
});

describe('Cadence Builder', () => {
  it('raises the target by about 3 to 5 percent for everyday cadences', () => {
    for (const base of [150, 160, 165, 170, 175, 180]) {
      for (const weeks of [4, 5, 6]) {
        const targets = cadenceTargets(base, weeks);
        const rise = targets[targets.length - 1] / base - 1;
        expect(rise).toBeGreaterThanOrEqual(0.027);
        expect(rise).toBeLessThanOrEqual(0.055);
      }
    }
  });

  it('gives the documented example: 170 over 6 weeks', () => {
    expect(cadenceTargets(170, 6)).toEqual([172, 173, 175, 175, 177, 179]);
    expect(cadenceTargets(170, 4)).toEqual([171, 173, 174, 175]);
  });

  it('never steps more than 1.5% in a week, never goes down, never passes 190', () => {
    for (let base: number = CADENCE_LIMITS.minBase; base < CADENCE_LIMITS.alreadyThere; base++) {
      for (const weeks of [4, 5, 6]) {
        const targets = cadenceTargets(base, weeks);
        expect(targets).toHaveLength(weeks);
        let previous = base;
        for (const target of targets) {
          expect(target).toBeGreaterThanOrEqual(previous);
          expect(target - previous).toBeLessThanOrEqual(previous * CADENCE_LIMITS.maxWeeklyStep);
          expect(target).toBeLessThanOrEqual(CADENCE_LIMITS.maxTarget);
          previous = target;
        }
        expect(targets[targets.length - 1]).toBeGreaterThan(base);
      }
    }
  });

  it('has a consolidation week in the 6-week plan only', () => {
    for (let base: number = CADENCE_LIMITS.minBase; base < 180; base += 7) {
      const six = cadenceTargets(base, 6);
      expect(six[3]).toBe(six[2]);
    }
    const plan = make({ goal: 'cadence', weeks: 6 });
    expect(plan.weeks[3].focus).toMatch(/settle/);
    expect(new Set(cadenceTargets(170, 4)).size).toBe(4);
    expect(new Set(cadenceTargets(170, 5)).size).toBe(5);
  });

  it("uses the week's target in every cadence block, with easy running between", () => {
    for (const c of CADENCE_CASES) {
      const targets = cadenceTargets(c.base, c.weeks);
      expect(c.plan.targetCadence).toBe(targets[targets.length - 1]);
      c.plan.weeks.forEach((week, w) => {
        const cadence = week.sessions.filter((s) => s.kind === 'cadence');
        expect(cadence.length).toBe(c.days === 2 ? 1 : 2);
        for (const session of cadence) {
          const steps = expandSteps(session.workout!);
          const work = steps.filter((s) => s.kind === 'work');
          expect(work.length).toBeGreaterThanOrEqual(3);
          expect(work.every((s) => s.cadenceTarget === targets[w])).toBe(true);
          expect(work.every((s) => (s.duration as { seconds: number }).seconds <= 6 * 60)).toBe(true);
          expect(steps.filter((s) => s.kind !== 'work').every((s) => s.cadenceTarget === null)).toBe(true);
          expect(steps[0].kind).toBe('warmup');
          expect(steps[steps.length - 1].kind).toBe('cooldown');
          // Each block is followed by easy running.
          steps.forEach((s, i) => s.kind === 'work' && expect(steps[i + 1].kind === 'recovery' || steps[i + 1].kind === 'cooldown').toBe(true));
        }
        // Easy runs have no cadence target: natural cadence.
        for (const easy of week.sessions.filter((s) => s.kind === 'easy')) {
          expect(expandSteps(easy.workout!).every((s) => s.cadenceTarget === null)).toBe(true);
        }
      });
    }
  });

  it('is not offered at 185 or above: a friendly message instead of a plan', () => {
    for (const base of [185, 186, 190, 200, 220]) {
      const result = generatePlan({ goal: 'cadence', startDate: START, baseCadence: base });
      expect(result).toMatchObject({ ok: false, reason: 'already-there' });
      if (!result.ok) expect(result.message).toMatch(/already/);
    }
    expect(generatePlan({ goal: 'cadence', startDate: START, baseCadence: 184 }).ok).toBe(true);
  });

  it('clamps weeks and days to what is allowed', () => {
    expect(make({ goal: 'cadence', weeks: 12, daysPerWeek: 7 })).toMatchObject({ daysPerWeek: 4, weeks: { length: 6 } });
    expect(make({ goal: 'cadence', weeks: 1, daysPerWeek: 0 })).toMatchObject({ daysPerWeek: 2, weeks: { length: 4 } });
    expect(make({ goal: 'cadence', weeks: NaN, daysPerWeek: NaN })).toMatchObject({ daysPerWeek: 3, weeks: { length: 6 } });
  });
});

describe('race plans', () => {
  it.each([
    ['5k', 'beginner', 8],
    ['5k', 'intermediate', 6],
    ['10k', 'beginner', 10],
    ['10k', 'intermediate', 8],
    ['half', 'beginner', 14],
    ['half', 'intermediate', 12],
  ] as const)('%s %s lasts %i weeks', (goal, level, weeks) => {
    const plan = make({ goal, level });
    expect(plan.weeks).toHaveLength(weeks);
    expect(plan).toMatchObject({ goal, level, templateId: `${goal}-${level}` });
    expect(templateFor(goal, level).weeks.default).toBe(weeks);
  });

  it('offers 3 to 5 days a week', () => {
    for (const t of PLAN_TEMPLATES.filter((x) => x.goal !== 'cadence')) expect(t.daysPerWeek).toMatchObject({ min: 3, max: 5 });
    expect(make({ goal: '10k', daysPerWeek: 9 }).daysPerWeek).toBe(5);
    expect(make({ goal: '10k', daysPerWeek: 1 }).daysPerWeek).toBe(3);
  });

  it('has a cut-back week (an easier week) at least every fourth week while building', () => {
    for (const c of RACE_CASES) {
      const build = c.plan.weeks.slice(0, c.weeks - c.template.taperWeeks).map(weekMinutes);
      let rising = 1;
      for (let w = 1; w < build.length; w++) {
        rising = build[w] < build[w - 1] ? 0 : rising + 1;
        expect({ plan: c.name, week: w + 1, ok: rising <= 4 }).toEqual({ plan: c.name, week: w + 1, ok: true });
      }
      if (build.length >= 5) expect(build[3]).toBeLessThan(build[2] * 0.92);
    }
  });

  it('tapers: 1 week for 5K and 10K, 2 for the half', () => {
    for (const c of RACE_CASES) {
      const minutes = c.plan.weeks.map(weekMinutes);
      const peak = Math.max(...minutes);
      const taper = c.template.taperWeeks;
      expect(taper).toBe(c.template.goal === 'half' ? 2 : 1);
      const last = minutes[minutes.length - 1];
      expect(last).toBeLessThanOrEqual(peak * 0.8);
      if (taper === 2) {
        const secondLast = minutes[minutes.length - 2];
        expect(secondLast).toBeLessThan(peak * 0.9);
        expect(last).toBeLessThan(secondLast);
      }
      // The biggest week is the last one before the taper.
      expect(minutes.indexOf(peak)).toBe(minutes.length - 1 - taper);
    }
  });

  it('ends with a goal-day note and no long run in the last week', () => {
    for (const c of RACE_CASES) {
      const last = c.plan.weeks[c.plan.weeks.length - 1];
      expect(last.sessions[6]).toMatchObject({ kind: 'rest' });
      expect(last.sessions[6].note).toMatch(/^Goal day/);
      expect(last.sessions.some((s) => s.kind === 'long')).toBe(false);
      expect(last.focus).toMatch(/5K|10K|half marathon/);
    }
  });

  it('5K beginner is run/walk, three run days, never on back-to-back days', () => {
    for (const c of RACE_CASES.filter((x) => x.template.id === '5k-beginner')) {
      for (const week of c.plan.weeks) {
        const runs = week.sessions.filter((s) => s.workout);
        expect(runs.map((s) => s.dayOffset)).toEqual([0, 2, 4]);
        expect(week.sessions.filter((s) => s.kind === 'cross')).toHaveLength(c.days - 3);
        for (const run of runs) {
          const steps = expandSteps(run.workout!);
          expect(steps.some((s) => s.label === 'Walk')).toBe(true);
          expect(steps.filter((s) => s.label === 'Run').every((s) => s.cadenceTarget === c.base)).toBe(true);
        }
      }
      expect(c.plan.weeks.flatMap((w) => w.sessions).filter((s) => s.kind === 'cross').every((s) => !!s.note)).toBe(true);
    }
  });

  it('5K beginner running blocks get longer, starting at one minute', () => {
    const plan = make({ goal: '5k', level: 'beginner' });
    const longestRun = plan.weeks.map((w) => Math.max(...expandSteps(w.sessions[0].workout!).filter((s) => s.label === 'Run').map((s) => (s.duration as { seconds: number }).seconds)));
    expect(longestRun).toEqual([60, 90, 120, 120, 180, 300, 480, 480]);
  });

  it('the other plans have easy runs, exactly one quality session and one long run each build week', () => {
    for (const c of RACE_CASES.filter((x) => x.template.id !== '5k-beginner')) {
      c.plan.weeks.slice(0, -1).forEach((week) => {
        const kinds = week.sessions.filter(isTraining).map((s) => s.kind);
        expect(kinds.filter((k) => k === 'long')).toHaveLength(1);
        expect(kinds.filter((k) => k === 'cadence' || k === 'intervals' || k === 'tempo')).toHaveLength(1);
        expect(kinds.filter((k) => k === 'easy')).toHaveLength(c.days - 2);
      });
    }
  });

  it('the long run is the longest session of its week and grows gently', () => {
    for (const c of RACE_CASES.filter((x) => x.template.id !== '5k-beginner')) {
      let peak = 0;
      c.plan.weeks.slice(0, -1).forEach((week) => {
        const long = week.sessions.find((s) => s.kind === 'long')!;
        const longMin = expandSteps(long.workout!)[0].duration as { seconds: number };
        for (const s of week.sessions) if (s.workout && s !== long) expect(expandSteps(s.workout).reduce((t, x) => t + (x.duration as { seconds: number }).seconds, 0)).toBeLessThanOrEqual(longMin.seconds);
        if (peak > 0) expect(longMin.seconds).toBeLessThanOrEqual(peak * 1.1 + 60);
        peak = Math.max(peak, longMin.seconds);
      });
    }
  });

  it('intermediates alternate intervals and tempo; beginners get gentle cadence pickups', () => {
    const inter = make({ goal: '10k', level: 'intermediate' });
    expect(inter.weeks.map((w) => w.sessions.find((s) => s.kind === 'intervals' || s.kind === 'tempo')?.kind)).toEqual(
      ['intervals', 'tempo', 'intervals', 'tempo', 'intervals', 'tempo', 'intervals', 'tempo'],
    );
    const beginner = make({ goal: 'half', level: 'beginner' });
    expect(beginner.weeks.every((w) => w.sessions.some((s) => s.kind === 'cadence'))).toBe(true);
    expect(beginner.weeks.some((w) => w.sessions.some((s) => s.kind === 'intervals' || s.kind === 'tempo'))).toBe(false);
  });

  it('reaches sensible long runs: about 2 hours for the half, about an hour for the 10K', () => {
    const longest = (plan: TrainingPlan) => Math.max(...plan.weeks.flatMap((w) => w.sessions.filter((s) => s.kind === 'long').map((s) => (expandSteps(s.workout!)[0].duration as { seconds: number }).seconds / 60)));
    expect(longest(make({ goal: 'half', level: 'beginner' }))).toBe(119);
    expect(longest(make({ goal: 'half', level: 'intermediate' }))).toBe(120);
    expect(longest(make({ goal: '10k', level: 'beginner' }))).toBe(67);
    expect(longest(make({ goal: '10k', level: 'intermediate' }))).toBe(73);
    expect(longest(make({ goal: '5k', level: 'intermediate' }))).toBe(44);
  });

  it('week-by-week minutes match the notes file (3 days a week)', () => {
    expect(make({ goal: '5k', level: 'beginner', daysPerWeek: 3 }).weeks.map(weekMinutes)).toEqual([90, 96, 102, 90, 108, 114, 120, 90]);
    expect(make({ goal: '10k', level: 'beginner', daysPerWeek: 3 }).weeks.map(weekMinutes)).toEqual([89, 94, 102, 86, 108, 116, 124, 104, 134, 69]);
  });
});

describe('helpers and bad input', () => {
  it('quickCadence adds a percentage, caps at 190, and leaves very quick runners alone', () => {
    expect(quickCadence(170, 5)).toBe(179);
    expect(quickCadence(186, 5)).toBe(190);
    expect(quickCadence(190, 5)).toBe(190);
    expect(quickCadence(204, 3)).toBe(204);
  });

  it('loadFactors builds, cuts back every fourth week, and tapers', () => {
    const f = loadFactors(8, 1, 1.1);
    expect(f[0]).toBe(1);
    expect(f[3]).toBeCloseTo(f[2] * 0.8);
    expect(f[4]).toBeCloseTo(f[2] * 1.1);
    expect(f[7]).toBeCloseTo(Math.max(...f) * 0.7);
    expect(loadFactors(14, 2, 1.09)).toHaveLength(14);
    // No cut-back in the last build week: the taper follows anyway.
    const half = loadFactors(12, 2, 1.08);
    expect(half[9]).toBe(Math.max(...half));
  });

  it.each(['', 'soon', '2026-02-31'])('refuses the start date %p', (startDate) => {
    expect(generatePlan({ goal: '5k', startDate, baseCadence: 170 })).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it.each([NaN, 0, 90, 119, 221, Infinity])('refuses the cadence %p for every goal', (baseCadence) => {
    for (const goal of ['cadence', '5k', '10k', 'half'] as const) {
      expect(generatePlan({ goal, startDate: START, baseCadence })).toMatchObject({ ok: false, reason: 'invalid' });
    }
  });

  it('rounds a fractional cadence and still allows quick runners on race plans', () => {
    expect(make({ goal: '10k', baseCadence: 169.6 }).baseCadence).toBe(170);
    expect(make({ goal: 'half', baseCadence: 200 }).baseCadence).toBe(200);
  });

  it('keeps the start date and can start on any weekday', () => {
    const plan = make({ goal: '5k', startDate: '2026-11-19' });
    expect(plan.startDate).toBe('2026-11-19');
    expect(allSessions(plan)[0].date).toBe('2026-11-19');
  });

  it('has one template per goal and level, and a default level', () => {
    expect(PLAN_TEMPLATES).toHaveLength(7);
    expect(new Set(PLAN_TEMPLATES.map((t) => t.id)).size).toBe(7);
    expect(templateFor('cadence', 'intermediate').id).toBe('cadence-builder');
    expect(templateFor('half').id).toBe('half-beginner');
    expect(PLAN_GOALS.map((g) => g.goal)).toEqual(['cadence', '5k', '10k', 'half']);
  });

  it('exports a disclaimer that says the important things', () => {
    expect(PLAN_DISCLAIMER).toMatch(/general guidance, not medical advice/);
    expect(PLAN_DISCLAIMER).toMatch(/Listen to your body/);
    expect(PLAN_DISCLAIMER).toMatch(/stop if you feel pain/);
    expect(PLAN_DISCLAIMER_SHORT).toMatch(/not medical advice/);
    expect(PLAN_DISCLAIMER_SHORT).toMatch(/stop if you feel pain/);
  });
});
