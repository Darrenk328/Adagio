import { generatePlan } from '../generators';
import { planReducer, type TrainingPlan } from '../model';
import {
  EMPTY_PLANS,
  MAX_PLAN_HISTORY,
  PLANS_VERSION,
  applyPlanAction,
  endActivePlan,
  parsePlan,
  parsePlans,
  serialisePlans,
  startPlan,
  summarisePlan,
  type PlanHistoryEntry,
  type PlansState,
} from '../storage';

const NOW = 1_800_000_000_000;
function make(goal: 'cadence' | '5k' | '10k' | 'half' = 'cadence', now = 1): TrainingPlan {
  const result = generatePlan({ goal, startDate: '2026-11-23', baseCadence: 170, now });
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}
const entry = (id: string): PlanHistoryEntry => ({
  id, templateId: 'cadence-builder', name: 'Cadence Builder', goal: 'cadence', level: 'beginner',
  startDate: '2026-01-05', weeks: 6, outcome: 'finished', endedAt: 5, sessionsDone: 18, sessionsTotal: 18,
});

describe('serialise and parse', () => {
  it('round-trips an untouched plan exactly, for every goal', () => {
    for (const goal of ['cadence', '5k', '10k', 'half'] as const) {
      const state: PlansState = { active: make(goal), history: [entry('old')] };
      const parsed = parsePlans(serialisePlans(state));
      expect(parsed).toEqual({ ...state, droppedActive: false, droppedHistory: 0, fromNewerVersion: false });
    }
  });

  it('round-trips done, skipped, moved and linked sessions', () => {
    let plan = make();
    plan = planReducer(plan, { type: 'markDone', sessionId: 'w1-d0', runId: 'run-1' }, NOW);
    plan = planReducer(plan, { type: 'markSkipped', sessionId: 'w1-d2', note: 'Busy' }, NOW);
    plan = planReducer(plan, { type: 'move', sessionId: 'w1-d4', dayOffset: 5 }, NOW);
    expect(parsePlans(serialisePlans({ active: plan, history: [] })).active).toEqual(plan);
  });

  it('round-trips cross-training sessions (no workout) in a 5-day 5K plan', () => {
    const result = generatePlan({ goal: '5k', startDate: '2026-11-23', baseCadence: 165, daysPerWeek: 5, now: 3 });
    if (!result.ok) throw new Error('no plan');
    expect(parsePlans(serialisePlans({ active: result.plan, history: [] })).active).toEqual(result.plan);
  });

  it('writes the version number', () => {
    expect(JSON.parse(serialisePlans(EMPTY_PLANS))).toEqual({ version: PLANS_VERSION, active: null, history: [] });
  });

  it.each([null, undefined, '', 'not json', '[]', '42', '"text"', '{}'])('gives no plans for %p', (text) => {
    expect(parsePlans(text)).toEqual({ active: null, history: [], droppedActive: false, droppedHistory: 0, fromNewerVersion: false });
  });

  it('migrates version 0: a bare plan object becomes the active plan', () => {
    const plan = make();
    expect(parsePlans(JSON.stringify(plan))).toMatchObject({ active: plan, history: [], droppedActive: false });
  });

  it('reads what it can from a newer version and says so', () => {
    const text = JSON.stringify({ version: PLANS_VERSION + 1, active: make(), history: [], extra: true });
    const parsed = parsePlans(text);
    expect(parsed.fromNewerVersion).toBe(true);
    expect(parsed.active?.id).toBe(make().id);
  });

  it('drops a broken active plan but keeps the history', () => {
    const broken = { ...make(), weeks: 'oops' };
    const parsed = parsePlans(JSON.stringify({ version: 1, active: broken, history: [entry('a')] }));
    expect(parsed).toMatchObject({ active: null, droppedActive: true, history: [entry('a')] });
  });

  it('drops broken and duplicate history entries and counts them', () => {
    const parsed = parsePlans(JSON.stringify({ version: 1, active: null, history: [entry('a'), entry('a'), { id: 'x' }, null, entry('b')] }));
    expect(parsed.history.map((h) => h.id)).toEqual(['a', 'b']);
    expect(parsed.droppedHistory).toBe(3);
  });

  it('keeps at most 20 history entries', () => {
    const many = Array.from({ length: 30 }, (_, i) => entry(`h${i}`));
    expect(JSON.parse(serialisePlans({ active: null, history: many })).history).toHaveLength(MAX_PLAN_HISTORY);
    expect(parsePlans(JSON.stringify({ version: 1, active: null, history: many })).history).toHaveLength(MAX_PLAN_HISTORY);
  });
});

