/**
 * The plan generators: Cadence Builder, and 5K / 10K / half marathon plans
 * for beginners and intermediates.
 *
 * Everything here is pure and deterministic: the same options always give
 * exactly the same plan (no random ids, no clock: "now" is an input).
 *
 * IMPORTANT: these plans were written from general coaching knowledge.
 * They are deliberately conservative, but they have NOT been reviewed by a
 * qualified coach. See docs/overnight/notes/training-plans.md.
 *
 * The rules every plan follows (and the tests check):
 *  - Only timed steps, because today's run engine can't run distance steps.
 *  - Sessions are measured in minutes, never pace. Each step has a cadence
 *    target or is "easy" (no target).
 *  - Weekly running time never rises more than about 10% above the biggest
 *    week so far, with an easier "cut-back" week every fourth week and a
 *    taper at the end of race plans.
 *  - Cadence targets rise by at most about 1.5% per week and never go
 *    above 190 steps per minute.
 *  - There is always a rest day between two hard sessions.
 */
import type { RepeatBlock, StepKind, StructuredWorkout, WorkoutItem, WorkoutStep } from '../workouts/model';
import { isValidYmd, type PlanGoal, type PlanLevel, type PlanSession, type PlanWeek, type SessionKind, type TrainingPlan, type Ymd } from './model';

// ---- Wording shown in the app ----

/** Shown when a plan is created and on the plan overview. */
export const PLAN_DISCLAIMER =
  'These plans are general guidance, not medical advice. Listen to your body, and stop if you feel pain, dizziness or unusual shortness of breath. ' +
  'If you have a health condition or are new to exercise, check with a doctor before you start.';

/** The short version, for small cards. */
export const PLAN_DISCLAIMER_SHORT = 'General guidance, not medical advice. Listen to your body; stop if you feel pain.';

// ---- Limits ----

export const CADENCE_LIMITS = {
  /** Below this the number is probably a walk or a typing mistake. */
  minBase: 120,
  maxBase: 220,
  /** Cadence Builder isn't offered at or above this: there is nothing sensible to build. */
  alreadyThere: 185,
  /** No generated target ever goes above this. */
  maxTarget: 190,
  /** Biggest allowed rise from one week's target to the next. */
  maxWeeklyStep: 0.015,
} as const;

/** Weekly running time may rise this much above the biggest week so far. */
export const MAX_WEEKLY_INCREASE = 0.1;
/** A cut-back week is this share of the biggest week so far. */
const CUTBACK = 0.8;

const MIN = 60;

// ---- Templates (what the picker shows) ----

export type PlanTemplateId =
  | 'cadence-builder'
  | '5k-beginner'
  | '5k-intermediate'
  | '10k-beginner'
  | '10k-intermediate'
  | 'half-beginner'
  | 'half-intermediate';

export type PlanTemplate = {
  id: PlanTemplateId;
  goal: PlanGoal;
  /** null for Cadence Builder, which has no levels. */
  level: PlanLevel | null;
  name: string;
  /** How many weeks. Cadence Builder lets the runner choose inside the range. */
  weeks: { min: number; max: number; default: number };
  daysPerWeek: { min: number; max: number; default: number };
  taperWeeks: number;
  /** Who the plan is for, in one honest sentence. */
  before: string;
};

