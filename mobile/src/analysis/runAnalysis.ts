// What one finished run (or ride) looked like, worked out from the cadence
// readings the app saved. Pure functions: samples in, numbers out. No React,
// no storage, no clock, so every result here can be checked by a test with
// hand-made samples.
//
// The big idea used everywhere below: readings do not arrive evenly (a watch
// may send one a second, the phone one every few seconds, and Bluetooth can
// drop out). So each reading "owns" the time until the next reading, and all
// the totals are in SECONDS, not in "number of readings". A long silence is
// not owned by anybody: it is counted as "no data" instead of pretending the
// last number stayed true.

import { zoneFor } from '../cadence/cadenceCoach';
import { sportConfig, sportFromUnit } from '../sport/sport';
import type { Segment } from '../types/workout';
import { clamp, mean, median, round, theilSen, weightedMean, weightedQuantile } from './stats';

// ---------------------------------------------------------------------------
// Tunable numbers (see docs/overnight/notes/analysis-and-coaching.md)

/** A silence longer than this between two readings is a gap, not a steady cadence. */
export const MAX_GAP_SEC = 10;
/** Shorter than this (moving time) and we won't claim to know the drift. */
export const DRIFT_MIN_MOVING_SEC = 600;
/** Fewer drift points than this and we won't claim to know the drift. */
export const DRIFT_MIN_POINTS = 30;
/** Drift points are medians of windows this long (or longer on long runs). */
export const DRIFT_WINDOW_SEC = 10;
/** Never feed more than about this many points to the pair-slope fit. */
export const DRIFT_MAX_POINTS = 150;
/** The 95% slope range must be narrower than this (spm per 10 min), unless it is clearly on one side of zero. */
export const DRIFT_MAX_RANGE_PER_10MIN = 6;
/** Slopes smaller than this (spm per 10 min) are called "steady". */
export const DRIFT_STEADY_PER_10MIN = 1.5;
/** Being under the target zone for at least this long counts as one "drop". */
export const DROP_MIN_SEC = 5;
/** Slower than this is standing still as far as pace goes (same as the summary screen). */
export const MIN_MOVING_SPEED_MPS = 0.2;

const METERS_PER_UNIT = { mi: 1609.344, km: 1000 } as const;

// ---------------------------------------------------------------------------
// Types

/** One saved reading. Same field names as CadenceSample in WorkoutStack.tsx. */
export type AnalysisSample = {
  /** Seconds since the workout started (the workout clock, which stops while paused). */
  t: number;
  cadence: number;
  speedMps?: number;
  steps?: number;
  distanceMeters?: number;
};

export type RunAnalysisInput = {
  samples: readonly AnalysisSample[];
  /** Length of the workout on the workout clock, seconds. */
  durationSec: number;
  /** How far from the target still counts as "in the zone". */
  tolerance: number;
  /** One target for the whole run... */
  targetCadence?: number;
  /** ...or one target per interval. Wins over targetCadence when present. */
  segments?: readonly Segment[];
  /** Below this the person is standing / coasting. Run 60, bike 20 (sport.ts). */
  minActiveCadence: number;
  paceUnit?: 'mi' | 'km';
  targetPaceSeconds?: number;
  /** Phone GPS distance for the whole workout, when there is one. */
  gpsDistanceMeters?: number;
};

/** Seconds and whole-number percentages spent in, under and over the target zone. */
export type ZoneTime = {
  inSec: number;
  belowSec: number;
  aboveSec: number;
  /** inSec + belowSec + aboveSec: moving time that had a target. */
  totalSec: number;
  /** Whole numbers that always add up to 100 (or all 0 when totalSec is 0). */
  inPct: number;
  belowPct: number;
  abovePct: number;
};

export type SegmentWindow = {
  index: number;
  segment: Segment;
  startSec: number;
  endSec: number;
};

export type SegmentAnalysis = SegmentWindow & {
  zone: ZoneTime;
  /** Average cadence while moving in this interval; null if no moving data. */
  avgCadence: number | null;
  movingSec: number;
};

export type DriftDirection = 'falling' | 'rising' | 'steady' | 'unclear';

