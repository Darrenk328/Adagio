/**
 * Saving and loading training plans: pure helpers (no file access here, so
 * Jest can test them). PlansContext does the actual reading and writing.
 *
 * The file looks like:
 *   { "version": 1, "active": <plan or null>, "history": [ <summary>, ... ] }
 *
 * There is one active plan at a time. Finished and abandoned plans are
 * kept only as a small summary (name, dates, how much was done), so the
 * file stays small.
 *
 * Loading never throws. A plan that can't be read safely is dropped rather
 * than half-loaded.
 */
import { parseLibrary } from '../workouts/serialisation';
import {
  isValidYmd,
  planProgress,
  planReducer,
  type PlanAction,
  type PlanGoal,
  type PlanLevel,
  type PlanSession,
  type PlanWeek,
  type SessionKind,
  type SessionStatus,
  type TrainingPlan,
  type Ymd,
} from './model';

export const PLANS_VERSION = 1;
export const MAX_PLAN_HISTORY = 20;

export type PlanOutcome = 'finished' | 'abandoned';

/** What we remember about a plan after it ends. */
export type PlanHistoryEntry = {
  id: string;
  templateId: string;
  name: string;
  goal: PlanGoal;
  level: PlanLevel;
  startDate: Ymd;
  weeks: number;
  outcome: PlanOutcome;
  /** Unix ms when it was finished or abandoned. */
  endedAt: number;
  sessionsDone: number;
  sessionsTotal: number;
};

export type PlansState = { active: TrainingPlan | null; /** Newest first. */ history: PlanHistoryEntry[] };

export const EMPTY_PLANS: PlansState = { active: null, history: [] };