export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  {
    id: 'cadence-builder',
    goal: 'cadence',
    level: null,
    name: 'Cadence Builder',
    weeks: { min: 4, max: 6, default: 6 },
    daysPerWeek: { min: 2, max: 4, default: 3 },
    taperWeeks: 0,
    before: 'For runners who already run 25 to 30 minutes comfortably.',
  },
  {
    id: '5k-beginner',
    goal: '5k',
    level: 'beginner',
    name: '5K: Run/Walk',
    weeks: { min: 8, max: 8, default: 8 },
    daysPerWeek: { min: 3, max: 5, default: 3 },
    taperWeeks: 1,
    before: 'For new runners who can walk briskly for 30 minutes.',
  },
  {
    id: '5k-intermediate',
    goal: '5k',
    level: 'intermediate',
    name: '5K: Intermediate',
    weeks: { min: 6, max: 6, default: 6 },
    daysPerWeek: { min: 3, max: 5, default: 4 },
    taperWeeks: 1,
    before: 'For runners who already run 30 minutes without stopping, three times a week.',
  },
  {
    id: '10k-beginner',
    goal: '10k',
    level: 'beginner',
    name: '10K: Beginner',
    weeks: { min: 10, max: 10, default: 10 },
    daysPerWeek: { min: 3, max: 5, default: 3 },
    taperWeeks: 1,
    before: 'For runners who can already run 30 minutes without stopping.',
  },
  {
    id: '10k-intermediate',
    goal: '10k',
    level: 'intermediate',
    name: '10K: Intermediate',
    weeks: { min: 8, max: 8, default: 8 },
    daysPerWeek: { min: 3, max: 5, default: 4 },
    taperWeeks: 1,
    before: 'For runners who already run 45 minutes comfortably and have done a 5K or 10K before.',
  },
  {
    id: 'half-beginner',
    goal: 'half',
    level: 'beginner',
    name: 'Half Marathon: Beginner',
    weeks: { min: 14, max: 14, default: 14 },
    daysPerWeek: { min: 3, max: 5, default: 4 },
    taperWeeks: 2,
    before: 'For runners who can already run 45 minutes without stopping.',
  },
  {
    id: 'half-intermediate',
    goal: 'half',
    level: 'intermediate',
    name: 'Half Marathon: Intermediate',
    weeks: { min: 12, max: 12, default: 12 },
    daysPerWeek: { min: 3, max: 5, default: 4 },
    taperWeeks: 2,
    before: 'For runners who already run an hour comfortably and have done a 10K before.',
  },
];

/** The four cards on the picker's first page. */
export const PLAN_GOALS: readonly { goal: PlanGoal; title: string; blurb: string; hasLevels: boolean }[] = [
  { goal: 'cadence', title: 'Cadence Builder', blurb: 'Raise your step rate a little at a time over 4 to 6 weeks.', hasLevels: false },
  { goal: '5k', title: '5K', blurb: 'Run/walk for new runners, or a 6-week plan if you already run.', hasLevels: true },
  { goal: '10k', title: '10K', blurb: 'Easy runs, one quicker session and a long run each week.', hasLevels: true },
  { goal: 'half', title: 'Half marathon', blurb: 'A steady 12 to 14 week build with a two-week taper.', hasLevels: true },
];

export function templateFor(goal: PlanGoal, level: PlanLevel = 'beginner'): PlanTemplate {
  if (goal === 'cadence') return PLAN_TEMPLATES[0];
  return PLAN_TEMPLATES.find((t) => t.goal === goal && t.level === level) ?? PLAN_TEMPLATES[0];
}

// ---- Options and result ----

export type PlanOptions = {
  goal: PlanGoal;
  /** Ignored for Cadence Builder. Default beginner. */
  level?: PlanLevel;
  /** First day of week 1, "YYYY-MM-DD". */
  startDate: Ymd;
  /** The runner's usual cadence, steps per minute. */
  baseCadence: number;
  /** Clamped to what the template allows. */
  daysPerWeek?: number;
  /** Cadence Builder only: 4, 5 or 6. */
  weeks?: number;
  /** Unix ms used for createdAt and the plan id. Pass Date.now() in the app; tests pass a fixed number. */
  now?: number;
};

export type GeneratePlanResult =
  | { ok: true; plan: TrainingPlan }
  | {
      ok: false;
      /** 'already-there': the runner's cadence is already high; a friendly message, not an error. */
      reason: 'already-there' | 'invalid';
      message: string;
    };

// ---- Small builders ----

function step(id: string, kind: StepKind, seconds: number, cadenceTarget: number | null, label?: string): WorkoutStep {
  const s: WorkoutStep = { id, kind, duration: { type: 'time', seconds }, cadenceTarget };
  if (label) s.label = label;
  return s;
}

function repeat(id: string, times: number, steps: WorkoutStep[]): WorkoutItem[] {
  // The workout model needs at least 2 rounds in a repeat; a single round is just the steps.
  if (times < 2) return steps;
  const block: RepeatBlock = { type: 'repeat', id, times, steps };
  return [block];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** A whole number inside the range; anything odd (missing, NaN) becomes the default. */
function pick(value: number | undefined, range: { min: number; max: number; default: number }): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return range.default;
  return clamp(Math.round(value), range.min, range.max);
}