export type Drift = {
  /**
   * How cadence changes as the run goes on, in spm per 10 minutes.
   * Negative = falling. null when there were too few points for any fit.
   */
  slopePer10Min: number | null;
  /** 95% range for the slope, spm per 10 minutes. */
  slopeLowPer10Min: number | null;
  slopeHighPer10Min: number | null;
  /** False for short runs, too few readings, or data too noisy to tell. */
  confident: boolean;
  /** 'unclear' whenever confident is false. */
  direction: DriftDirection;
  /**
   * True for interval workouts with different targets: the numbers are then
   * "cadence minus that interval's target", so a planned easy interval at
   * the end does not look like tiring.
   */
  relativeToTarget: boolean;
  /** Average for the first, middle and last third of the run (moving only). null = no data there. */
  thirds: [number | null, number | null, number | null];
  /** Last third minus first third. null if either is missing. */
  firstToLastChange: number | null;
  /** How many points the fit used. */
  points: number;
};

export type PaceSummary = {
  distanceMeters: number | null;
  /** Where the distance came from. 'estimate' = added up from speed readings. */
  distanceSource: 'gps' | 'watch' | 'estimate' | null;
  /** Seconds per mile or km. */
  avgPaceSeconds: number | null;
  /** Average speed while moving, from speed readings. */
  avgMovingSpeedMps: number | null;
  paceUnit: 'mi' | 'km';
  targetPaceSeconds: number | null;
  /** avgPaceSeconds − target. Positive = slower than target. */
  vsTargetSeconds: number | null;
};

export type RunAnalysis = {
  /** False when there was nothing usable to analyse. Everything else is then zero / null. */
  hasData: boolean;
  durationSec: number;
  /** Cadence at or above the sport's minimum. */
  movingSec: number;
  /** Readings arrived but the person was standing / coasting. */
  stoppedSec: number;
  /** Nothing arrived (sensor dropout, or the source started late). */
  noDataSec: number;
  sampleCount: number;
  movingSampleCount: number;
  /** null when the run had no target at all. */
  zone: ZoneTime | null;
  /** One entry per interval; empty for single-target runs. */
  segments: SegmentAnalysis[];
  /** Time-weighted, moving only. */
  avgCadence: number | null;
  medianCadence: number | null;
  minCadence: number | null;
  maxCadence: number | null;
  /** The middle 80% of moving time sat between these two ("mostly 168 to 174"). */
  typicalLow: number | null;
  typicalHigh: number | null;
  /** Spread: the width of the middle half of moving time (interquartile range). */
  spreadIqr: number | null;
  drift: Drift;
  /** Longest unbroken time inside the target zone. */
  longestInZoneSec: number;
  /** How many separate times cadence sat under the zone for DROP_MIN_SEC or more. */
  dropsBelow: number;
  /** null when the run has no speed or distance information. */
  pace: PaceSummary | null;
  /** The single target, or null for interval / no-target runs. */
  target: number | null;
  tolerance: number;
};

// ---------------------------------------------------------------------------
// Preparing samples

type Prepared = {
  t: number;
  cadence: number;
  /** Seconds this reading stands for. */
  own: number;
  moving: boolean;
  /** True when the reading before this one was more than MAX_GAP_SEC earlier. */
  afterGap: boolean;
  /** Target in force at this moment, or null. */
  target: number | null;
  /** Which interval this reading is in, or -1. */
  segmentIndex: number;
  /** That interval's own tolerance, when it has one. */
  tol: number | null;
};

/** Keeps only readings with real numbers, in time order. Never changes the input. */
export function cleanSamples<T extends AnalysisSample>(samples: readonly T[] | null | undefined): T[] {
  if (!Array.isArray(samples)) return [];
  return samples
    .filter((s) => s != null && Number.isFinite(s.t) && Number.isFinite(s.cadence) && s.t >= 0 && s.cadence >= 0)
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.t - b.s.t || a.i - b.i)
    .map((x) => x.s);
}

/** The usual number of seconds between readings (median of the non-gap steps). 1 if unknown. */
export function typicalIntervalSec(samples: readonly AnalysisSample[]): number {
  const steps: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (dt > 0 && dt <= MAX_GAP_SEC) steps.push(dt);
  }
  return median(steps) ?? 1;
}

