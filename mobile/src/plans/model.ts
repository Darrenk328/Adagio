/**
 * Training plans: the data model and the pure helpers around it.
 *
 * A plan is a list of weeks; a week is seven sessions (one per day, rest
 * days included); a training session carries a StructuredWorkout, so the
 * run screen that already exists can run it.
 *
 * Dates are plain "YYYY-MM-DD" strings in the runner's local calendar.
 * We never add 24 hours of milliseconds to a local time to get "tomorrow":
 * on the days the clocks change, a local day is 23 or 25 hours long and
 * that trick lands on the wrong date. Instead a date string is turned into
 * a whole day number (counted in UTC, which has no clock changes), the
 * maths is done on whole days, and the result is turned back into a string.
 *
 * Nothing in this file touches React, the phone or the clock, so all of it
 * can be tested with Jest.
 */
import { estimateTotalSeconds, type StructuredWorkout } from '../workouts/model';

// ---- Types ----

export type PlanGoal = 'cadence' | '5k' | '10k' | 'half';
export type PlanLevel = 'beginner' | 'intermediate';
export type SessionKind = 'easy' | 'cadence' | 'intervals' | 'long' | 'tempo' | 'rest' | 'cross';
export type SessionStatus = 'planned' | 'done' | 'skipped';

/** A local calendar date as "YYYY-MM-DD". */
export type Ymd = string;

export type PlanSession = {
  /** Never changes, even when the session is moved to another day. */
  id: string;
  /** 0-6: days after the first day of the plan's week (0 = the weekday the plan started on). */
  dayOffset: number;
  kind: SessionKind;
  /** The workout to run. null for rest days and for cross-training (nothing for the run screen to do). */
  workout: StructuredWorkout | null;
  status: SessionStatus;
  /** The saved run (WorkoutRecord id) that completed this session, when we know it. */
  completedRunId?: string;
  /** Unix ms when it was marked done. */
  completedAt?: number;
  /** A short extra line ("About 30 minutes of walking, cycling or swimming"). */
  note?: string;
};

export type PlanWeek = {
  /** 0 for the first week. */
  index: number;
  /** One line about what this week is for. */
  focus: string;
  sessions: PlanSession[];
};

export type TrainingPlan = {
  id: string;
  /** Which generator made it, e.g. "cadence-builder" or "10k-beginner". */
  templateId: string;
  name: string;
  goal: PlanGoal;
  level: PlanLevel;
  /** The first day of week 1 (any weekday: every plan week starts on this weekday). */
  startDate: Ymd;
  weeks: PlanWeek[];
  /** The runner's usual cadence when the plan was made. */
  baseCadence: number;
  /** Cadence Builder only: the cadence the last week aims for. */
  targetCadence?: number;
  daysPerWeek: number;
  /** Unix ms. */
  createdAt: number;
  updatedAt: number;
};

/** Sessions that count as "hard": they should not sit on back-to-back days. */
export const HARD_KINDS: readonly SessionKind[] = ['cadence', 'intervals', 'tempo', 'long'];

export const KIND_LABEL: Record<SessionKind, string> = {
  easy: 'Easy run',
  cadence: 'Cadence session',
  intervals: 'Intervals',
  long: 'Long run',
  tempo: 'Tempo run',
  rest: 'Rest day',
  cross: 'Cross-training',
};

export function isTraining(session: Pick<PlanSession, 'kind'>): boolean {
  return session.kind !== 'rest';
}

export function isHard(session: Pick<PlanSession, 'kind'>): boolean {
  return HARD_KINDS.includes(session.kind);
}

// ---- Local dates (DST-safe: whole-day maths only) ----