/**
 * A quicker-than-usual cadence: base plus a percentage, as a whole number,
 * never above 190. A runner who is already above 190 just keeps their own cadence.
 */
export function quickCadence(baseCadence: number, percent: number): number {
  if (baseCadence >= CADENCE_LIMITS.maxTarget) return Math.round(baseCadence);
  return Math.min(CADENCE_LIMITS.maxTarget, Math.round(baseCadence * (1 + percent / 100)));
}

type SessionDraft = { dayOffset: number; kind: SessionKind; name?: string; description?: string; steps?: WorkoutItem[]; note?: string };

/** Turns a week's training sessions into seven PlanSessions (rest days fill the gaps). */
function buildWeek(planId: string, index: number, focus: string, drafts: SessionDraft[], now: number, restNotes: Record<number, string> = {}): PlanWeek {
  const sessions: PlanSession[] = [];
  for (let day = 0; day < 7; day++) {
    const id = `w${index + 1}-d${day}`;
    const draft = drafts.find((d) => d.dayOffset === day);
    if (!draft) {
      const rest: PlanSession = { id, dayOffset: day, kind: 'rest', workout: null, status: 'planned' };
      if (restNotes[day]) rest.note = restNotes[day];
      sessions.push(rest);
      continue;
    }
    const workout: StructuredWorkout | null = draft.steps
      ? {
          id: `${planId}-${id}`,
          name: draft.name ?? 'Run',
          description: draft.description ?? '',
          sport: 'run',
          steps: draft.steps,
          createdAt: now,
          updatedAt: now,
        }
      : null;
    const session: PlanSession = { id, dayOffset: day, kind: draft.kind, workout, status: 'planned' };
    if (draft.note) session.note = draft.note;
    sessions.push(session);
  }
  return { index, focus, sessions };
}

function easyRun(dayOffset: number, minutes: number, name = 'Easy run'): SessionDraft {
  return {
    dayOffset,
    kind: 'easy',
    name,
    description: `${minutes} minutes at a relaxed effort and your natural cadence. You should be able to chat.`,
    steps: [step('easy', 'work', minutes * MIN, null, name)],
  };
}

function longRun(dayOffset: number, minutes: number): SessionDraft {
  return {
    dayOffset,
    kind: 'long',
    description: `${minutes} minutes, slow and relaxed all the way. Walk breaks are fine.`,
    name: 'Long run',
    steps: [step('long', 'work', minutes * MIN, null, 'Long run')],
  };
}

// ---- Cadence Builder ----

/** Total rise by plan length: 4 weeks about +3%, 5 weeks +4%, 6 weeks +5%. */
const CADENCE_RISE: Record<number, number[]> = {
  4: [0.75, 1.5, 2.25, 3],
  5: [0.8, 1.6, 2.4, 3.2, 4],
  // Week 4 repeats week 3's target: a week to let the new rhythm settle.
  6: [1, 2, 3, 3, 4, 5],
};

/** How the cadence blocks grow week by week: more blocks first, then longer ones. */
const CADENCE_BLOCKS = [
  { reps: 5, workSec: 1 * MIN },
  { reps: 6, workSec: 1 * MIN },
  { reps: 5, workSec: 2 * MIN },
  { reps: 4, workSec: 3 * MIN },
  { reps: 4, workSec: 4 * MIN },
  { reps: 3, workSec: 6 * MIN },
];
const CADENCE_RECOVERY_SEC = 2 * MIN;
const CADENCE_EASY_RUN_MIN = 25;

const CADENCE_LAYOUT: Record<number, { day: number; kind: 'cadence' | 'easy' }[]> = {
  2: [{ day: 0, kind: 'cadence' }, { day: 3, kind: 'easy' }],
  3: [{ day: 0, kind: 'cadence' }, { day: 2, kind: 'easy' }, { day: 4, kind: 'cadence' }],
  4: [{ day: 0, kind: 'cadence' }, { day: 2, kind: 'easy' }, { day: 4, kind: 'cadence' }, { day: 5, kind: 'easy' }],
};