/**
 * Start and end time of each interval.
 *
 * A run saved by 2.0 knows when each interval really began (`startedAtSec`):
 * a step measured by distance ends when the distance is covered, earlier or
 * later than its estimate. Then each interval runs from its real start to the
 * next one's real start; the last one reached runs to its recorded end, or to
 * the end of the run. Intervals never reached get no time at all.
 *
 * Older records have no real starts: intervals are laid back to back from 0
 * using their planned lengths, as before.
 */
export function segmentWindows(segments: readonly Segment[] | null | undefined, durationSec?: number): SegmentWindow[] {
  const list = segments ?? [];
  const lengthOf = (segment: Segment) => (Number.isFinite(segment.durationSec) && segment.durationSec > 0 ? segment.durationSec : 0);
  const realStart = (segment: Segment) =>
    typeof segment.startedAtSec === 'number' && Number.isFinite(segment.startedAtSec) && segment.startedAtSec >= 0 ? segment.startedAtSec : null;

  if (!list.some((segment) => realStart(segment) != null)) {
    const out: SegmentWindow[] = [];
    let start = 0;
    list.forEach((segment, index) => {
      out.push({ index, segment, startSec: start, endSec: start + lengthOf(segment) });
      start += lengthOf(segment);
    });
    return out;
  }

  const out: SegmentWindow[] = [];
  let previousStart = 0;
  let lastReached = -1;
  list.forEach((segment, index) => {
    const real = index === 0 ? (realStart(segment) ?? 0) : realStart(segment);
    if (real == null) {
      out.push({ index, segment, startSec: Infinity, endSec: Infinity });
      return;
    }
    const startSec = Math.max(real, previousStart);
    if (lastReached >= 0) out[lastReached].endSec = startSec;
    out.push({ index, segment, startSec, endSec: startSec + lengthOf(segment) });
    previousStart = startSec;
    lastReached = index;
  });
  if (lastReached >= 0) {
    const last = out[lastReached];
    const recordedEnd = last.segment.endedAtSec;
    if (typeof recordedEnd === 'number' && Number.isFinite(recordedEnd) && recordedEnd >= last.startSec) last.endSec = recordedEnd;
    else if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > last.startSec) last.endSec = durationSec;
  }
  return out;
}

/**
 * The target in force at time t. Interval runs: that interval's target, and
 * nothing once the last interval is over (the app stops coaching there too).
 */
export function targetAt(
  t: number,
  targetCadence: number | undefined | null,
  windows: readonly SegmentWindow[],
): { target: number | null; segmentIndex: number; tolerance: number | null } {
  if (windows.length > 0) {
    for (const w of windows) {
      if (t >= w.startSec && t < w.endSec) {
        // An easy interval (warm-up, walk break, recovery) has no target to be judged against.
        const tol = typeof w.segment.tolerance === 'number' && w.segment.tolerance >= 0 ? w.segment.tolerance : null;
        return { target: w.segment.easy ? null : w.segment.target, segmentIndex: w.index, tolerance: tol };
      }
    }
    return { target: null, segmentIndex: -1, tolerance: null };
  }
  return { target: targetCadence != null && Number.isFinite(targetCadence) ? targetCadence : null, segmentIndex: -1, tolerance: null };
}

function prepare(input: RunAnalysisInput, samples: AnalysisSample[], durationSec: number, windows: SegmentWindow[]): Prepared[] {
  const usual = typicalIntervalSec(samples);
  return samples.map((s, i) => {
    const next = samples[i + 1];
    let own: number;
    if (next) {
      const dt = next.t - s.t;
      // After a long silence the reading only stands for its usual interval.
      own = dt > MAX_GAP_SEC ? usual : dt;
    } else {
      own = clamp(durationSec - s.t, 0, usual);
      if (durationSec <= s.t) own = usual;
    }
    // An interval boundary cuts the time a reading owns, so one interval's
    // last reading does not leak into the next interval's totals.
    const { target, segmentIndex, tolerance: tol } = targetAt(s.t, input.targetCadence, windows);
    if (segmentIndex >= 0) own = Math.min(own, Math.max(0, windows[segmentIndex].endSec - s.t));
    const prev = samples[i - 1];
    return {
      t: s.t,
      cadence: s.cadence,
      own,
      moving: s.cadence >= input.minActiveCadence,
      afterGap: prev ? s.t - prev.t > MAX_GAP_SEC : false,
      target,
      segmentIndex,
      tol,
    };
  });
}

