// "Share with my care team": a plain summary of gentle sessions that the
// person can choose to send to someone (a physical therapist, a doctor, a
// family member).
//
// - It is built on the phone and goes nowhere by itself. It leaves the
//   phone only when the person taps Share and picks where to send it
//   (direction 6.12).
// - It holds what Adagio measured: dates, minutes, steps, rhythm. No
//   diagnosis, no symptoms, no advice, and no health data that the person
//   did not create in Adagio.
// - The person sees exactly what will be shared before sharing it.
//
// Pure: sessions in, text out.

import { activityOf, type ActivityId } from '../activity/activity';
import { summariseSession } from '../activity/session';

type Rec = {
  endedAt: number;
  durationSec: number;
  activity?: ActivityId;
  gentle?: boolean;
  unit?: string;
  playlistName?: string;
  tolerance: number;
  targetCadence?: number;
  startedAtMs?: number;
  samples: { t: number; cadence: number; steps?: number }[];
  strength?: { tempo: string; setsDone: number; repsDone: number };
};

export const REPORT_DAYS = [7, 30, 90] as const;

export const REPORT_FOOTER =
  'Made by the person named above with the Adagio app. Adagio is a general wellness app, not a medical device. These are activity records only, not medical advice.';

/** Which sessions go in the report: the gentle activities, or everything. */
export function reportSessions(records: Rec[], options: { days: number; now: Date; include: 'gentle' | 'all' }): Rec[] {
  const to = options.now.getTime();
  const from = new Date(options.now.getFullYear(), options.now.getMonth(), options.now.getDate() - (options.days - 1)).getTime();
  return records
    .filter((r) => r.endedAt >= from && r.endedAt <= to)
    .filter((r) => {
      if (options.include === 'all') return true;
      const id = activityOf(r);
      return id === 'recovery' || id === 'walk' || id === 'strength' || (id === 'cycle' && !!r.gentle);
    })
    .sort((a, b) => a.endedAt - b.endedAt);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "2026-12-09" in the phone's own time zone. */
export function dateText(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function timeText(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const REPORT_NAME: Record<ActivityId, string> = { walk: 'Walk', run: 'Run', cycle: 'Ride', swim: 'Swim', strength: 'Strength', recovery: 'Recovery walk' };

function activityName(r: Rec): string {
  const id = activityOf(r);
  if (id === 'recovery') return 'Recovery walk';
  if (id === 'cycle') return r.gentle ? 'Gentle ride' : 'Ride';
  return REPORT_NAME[id];
}

/** A CSV field: quoted when it has a comma, a quote or a line break; a leading = + - @ is made harmless for spreadsheets. */
export function csvField(value: string | number | null | undefined): string {
  if (value == null) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && typeof value !== 'number') text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const CSV_HEADER = ['Date', 'Time', 'Activity', 'Minutes', 'Steps or pedal turns', 'Average rhythm (per minute)', 'Comfortable rhythm (per minute)', 'Time in comfortable range (%)', 'Strength sets', 'Strength repetitions'];

export function reportCsv(sessions: Rec[]): string {
  const rows = sessions.map((r) => {
    const s = summariseSession({ ...r, activity: activityOf(r) });
    return [
      dateText(r.endedAt),
      timeText(r.endedAt),
      activityName(r),
      (r.durationSec / 60).toFixed(1),
      s.count,
      s.average,
      r.targetCadence ?? null,
      s.comfortablePercent,
      r.strength?.setsDone ?? null,
      r.strength?.repsDone ?? null,
    ]
      .map(csvField)
      .join(',');
  });
  return [CSV_HEADER.map(csvField).join(','), ...rows].join('\r\n') + '\r\n';
}

export type CareTeamReport = {
  /** What the person reads before sharing, and what is shared as text. */
  text: string;
  csv: string;
  fileName: string;
  sessions: number;
  totalMinutes: number;
};

/** The whole report. `name` is optional and typed by the person; nothing else identifies them. */
export function buildCareTeamReport(records: Rec[], options: { days: number; now: Date; include: 'gentle' | 'all'; name?: string }): CareTeamReport {
  const sessions = reportSessions(records, options);
  const totalMinutes = Math.round(sessions.reduce((sum, r) => sum + r.durationSec, 0) / 60);
  const days = new Set(sessions.map((r) => dateText(r.endedAt))).size;
  const lines: string[] = [];
  const name = options.name?.trim();
  lines.push('Adagio activity summary');
  if (name) lines.push(`For: ${name}`);
  lines.push(`Period: the last ${options.days} days, to ${dateText(options.now.getTime())}`);
  lines.push('');
  if (sessions.length === 0) {
    lines.push('No sessions in this period.');
  } else {
    lines.push(`${sessions.length} session${sessions.length === 1 ? '' : 's'} on ${days} day${days === 1 ? '' : 's'}, ${totalMinutes} minute${totalMinutes === 1 ? '' : 's'} in total.`);
    lines.push('');
    for (const r of sessions) {
      const s = summariseSession({ ...r, activity: activityOf(r) });
      const parts = [`${dateText(r.endedAt)} ${timeText(r.endedAt)}`, activityName(r), `${Math.max(1, Math.round(r.durationSec / 60))} min`];
      if (s.count != null && s.count > 0) parts.push(`${s.count} ${activityOf(r) === 'cycle' ? 'pedal turns' : 'steps'}`);
      if (s.average != null) parts.push(`average ${s.average} a minute`);
      if (s.comfortablePercent != null) parts.push(`${s.comfortablePercent}% in comfortable range`);
      if (r.strength) parts.push(`${r.strength.setsDone} sets, ${r.strength.repsDone} repetitions, count ${r.strength.tempo}`);
      lines.push(parts.join(' · '));
    }
  }
  lines.push('');
  lines.push(REPORT_FOOTER);
  return {
    text: lines.join('\n'),
    csv: reportCsv(sessions),
    fileName: `adagio-activity-${dateText(options.now.getTime())}.csv`,
    sessions: sessions.length,
    totalMinutes,
  };
}