/**
 * The cadence to aim for in each week. Rises from the base towards about
 * +3-5%, in steps of at most 1.5% of the week before, never above 190 and
 * never going down.
 */
export function cadenceTargets(baseCadence: number, weeks: number): number[] {
  const base = Math.round(baseCadence);
  const rises = CADENCE_RISE[pick(weeks, { min: 4, max: 6, default: 6 })];
  const targets: number[] = [];
  let previous = base;
  rises.forEach((percent, i) => {
    // A "settle" week (same rise as the week before) always repeats last week's target.
    if (i > 0 && percent === rises[i - 1]) {
      targets.push(previous);
      return;
    }
    const wanted = Math.min(CADENCE_LIMITS.maxTarget, Math.round(base * (1 + percent / 100)));
    const biggestStep = Math.max(1, Math.floor(previous * CADENCE_LIMITS.maxWeeklyStep));
    const target = clamp(wanted, previous, previous + biggestStep);
    targets.push(target);
    previous = target;
  });
  return targets;
}

function cadenceSession(dayOffset: number, target: number, stage: number): SessionDraft {
  const { reps, workSec } = CADENCE_BLOCKS[clamp(stage, 0, CADENCE_BLOCKS.length - 1)];
  const blockMinutes = workSec / MIN;
  return {
    dayOffset,
    kind: 'cadence',
    name: 'Cadence blocks',
    description: `${reps} blocks of ${blockMinutes} ${blockMinutes === 1 ? 'minute' : 'minutes'} at ${target} steps per minute, with easy running between. Quicker, lighter steps: not a faster pace.`,
    steps: [
      step('warm', 'warmup', 5 * MIN, null),
      ...repeat('blocks', reps, [step('block', 'work', workSec, target, 'Cadence block'), step('easy', 'recovery', CADENCE_RECOVERY_SEC, null)]),
      step('cool', 'cooldown', 5 * MIN, null),
    ],
  };
}

function generateCadenceBuilder(options: PlanOptions, template: PlanTemplate, now: number): GeneratePlanResult {
  const base = Math.round(options.baseCadence);
  if (base >= CADENCE_LIMITS.alreadyThere) {
    return {
      ok: false,
      reason: 'already-there',
      message:
        `Your cadence is already around ${base} steps per minute, which is plenty quick. ` +
        "There's nothing for Cadence Builder to add, so we haven't made a plan. A 5K, 10K or half marathon plan may suit you better.",
    };
  }
  const weeksCount = pick(options.weeks, template.weeks);
  const days = pick(options.daysPerWeek, template.daysPerWeek);
  const targets = cadenceTargets(base, weeksCount);
  const planId = `plan-${template.id}-${options.startDate}-${now}`;

  const weeks = targets.map((target, index) => {
    const settling = index > 0 && target === targets[index - 1];
    const focus = settling
      ? `Hold ${target} spm: a week to let the new rhythm settle.`
      : index === targets.length - 1
        ? `Reach ${target} spm in longer blocks.`
        : `Blocks at ${target} spm (your usual is ${base}).`;
    const drafts = CADENCE_LAYOUT[days].map((slot) =>
      slot.kind === 'cadence' ? cadenceSession(slot.day, target, index) : easyRun(slot.day, CADENCE_EASY_RUN_MIN),
    );
    return buildWeek(planId, index, focus, drafts, now);
  });

  return {
    ok: true,
    plan: {
      id: planId,
      templateId: template.id,
      name: template.name,
      goal: 'cadence',
      level: 'beginner',
      startDate: options.startDate,
      weeks,
      baseCadence: base,
      targetCadence: targets[targets.length - 1],
      daysPerWeek: days,
      createdAt: now,
      updatedAt: now,
    },
  };
}

// ---- Weekly load shape shared by the race plans ----

/**
 * How big each week is compared with week 1 (1 = the same). Build weeks
 * grow by `growth` over the biggest week so far; every fourth week is a
 * cut-back (80% of the biggest so far); the last `taperWeeks` step down.
 * A cut-back is skipped right before the taper, which is a rest already.
 */