// ---------------------------------------------------------------------------
// Zone time

/** Turns three second-counts into whole percentages that add up to exactly 100. */
export function zoneTime(inSec: number, belowSec: number, aboveSec: number): ZoneTime {
  const totalSec = inSec + belowSec + aboveSec;
  if (totalSec <= 0) return { inSec: 0, belowSec: 0, aboveSec: 0, totalSec: 0, inPct: 0, belowPct: 0, abovePct: 0 };
  // Largest-remainder rounding: round down, then hand the leftover points to
  // whichever parts lost the most. Plain rounding can give 33+33+33 = 99.
  const raw = [inSec, belowSec, aboveSec].map((v) => (v / totalSec) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, frac: v - floors[i] })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) {
    if (left <= 0) break;
    floors[o.i] += 1;
    left -= 1;
  }
  return {
    inSec: round(inSec),
    belowSec: round(belowSec),
    aboveSec: round(aboveSec),
    totalSec: round(totalSec),
    inPct: floors[0],
    belowPct: floors[1],
    abovePct: floors[2],
  };
}

function zoneTimeOf(points: readonly Prepared[], tolerance: number): ZoneTime {
  let inSec = 0;
  let belowSec = 0;
  let aboveSec = 0;
  for (const p of points) {
    if (!p.moving || p.target == null) continue;
    const z = zoneFor(p.cadence, p.target, p.tol ?? tolerance);
    if (z === 'onTarget') inSec += p.own;
    else if (z === 'tooSlow') belowSec += p.own;
    else aboveSec += p.own;
  }
  return zoneTime(inSec, belowSec, aboveSec);
}

// ---------------------------------------------------------------------------
// Drift

function emptyDrift(relativeToTarget = false): Drift {
  return {
    slopePer10Min: null,
    slopeLowPer10Min: null,
    slopeHighPer10Min: null,
    confident: false,
    direction: 'unclear',
    relativeToTarget,
    thirds: [null, null, null],
    firstToLastChange: null,
    points: 0,
  };
}

function computeDrift(points: readonly Prepared[], durationSec: number, movingSec: number, windows: SegmentWindow[]): Drift {
  const distinctTargets = new Set(windows.map((w) => w.segment.target));
  const relativeToTarget = distinctTargets.size > 1;
  const usable = points.filter((p) => p.moving && (!relativeToTarget || p.target != null));
  if (usable.length === 0) return emptyDrift(relativeToTarget);
  const valueOf = (p: Prepared) => (relativeToTarget ? p.cadence - (p.target as number) : p.cadence);

  // Thirds of the run by the clock, so "the last third" means the same
  // thing to the runner as it does here.
  const span = Math.max(durationSec, usable[usable.length - 1].t + 1e-6);
  const thirds = [0, 1, 2].map((k) => {
    const from = (span * k) / 3;
    const to = (span * (k + 1)) / 3;
    const inside = usable.filter((p) => p.t >= from && (k === 2 ? p.t <= to : p.t < to));
    const avg = weightedMean(inside.map(valueOf), inside.map((p) => p.own));
    return avg == null ? null : round(avg);
  }) as [number | null, number | null, number | null];
  const firstToLastChange = thirds[0] != null && thirds[2] != null ? round(thirds[2] - thirds[0]) : null;

  // Squash readings into short windows first (median time, median value).
  // This keeps the pair-slope fit fast on a two-hour run and already knocks
  // out single odd readings.
  const t0 = usable[0].t;
  const width = Math.max(DRIFT_WINDOW_SEC, (usable[usable.length - 1].t - t0) / DRIFT_MAX_POINTS);
  const groups = new Map<number, Prepared[]>();
  for (const p of usable) {
    const key = Math.floor((p.t - t0) / width);
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }
  const keys = [...groups.keys()].sort((a, b) => a - b);
  const xs = keys.map((k) => median(groups.get(k)!.map((p) => p.t)) as number);
  const ys = keys.map((k) => median(groups.get(k)!.map(valueOf)) as number);

  const fit = theilSen(xs, ys);
  if (!fit) return { ...emptyDrift(relativeToTarget), thirds, firstToLastChange, points: xs.length };

  const slope = round(fit.slope * 600, 2);
  const low = round(fit.slopeLow * 600, 2);
  const high = round(fit.slopeHigh * 600, 2);
  const enoughData =
    movingSec >= DRIFT_MIN_MOVING_SEC && xs.length >= DRIFT_MIN_POINTS && thirds[0] != null && thirds[2] != null;
  const narrow = high - low <= DRIFT_MAX_RANGE_PER_10MIN;
  const clearlyOneSided = low > 0 || high < 0;
  const confident = enoughData && (narrow || clearlyOneSided);
  const direction: DriftDirection = !confident
    ? 'unclear'
    : Math.abs(slope) < DRIFT_STEADY_PER_10MIN
      ? 'steady'
      : slope < 0
        ? 'falling'
        : 'rising';
  return {
    slopePer10Min: slope,
    slopeLowPer10Min: low,
    slopeHighPer10Min: high,
    confident,
    direction,
    relativeToTarget,
    thirds,
    firstToLastChange,
    points: xs.length,
  };
}

