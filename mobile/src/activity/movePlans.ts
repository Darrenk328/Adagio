// Gentle plans for walking, cycling and recovery, and "Mix it up".
//
// These are deliberately not calendars. A plan says "about 3 walks this
// week, 8 minutes each" and the person does them on whichever days suit
// them. There is nothing to miss and nothing to catch up on: a quiet week
// simply leaves the plan where it was.
//
// A plan grows slowly, and only when the person says yes (direction
// section 3). After a full week Adagio may offer a small step up; saying no
// keeps the plan as it is, and "make it easier" is always there.
//
// Progress is counted from the saved sessions themselves, so there is no
// second list to keep in step with History.
//
// Pure: no React, no phone, no clock (the caller passes "now").

import { PROGRESSION } from '../safety/gentleDefaults';
import { activityOf, type ActivityId } from './activity';

export type MovePlanFamily = 'walk' | 'cycle' | 'recovery' | 'mix';

export type MovePlanTemplate = {
  id: string;
  family: MovePlanFamily;
  name: string;
  /** One line for the list. */
  blurb: string;
  sessionsPerWeek: number;
  /** Minutes per session at each level. Level 0 is where everyone starts. */
  levels: readonly number[];
  /** Which activity each session of the week is, in order. One entry = every session is that activity. */
  rotation: readonly ActivityId[];
  /** Cycling plans: gentle coaching. */
  gentle?: boolean;
  /** Recovery programmes are examples, to be reviewed by a physical therapist before release. */
  sample?: boolean;
};

/** Minutes from `start` to `goal`, adding `step` each level. */
function ramp(start: number, goal: number, step: number): number[] {
  const out: number[] = [];
  for (let m = start; m < goal; m += step) out.push(m);
  out.push(goal);
  return out;
}

export const MOVE_PLAN_TEMPLATES: readonly MovePlanTemplate[] = [
  // ---- Walking ----
  {
    id: 'walk-gentle-start',
    family: 'walk',
    name: 'Gentle start',
    blurb: 'Three short walks a week, starting at 5 minutes.',
    sessionsPerWeek: 3,
    levels: ramp(5, 11, 2),
    rotation: ['walk'],
  },
  {
    id: 'walk-build-20',
    family: 'walk',
    name: 'Build to a 20 minute walk',
    blurb: 'From 5 minutes to 20, a little at a time. Five walks a week, two rest days.',
    sessionsPerWeek: 5,
    levels: ramp(PROGRESSION.walkStartMinutes, PROGRESSION.walkGoalMinutes, PROGRESSION.walkAddMinutesPerWeek),
    rotation: ['walk'],
  },
  {
    id: 'walk-steady',
    family: 'walk',
    name: 'Steady walking',
    blurb: 'Keep a comfortable rhythm for 15 minutes, four times a week.',
    sessionsPerWeek: 4,
    levels: [15, 17, 19, 20],
    rotation: ['walk'],
  },
  // ---- Cycling ----
  {
    id: 'cycle-easy-spin',
    family: 'cycle',
    name: 'Easy spin',
    blurb: 'Gentle pedalling, three times a week, starting at 10 minutes.',
    sessionsPerWeek: 3,
    levels: ramp(10, 19, 3),
    rotation: ['cycle'],
    gentle: true,
  },
  {
    id: 'cycle-build-endurance',
    family: 'cycle',
    name: 'Build endurance',
    blurb: 'Longer steady rides, from 15 minutes to 30.',
    sessionsPerWeek: 3,
    levels: ramp(15, 30, 3),
    rotation: ['cycle'],
    gentle: true,
  },
  {
    id: 'cycle-recovery-ride',
    family: 'cycle',
    name: 'Recovery ride',
    blurb: 'A short, very easy ride twice a week. It stays the same every week.',
    sessionsPerWeek: 2,
    levels: [10],
    rotation: ['cycle'],
    gentle: true,
  },
  // ---- Recovery (sample content) ----
  {
    id: 'recovery-first-steps',
    family: 'recovery',
    name: 'First steps',
    blurb: 'Three very short walks a week, starting at 3 minutes.',
    sessionsPerWeek: 3,
    levels: ramp(3, 8, 1),
    rotation: ['recovery'],
    sample: true,
  },
  {
    id: 'recovery-steps-and-chair',
    family: 'recovery',
    name: 'Steps and chair strength',
    blurb: 'Two short walks and one seated strength session a week.',
    sessionsPerWeek: 3,
    levels: ramp(3, 6, 1),
    rotation: ['recovery', 'strength', 'recovery'],
    sample: true,
  },
  // ---- Mix it up ----
  {
    id: 'mix-it-up',
    family: 'mix',
    name: 'Mix it up',
    blurb: 'A walk, a ride and a strength session each week, plus one more walk.',
    sessionsPerWeek: 4,
    levels: ramp(10, 20, 2),
    rotation: ['walk', 'cycle', 'strength', 'walk'],
    gentle: true,
  },
  {
    id: 'mix-walk-and-strength',
    family: 'mix',
    name: 'Walk and strength',
    blurb: 'Two walks and two strength sessions a week.',
    sessionsPerWeek: 4,
    levels: ramp(10, 20, 2),
    rotation: ['walk', 'strength', 'walk', 'strength'],
  },
];