const MS_PER_DAY = 86_400_000;
const pad2 = (n: number) => String(n).padStart(2, '0');

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export function makeYmd(year: number, month: number, day: number): Ymd {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

/** Splits "2026-11-17" into numbers. null when it isn't a real date (so "2026-02-30" is null). */
export function parseYmd(value: unknown): { year: number; month: number; day: number } | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function isValidYmd(value: unknown): value is Ymd {
  return parseYmd(value) !== null;
}

/**
 * The date as a whole number of days. UTC is used only as a calendar with
 * no clock changes: every UTC day is exactly 24 hours, so the division is exact.
 */
function dayNumber(date: Ymd): number {
  const parts = parseYmd(date);
  if (!parts) return NaN;
  return Math.round(Date.UTC(parts.year, parts.month - 1, parts.day) / MS_PER_DAY);
}

function fromDayNumber(n: number): Ymd {
  const d = new Date(n * MS_PER_DAY);
  return makeYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** The date `days` days later (or earlier, for a negative number). */
export function addDays(date: Ymd, days: number): Ymd {
  return fromDayNumber(dayNumber(date) + Math.trunc(days));
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: Ymd, to: Ymd): number {
  return dayNumber(to) - dayNumber(from);
}

/** 0 = Monday ... 6 = Sunday. */
export function weekdayIndex(date: Ymd): number {
  // Day 0 (1 January 1970) was a Thursday, which is index 3.
  return (((dayNumber(date) + 3) % 7) + 7) % 7;
}

export function weekdayName(date: Ymd): string {
  return WEEKDAY_NAMES[weekdayIndex(date)];
}

/** The runner's local calendar date for a Date object (uses the phone's time zone). */
export function localYmd(date: Date): Ymd {
  return makeYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** The runner's local calendar date for a Unix-ms time. */
export function ymdFromMs(ms: number): Ymd {
  return localYmd(new Date(ms));
}

/** The first Monday strictly after `today` (a Monday gives the Monday a week later). */
export function nextMonday(today: Ymd): Ymd {
  return addDays(today, 7 - weekdayIndex(today));
}

/** "Thu 19 Nov". */
export function formatDayShort(date: Ymd): string {
  const parts = parseYmd(date);
  if (!parts) return '';
  return `${WEEKDAY_SHORT[weekdayIndex(date)]} ${parts.day} ${MONTH_NAMES[parts.month - 1].slice(0, 3)}`;
}

/** "Thursday 19 November", for VoiceOver. */
export function formatDayLong(date: Ymd): string {
  const parts = parseYmd(date);
  if (!parts) return '';
  return `${weekdayName(date)} ${parts.day} ${MONTH_NAMES[parts.month - 1]}`;
}

/**
 * The days of a month laid out in Monday-first rows of seven, for the
 * calendar view. Cells before the 1st and after the last day are null.
 */
export function monthGrid(year: number, month: number): (Ymd | null)[][] {
  const first = makeYmd(year, month, 1);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (Ymd | null)[] = Array.from({ length: weekdayIndex(first) }, () => null);
  for (let day = 1; day <= daysInMonth; day++) cells.push(makeYmd(year, month, day));
  while (cells.length % 7 !== 0) cells.push(null);
  const rows: (Ymd | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

// ---- Where things are in the plan ----

/** A session together with the week it is in and the date it falls on. */
export type DatedSession = { session: PlanSession; weekIndex: number; date: Ymd };

export function weekStartDate(plan: Pick<TrainingPlan, 'startDate'>, weekIndex: number): Ymd {
  return addDays(plan.startDate, weekIndex * 7);
}

export function sessionDate(plan: Pick<TrainingPlan, 'startDate'>, weekIndex: number, dayOffset: number): Ymd {
  return addDays(plan.startDate, weekIndex * 7 + dayOffset);
}

/** The last day of the last week. */
export function planEndDate(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>): Ymd {
  return addDays(plan.startDate, Math.max(1, plan.weeks.length) * 7 - 1);
}

/**
 * Which plan week a date is in. `weekIndex` is 0 for week 1; it is clamped
 * to the first/last week when the date is before the start or after the end,
 * so screens always have a week to show.
 */
export function weekForDate(
  plan: Pick<TrainingPlan, 'startDate' | 'weeks'>,
  date: Ymd,
): { state: 'before' | 'during' | 'after'; weekIndex: number; weekNumber: number } {
  const lastIndex = Math.max(0, plan.weeks.length - 1);
  const days = daysBetween(plan.startDate, date);
  if (!(days >= 0)) return { state: 'before', weekIndex: 0, weekNumber: 1 };
  const index = Math.floor(days / 7);
  if (index > lastIndex) return { state: 'after', weekIndex: lastIndex, weekNumber: lastIndex + 1 };
  return { state: 'during', weekIndex: index, weekNumber: index + 1 };
}

/** Every session with its date, in date order. */
export function allSessions(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>): DatedSession[] {
  const list: DatedSession[] = [];
  plan.weeks.forEach((week, weekIndex) => {
    for (const session of week.sessions) {
      list.push({ session, weekIndex, date: sessionDate(plan, weekIndex, session.dayOffset) });
    }
  });
  return list.sort((a, b) => daysBetween(b.date, a.date) || a.session.dayOffset - b.session.dayOffset);
}

export function findSession(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>, sessionId: string): DatedSession | null {
  return allSessions(plan).find((s) => s.session.id === sessionId) ?? null;
}

export function sessionsOnDate(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>, date: Ymd): DatedSession[] {
  return allSessions(plan).filter((s) => s.date === date);
}

/**
 * Today's training session, or null on a rest day (or outside the plan).
 * If a day somehow has several, one that is still to do wins.
 */
export function todaysSession(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>, today: Ymd): DatedSession | null {
  const training = sessionsOnDate(plan, today).filter((s) => isTraining(s.session));
  return training.find((s) => s.session.status === 'planned') ?? training[0] ?? null;
}

/** The first training session after today that is still to do. */
export function nextSession(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>, today: Ymd): DatedSession | null {
  return (
    allSessions(plan).find((s) => isTraining(s.session) && s.session.status === 'planned' && daysBetween(today, s.date) > 0) ?? null
  );
}

/** How long a session is planned to take, in seconds (0 for rest and cross-training). */
export function sessionSeconds(session: Pick<PlanSession, 'workout'>): number {
  return session.workout ? estimateTotalSeconds(session.workout) : 0;
}

export function sessionMinutes(session: Pick<PlanSession, 'workout'>): number {
  return Math.round(sessionSeconds(session) / 60);
}

/** The session's name: the workout's name, or "Rest day" / "Cross-training". */
export function sessionTitle(session: Pick<PlanSession, 'kind' | 'workout'>): string {
  return session.workout?.name ?? KIND_LABEL[session.kind];
}

/** Minutes of running planned in a week (cross-training isn't counted). */
export function weekMinutes(week: Pick<PlanWeek, 'sessions'>): number {
  return Math.round(week.sessions.reduce((sum, s) => sum + sessionSeconds(s), 0) / 60);
}

// ---- Progress ----

export type PlanProgress = {
  /** Training sessions in the whole plan (rest days don't count). */
  total: number;
  done: number;
  skipped: number;
  /** Still to do. */
  remaining: number;
  /** 0-100, whole number. */
  percentDone: number;
  /** Sessions done in a row, counting back from the most recent one that was due. */
  streak: number;
  thisWeek: { done: number; total: number };
  /** 1 for the first week. */
  weekNumber: number;
  totalWeeks: number;
  /**
   * 'not-started': today is before the start date. 'ended': the last day has
   * passed with sessions still open. 'complete': nothing is left to do.
   */
  state: 'not-started' | 'in-progress' | 'ended' | 'complete';
};

export function planProgress(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>, today: Ymd): PlanProgress {
  const training = allSessions(plan).filter((s) => isTraining(s.session));
  const done = training.filter((s) => s.session.status === 'done').length;
  const skipped = training.filter((s) => s.session.status === 'skipped').length;
  const total = training.length;
  const remaining = total - done - skipped;

  // Streak: walk back from the newest session that was due. Today's session
  // doesn't break the streak while it is still to do (the day isn't over).
  let streak = 0;
  const due = training.filter((s) => daysBetween(s.date, today) >= 0);
  for (let i = due.length - 1; i >= 0; i--) {
    const { session, date } = due[i];
    if (session.status === 'done') streak += 1;
    else if (session.status === 'planned' && date === today) continue;
    else break;
  }

  const where = weekForDate(plan, today);
  const inWeek = where.state === 'during' ? training.filter((s) => s.weekIndex === where.weekIndex) : [];
  let state: PlanProgress['state'] = 'in-progress';
  if (total > 0 && remaining === 0) state = 'complete';
  else if (where.state === 'before') state = 'not-started';
  else if (where.state === 'after') state = 'ended';

  return {
    total,
    done,
    skipped,
    remaining,
    percentDone: total === 0 ? 0 : Math.round((done / total) * 100),
    streak,
    thisWeek: { done: inWeek.filter((s) => s.session.status === 'done').length, total: inWeek.length },
    weekNumber: where.weekNumber,
    totalWeeks: plan.weeks.length,
    state,
  };
}

// ---- Changing a plan (all pure: they return a new plan) ----

function mapSession(plan: TrainingPlan, sessionId: string, change: (s: PlanSession) => PlanSession, now: number): TrainingPlan {
  let touched = false;
  const weeks = plan.weeks.map((week) => {
    if (!week.sessions.some((s) => s.id === sessionId)) return week;
    return {
      ...week,
      sessions: week.sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const next = change(s);
        if (next !== s) touched = true;
        return next;
      }),
    };
  });
  return touched ? { ...plan, weeks, updatedAt: now } : plan;
}

export type MoveResult =
  | { ok: true; plan: TrainingPlan; /** Set when the move works but isn't ideal, e.g. two hard days in a row. */ warning?: string }
  | { ok: false; reason: 'not-found' | 'bad-day' | 'not-planned' | 'day-taken'; message: string };

/**
 * Moves a session to another day of the SAME week. Whatever was on that
 * day (usually a rest day) swaps places with it. Sessions that are already
 * done or skipped stay where they are: moving them would rewrite history.
 */
export function moveSession(plan: TrainingPlan, sessionId: string, newDayOffset: number, now: number = Date.now()): MoveResult {
  const found = findSession(plan, sessionId);
  if (!found || !isTraining(found.session)) {
    return { ok: false, reason: 'not-found', message: "That session isn't in this plan." };
  }
  if (!Number.isInteger(newDayOffset) || newDayOffset < 0 || newDayOffset > 6) {
    return { ok: false, reason: 'bad-day', message: 'Pick a day in the same week.' };
  }
  if (found.session.status !== 'planned') {
    return { ok: false, reason: 'not-planned', message: 'Only sessions that are still to do can be moved.' };
  }
  if (found.session.dayOffset === newDayOffset) return { ok: true, plan };

  const week = plan.weeks[found.weekIndex];
  const occupant = week.sessions.find((s) => s.dayOffset === newDayOffset && s.id !== sessionId);
  if (occupant && isTraining(occupant) && occupant.status !== 'planned') {
    return { ok: false, reason: 'day-taken', message: 'That day already has a finished session. Pick another day.' };
  }
  const oldOffset = found.session.dayOffset;
  const sessions = week.sessions
    .map((s) => {
      if (s.id === sessionId) return { ...s, dayOffset: newDayOffset };
      if (occupant && s.id === occupant.id) return { ...s, dayOffset: oldOffset };
      return s;
    })
    .sort((a, b) => a.dayOffset - b.dayOffset);
  const next: TrainingPlan = {
    ...plan,
    weeks: plan.weeks.map((w, i) => (i === found.weekIndex ? { ...w, sessions } : w)),
    updatedAt: now,
  };
  const clash = hardDaysInARow(next).some((pair) => pair.includes(sessionId) || (!!occupant && pair.includes(occupant.id)));
  return clash
    ? { ok: true, plan: next, warning: 'This puts two harder sessions on back-to-back days. A rest or easy day between them is kinder.' }
    : { ok: true, plan: next };
}

/** Pairs of hard-session ids that fall on back-to-back days (also across a week boundary). */
export function hardDaysInARow(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>): [string, string][] {
  const hard = allSessions(plan).filter((s) => isHard(s.session));
  const pairs: [string, string][] = [];
  for (let i = 1; i < hard.length; i++) {
    if (daysBetween(hard[i - 1].date, hard[i].date) <= 1) pairs.push([hard[i - 1].session.id, hard[i].session.id]);
  }
  return pairs;
}

// ---- Linking a finished run to a session ----

/** The few fields of a saved run (WorkoutRecord) the plan needs. */
export type RunSummary = {
  id: string;
  /** Unix ms when the run started (newer records). */
  startedAtMs?: number;
  /** Unix ms when the run was ended. */
  endedAt?: number;
  durationSec: number;
};

/** A run shorter than this share of the planned time doesn't count as doing the session. */
export const MIN_LINK_FRACTION = 0.5;

/** The local date a run happened on (its start; worked out from the end for older records). */
export function runDate(run: RunSummary): Ymd | null {
  const duration = Number.isFinite(run.durationSec) ? Math.max(0, run.durationSec) : 0;
  const startMs =
    typeof run.startedAtMs === 'number' && Number.isFinite(run.startedAtMs)
      ? run.startedAtMs
      : typeof run.endedAt === 'number' && Number.isFinite(run.endedAt)
        ? run.endedAt - duration * 1000
        : null;
  return startMs === null ? null : ymdFromMs(startMs);
}

/**
 * Which session a finished run belongs to: a session with a workout, on the
 * day of the run, that isn't done yet. If the day has several, the one whose
 * planned time is closest to the run's time wins. null when nothing fits
 * (wrong day, far too short, or the run is already linked).
 */
export function findSessionForRun(plan: Pick<TrainingPlan, 'startDate' | 'weeks'>, run: RunSummary): DatedSession | null {
  const date = runDate(run);
  if (!date || !run.id || !Number.isFinite(run.durationSec) || run.durationSec <= 0) return null;
  const all = allSessions(plan);
  if (all.some((s) => s.session.completedRunId === run.id)) return null;
  let best: DatedSession | null = null;
  let bestGap = Infinity;
  for (const candidate of all) {
    if (candidate.date !== date || !candidate.session.workout || candidate.session.status === 'done') continue;
    const planned = sessionSeconds(candidate.session);
    if (run.durationSec < planned * MIN_LINK_FRACTION) continue;
    const gap = Math.abs(planned - run.durationSec);
    if (gap < bestGap) {
      best = candidate;
      bestGap = gap;
    }
  }
  return best;
}

// ---- The reducer ----

export type PlanAction =
  | { type: 'markDone'; sessionId: string; runId?: string }
  | { type: 'markSkipped'; sessionId: string; note?: string }
  /** Back to "planned": clears done/skipped and any linked run. */
  | { type: 'undo'; sessionId: string }
  | { type: 'move'; sessionId: string; dayOffset: number }
  | { type: 'linkRun'; run: RunSummary };

/**
 * Every change to a plan's sessions goes through here. Pure: the same plan
 * and action always give the same result, and when nothing changes the SAME
 * plan object comes back (so callers can skip saving).
 */
export function planReducer(plan: TrainingPlan, action: PlanAction, now: number = Date.now()): TrainingPlan {
  switch (action.type) {
    case 'markDone':
      return mapSession(
        plan,
        action.sessionId,
        (s) => {
          if (!isTraining(s) || s.status === 'done') return s;
          const next: PlanSession = { ...s, status: 'done', completedAt: now };
          if (action.runId) next.completedRunId = action.runId;
          return next;
        },
        now,
      );
    case 'markSkipped':
      return mapSession(
        plan,
        action.sessionId,
        (s) => {
          if (!isTraining(s) || s.status === 'skipped') return s;
          const { completedRunId: _run, completedAt: _at, ...rest } = s;
          const next: PlanSession = { ...rest, status: 'skipped' };
          if (action.note?.trim()) next.note = action.note.trim();
          return next;
        },
        now,
      );
    case 'undo':
      return mapSession(
        plan,
        action.sessionId,
        (s) => {
          if (s.status === 'planned') return s;
          const { completedRunId: _run, completedAt: _at, ...rest } = s;
          return { ...rest, status: 'planned' };
        },
        now,
      );
    case 'move': {
      const result = moveSession(plan, action.sessionId, action.dayOffset, now);
      return result.ok ? result.plan : plan;
    }
    case 'linkRun': {
      const match = findSessionForRun(plan, action.run);
      if (!match) return plan;
      return mapSession(plan, match.session.id, (s) => ({ ...s, status: 'done', completedAt: now, completedRunId: action.run.id }), now);
    }
    default:
      return plan;
  }
}