// ---------------------------------------------------------------------------
// Pace

/**
 * Distance and pace from the best source there is. Same order as the summary
 * screen's own figures so the two never disagree: phone GPS, then the
 * watch's distance (last minus first), then adding up speed readings.
 */
export function paceSummary(input: RunAnalysisInput): PaceSummary | null {
  const samples = cleanSamples(input.samples);
  const paceUnit = input.paceUnit ?? 'mi';
  const unitMeters = METERS_PER_UNIT[paceUnit];
  const speed = samples.filter((s) => s.speedMps != null && Number.isFinite(s.speedMps) && (s.speedMps as number) >= 0);
  const watch = samples.map((s) => s.distanceMeters).filter((v): v is number => v != null && Number.isFinite(v));
  const gps = input.gpsDistanceMeters;

  let distanceMeters: number | null = null;
  let distanceSource: PaceSummary['distanceSource'] = null;
  if (gps != null && Number.isFinite(gps) && gps > 0) {
    distanceMeters = gps;
    distanceSource = 'gps';
  } else if (watch.length >= 2) {
    distanceMeters = Math.max(0, watch[watch.length - 1] - watch[0]);
    distanceSource = 'watch';
  } else if (speed.length >= 2) {
    distanceMeters = 0;
    for (let i = 1; i < speed.length; i++) {
      const dt = Math.min(speed[i].t - speed[i - 1].t, 5); // long silences (pauses) count 5 s at most
      if (dt > 0) distanceMeters += (speed[i].speedMps as number) * dt;
    }
    distanceSource = 'estimate';
  }

  const movingSpeeds = speed.map((s) => s.speedMps as number).filter((v) => v > MIN_MOVING_SPEED_MPS);
  const avgMovingSpeedMps = mean(movingSpeeds);

  let avgPaceSeconds: number | null = null;
  if (distanceSource !== 'estimate' && distanceMeters != null && distanceMeters >= 50 && input.durationSec > 0) {
    avgPaceSeconds = Math.round(input.durationSec / (distanceMeters / unitMeters));
  } else if (avgMovingSpeedMps != null) {
    avgPaceSeconds = Math.round(unitMeters / avgMovingSpeedMps);
  }

  if (distanceMeters == null && avgPaceSeconds == null) return null;
  const targetPaceSeconds =
    input.targetPaceSeconds != null && Number.isFinite(input.targetPaceSeconds) && input.targetPaceSeconds > 0
      ? input.targetPaceSeconds
      : null;
  return {
    distanceMeters: distanceMeters == null ? null : round(distanceMeters),
    distanceSource,
    avgPaceSeconds,
    avgMovingSpeedMps: avgMovingSpeedMps == null ? null : round(avgMovingSpeedMps, 2),
    paceUnit,
    targetPaceSeconds,
    vsTargetSeconds: avgPaceSeconds != null && targetPaceSeconds != null ? avgPaceSeconds - targetPaceSeconds : null,
  };
}

// ---------------------------------------------------------------------------
// The whole analysis