export function movePlanTemplate(id: string | null | undefined): MovePlanTemplate | null {
  return MOVE_PLAN_TEMPLATES.find((t) => t.id === id) ?? null;
}

export const FAMILY_TITLE: Record<MovePlanFamily, string> = {
  walk: 'Walking',
  cycle: 'Cycling',
  recovery: 'Recovery',
  mix: 'Mix it up',
};

// ---- State ----

export type MovePlanState = {
  templateId: string;
  /** Index into the template's levels. */
  level: number;
  /** Unix ms: the start of the plan's current week (midnight, local time). */
  weekStart: number;
  /** Unix ms when the plan was started. */
  startedAt: number;
  /** The weekStart for which the "step up?" question has been answered, so it is asked once. */
  answeredFor?: number;
  /** A step up (or down) the person agreed to, applied when the next week begins. */
  nextLevel?: number;
};

export const MOVE_PLAN_KEY = 'adagio_move_plan';

const DAY_MS = 86_400_000;

/** Midnight at the start of `now`'s day, local time. */
export function startOfDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** Adds whole days in local time (so a clock change does not shift the hour). */
function addDays(ms: number, days: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

export function startMovePlan(templateId: string, now: Date): MovePlanState | null {
  if (!movePlanTemplate(templateId)) return null;
  return { templateId, level: 0, weekStart: startOfDay(now), startedAt: now.getTime() };
}

export function parseMovePlan(raw: string | null | undefined): MovePlanState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<MovePlanState> | null;
    if (!v || typeof v !== 'object') return null;
    const template = movePlanTemplate(v.templateId);
    if (!template) return null;
    if (typeof v.weekStart !== 'number' || !Number.isFinite(v.weekStart)) return null;
    const clampLevel = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(template.levels.length - 1, Math.round(n))) : null);
    const state: MovePlanState = {
      templateId: template.id,
      level: clampLevel(v.level) ?? 0,
      weekStart: v.weekStart,
      startedAt: typeof v.startedAt === 'number' && Number.isFinite(v.startedAt) ? v.startedAt : v.weekStart,
    };
    if (typeof v.answeredFor === 'number') state.answeredFor = v.answeredFor;
    const next = clampLevel(v.nextLevel);
    // A saved step can never be more than one level up.
    if (next != null && next <= state.level + 1) state.nextLevel = next;
    return state;
  } catch {
    return null;
  }
}

type Rec = { id?: string; endedAt: number; durationSec: number; activity?: ActivityId; unit?: string };

/** Which activities count towards a plan. */
function counts(template: MovePlanTemplate, record: Rec): boolean {
  if (record.durationSec < PROGRESSION.minCountedSessionSec) return false;
  return template.rotation.includes(activityOf(record));
}

/** The sessions saved in the week starting at `weekStart`, oldest first. */
export function sessionsInWeek(template: MovePlanTemplate, records: Rec[], weekStart: number): Rec[] {
  const end = addDays(weekStart, 7);
  return records.filter((r) => r.endedAt >= weekStart && r.endedAt < end && counts(template, r)).sort((a, b) => a.endedAt - b.endedAt);
}

/**
 * Moves the plan on to the week `now` is in. A week that has ended is
 * simply over, however much of it was done: the plan stays at its level
 * unless the person had agreed to a step. Returns the same object when
 * nothing changes.
 */