export function loadFactors(weeks: number, taperWeeks: number, growth: number): number[] {
  const buildWeeks = weeks - taperWeeks;
  const factors: number[] = [];
  let peak = 1;
  for (let w = 0; w < buildWeeks; w++) {
    if (w === 0) factors.push(1);
    else if (w % 4 === 3 && w < buildWeeks - 1) factors.push(peak * CUTBACK);
    else {
      peak *= growth;
      factors.push(peak);
    }
  }
  const taper = taperWeeks >= 2 ? [0.65, 0.5] : taperWeeks === 1 ? [0.7] : [];
  for (const share of taper) factors.push(peak * share);
  return factors;
}

type WeekType = 'build' | 'cutback' | 'taper';
function weekType(index: number, weeks: number, taperWeeks: number): WeekType {
  const buildWeeks = weeks - taperWeeks;
  if (index >= buildWeeks) return 'taper';
  return index > 0 && index % 4 === 3 && index < buildWeeks - 1 ? 'cutback' : 'build';
}

// ---- 5K beginner: run/walk ----

/** Week by week: `reps` x (run, walk), between a 5-minute warm-up walk and a cool-down walk. */
const RUN_WALK_WEEKS = [
  { reps: 8, runSec: 60, walkSec: 90, coolMin: 5 }, // 30 min
  { reps: 7, runSec: 90, walkSec: 90, coolMin: 6 }, // 32
  { reps: 6, runSec: 120, walkSec: 120, coolMin: 5 }, // 34
  { reps: 5, runSec: 120, walkSec: 120, coolMin: 5 }, // 30 (cut-back)
  { reps: 5, runSec: 180, walkSec: 120, coolMin: 6 }, // 36
  { reps: 4, runSec: 300, walkSec: 120, coolMin: 5 }, // 38
  { reps: 3, runSec: 480, walkSec: 120, coolMin: 5 }, // 40
  { reps: 2, runSec: 480, walkSec: 120, coolMin: 5 }, // 30 (taper)
];

/** Run/walk on days 0, 2 and 4; optional cross-training on day 5, then day 1. */
const RUN_WALK_DAYS = [0, 2, 4];
const RUN_WALK_CROSS_DAYS = [5, 1];
const CROSS_NOTE = 'About 30 minutes of something gentle that is not running: a brisk walk, a bike ride or a swim.';

function spokenRunLength(seconds: number): string {
  return seconds % MIN === 0 ? `${seconds / MIN} min` : `${Math.floor(seconds / MIN)} min ${seconds % MIN} s`;
}

function generate5kBeginner(options: PlanOptions, template: PlanTemplate, base: number, days: number, now: number): TrainingPlan {
  const planId = `plan-${template.id}-${options.startDate}-${now}`;
  const lastIndex = RUN_WALK_WEEKS.length - 1;
  const weeks = RUN_WALK_WEEKS.map((w, index) => {
    const runText = spokenRunLength(w.runSec);
    const walkText = spokenRunLength(w.walkSec);
    const drafts: SessionDraft[] = RUN_WALK_DAYS.map((day) => ({
      dayOffset: day,
      kind: 'easy' as const,
      name: 'Run/walk',
      description: `${w.reps} rounds of ${runText} easy running and ${walkText} walking. Run slowly enough that you could talk.`,
      steps: [
        step('warm', 'warmup', 5 * MIN, null, 'Warm-up walk'),
        ...repeat('rounds', w.reps, [step('run', 'work', w.runSec, base, 'Run'), step('walk', 'recovery', w.walkSec, null, 'Walk')]),
        step('cool', 'cooldown', w.coolMin * MIN, null, 'Cool-down walk'),
      ],
    }));
    RUN_WALK_CROSS_DAYS.slice(0, days - 3).forEach((day) => drafts.push({ dayOffset: day, kind: 'cross', note: CROSS_NOTE }));
    const type = weekType(index, RUN_WALK_WEEKS.length, 1);
    const focus =
      type === 'taper'
        ? 'An easier week. Your 5K is at the end of it: use walk breaks whenever you like.'
        : type === 'cutback'
          ? `An easier week: ${w.reps} rounds of ${runText} running.`
          : `Run ${runText}, walk ${walkText}, ${w.reps} times.`;
    const restNotes: Record<number, string> = index === lastIndex ? { 6: 'Goal day: your 5K. Start slowly and take walk breaks whenever you like.' } : {};
    return buildWeek(planId, index, focus, drafts, now, restNotes);
  });
  return {
    id: planId,
    templateId: template.id,
    name: template.name,
    goal: '5k',
    level: 'beginner',
    startDate: options.startDate,
    weeks,
    baseCadence: base,
    daysPerWeek: days,
    createdAt: now,
    updatedAt: now,
  };
}