function effectiveDuration(durationSec: number, samples: readonly AnalysisSample[]): number {
  const last = samples.length ? samples[samples.length - 1].t : 0;
  const d = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  // A saved duration shorter than the last reading would be a bug upstream;
  // trust the readings rather than throw time away.
  return Math.max(d, samples.length ? last + (d > 0 ? 0 : typicalIntervalSec(samples)) : 0);
}

export function analyzeRun(input: RunAnalysisInput): RunAnalysis {
  const samples = cleanSamples(input.samples);
  const durationSec = effectiveDuration(input.durationSec, samples);
  const tolerance = Number.isFinite(input.tolerance) && input.tolerance >= 0 ? input.tolerance : 0;
  const windows = segmentWindows(input.segments, input.durationSec);
  const points = prepare(input, samples, durationSec, windows);
  const moving = points.filter((p) => p.moving);

  const movingSec = moving.reduce((a, p) => a + p.own, 0);
  const ownedSec = points.reduce((a, p) => a + p.own, 0);
  const stoppedSec = ownedSec - movingSec;
  const noDataSec = Math.max(0, durationSec - ownedSec);

  const cad = moving.map((p) => p.cadence);
  const own = moving.map((p) => p.own);
  const avg = weightedMean(cad, own);
  const q25 = weightedQuantile(cad, own, 0.25);
  const q75 = weightedQuantile(cad, own, 0.75);

  const singleTarget =
    windows.length === 0 && input.targetCadence != null && Number.isFinite(input.targetCadence) ? input.targetCadence : null;
  const hasTarget = windows.length > 0 || singleTarget != null;
  const zone = hasTarget ? zoneTimeOf(points, tolerance) : null;

  const segments: SegmentAnalysis[] = windows.map((w) => {
    const inside = points.filter((p) => p.segmentIndex === w.index);
    const insideMoving = inside.filter((p) => p.moving);
    const a = weightedMean(
      insideMoving.map((p) => p.cadence),
      insideMoving.map((p) => p.own),
    );
    return {
      ...w,
      zone: zoneTimeOf(inside, tolerance),
      avgCadence: a == null ? null : round(a),
      movingSec: round(insideMoving.reduce((s, p) => s + p.own, 0)),
    };
  });

  // Longest in-zone streak and the number of drops below the zone. Both are
  // "runs" of readings in a row, and both are broken by anything else:
  // leaving the zone, standing still, a data gap, or having no target.
  let longestInZoneSec = 0;
  let streak = 0;
  let below = 0;
  let dropsBelow = 0;
  const endBelow = () => {
    if (below >= DROP_MIN_SEC) dropsBelow += 1;
    below = 0;
  };
  for (const p of points) {
    const z = p.moving && p.target != null ? zoneFor(p.cadence, p.target, p.tol ?? tolerance) : 'none';
    if (p.afterGap) {
      streak = 0;
      endBelow();
    }
    if (z === 'onTarget') {
      streak += p.own;
      longestInZoneSec = Math.max(longestInZoneSec, streak);
    } else {
      streak = 0;
    }
    if (z === 'tooSlow') below += p.own;
    else endBelow();
  }
  endBelow();

  return {
    hasData: moving.length > 0,
    durationSec: round(durationSec),
    movingSec: round(movingSec),
    stoppedSec: round(stoppedSec),
    noDataSec: round(noDataSec),
    sampleCount: samples.length,
    movingSampleCount: moving.length,
    zone,
    segments,
    avgCadence: avg == null ? null : round(avg),
    medianCadence: weightedQuantile(cad, own, 0.5),
    minCadence: cad.length ? Math.min(...cad) : null,
    maxCadence: cad.length ? Math.max(...cad) : null,
    typicalLow: weightedQuantile(cad, own, 0.1),
    typicalHigh: weightedQuantile(cad, own, 0.9),
    spreadIqr: q25 != null && q75 != null ? round(q75 - q25) : null,
    drift: computeDrift(points, durationSec, movingSec, windows),
    longestInZoneSec: round(longestInZoneSec),
    dropsBelow,
    pace: paceSummary(input),
    target: singleTarget,
    tolerance,
  };
}

