// Progress across every activity: minutes moved, sessions, active days.
// Never a streak, a grade, or a comparison with another week (direction
// section 3: no guilt).

import { startOfWeek } from '../workout/weekSummary';
import { ACTIVITIES, ACTIVITY_ORDER, activityOf, type ActivityId } from './activity';
import { shownActivities, type ActivityProfile } from './profile';

type Rec = { endedAt: number; durationSec: number; activity?: ActivityId; unit?: string; gentle?: boolean };

export type MovementSummary = {
  sessions: number;
  minutes: number;
  /** Different days with at least one session. */
  activeDays: number;
  byActivity: { activity: ActivityId; sessions: number; minutes: number }[];
};

/** Everything moved between `from` and `now`. */
export function summariseMovement(records: Rec[], now: Date = new Date(), from: Date = startOfWeek(now)): MovementSummary {
  const days = new Set<string>();
  const per = new Map<ActivityId, { sessions: number; sec: number }>();
  let sessions = 0;
  let totalSec = 0;
  for (const record of records) {
    if (record.endedAt < from.getTime() || record.endedAt > now.getTime()) continue;
    sessions += 1;
    totalSec += record.durationSec;
    days.add(new Date(record.endedAt).toDateString());
    const id = activityOf(record);
    const entry = per.get(id) ?? { sessions: 0, sec: 0 };
    entry.sessions += 1;
    entry.sec += record.durationSec;
    per.set(id, entry);
  }
  return {
    sessions,
    minutes: Math.round(totalSec / 60),
    activeDays: days.size,
    byActivity: ACTIVITY_ORDER.filter((id) => per.has(id)).map((id) => ({
      activity: id,
      sessions: per.get(id)!.sessions,
      minutes: Math.round(per.get(id)!.sec / 60),
    })),
  };
}

/** One kind line about the week. An empty week is a fresh start, not a failure. */
export function weekSentence(summary: MovementSummary): string {
  if (summary.sessions === 0) return 'A fresh week. Start whenever you like.';
  const minutes = `${summary.minutes} minute${summary.minutes === 1 ? '' : 's'}`;
  if (summary.byActivity.length > 1) return `You’ve moved for ${minutes} this week, ${summary.byActivity.length} different ways.`;
  return `You’ve moved for ${minutes} this week.`;
}

/** The activity to offer first: the last one they did, if it is still on their list; otherwise the first on the list (walking). */
export function suggestedActivity(profile: ActivityProfile): ActivityId {
  const shown = shownActivities(profile);
  return profile.lastActivity && shown.includes(profile.lastActivity) ? profile.lastActivity : (shown[0] ?? 'walk');
}

/** Which summary screen shows a saved session. Runs and standard rides keep the screen they always had. */
export function summaryScreenFor(record: { activity?: ActivityId; unit?: string; gentle?: boolean }): 'WorkoutSummary' | 'MoveSummary' {
  const id = activityOf(record);
  if (id === 'run') return 'WorkoutSummary';
  if (id === 'cycle') return record.gentle ? 'MoveSummary' : 'WorkoutSummary';
  return 'MoveSummary';
}

/** The icon for a saved session's row. */
export function activityIcon(record: { activity?: ActivityId; unit?: string }): string {
  return ACTIVITIES[activityOf(record)].icon;
}

/** History's filter: every activity, or one. */
export type ActivityFilter = 'all' | ActivityId;

/** The activities that appear in these records, in the app's usual order (Walk first). */
export function activitiesIn(records: { activity?: unknown; unit?: string | null }[]): ActivityId[] {
  const present = new Set(records.map((r) => activityOf(r)));
  return ACTIVITY_ORDER.filter((id) => present.has(id));
}

/** The records of one activity, or all of them. Records saved before activities existed count as runs (or rides). */
export function filterByActivity<T extends { activity?: unknown; unit?: string | null }>(records: T[], filter: ActivityFilter): T[] {
  return filter === 'all' ? records : records.filter((r) => activityOf(r) === filter);
}