// ---- 5K intermediate, 10K, half marathon ----

type RaceSpec = {
  /** Weekly growth over the biggest week so far (1.08 = 8%). */
  growth: number;
  /** Week-1 minutes. */
  long0: number;
  easy0: number;
  /** 'pickups': gentle cadence pickups every week. 'mixed': intervals one week, tempo the next. */
  quality: 'pickups' | 'mixed';
  goalName: string;
};

const RACE_SPECS: Record<Exclude<PlanTemplateId, 'cadence-builder' | '5k-beginner'>, RaceSpec> = {
  '5k-intermediate': { growth: 1.08, long0: 35, easy0: 25, quality: 'mixed', goalName: '5K' },
  '10k-beginner': { growth: 1.09, long0: 40, easy0: 22, quality: 'pickups', goalName: '10K' },
  '10k-intermediate': { growth: 1.08, long0: 50, easy0: 30, quality: 'mixed', goalName: '10K' },
  'half-beginner': { growth: 1.09, long0: 55, easy0: 25, quality: 'pickups', goalName: 'half marathon' },
  'half-intermediate': { growth: 1.08, long0: 70, easy0: 35, quality: 'mixed', goalName: 'half marathon' },
};

/**
 * Which day each session sits on. E = easy, Q = the quality session,
 * L = the long run. Q and L always have a rest day between them, and day 6
 * is always a rest day (so there is one between the long run and next week).
 */
const RACE_LAYOUT: Record<number, { day: number; slot: 'E' | 'Q' | 'L' }[]> = {
  3: [{ day: 0, slot: 'E' }, { day: 2, slot: 'Q' }, { day: 5, slot: 'L' }],
  4: [{ day: 0, slot: 'E' }, { day: 2, slot: 'Q' }, { day: 3, slot: 'E' }, { day: 5, slot: 'L' }],
  5: [{ day: 0, slot: 'E' }, { day: 1, slot: 'Q' }, { day: 3, slot: 'E' }, { day: 4, slot: 'E' }, { day: 5, slot: 'L' }],
};

/** Easy runs grow more slowly than the long run (60% as fast), to keep the week gentle. */
function easyMinutes(easy0: number, factor: number): number {
  return Math.round(easy0 * (1 + (factor - 1) * 0.6));
}

function pickupsSession(dayOffset: number, base: number, factor: number): SessionDraft {
  const reps = clamp(Math.round(4 * factor), 3, 8);
  const target = quickCadence(base, 3);
  return {
    dayOffset,
    kind: 'cadence',
    name: 'Cadence pickups',
    description: `${reps} one-minute pickups at ${target} steps per minute with two easy minutes after each. Quick, light steps: not a sprint.`,
    steps: [
      step('warm', 'warmup', 10 * MIN, null),
      ...repeat('pickups', reps, [step('pickup', 'work', 1 * MIN, target, 'Pickup'), step('easy', 'recovery', 2 * MIN, null)]),
      step('cool', 'cooldown', 5 * MIN, null),
    ],
  };
}

function intervalsSession(dayOffset: number, base: number, factor: number): SessionDraft {
  const reps = clamp(Math.round(4 * factor), 3, 8);
  const target = quickCadence(base, 5);
  return {
    dayOffset,
    kind: 'intervals',
    name: 'Intervals',
    description: `${reps} two-minute efforts at ${target} steps per minute, comfortably hard, with two easy minutes after each.`,
    steps: [
      step('warm', 'warmup', 10 * MIN, null),
      ...repeat('efforts', reps, [step('effort', 'work', 2 * MIN, target), step('easy', 'recovery', 2 * MIN, null)]),
      step('cool', 'cooldown', 8 * MIN, null),
    ],
  };
}