/** The fields of a saved workout this file needs (WorkoutRecord and WorkoutSummaryParams both fit). */
export type RunLike = {
  durationSec: number;
  unit: string;
  tolerance: number;
  targetCadence?: number;
  segments?: Segment[];
  paceUnit?: 'mi' | 'km';
  targetPaceSeconds?: number;
  samples: AnalysisSample[];
  gpsDistanceMeters?: number;
};

/** Builds the analysis input from a saved workout. The sport comes from its unit ("spm" / "rpm"). */
export function inputFromRecord(record: RunLike): RunAnalysisInput {
  const sport = sportFromUnit(record.unit);
  return {
    samples: record.samples ?? [],
    durationSec: record.durationSec,
    tolerance: record.tolerance,
    targetCadence: record.targetCadence,
    segments: record.segments,
    minActiveCadence: sportConfig(sport).minActiveCadence,
    paceUnit: record.paceUnit,
    targetPaceSeconds: record.targetPaceSeconds,
    gpsDistanceMeters: record.gpsDistanceMeters,
  };
}

export function analyzeRecord(record: RunLike): RunAnalysis {
  return analyzeRun(inputFromRecord(record));
}

// ---------------------------------------------------------------------------
// Chart points: uneven readings turned into evenly spaced buckets

export type BucketState = 'moving' | 'stopped' | 'gap';
export type BucketZone = 'in' | 'below' | 'above' | 'none';

export type ChartBucket = {
  index: number;
  tStart: number;
  tEnd: number;
  /** Average moving cadence in the bucket; null when stopped or no data. */
  cadence: number | null;
  min: number | null;
  max: number | null;
  /** How many readings fell in the bucket (0 when filled in from its neighbours). */
  count: number;
  state: BucketState;
  /** Target in force at the middle of the bucket. */
  target: number | null;
  zone: BucketZone;
};

/** A stretch of the chart with one target: drawn as a band. */
export type ChartBand = { tStart: number; tEnd: number; target: number; low: number; high: number };

export type ChartSeries = {
  buckets: ChartBucket[];
  bands: ChartBand[];
  durationSec: number;
  /** Bottom and top of the chart, rounded out to a multiple of 5. */
  yMin: number;
  yMax: number;
  /** Where to print time labels, in seconds. */
  ticks: number[];
};

export const CHART_MAX_BUCKETS = 120;

/**
 * How many buckets to cut a run into. Up to 120 (plenty for a phone's
 * width), but never so many that a bucket is narrower than two readings,
 * or a steady run from a slow source would look like a dotted line.
 */
export function chooseBucketCount(durationSec: number, intervalSec = 1, maxBuckets = CHART_MAX_BUCKETS): number {
  if (!(durationSec > 0)) return 0;
  const narrowest = Math.max(1, intervalSec * 2);
  return clamp(Math.floor(durationSec / narrowest), 1, maxBuckets);
}

/**
 * Cuts the run into `bucketCount` equal slices of time and averages the
 * moving readings in each. A slice with no reading is filled in from its
 * neighbours only when those two readings are close together (no gap
 * between them); otherwise it stays a 'gap' so dropouts show as holes.
 */
export function bucketSamples(
  rawSamples: readonly AnalysisSample[],
  durationSec: number,
  bucketCount: number,
  minActiveCadence: number,
): Omit<ChartBucket, 'target' | 'zone'>[] {
  const samples = cleanSamples(rawSamples);
  if (!(durationSec > 0) || bucketCount < 1) return [];
  const width = durationSec / bucketCount;
  const lists: AnalysisSample[][] = Array.from({ length: bucketCount }, () => []);
  for (const s of samples) {
    const i = Math.min(bucketCount - 1, Math.floor(s.t / width));
    if (i >= 0) lists[i].push(s);
  }
  let cursor = 0; // index of the first sample at or after the current bucket's end
  return lists.map((list, index) => {
    const tStart = index * width;
    const tEnd = index === bucketCount - 1 ? durationSec : (index + 1) * width;
    const base = { index, tStart: round(tStart, 3), tEnd: round(tEnd, 3) };
    if (list.length > 0) {
      const moving = list.filter((s) => s.cadence >= minActiveCadence).map((s) => s.cadence);
      if (moving.length === 0) return { ...base, cadence: null, min: null, max: null, count: list.length, state: 'stopped' as const };
      return {
        ...base,
        cadence: round(mean(moving) as number),
        min: Math.min(...moving),
        max: Math.max(...moving),
        count: list.length,
        state: 'moving' as const,
      };
    }
    while (cursor < samples.length && samples[cursor].t < tEnd) cursor += 1;
    const prev = samples[cursor - 1];
    const next = samples[cursor];
    if (prev && next && next.t - prev.t <= MAX_GAP_SEC) {
      if (prev.cadence >= minActiveCadence && next.cadence >= minActiveCadence) {
        const mid = (tStart + tEnd) / 2;
        const f = next.t === prev.t ? 0 : clamp((mid - prev.t) / (next.t - prev.t), 0, 1);
        const c = round(prev.cadence + (next.cadence - prev.cadence) * f);
        return { ...base, cadence: c, min: c, max: c, count: 0, state: 'moving' as const };
      }
      return { ...base, cadence: null, min: null, max: null, count: 0, state: 'stopped' as const };
    }
    return { ...base, cadence: null, min: null, max: null, count: 0, state: 'gap' as const };
  });
}