describe('parsePlan repairs and rejections', () => {
  const plan = make();
  const withSession = (change: Record<string, unknown>) => ({
    ...plan,
    weeks: [{ ...plan.weeks[0], sessions: plan.weeks[0].sessions.map((s, i) => (i === 0 ? { ...s, ...change } : s)) }, ...plan.weeks.slice(1)],
  });

  it.each([
    ['no id', { ...plan, id: '' }],
    ['a bad start date', { ...plan, startDate: '2026-02-31' }],
    ['no weeks', { ...plan, weeks: [] }],
    ['an unknown goal', { ...plan, goal: 'marathon' }],
    ['a bad day offset', withSession({ dayOffset: 7 })],
    ['an unknown session kind', withSession({ kind: 'swim' })],
    ['a running session with no workout', withSession({ workout: null })],
    ['a workout with no readable steps', withSession({ workout: { id: 'w', name: 'x', steps: [{ nope: true }] } })],
    ['duplicate session ids', withSession({ id: 'w1-d1' })],
    ['a non-object', 'plan'],
  ])('rejects a plan with %s', (_name, raw) => {
    expect(parsePlan(raw)).toBeNull();
  });

  it('repairs small things instead of dropping the plan', () => {
    const raw = { ...withSession({ status: 'weird', completedRunId: 'r', completedAt: 5 }), name: '', level: 'elite', templateId: 7, updatedAt: 'x', daysPerWeek: null, baseCadence: 'fast' };
    const parsed = parsePlan(raw)!;
    expect(parsed).toMatchObject({ name: 'Training plan', level: 'beginner', templateId: 'unknown', updatedAt: plan.createdAt, daysPerWeek: 3, baseCadence: 170 });
    // An unknown status goes back to planned, and a planned session carries no run link.
    expect(parsed.weeks[0].sessions[0]).toMatchObject({ status: 'planned' });
    expect(parsed.weeks[0].sessions[0]).not.toHaveProperty('completedRunId');
  });

  it('never lets a rest day be "done" or carry a workout', () => {
    const raw = { ...plan, weeks: [{ ...plan.weeks[0], sessions: plan.weeks[0].sessions.map((s) => (s.kind === 'rest' ? { ...s, status: 'done', workout: plan.weeks[0].sessions[0].workout } : s)) }] };
    const rests = parsePlan(raw)!.weeks[0].sessions.filter((s) => s.kind === 'rest');
    expect(rests.every((s) => s.status === 'planned' && s.workout === null)).toBe(true);
  });

  it('sorts sessions by day and renumbers weeks', () => {
    const raw = { ...plan, weeks: plan.weeks.map((w) => ({ ...w, index: 99, sessions: [...w.sessions].reverse() })) };
    const parsed = parsePlan(raw)!;
    expect(parsed.weeks.map((w) => w.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(parsed.weeks[0].sessions.map((s) => s.dayOffset)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('state changes', () => {
  it('starts the first plan', () => {
    const plan = make();
    expect(startPlan(EMPTY_PLANS, plan, NOW)).toEqual({ active: plan, history: [] });
  });

  it('starting another plan files the old one as abandoned', () => {
    let old = make('cadence', 1);
    old = planReducer(old, { type: 'markDone', sessionId: 'w1-d0' }, NOW);
    const next = make('5k', 2);
    const state = startPlan({ active: old, history: [entry('older')] }, next, NOW);
    expect(state.active).toBe(next);
    expect(state.history.map((h) => h.id)).toEqual([old.id, 'older']);
    expect(state.history[0]).toMatchObject({ outcome: 'abandoned', endedAt: NOW, sessionsDone: 1, sessionsTotal: 18, weeks: 6, name: 'Cadence Builder' });
  });

  it('starting another plan files a fully done one as finished', () => {
    let old = make('cadence', 1);
    for (const week of old.weeks) for (const s of week.sessions) old = planReducer(old, { type: 'markDone', sessionId: s.id }, NOW);
    expect(startPlan({ active: old, history: [] }, make('10k', 2), NOW).history[0].outcome).toBe('finished');
  });

  it('abandons and finishes', () => {
    const plan = make();
    expect(endActivePlan({ active: plan, history: [] }, 'abandoned', NOW)).toEqual({ active: null, history: [summarisePlan(plan, 'abandoned', NOW)] });
    expect(endActivePlan({ active: plan, history: [] }, 'finished', NOW).history[0].outcome).toBe('finished');
    expect(endActivePlan(EMPTY_PLANS, 'abandoned', NOW)).toBe(EMPTY_PLANS);
  });

  it('keeps the history short, newest first', () => {
    const history = Array.from({ length: MAX_PLAN_HISTORY }, (_, i) => entry(`h${i}`));
    const state = endActivePlan({ active: make(), history }, 'abandoned', NOW);
    expect(state.history).toHaveLength(MAX_PLAN_HISTORY);
    expect(state.history[0].id).toBe(make().id);
    expect(state.history.some((h) => h.id === `h${MAX_PLAN_HISTORY - 1}`)).toBe(false);
  });

  it('applies actions to the active plan only, and keeps the same state when nothing changes', () => {
    const state: PlansState = { active: make(), history: [entry('a')] };
    const next = applyPlanAction(state, { type: 'markDone', sessionId: 'w1-d0' }, NOW);
    expect(next.active?.weeks[0].sessions[0].status).toBe('done');
    expect(next.history).toBe(state.history);
    expect(applyPlanAction(state, { type: 'undo', sessionId: 'w1-d0' }, NOW)).toBe(state);
    expect(applyPlanAction(EMPTY_PLANS, { type: 'markDone', sessionId: 'w1-d0' }, NOW)).toBe(EMPTY_PLANS);
  });

  it('survives a full save, load, change, save cycle', () => {
    let state = startPlan(EMPTY_PLANS, make(), NOW);
    state = parsePlans(serialisePlans(state));
    state = applyPlanAction(state, { type: 'linkRun', run: { id: 'run-1', startedAtMs: new Date(2026, 10, 23, 12).getTime(), durationSec: 1500 } }, NOW);
    const reloaded = parsePlans(serialisePlans(state));
    expect(reloaded.active?.weeks[0].sessions[0]).toMatchObject({ status: 'done', completedRunId: 'run-1' });
  });
});