export function rollForward(state: MovePlanState, now: Date): MovePlanState {
  const today = startOfDay(now);
  if (today < addDays(state.weekStart, 7)) return state;
  let weekStart = state.weekStart;
  while (today >= addDays(weekStart, 7)) weekStart = addDays(weekStart, 7);
  const template = movePlanTemplate(state.templateId);
  const top = template ? template.levels.length - 1 : 0;
  // Only ever one level at a time, however many weeks went by.
  const level = state.nextLevel != null ? Math.max(0, Math.min(top, Math.min(state.nextLevel, state.level + 1))) : state.level;
  return { templateId: state.templateId, level, weekStart, startedAt: state.startedAt };
}

export type MovePlanView = {
  template: MovePlanTemplate;
  /** Minutes for each session this week. */
  minutes: number;
  done: number;
  planned: number;
  /** What to do next, or null when this week's sessions are all done. */
  next: { activity: ActivityId; minutes: number; gentle: boolean; title: string } | null;
  /** A kind line: "2 of 3 done this week." */
  line: string;
  /** Ask "add N minutes next week?": the week is complete, there is a next level, and it has not been asked. */
  offerStepUp: { addMinutes: number; toMinutes: number } | null;
  /** They said yes: what next week will be. */
  agreedNext: number | null;
  canMakeEasier: boolean;
};

const ACTIVITY_SESSION_NAME: Record<ActivityId, string> = {
  walk: 'walk',
  run: 'run',
  cycle: 'ride',
  swim: 'swim',
  strength: 'strength session',
  recovery: 'gentle walk',
};

/** Everything a card needs to show the plan. Call rollForward first. */
export function viewMovePlan(state: MovePlanState, records: Rec[]): MovePlanView | null {
  const template = movePlanTemplate(state.templateId);
  if (!template) return null;
  const minutes = template.levels[Math.min(state.level, template.levels.length - 1)];
  const doneList = sessionsInWeek(template, records, state.weekStart);
  const done = Math.min(doneList.length, template.sessionsPerWeek);
  const planned = template.sessionsPerWeek;
  const complete = doneList.length >= planned;

  let next: MovePlanView['next'] = null;
  if (!complete) {
    // The next activity in the rotation that has not been done yet this week.
    const remaining = [...template.rotation.length === 1 ? Array.from({ length: planned }, () => template.rotation[0]) : template.rotation];
    for (const r of doneList) {
      const i = remaining.indexOf(activityOf(r));
      if (i >= 0) remaining.splice(i, 1);
    }
    const activity = remaining[0] ?? template.rotation[0];
    next = {
      activity,
      minutes,
      gentle: !!template.gentle,
      title: `${template.name}: ${minutes} minute ${ACTIVITY_SESSION_NAME[activity]}`,
    };
  }

  const hasNext = state.level < template.levels.length - 1;
  const asked = state.answeredFor === state.weekStart;
  const toMinutes = hasNext ? template.levels[state.level + 1] : minutes;
  const line = complete
    ? `All ${planned} done this week. Lovely.`
    : done === 0
      ? `${planned} sessions this week, whenever suits you.`
      : `${done} of ${planned} done this week.`;

  return {
    template,
    minutes,
    done,
    planned,
    next,
    line,
    offerStepUp: complete && hasNext && !asked ? { addMinutes: toMinutes - minutes, toMinutes } : null,
    agreedNext: state.nextLevel != null && state.nextLevel !== state.level ? template.levels[state.nextLevel] : null,
    canMakeEasier: state.level > 0,
  };
}

/** The person's answer to "add a little next week?". Yes takes effect when the next week starts. */
export function answerStepUp(state: MovePlanState, yes: boolean): MovePlanState {
  const template = movePlanTemplate(state.templateId);
  if (!template) return state;
  const next: MovePlanState = { ...state, answeredFor: state.weekStart };
  if (yes && state.level < template.levels.length - 1) next.nextLevel = state.level + 1;
  else delete next.nextLevel;
  return next;
}

/** "Make it easier": one level down, straight away. Always allowed. */
export function makeEasier(state: MovePlanState): MovePlanState {
  if (state.level <= 0) return state;
  const next: MovePlanState = { ...state, level: state.level - 1 };
  delete next.nextLevel;
  return next;
}