const GOALS: PlanGoal[] = ['cadence', '5k', '10k', 'half'];
const LEVELS: PlanLevel[] = ['beginner', 'intermediate'];
const KINDS: SessionKind[] = ['easy', 'cadence', 'intervals', 'long', 'tempo', 'rest', 'cross'];
const STATUSES: SessionStatus[] = ['planned', 'done', 'skipped'];
const OUTCOMES: PlanOutcome[] = ['finished', 'abandoned'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parseSession(raw: unknown): PlanSession | null {
  if (!isObject(raw) || !text(raw.id)) return null;
  if (!Number.isInteger(raw.dayOffset) || (raw.dayOffset as number) < 0 || (raw.dayOffset as number) > 6) return null;
  if (!KINDS.includes(raw.kind as SessionKind)) return null;
  const kind = raw.kind as SessionKind;
  // The workout library's own reader repairs or rejects a workout for us.
  const workout = raw.workout == null ? null : (parseLibrary(JSON.stringify([raw.workout])).workouts[0] ?? null);
  // A running session whose workout can't be read is no use: drop the plan rather than show a broken day.
  if (raw.workout != null && !workout) return null;
  if (!workout && kind !== 'rest' && kind !== 'cross') return null;
  const session: PlanSession = {
    id: raw.id,
    dayOffset: raw.dayOffset as number,
    kind,
    workout: kind === 'rest' ? null : workout,
    status: kind !== 'rest' && STATUSES.includes(raw.status as SessionStatus) ? (raw.status as SessionStatus) : 'planned',
  };
  if (session.status === 'done') {
    if (text(raw.completedRunId)) session.completedRunId = raw.completedRunId;
    if (finite(raw.completedAt)) session.completedAt = raw.completedAt;
  }
  if (text(raw.note)) session.note = raw.note;
  return session;
}

function parseWeek(raw: unknown, index: number): PlanWeek | null {
  if (!isObject(raw) || !Array.isArray(raw.sessions)) return null;
  const sessions: PlanSession[] = [];
  for (const rawSession of raw.sessions) {
    const session = parseSession(rawSession);
    if (!session) return null;
    sessions.push(session);
  }
  return { index, focus: typeof raw.focus === 'string' ? raw.focus : '', sessions: sessions.sort((a, b) => a.dayOffset - b.dayOffset) };
}

/** Reads one plan. null when anything important is missing or broken. */
export function parsePlan(raw: unknown): TrainingPlan | null {
  if (!isObject(raw) || !text(raw.id) || !isValidYmd(raw.startDate) || !Array.isArray(raw.weeks) || raw.weeks.length === 0) return null;
  if (!GOALS.includes(raw.goal as PlanGoal)) return null;
  const weeks: PlanWeek[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.weeks.length; i++) {
    const week = parseWeek(raw.weeks[i], i);
    if (!week) return null;
    for (const s of week.sessions) {
      if (seen.has(s.id)) return null;
      seen.add(s.id);
    }
    weeks.push(week);
  }
  const createdAt = finite(raw.createdAt) ? raw.createdAt : 0;
  const plan: TrainingPlan = {
    id: raw.id,
    templateId: text(raw.templateId) ? raw.templateId : 'unknown',
    name: text(raw.name) ? raw.name : 'Training plan',
    goal: raw.goal as PlanGoal,
    level: LEVELS.includes(raw.level as PlanLevel) ? (raw.level as PlanLevel) : 'beginner',
    startDate: raw.startDate,
    weeks,
    baseCadence: finite(raw.baseCadence) ? raw.baseCadence : 170,
    daysPerWeek: finite(raw.daysPerWeek) ? raw.daysPerWeek : weeks[0].sessions.filter((s) => s.kind !== 'rest').length,
    createdAt,
    updatedAt: finite(raw.updatedAt) ? raw.updatedAt : createdAt,
  };
  if (finite(raw.targetCadence)) plan.targetCadence = raw.targetCadence;
  return plan;
}

function parseHistoryEntry(raw: unknown): PlanHistoryEntry | null {
  if (!isObject(raw) || !text(raw.id) || !isValidYmd(raw.startDate) || !GOALS.includes(raw.goal as PlanGoal)) return null;
  return {
    id: raw.id,
    templateId: text(raw.templateId) ? raw.templateId : 'unknown',
    name: text(raw.name) ? raw.name : 'Training plan',
    goal: raw.goal as PlanGoal,
    level: LEVELS.includes(raw.level as PlanLevel) ? (raw.level as PlanLevel) : 'beginner',
    startDate: raw.startDate,
    weeks: finite(raw.weeks) ? raw.weeks : 0,
    outcome: OUTCOMES.includes(raw.outcome as PlanOutcome) ? (raw.outcome as PlanOutcome) : 'abandoned',
    endedAt: finite(raw.endedAt) ? raw.endedAt : 0,
    sessionsDone: finite(raw.sessionsDone) ? raw.sessionsDone : 0,
    sessionsTotal: finite(raw.sessionsTotal) ? raw.sessionsTotal : 0,
  };
}

/** Text to write to the file. */
export function serialisePlans(state: PlansState): string {
  return JSON.stringify({ version: PLANS_VERSION, active: state.active, history: state.history.slice(0, MAX_PLAN_HISTORY) });
}

export type ParsedPlans = PlansState & {
  /** True when the file had an active plan that couldn't be read. */
  droppedActive: boolean;
  droppedHistory: number;
  /** True when the file was made by a newer app version (we still read what we can). */
  fromNewerVersion: boolean;
};

/**
 * Reads the file's text. Understands:
 *  - version 1: { version, active, history }
 *  - version 0 (an early draft): just a bare plan object, treated as the active plan
 * Empty, missing or broken text gives "no plans".
 */
export function parsePlans(fileText: string | null | undefined): ParsedPlans {
  const empty: ParsedPlans = { active: null, history: [], droppedActive: false, droppedHistory: 0, fromNewerVersion: false };
  if (!fileText) return empty;
  let data: unknown;
  try {
    data = JSON.parse(fileText);
  } catch {
    return empty;
  }
  if (!isObject(data)) return empty;

  // Version 0: the file was the plan itself.
  if (data.version === undefined && Array.isArray(data.weeks)) {
    const plan = parsePlan(data);
    return { ...empty, active: plan, droppedActive: !plan };
  }

  const active = data.active == null ? null : parsePlan(data.active);
  const history: PlanHistoryEntry[] = [];
  let droppedHistory = 0;
  const seen = new Set<string>();
  for (const raw of Array.isArray(data.history) ? data.history : []) {
    const entry = parseHistoryEntry(raw);
    if (!entry || seen.has(entry.id)) droppedHistory += 1;
    else {
      seen.add(entry.id);
      history.push(entry);
    }
  }
  return {
    active,
    history: history.slice(0, MAX_PLAN_HISTORY),
    droppedActive: data.active != null && !active,
    droppedHistory,
    fromNewerVersion: finite(data.version) && data.version > PLANS_VERSION,
  };
}

// ---- State changes (pure; the provider calls these) ----

export function summarisePlan(plan: TrainingPlan, outcome: PlanOutcome, now: number): PlanHistoryEntry {
  const progress = planProgress(plan, plan.startDate);
  return {
    id: plan.id,
    templateId: plan.templateId,
    name: plan.name,
    goal: plan.goal,
    level: plan.level,
    startDate: plan.startDate,
    weeks: plan.weeks.length,
    outcome,
    endedAt: now,
    sessionsDone: progress.done,
    sessionsTotal: progress.total,
  };
}

/** Ends the active plan (finished or abandoned) and files a summary in the history. */
export function endActivePlan(state: PlansState, outcome: PlanOutcome, now: number = Date.now()): PlansState {
  if (!state.active) return state;
  const entry = summarisePlan(state.active, outcome, now);
  const history = [entry, ...state.history.filter((h) => h.id !== entry.id)].slice(0, MAX_PLAN_HISTORY);
  return { active: null, history };
}

/**
 * Makes `plan` the active plan. A plan that was already active is filed in
 * the history first: as "finished" if nothing was left to do, otherwise "abandoned".
 */
export function startPlan(state: PlansState, plan: TrainingPlan, now: number = Date.now()): PlansState {
  let base = state;
  if (state.active && state.active.id !== plan.id) {
    const leftToDo = planProgress(state.active, state.active.startDate).remaining;
    base = endActivePlan(state, leftToDo === 0 ? 'finished' : 'abandoned', now);
  }
  return { active: plan, history: base.history };
}

/** Runs a plan action on the active plan. Returns the SAME state when nothing changed. */
export function applyPlanAction(state: PlansState, action: PlanAction, now: number = Date.now()): PlansState {
  if (!state.active) return state;
  const next = planReducer(state.active, action, now);
  return next === state.active ? state : { ...state, active: next };
}