/** Tick times for the bottom of the chart: 0 and then a round step, about 3 to 6 labels. */
export function timeTicks(durationSec: number): number[] {
  if (!(durationSec > 0)) return [0];
  const steps = [10, 15, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200];
  const step = steps.find((s) => durationSec / s <= 5) ?? 14400;
  const out: number[] = [];
  for (let t = 0; t <= durationSec + 1e-9; t += step) out.push(t);
  return out;
}

/** Everything CadenceChart needs to draw one run. */
export function chartSeries(input: RunAnalysisInput, maxBuckets = CHART_MAX_BUCKETS): ChartSeries {
  const samples = cleanSamples(input.samples);
  const durationSec = effectiveDuration(input.durationSec, samples);
  const windows = segmentWindows(input.segments, input.durationSec);
  const tolerance = Number.isFinite(input.tolerance) && input.tolerance >= 0 ? input.tolerance : 0;
  const count = chooseBucketCount(durationSec, typicalIntervalSec(samples), maxBuckets);

  const buckets: ChartBucket[] = bucketSamples(samples, durationSec, count, input.minActiveCadence).map((b) => {
    const { target, tolerance: tol } = targetAt((b.tStart + b.tEnd) / 2, input.targetCadence, windows);
    let zone: BucketZone = 'none';
    if (b.cadence != null && target != null) {
      const z = zoneFor(b.cadence, target, tol ?? tolerance);
      zone = z === 'onTarget' ? 'in' : z === 'tooSlow' ? 'below' : 'above';
    }
    return { ...b, target, zone };
  });

  const bands: ChartBand[] = [];
  if (windows.length > 0) {
    for (const w of windows) {
      const tStart = Math.min(w.startSec, durationSec);
      const tEnd = Math.min(w.endSec, durationSec);
      // No band for an easy interval: there is no zone to be in.
      if (tEnd > tStart && !w.segment.easy) {
        const tol = typeof w.segment.tolerance === 'number' && w.segment.tolerance >= 0 ? w.segment.tolerance : tolerance;
        bands.push({ tStart, tEnd, target: w.segment.target, low: w.segment.target - tol, high: w.segment.target + tol });
      }
    }
  } else if (input.targetCadence != null && Number.isFinite(input.targetCadence) && durationSec > 0) {
    bands.push({
      tStart: 0,
      tEnd: durationSec,
      target: input.targetCadence,
      low: input.targetCadence - tolerance,
      high: input.targetCadence + tolerance,
    });
  }

  const lows = [...buckets.map((b) => b.min), ...bands.map((b) => b.low)].filter((v): v is number => v != null);
  const highs = [...buckets.map((b) => b.max), ...bands.map((b) => b.high)].filter((v): v is number => v != null);
  let yMin = lows.length ? Math.floor((Math.min(...lows) - 2) / 5) * 5 : 0;
  let yMax = highs.length ? Math.ceil((Math.max(...highs) + 2) / 5) * 5 : 10;
  if (yMin < 0) yMin = 0;
  if (yMax <= yMin) yMax = yMin + 10;

  return { buckets, bands, durationSec: round(durationSec), yMin, yMax, ticks: timeTicks(durationSec) };
}
