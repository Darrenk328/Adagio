import type { WorkoutRecord } from './WorkoutHistoryContext';

/** Midnight at the start of the Monday of `date`'s week, local time. */
export function startOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  return d;
}

export type WeekSummary = {
  runs: number;
  totalSec: number;
  /** Average cadence across the week's runs while moving, weighted by readings; null with no readings. */
  averageCadence: number | null;
};

/** This week's runs (Monday to now), for the Home screen. Rides are counted in runs/time but not in cadence. */
export function summariseWeek(records: WorkoutRecord[], now: Date = new Date(), minCadence = 60): WeekSummary {
  const from = startOfWeek(now).getTime();
  let runs = 0;
  let totalSec = 0;
  let sum = 0;
  let count = 0;
  for (const record of records) {
    if (record.endedAt < from || record.endedAt > now.getTime()) continue;
    runs += 1;
    totalSec += record.durationSec;
    if (record.unit?.toLowerCase() === 'rpm') continue;
    for (const sample of record.samples) {
      if (sample.cadence >= minCadence) {
        sum += sample.cadence;
        count += 1;
      }
    }
  }
  return { runs, totalSec, averageCadence: count ? Math.round(sum / count) : null };
}

/** "42 min", "1 h 5 min" */
export function formatTotalTime(totalSec: number): string {
  const minutes = Math.round(totalSec / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Runs grouped by month, newest first, for the History screen. */
export function groupByMonth(records: WorkoutRecord[]): { key: string; title: string; records: WorkoutRecord[] }[] {
  const groups = new Map<string, { key: string; title: string; records: WorkoutRecord[] }>();
  for (const record of [...records].sort((a, b) => b.endedAt - a.endedAt)) {
    const d = new Date(record.endedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!groups.has(key)) {
      groups.set(key, { key, title: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), records: [] });
    }
    groups.get(key)!.records.push(record);
  }
  return [...groups.values()];
}
