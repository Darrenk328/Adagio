/**
 * The words the plan screens show and VoiceOver reads, as pure functions so
 * they can be tested without rendering anything.
 */
import { formatDurationSpoken } from '../workouts/model';
import {
  KIND_LABEL,
  allSessions,
  daysBetween,
  formatDayLong,
  isTraining,
  nextSession,
  planProgress,
  sessionMinutes,
  sessionSeconds,
  sessionTitle,
  todaysSession,
  weekMinutes,
  weekdayName,
  type DatedSession,
  type PlanSession,
  type SessionStatus,
  type TrainingPlan,
  type Ymd,
} from './model';

/** Status is always shown as an icon AND a word, never by colour alone. */
export const STATUS_TEXT: Record<SessionStatus, string> = { planned: 'To do', done: 'Done', skipped: 'Skipped' };

/** Ionicons names for each status. */
export const STATUS_ICON: Record<SessionStatus, 'ellipse-outline' | 'checkmark-circle' | 'close-circle-outline'> = {
  planned: 'ellipse-outline',
  done: 'checkmark-circle',
  skipped: 'close-circle-outline',
};

/** A very short name for the small day cells ("Cadence", "Long", "Rest"). */
export const KIND_SHORT: Record<PlanSession['kind'], string> = {
  easy: 'Easy',
  cadence: 'Cadence',
  intervals: 'Intervals',
  long: 'Long',
  tempo: 'Tempo',
  rest: 'Rest',
  cross: 'Cross',
};

/** "28 min", or "" for rest and cross-training. */
export function sessionDurationText(session: Pick<PlanSession, 'workout'>): string {
  const minutes = sessionMinutes(session);
  return minutes > 0 ? `${minutes} min` : '';
}

/** "Cadence blocks, 28 min" / "Rest day". */
export function sessionLine(session: PlanSession): string {
  const duration = sessionDurationText(session);
  return duration ? `${sessionTitle(session)}, ${duration}` : sessionTitle(session);
}

/**
 * One VoiceOver sentence for a day cell:
 *   "Wednesday, cadence session, 28 minutes, done"
 *   "Today, Thursday, rest day"
 */
export function dayCellLabel(date: Ymd, session: PlanSession | null, today: Ymd): string {
  const parts: string[] = [];
  if (date === today) parts.push('Today');
  parts.push(weekdayName(date));
  if (!session) {
    parts.push('nothing planned');
    return parts.join(', ');
  }
  parts.push(KIND_LABEL[session.kind].toLowerCase());
  if (isTraining(session)) {
    const seconds = sessionSeconds(session);
    if (seconds > 0) parts.push(formatDurationSpoken(Math.round(seconds / 60) * 60));
    if (session.status !== 'planned') parts.push(STATUS_TEXT[session.status].toLowerCase());
    else if (daysBetween(date, today) > 0) parts.push('missed');
  } else if (session.note) {
    parts.push(session.note);
  }
  return parts.join(', ');
}

/** The same, with the full date, for the month view: "Wednesday 18 November, long run, 1 hour, done". */
export function calendarCellLabel(date: Ymd, session: PlanSession | null, today: Ymd): string {
  const label = dayCellLabel(date, session, today);
  return label.replace(weekdayName(date), formatDayLong(date));
}

export type TodaySummary =
  /** There is a session to do today. */
  | { type: 'session'; heading: string; line: string; dated: DatedSession }
  /** Today's session is already done (or skipped). */
  | { type: 'finished-today'; heading: string; line: string; dated: DatedSession; next: DatedSession | null }
  /** Rest day, or the plan hasn't started yet. `next` is what comes up. */
  | { type: 'rest'; heading: string; line: string; next: DatedSession | null }
  /** Nothing left to do in the plan. */
  | { type: 'complete'; heading: string; line: string };

/** "Next: Thursday · Cadence blocks, 28 min" (with "tomorrow" or a date when that is clearer). */
export function nextLine(next: DatedSession | null, today: Ymd): string {
  if (!next) return 'No more sessions in this plan.';
  const gap = daysBetween(today, next.date);
  const when = gap === 1 ? 'Tomorrow' : gap < 7 ? weekdayName(next.date) : formatDayLong(next.date);
  return `Next: ${when} · ${sessionLine(next.session)}`;
}

/** What the Home screen card should say today. */
export function todaySummary(plan: TrainingPlan, today: Ymd): TodaySummary {
  const progress = planProgress(plan, today);
  const dated = todaysSession(plan, today);
  const next = nextSession(plan, today);
  if (progress.state === 'complete') {
    return { type: 'complete', heading: 'Plan complete', line: `You finished ${plan.name}: ${progress.done} of ${progress.total} sessions done.` };
  }
  if (dated && dated.session.status === 'planned') {
    return { type: 'session', heading: "Today's session", line: sessionLine(dated.session), dated };
  }
  if (dated) {
    const heading = dated.session.status === 'done' ? 'Done for today' : 'Skipped today';
    return { type: 'finished-today', heading, line: nextLine(next, today), dated, next };
  }
  if (progress.state === 'not-started') {
    return { type: 'rest', heading: `${plan.name} starts ${formatDayLong(plan.startDate)}`, line: nextLine(next, today), next };
  }
  // A rest day can carry a note ("Goal day: your 5K"); that matters more than "what's next".
  const restNote = allSessions(plan).find((s) => s.date === today && !isTraining(s.session))?.session.note;
  if (!next && !restNote) {
    return { type: 'rest', heading: 'Plan finished', line: 'The last week has passed. Open the plan to wrap it up or pick a new one.', next: null };
  }
  return { type: 'rest', heading: restNote ? 'Today' : 'Rest day', line: restNote ?? nextLine(next, today), next };
}

/** "Week 3 of 6 · 2 of 3 sessions this week". */
export function progressLine(plan: TrainingPlan, today: Ymd): string {
  const p = planProgress(plan, today);
  if (p.state === 'not-started') return `Starts ${formatDayLong(plan.startDate)} · ${p.totalWeeks} weeks`;
  if (p.state === 'complete') return `All ${p.total} sessions accounted for`;
  if (p.state === 'ended') return `The plan's last week has passed · ${p.remaining} left to do`;
  return `Week ${p.weekNumber} of ${p.totalWeeks} · ${p.thisWeek.done} of ${p.thisWeek.total} sessions this week`;
}

/** Text alternative for the "shape of the plan" bars: "Weekly minutes: 75, 81, 85". */
export function planShapeLabel(plan: Pick<TrainingPlan, 'weeks'>): string {
  return `Running minutes each week: ${plan.weeks.map(weekMinutes).join(', ')}.`;
}
