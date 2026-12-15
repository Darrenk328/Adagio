// What the weekly trend chart can show, and the words for it. Pure, so the
// sentences VoiceOver reads can be tested.

import { durationWords, formatClock } from './format';
import type { WeekAggregate } from './trends';

export type TrendMetric = 'cadence' | 'inZone' | 'time' | 'runs';

export const TREND_METRICS: readonly TrendMetric[] = ['cadence', 'inZone', 'time', 'runs'];

export const TREND_METRIC_LABEL: Record<TrendMetric, string> = {
  cadence: 'Cadence',
  inZone: 'In zone',
  time: 'Time',
  runs: 'Workouts',
};

/** The number a week's bar stands for. null = nothing to show that week (not the same as zero). */
export function weekValue(week: WeekAggregate, metric: TrendMetric): number | null {
  switch (metric) {
    case 'cadence':
      return week.avgCadence;
    case 'inZone':
      return week.inZonePct;
    case 'time':
      return week.runs > 0 ? week.totalSec : null;
    case 'runs':
      return week.runs > 0 ? week.runs : null;
  }
}

/** Short text printed on a bar: "169", "74%", "1:32:00", "3". */
export function formatWeekValue(value: number | null, metric: TrendMetric): string {
  if (value == null) return '–';
  if (metric === 'inZone') return `${Math.round(value)}%`;
  if (metric === 'time') return formatClock(value);
  return String(Math.round(value));
}

/** The same value as a person would say it. */
export function spokenWeekValue(value: number | null, metric: TrendMetric, spokenUnit = 'steps per minute'): string {
  if (value == null) return metric === 'cadence' || metric === 'inZone' ? 'no data' : 'no workouts';
  if (metric === 'cadence') return `${Math.round(value)} ${spokenUnit}`;
  if (metric === 'inZone') return `${Math.round(value)} percent in zone`;
  if (metric === 'time') return durationWords(value);
  return `${value} ${value === 1 ? 'workout' : 'workouts'}`;
}

/**
 * Bottom and top of the bar scale. Cadence bars do not start at zero (165
 * and 169 would look the same height); everything else does.
 */
export function trendScale(values: readonly (number | null)[], metric: TrendMetric): { min: number; max: number } {
  const real = values.filter((v): v is number => v != null);
  if (real.length === 0) return { min: 0, max: 1 };
  if (metric === 'inZone') return { min: 0, max: 100 };
  const top = Math.max(...real);
  if (metric === 'cadence') {
    const low = Math.floor((Math.min(...real) - 5) / 5) * 5;
    return { min: Math.max(0, low), max: Math.max(low + 5, Math.ceil(top / 5) * 5) };
  }
  return { min: 0, max: top > 0 ? top : 1 };
}

/** One sentence for the whole chart: "Average cadence by week, 8 weeks: from 165 to 169 steps per minute. Latest week 169." */
export function describeTrendChart(weeks: readonly WeekAggregate[], metric: TrendMetric, spokenUnit = 'steps per minute'): string {
  const title = { cadence: 'Average cadence', inZone: 'Time in target zone', time: 'Total time', runs: 'Workouts' }[metric];
  const withData = weeks.map((w) => ({ w, v: weekValue(w, metric) })).filter((x): x is { w: WeekAggregate; v: number } => x.v != null);
  const head = `${title} by week, last ${weeks.length} weeks`;
  if (withData.length === 0) return `${head}: nothing recorded yet.`;
  const first = withData[0];
  const last = withData[withData.length - 1];
  if (withData.length === 1) return `${head}: ${spokenWeekValue(last.v, metric, spokenUnit)} in the week of ${last.w.label}.`;
  return `${head}: ${spokenWeekValue(first.v, metric, spokenUnit)} in the week of ${first.w.label}, ${spokenWeekValue(last.v, metric, spokenUnit)} in the week of ${last.w.label}.`;
}