function tempoSession(dayOffset: number, base: number, factor: number): SessionDraft {
  const minutes = clamp(Math.round(16 * factor), 10, 30);
  const target = quickCadence(base, 2);
  return {
    dayOffset,
    kind: 'tempo',
    name: 'Tempo run',
    description: `${minutes} steady minutes at ${target} steps per minute: an effort you could hold while saying a short sentence.`,
    steps: [step('warm', 'warmup', 10 * MIN, null), step('tempo', 'work', minutes * MIN, target, 'Steady'), step('cool', 'cooldown', 8 * MIN, null)],
  };
}

const SHAKEOUT_MIN = 15;

function generateRacePlan(options: PlanOptions, template: PlanTemplate, base: number, days: number, now: number): TrainingPlan {
  const spec = RACE_SPECS[template.id as keyof typeof RACE_SPECS];
  const weeksCount = template.weeks.default;
  const factors = loadFactors(weeksCount, template.taperWeeks, spec.growth);
  const planId = `plan-${template.id}-${options.startDate}-${now}`;
  const lastIndex = weeksCount - 1;

  const weeks = factors.map((factor, index) => {
    const type = weekType(index, weeksCount, template.taperWeeks);
    const isLast = index === lastIndex;
    const longMin = Math.round(spec.long0 * factor);
    const easyMin = easyMinutes(spec.easy0, factor);
    let qualityName = '';
    const drafts = RACE_LAYOUT[days].map((slot): SessionDraft => {
      if (slot.slot === 'E') return easyRun(slot.day, easyMin);
      if (slot.slot === 'L') {
        // Goal week: no long run. A short loosener instead, then the goal run on day 6.
        return isLast ? easyRun(slot.day, SHAKEOUT_MIN, 'Shakeout run') : longRun(slot.day, longMin);
      }
      const quality =
        spec.quality === 'pickups'
          ? pickupsSession(slot.day, base, factor)
          : index % 2 === 0
            ? intervalsSession(slot.day, base, factor)
            : tempoSession(slot.day, base, factor);
      qualityName = quality.name ?? '';
      return quality;
    });
    const focus = isLast
      ? `Goal week: short and easy. Your ${spec.goalName} is at the end of it.`
      : type === 'taper'
        ? 'Taper: less running so you arrive fresh.'
        : type === 'cutback'
          ? `An easier week to soak up the work. Long run ${longMin} min.`
          : `${qualityName}, plus a long run of ${longMin} minutes.`;
    const restNotes: Record<number, string> = isLast ? { 6: `Goal day: your ${spec.goalName}. Start gently and enjoy it.` } : {};
    return buildWeek(planId, index, focus, drafts, now, restNotes);
  });

  return {
    id: planId,
    templateId: template.id,
    name: template.name,
    goal: template.goal,
    level: template.level ?? 'beginner',
    startDate: options.startDate,
    weeks,
    baseCadence: base,
    daysPerWeek: days,
    createdAt: now,
    updatedAt: now,
  };
}

// ---- The one entry point ----

/**
 * Makes a plan from the picker's choices. Never throws: bad input gives
 * `{ ok: false }` with a message that can be shown as it is.
 */
export function generatePlan(options: PlanOptions): GeneratePlanResult {
  if (!isValidYmd(options.startDate)) {
    return { ok: false, reason: 'invalid', message: 'Pick a start date for the plan.' };
  }
  const { minBase, maxBase } = CADENCE_LIMITS;
  if (!Number.isFinite(options.baseCadence) || options.baseCadence < minBase || options.baseCadence > maxBase) {
    return { ok: false, reason: 'invalid', message: `Enter your usual cadence: a number between ${minBase} and ${maxBase} steps per minute.` };
  }
  const now = Number.isFinite(options.now) ? (options.now as number) : 0;
  const template = templateFor(options.goal, options.level);
  if (template.id === 'cadence-builder') return generateCadenceBuilder(options, template, now);

  const base = Math.round(options.baseCadence);
  const days = pick(options.daysPerWeek, template.daysPerWeek);
  const plan = template.id === '5k-beginner' ? generate5kBeginner(options, template, base, days, now) : generateRacePlan(options, template, base, days, now);
  return { ok: true, plan };
}
