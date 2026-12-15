// Patterns across many runs: week-by-week totals, "is my cadence going up?",
// personal bests, and a few plain sentences about them. Pure and
// deterministic: the same runs and the same "today" always give the same
// answer.
//
// Dates: every run is first turned into a local calendar day (year, month,
// day). All the week maths is then done on those three numbers, never on
// milliseconds. That is what makes it safe when the clocks change: a "day"
// that is 23 or 25 hours long cannot push a run into the wrong week.

import type { Sport } from '../sport/sport';
import { sportConfig, sportFromUnit } from '../sport/sport';
import { durationWords } from './format';
import { pickInsights, type Insight } from './insights';
import { analyzeRecord, type RunAnalysis, type RunLike } from './runAnalysis';
import { median, round, weightedMean } from './stats';

// ---------------------------------------------------------------------------
// Calendar days

export type Ymd = { y: number; m: number; d: number };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MS_PER_DAY = 86_400_000;

/** The phone's local calendar day for a moment in time. */
export function localYmd(ms: number): Ymd {
  const d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

/** Days since 1 Jan 1970, counting calendar days (so every day is exactly 1). */
export function dayNumber(ymd: Ymd): number {
  return Math.round(Date.UTC(ymd.y, ymd.m - 1, ymd.d) / MS_PER_DAY);
}

export function ymdFromDayNumber(n: number): Ymd {
  const d = new Date(n * MS_PER_DAY);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

/** "2026-11-09": sorts correctly as text. */
export function ymdKey(ymd: Ymd): string {
  return `${ymd.y}-${String(ymd.m).padStart(2, '0')}-${String(ymd.d).padStart(2, '0')}`;
}

/** The Monday of the week this day is in (weeks run Monday to Sunday, like ISO weeks). */
export function weekStart(ymd: Ymd): Ymd {
  const n = dayNumber(ymd);
  // Day 0 (1 Jan 1970) was a Thursday, which is 3 days after a Monday.
  const sinceMonday = (((n + 3) % 7) + 7) % 7;
  return ymdFromDayNumber(n - sinceMonday);
}

/** ISO week number: week 1 is the week with the year's first Thursday. */
export function isoWeek(ymd: Ymd): { year: number; week: number } {
  const monday = dayNumber(weekStart(ymd));
  const thursday = ymdFromDayNumber(monday + 3);
  const firstMonday = dayNumber(weekStart({ y: thursday.y, m: 1, d: 4 }));
  return { year: thursday.y, week: Math.round((monday - firstMonday) / 7) + 1 };
}

/** "9 Nov": the short label under a weekly bar. */
export function shortDate(ymd: Ymd): string {
  return `${ymd.d} ${MONTHS[ymd.m - 1]}`;
}

// ---------------------------------------------------------------------------
// One run, boiled down to what the trends need

export type TrendRun = {
  id: string;
  day: Ymd;
  sport: Sport;
  durationSec: number;
  movingSec: number;
  avgCadence: number | null;
  /** null when the run had no target. */
  inZonePct: number | null;
  inZoneSec: number;
  /** Moving time that had a target (the 100% that inZonePct is a share of). */
  zoneSec: number;
  longestInZoneSec: number;
  /** spm per 10 min; only kept when the run's own analysis was confident. */
  driftPer10Min: number | null;
  /** Single-target runs only. */
  target: number | null;
};

/** What a saved workout must have to be included in trends. */
export type TrendRecord = RunLike & { id: string; endedAt: number; startedAtMs?: number };

export function trendRunFromAnalysis(
  record: { id: string; unit: string; endedAt: number; startedAtMs?: number },
  a: RunAnalysis,
  toYmd: (ms: number) => Ymd = localYmd,
): TrendRun {
  // The day the run STARTED: a run that crosses midnight belongs to the
  // evening it began.
  const when = record.startedAtMs != null && Number.isFinite(record.startedAtMs) ? record.startedAtMs : record.endedAt;
  return {
    id: record.id,
    day: toYmd(when),
    sport: sportFromUnit(record.unit),
    durationSec: a.durationSec,
    movingSec: a.movingSec,
    avgCadence: a.avgCadence,
    inZonePct: a.zone && a.zone.totalSec > 0 ? a.zone.inPct : null,
    inZoneSec: a.zone ? a.zone.inSec : 0,
    zoneSec: a.zone ? a.zone.totalSec : 0,
    longestInZoneSec: a.longestInZoneSec,
    driftPer10Min: a.drift.confident ? a.drift.slopePer10Min : null,
    target: a.target,
  };
}

/** Analyses every saved workout once. `toYmd` can be swapped in tests. */
export function trendRunsFromRecords(records: readonly TrendRecord[], toYmd: (ms: number) => Ymd = localYmd): TrendRun[] {
  return (records ?? []).filter((r) => r != null && Number.isFinite(r.endedAt)).map((r) => trendRunFromAnalysis(r, analyzeRecord(r), toYmd));
}

// ---------------------------------------------------------------------------
// Weeks

export type WeekAggregate = {
  /** The Monday. */
  weekStart: Ymd;
  key: string;
  /** "9 Nov" */
  label: string;
  runs: number;
  totalSec: number;
  movingSec: number;
  /** Average cadence across the week's runs, each run counting by its moving time. */
  avgCadence: number | null;
  /** In-zone seconds over zone seconds for the whole week. */
  inZonePct: number | null;
  /** Median of the week's confident drifts, spm per 10 min. */
  driftPer10Min: number | null;
};

export const DEFAULT_WEEKS = 8;

/**
 * The last `weeks` weeks up to and including the week of `today`, oldest
 * first. Weeks with no runs are still in the list (with zeros), so a chart
 * shows the rest weeks too.
 */
export function weeklyAggregates(runs: readonly TrendRun[], today: Ymd, weeks = DEFAULT_WEEKS): WeekAggregate[] {
  const lastMonday = dayNumber(weekStart(today));
  const out: WeekAggregate[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const monday = lastMonday - i * 7;
    const start = ymdFromDayNumber(monday);
    const mine = runs.filter((r) => dayNumber(weekStart(r.day)) === monday);
    const withCadence = mine.filter((r) => r.avgCadence != null && r.movingSec > 0);
    const avg = weightedMean(
      withCadence.map((r) => r.avgCadence as number),
      withCadence.map((r) => r.movingSec),
    );
    const zoneSec = mine.reduce((a, r) => a + r.zoneSec, 0);
    const inZoneSec = mine.reduce((a, r) => a + r.inZoneSec, 0);
    const drift = median(mine.map((r) => r.driftPer10Min).filter((v): v is number => v != null));
    out.push({
      weekStart: start,
      key: ymdKey(start),
      label: shortDate(start),
      runs: mine.length,
      totalSec: round(mine.reduce((a, r) => a + r.durationSec, 0)),
      movingSec: round(mine.reduce((a, r) => a + r.movingSec, 0)),
      avgCadence: avg == null ? null : round(avg),
      inZonePct: zoneSec > 0 ? Math.round((inZoneSec / zoneSec) * 100) : null,
      driftPer10Min: drift == null ? null : round(drift),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Findings: "cadence is up 3 spm over 4 weeks"

/** Thresholds below which a change is treated as noise and not reported. */
export const TREND = {
  /** Weeks compared: the first half against the second half. */
  spanWeeks: 4,
  /** Need at least this many runs in the span... */
  minRuns: 3,
  /** ...and at least this many in each half. */
  minRunsPerHalf: 1,
  /** Smallest change in average cadence worth reporting (spm or rpm). */
  cadence: 3,
  /** Smallest change in time-in-zone worth reporting (percentage points). */
  inZonePts: 8,
  /** Smallest change in drift worth reporting (spm per 10 min). */
  drift: 2,
} as const;

export type TrendFinding = {
  metric: 'cadence' | 'inZone' | 'drift';
  direction: 'up' | 'down';
  /** Earlier-half and later-half values. */
  from: number;
  to: number;
  /** to − from, rounded the way the text shows it. */
  change: number;
  weeks: number;
  text: string;
};

function halves(runs: readonly TrendRun[], today: Ymd, spanWeeks: number) {
  const lastMonday = dayNumber(weekStart(today));
  const firstDay = lastMonday - (spanWeeks - 1) * 7;
  const splitDay = firstDay + Math.floor(spanWeeks / 2) * 7;
  const inSpan = runs.filter((r) => {
    const n = dayNumber(r.day);
    return n >= firstDay && n < lastMonday + 7;
  });
  return { early: inSpan.filter((r) => dayNumber(r.day) < splitDay), late: inSpan.filter((r) => dayNumber(r.day) >= splitDay) };
}

/**
 * Compares the first half of the last few weeks with the second half.
 * Reports a change only when there are enough runs on both sides AND the
 * change is bigger than the thresholds in TREND, so a single odd run or a
 * 1 spm wobble is never announced as progress.
 */
export function findTrends(runs: readonly TrendRun[], today: Ymd, sport: Sport = 'run', spanWeeks: number = TREND.spanWeeks): TrendFinding[] {
  const unit = sportConfig(sport).unitLabel;
  const { early, late } = halves(
    runs.filter((r) => r.sport === sport),
    today,
    spanWeeks,
  );
  const out: TrendFinding[] = [];
  const enough = (a: unknown[], b: unknown[]) =>
    a.length >= TREND.minRunsPerHalf && b.length >= TREND.minRunsPerHalf && a.length + b.length >= TREND.minRuns;

  // Average cadence
  const cE = early.filter((r) => r.avgCadence != null && r.movingSec > 0);
  const cL = late.filter((r) => r.avgCadence != null && r.movingSec > 0);
  if (enough(cE, cL)) {
    const from = weightedMean(cE.map((r) => r.avgCadence as number), cE.map((r) => r.movingSec)) as number;
    const to = weightedMean(cL.map((r) => r.avgCadence as number), cL.map((r) => r.movingSec)) as number;
    const change = Math.round(to - from);
    if (Math.abs(to - from) >= TREND.cadence) {
      const direction = change > 0 ? 'up' : 'down';
      out.push({
        metric: 'cadence',
        direction,
        from: round(from),
        to: round(to),
        change,
        weeks: spanWeeks,
        text: `Your average cadence is ${direction} ${Math.abs(change)} ${unit} over the last ${spanWeeks} weeks.`,
      });
    }
  }

  // Time in zone
  const zE = early.filter((r) => r.zoneSec > 0);
  const zL = late.filter((r) => r.zoneSec > 0);
  if (enough(zE, zL)) {
    const pct = (list: TrendRun[]) => (list.reduce((a, r) => a + r.inZoneSec, 0) / list.reduce((a, r) => a + r.zoneSec, 0)) * 100;
    const from = Math.round(pct(zE));
    const to = Math.round(pct(zL));
    const change = to - from;
    if (Math.abs(change) >= TREND.inZonePts) {
      const up = change > 0;
      out.push({
        metric: 'inZone',
        direction: up ? 'up' : 'down',
        from,
        to,
        change,
        weeks: spanWeeks,
        text: up
          ? `You are spending more time in your target zone: ${from}% to ${to}% over the last ${spanWeeks} weeks.`
          : `Time in your target zone went from ${from}% to ${to}% over the last ${spanWeeks} weeks. A target that feels natural is easier to hold.`,
      });
    }
  }

  // Drift (how much cadence falls during a run)
  const dE = early.map((r) => r.driftPer10Min).filter((v): v is number => v != null);
  const dL = late.map((r) => r.driftPer10Min).filter((v): v is number => v != null);
  if (enough(dE, dL)) {
    const from = median(dE) as number;
    const to = median(dL) as number;
    const change = round(to - from);
    if (Math.abs(change) >= TREND.drift) {
      const up = change > 0;
      out.push({
        metric: 'drift',
        direction: up ? 'up' : 'down',
        from: round(from),
        to: round(to),
        change,
        weeks: spanWeeks,
        text: up
          ? `Your cadence is holding up better late in your ${sportConfig(sport).workoutNoun}s than it did ${spanWeeks} weeks ago.`
          : `Your cadence is falling a little more late in your ${sportConfig(sport).workoutNoun}s than it did ${spanWeeks} weeks ago.`,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Personal bests

export type Best = { runId: string; day: Ymd; value: number };

export type PersonalBests = {
  /** Most seconds inside the target zone in one run. */
  mostTimeInZone: Best | null;
  /** Longest unbroken stretch inside the zone. */
  longestStreak: Best | null;
  /** Highest share of the run in the zone (runs of 10 moving minutes or more). */
  bestInZonePct: Best | null;
  /** Average closest to the run's single target (value = spm away from it; 10 moving minutes or more). */
  closestToTarget: (Best & { avgCadence: number; target: number }) | null;
  longestRun: Best | null;
};

/** Runs shorter than this cannot set the percentage-style bests (2 minutes at 100% is not a best). */
export const BEST_MIN_MOVING_SEC = 600;

function best(runs: readonly TrendRun[], value: (r: TrendRun) => number | null, lowerIsBetter = false): Best | null {
  let winner: Best | null = null;
  // Oldest first, and only a strictly better value takes over, so the best
  // belongs to the run that set it first.
  const ordered = [...runs].sort((a, b) => dayNumber(a.day) - dayNumber(b.day) || (a.id < b.id ? -1 : 1));
  for (const r of ordered) {
    const v = value(r);
    if (v == null || !Number.isFinite(v)) continue;
    if (winner == null || (lowerIsBetter ? v < winner.value : v > winner.value)) winner = { runId: r.id, day: r.day, value: v };
  }
  return winner;
}

export function personalBests(allRuns: readonly TrendRun[], sport: Sport = 'run'): PersonalBests {
  const runs = allRuns.filter((r) => r.sport === sport);
  const long = runs.filter((r) => r.movingSec >= BEST_MIN_MOVING_SEC);
  const closest = best(long, (r) => (r.target != null && r.avgCadence != null ? round(Math.abs(r.avgCadence - r.target)) : null), true);
  const closestRun = closest ? runs.find((r) => r.id === closest.runId) : undefined;
  return {
    mostTimeInZone: best(runs, (r) => (r.inZoneSec > 0 ? r.inZoneSec : null)),
    longestStreak: best(runs, (r) => (r.longestInZoneSec > 0 ? r.longestInZoneSec : null)),
    // Needs ten minutes WITH a target, so two minutes of intervals in a long free run can't win at 100%.
    bestInZonePct: best(long.filter((r) => r.zoneSec >= BEST_MIN_MOVING_SEC), (r) => r.inZonePct),
    closestToTarget:
      closest && closestRun ? { ...closest, avgCadence: closestRun.avgCadence as number, target: closestRun.target as number } : null,
    longestRun: best(runs, (r) => (r.durationSec > 0 ? r.durationSec : null)),
  };
}

// ---------------------------------------------------------------------------
// Insight sentences across runs

/** Runs in the current week needed before the "regular running" line shows. */
export const REGULAR_RUNS_PER_WEEK = 3;

export function trendInsightCandidates(allRuns: readonly TrendRun[], today: Ymd, sport: Sport = 'run'): Insight[] {
  const cfg = sportConfig(sport);
  const runs = allRuns.filter((r) => r.sport === sport);
  const out: Insight[] = [];
  if (runs.length < TREND.minRuns) {
    return [
      {
        id: 'trend.needMore',
        kind: 'info',
        priority: 10,
        text:
          runs.length === 0
            ? `Trends will show up here after your first few ${cfg.workoutNoun}s.`
            : `Trends need a few more ${cfg.workoutNoun}s. ${runs.length} saved so far.`,
      },
    ];
  }

  for (const f of findTrends(runs, today, sport)) {
    const priority = f.metric === 'cadence' ? 85 : f.metric === 'inZone' ? 80 : 70;
    const good = f.metric === 'cadence' ? null : f.direction === 'up';
    out.push({ id: `trend.${f.metric}.${f.direction}`, kind: good == null ? 'info' : good ? 'good' : 'tip', priority, text: f.text });
  }

  // A best set by the most recent run is news; an old one is not.
  const newest = [...runs].sort((a, b) => dayNumber(b.day) - dayNumber(a.day) || (a.id < b.id ? 1 : -1))[0];
  const bests = personalBests(runs, sport);
  const isRecent = dayNumber(today) - dayNumber(newest.day) <= 7;
  if (isRecent && bests.mostTimeInZone?.runId === newest.id && bests.mostTimeInZone.value >= 300) {
    out.push({
      id: 'trend.bestZoneTime',
      kind: 'good',
      priority: 88,
      text: `New best: ${durationWords(bests.mostTimeInZone.value)} in your target zone in one ${cfg.workoutNoun}.`,
    });
  } else if (isRecent && bests.longestStreak?.runId === newest.id && bests.longestStreak.value >= 300) {
    out.push({
      id: 'trend.bestStreak',
      kind: 'good',
      priority: 78,
      text: `New best: ${durationWords(bests.longestStreak.value)} in the zone without a break.`,
    });
  }

  const thisWeek = dayNumber(weekStart(today));
  const runsThisWeek = runs.filter((r) => dayNumber(weekStart(r.day)) === thisWeek).length;
  if (runsThisWeek >= REGULAR_RUNS_PER_WEEK) {
    out.push({
      id: 'trend.regular',
      kind: 'good',
      priority: 50,
      text: `${runsThisWeek} ${cfg.workoutNoun}s this week. Getting out regularly is what builds rhythm.`,
    });
  }

  if (out.length === 0) {
    out.push({ id: 'trend.steady', kind: 'info', priority: 5, text: `No big changes over the last ${TREND.spanWeeks} weeks. Your numbers are holding steady.` });
  }
  return out;
}

/** The (at most three) sentences for the trends screen. */
export function trendInsights(runs: readonly TrendRun[], today: Ymd, sport: Sport = 'run'): Insight[] {
  return pickInsights(trendInsightCandidates(runs, today, sport));
}

export { pickInsights, runInsights, runInsightCandidates, MAX_INSIGHTS, type Insight } from './insights';
