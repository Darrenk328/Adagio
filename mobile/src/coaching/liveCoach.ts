// The live coach for 2.0: one place that listens to up to three signals
// (cadence, pace, heart rate) and decides which ONE short cue, if any, the
// runner hears right now.
//
// Why this exists: with three signals each allowed to speak, a runner could
// get "speed up", "heart rate high", "pace is slow" within ten seconds. So
// every signal still makes up its own mind using the existing
// cadenceCoach.ts rules (3 readings in a row off target, 2 in a row to be
// "back"), but only this file is allowed to let a cue out, and it lets out
// at most one every 25 seconds.
//
// It is a pure function: old state + reading + settings + the time go in,
// new state + maybe a cue come out. Nothing is changed in place, there are
// no timers and no clock, so whole runs can be replayed in tests.
//
// Not medical: the heart-rate cue is a comfort cue ("ease off"), not a
// health warning. See zones.ts for the wording rules.

import {
  BACK_ON_TARGET_READINGS,
  MIN_CUE_INTERVAL_MS,
  PACE_TOLERANCE_SEC,
  coachReading,
  initialCoachState,
  resetStreaks,
  type CoachCue,
  type CoachMetric,
  type CoachState,
} from '../cadence/cadenceCoach';
import { sportConfig, type Sport } from '../sport/sport';
import { isPlausibleHr } from './zones';

// ---------------------------------------------------------------------------
// Settings

/** Default time between cues. */
export const DEFAULT_MIN_GAP_MS = 25_000;
/** The gap can be set lower than the default, but never lower than this. */
export const HARD_MIN_GAP_MS = 20_000;
/** No cues at all this soon after the start: people are still settling in. */
export const DEFAULT_WARMUP_MS = 60_000;
/**
 * The same off-target cue may be given this many times; after that it stays
 * quiet until something changes (the signal comes back into range, or goes
 * off the other way).
 */
export const DEFAULT_MAX_REPEATS = 2;
/** Every cue must be this short so it can be said in one breath. */
export const MAX_CUE_WORDS = 8;

export type SignalId = 'heartRate' | 'cadence' | 'pace';

export type LiveCueId =
  | 'hr.high'
  | 'hr.low'
  | 'hr.inZone'
  | 'cadence.faster'
  | 'cadence.slower'
  | 'cadence.onTarget'
  | 'pace.faster'
  | 'pace.slower'
  | 'pace.onTarget';

export type LiveCue = {
  /** Stable name, used for counting cues on the phone (nothing is sent anywhere). */
  id: LiveCueId;
  signal: SignalId;
  /**
   * The same three kinds the app already understands, so haptics, the cue
   * banner and Pulse Mode keep working: 'faster' = do more, 'slower' = do
   * less (heart rate too high is 'slower'), 'onTarget' = back in range.
   */
  kind: CoachCue;
  /** What to say or show. Never more than MAX_CUE_WORDS words. */
  text: string;
  atMs: number;
};

export type LiveCoachConfig = {
  /** Leave a signal out and it is simply ignored. Cadence only = today's behaviour. */
  cadence?: { target: number; tolerance: number; /** Below this = standing / coasting: no cues. */ minActive?: number };
  /** Seconds per mile or km (same unit for both numbers). */
  pace?: { targetSeconds: number; toleranceSeconds?: number };
  /** The target zone as beats per minute (see hrTargetRange in zones.ts). */
  heartRate?: { lowBpm: number; highBpm: number; /** Also cue when under the zone. Off by default. */ cueWhenBelow?: boolean };
  /** Time between cues. Default 25 s; values under 20 s are raised to 20 s. */
  minGapMs?: number;
  /** Quiet time at the start. Default 60 s. */
  warmupMs?: number;
  /** Default 2. */
  maxRepeats?: number;
  /** Picks running or cycling words. Default 'run'. */
  sport?: Sport;
  /** Replace any cue's words (still must be MAX_CUE_WORDS or fewer). */
  texts?: Partial<Record<LiveCueId, string>>;
  /**
   * False: never ask for more (no cadence or pace "faster" cue). Gentle
   * activities that must not push, such as Recovery, set this. Default true.
   */
  allowFaster?: boolean;
};

/** One step's worth of new readings. */
export type LiveReading = {
  /**
   * For each signal:
   *   a number  = a NEW reading arrived,
   *   null      = the signal is lost right now (its streaks start over),
   *   undefined = nothing new since the last step (nothing changes).
   */
  cadence?: number | null;
  paceSeconds?: number | null;
  heartRateBpm?: number | null;
  /** True while the workout is paused: no cues, and all streaks start over. */
  paused?: boolean;
};

export type LiveCoachState = {
  /** Time of the first step; the warm-up is counted from here. */
  startedAtMs: number | null;
  lastCueAtMs: number | null;
  lastCueId: LiveCueId | null;
  /**
   * How many times each off-target cue has been given since its signal was
   * last in range. This is what stops nagging.
   */
  repeats: Partial<Record<LiveCueId, number>>;
  /** Each signal's own streak counters (the cadenceCoach.ts state). */
  signals: Record<SignalId, CoachState>;
  /** The latest heart-rate reading was above the zone. */
  hrAbove: boolean;
  /** How many of each cue were given this workout. Stays on the phone. */
  counts: Partial<Record<LiveCueId, number>>;
};

export function initialLiveCoachState(startedAtMs: number | null = null): LiveCoachState {
  return {
    startedAtMs,
    lastCueAtMs: null,
    lastCueId: null,
    repeats: {},
    signals: { heartRate: initialCoachState(), cadence: initialCoachState(), pace: initialCoachState() },
    hrAbove: false,
    counts: {},
  };
}

// ---------------------------------------------------------------------------
// Words

const SHARED_TEXT = {
  'hr.high': 'Heart rate is above your zone. Ease off.',
  'hr.low': 'Heart rate is below your zone.',
  'hr.inZone': 'Heart rate back in your zone.',
  'pace.faster': 'Pick up the pace a bit.',
  'pace.slower': 'Ease off the pace a bit.',
  'pace.onTarget': 'Pace back on target.',
} as const;

/**
 * The words for a cue. With cadence as the only "how fast" signal the
 * cadence cues use the sport's existing words (exactly what the app says
 * today). When pace is coached too, cadence cues talk about steps instead,
 * so "pick up the pace" can only ever mean pace.
 */
export function cueText(id: LiveCueId, config: LiveCoachConfig = {}): string {
  const custom = config.texts?.[id];
  if (custom) return custom;
  const sport = config.sport ?? 'run';
  const words = sportConfig(sport).spokenCues;
  switch (id) {
    case 'cadence.faster':
      return sport === 'bike' || !config.pace ? words.faster : 'Quicker, shorter steps.';
    case 'cadence.slower':
      return sport === 'bike' || !config.pace ? words.slower : 'Slow your steps a little.';
    case 'cadence.onTarget':
      return config.pace || config.heartRate ? 'Cadence back on target.' : words.onTarget;
    default:
      return SHARED_TEXT[id];
  }
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** How many times a cue has been given so far. */
export function cueCount(state: LiveCoachState, id: LiveCueId): number {
  return state.counts[id] ?? 0;
}

/** The gap really used: the configured one, but never under the hard minimum. */
export function effectiveGapMs(config: LiveCoachConfig): number {
  const g = config.minGapMs;
  return Math.max(HARD_MIN_GAP_MS, typeof g === 'number' && Number.isFinite(g) ? g : DEFAULT_MIN_GAP_MS);
}

// ---------------------------------------------------------------------------
// Turning readings into "value vs target" (CoachMetric, as in cadenceCoach.ts)

type MetricResult = CoachMetric | null | undefined; // null = lost, undefined = nothing new / not coached

function cadenceMetric(reading: LiveReading, config: LiveCoachConfig): MetricResult {
  const c = config.cadence;
  if (!c || !Number.isFinite(c.target)) return undefined;
  if (reading.cadence === undefined) return undefined;
  const v = reading.cadence;
  const minActive = c.minActive ?? sportConfig(config.sport ?? 'run').minActiveCadence;
  if (v === null || !Number.isFinite(v) || v < minActive) return null;
  return { value: v, target: c.target, tolerance: c.tolerance };
}

function paceMetric(reading: LiveReading, config: LiveCoachConfig): MetricResult {
  const p = config.pace;
  if (!p || !Number.isFinite(p.targetSeconds) || p.targetSeconds <= 0) return undefined;
  if (reading.paceSeconds === undefined) return undefined;
  const v = reading.paceSeconds;
  if (v === null || !Number.isFinite(v) || v <= 0) return null;
  // Negated, as useWorkoutEngine does, so "below target" always means "speed up".
  return { value: -v, target: -p.targetSeconds, tolerance: p.toleranceSeconds ?? PACE_TOLERANCE_SEC };
}

function heartRateMetric(reading: LiveReading, config: LiveCoachConfig): MetricResult {
  const h = config.heartRate;
  if (!h || !Number.isFinite(h.lowBpm) || !Number.isFinite(h.highBpm) || h.highBpm < h.lowBpm) return undefined;
  if (reading.heartRateBpm === undefined) return undefined;
  const v = reading.heartRateBpm;
  if (!isPlausibleHr(v)) return null;
  // A low–high zone is the same thing as "middle ± half the width".
  return { value: v, target: (h.lowBpm + h.highBpm) / 2, tolerance: (h.highBpm - h.lowBpm) / 2 };
}

// ---------------------------------------------------------------------------
// The step

type Proposal = {
  signal: SignalId;
  kind: CoachCue;
  id: LiveCueId;
  /** Smaller = more important. */
  rank: number;
  /** The signal's state if this cue is NOT let out. */
  ifHeld: CoachState;
  /** The signal's state if it IS let out. */
  ifSpoken: CoachState;
};

function cueIdFor(signal: SignalId, kind: CoachCue): LiveCueId {
  if (signal === 'heartRate') return kind === 'slower' ? 'hr.high' : kind === 'faster' ? 'hr.low' : 'hr.inZone';
  return `${signal}.${kind}` as LiveCueId;
}

/**
 * Priority, most important first:
 *   0  heart rate above the zone (the one cue about easing off for comfort)
 *   1  cadence off target (what Adagio is for)
 *   2  pace off target
 *   3  heart rate below the zone (only if switched on)
 *   4+ "back on target" cues, in the same signal order
 */
function rankFor(signal: SignalId, kind: CoachCue): number {
  if (kind === 'onTarget') return signal === 'heartRate' ? 4 : signal === 'cadence' ? 5 : 6;
  if (signal === 'heartRate') return kind === 'slower' ? 0 : 3;
  return signal === 'cadence' ? 1 : 2;
}

/**
 * Feeds one signal's reading to the existing cadenceCoach rules and reports
 * what it would like to say. The per-signal 25 s limiter inside coachReading
 * is held open here (lastCueAt is wound back), because the spacing across
 * ALL signals is decided once, in coachStep.
 */
function proposeFor(signal: SignalId, before: CoachState, metric: CoachMetric, nowMs: number): { after: CoachState; proposal: Proposal | null } {
  const work: CoachState = { ...before, lastCueAt: nowMs - MIN_CUE_INTERVAL_MS };
  const kind = coachReading(work, metric.value, metric.target, metric.tolerance, nowMs);
  if (!kind) return { after: { ...work, lastCueAt: before.lastCueAt }, proposal: null };
  // If the cue is held back, the signal must not believe it spoke: keep
  // counting the streak so it asks again on the next reading.
  const ifHeld: CoachState =
    kind === 'onTarget'
      ? { ...before, driftCount: 0, inRangeCount: before.inRangeCount + 1, awaitingReturn: true }
      : { ...before, driftCount: before.driftCount + 1, inRangeCount: 0 };
  return {
    after: ifHeld,
    proposal: { signal, kind, id: cueIdFor(signal, kind), rank: rankFor(signal, kind), ifHeld, ifSpoken: { ...work } },
  };
}

export type CoachStepResult = { state: LiveCoachState; cue: LiveCue | null };

/**
 * One step of the live coach. Call it every time any signal has a new
 * reading (and when the workout pauses). Returns the new state and at most
 * one cue. Never changes `state`.
 */
export function coachStep(state: LiveCoachState | null | undefined, reading: LiveReading, config: LiveCoachConfig, nowMs: number): CoachStepResult {
  const prev = state ?? initialLiveCoachState();
  const next: LiveCoachState = {
    ...prev,
    startedAtMs: prev.startedAtMs ?? nowMs,
    signals: { heartRate: { ...prev.signals.heartRate }, cadence: { ...prev.signals.cadence }, pace: { ...prev.signals.pace } },
    counts: { ...prev.counts },
    repeats: { ...prev.repeats },
  };

  if (reading.paused) {
    for (const s of Object.values(next.signals)) resetStreaks(s);
    return { state: next, cue: null };
  }

  const metrics: Record<SignalId, MetricResult> = {
    heartRate: heartRateMetric(reading, config),
    cadence: cadenceMetric(reading, config),
    pace: paceMetric(reading, config),
  };

  const proposals: Proposal[] = [];
  for (const signal of ['heartRate', 'cadence', 'pace'] as const) {
    const metric = metrics[signal];
    if (metric === undefined) continue;
    if (metric === null) {
      resetStreaks(next.signals[signal]);
      if (signal === 'heartRate') next.hrAbove = false;
      continue;
    }
    if (signal === 'heartRate') next.hrAbove = metric.value > metric.target + metric.tolerance;
    const { after, proposal } = proposeFor(signal, next.signals[signal], metric, nowMs);
    next.signals[signal] = after;
    if (proposal) proposals.push(proposal);
  }

  // "Something changed" for the no-nagging rule: a signal that has been back
  // in range for a couple of readings may be cued about again later.
  for (const signal of ['heartRate', 'cadence', 'pace'] as const) {
    if (next.signals[signal].inRangeCount >= BACK_ON_TARGET_READINGS) {
      delete next.repeats[cueIdFor(signal, 'faster')];
      delete next.repeats[cueIdFor(signal, 'slower')];
    }
  }

  const startedAt = next.startedAtMs as number;
  const warmupMs = config.warmupMs ?? DEFAULT_WARMUP_MS;
  const maxRepeats = config.maxRepeats ?? DEFAULT_MAX_REPEATS;
  const mayCueNow =
    nowMs - startedAt >= warmupMs && (next.lastCueAtMs == null || nowMs - next.lastCueAtMs >= effectiveGapMs(config));

  const allowed = (p: Proposal): boolean => {
    if (!mayCueNow) return false;
    if (p.id === 'hr.low' && !config.heartRate?.cueWhenBelow) return false;
    // Activities that never push (see safety/safety.ts).
    if (config.allowFaster === false && p.kind === 'faster' && p.signal !== 'heartRate') return false;
    // Never say "speed up" while heart rate is above the zone.
    if (next.hrAbove && p.kind === 'faster' && p.signal !== 'heartRate') return false;
    // No nagging: the same off-target cue at most maxRepeats times until something changes.
    if (p.kind !== 'onTarget' && (next.repeats[p.id] ?? 0) >= maxRepeats) return false;
    return true;
  };

  const chosen = proposals.filter(allowed).sort((a, b) => a.rank - b.rank)[0];
  if (!chosen) return { state: next, cue: null };

  next.signals[chosen.signal] = { ...chosen.ifSpoken, lastCueAt: nowMs };
  if (chosen.kind !== 'onTarget') {
    next.repeats[chosen.id] = (next.repeats[chosen.id] ?? 0) + 1;
    // Going off the other way is a change too.
    delete next.repeats[cueIdFor(chosen.signal, chosen.kind === 'faster' ? 'slower' : 'faster')];
  }
  next.lastCueId = chosen.id;
  next.lastCueAtMs = nowMs;
  next.counts[chosen.id] = (next.counts[chosen.id] ?? 0) + 1;
  return {
    state: next,
    cue: { id: chosen.id, signal: chosen.signal, kind: chosen.kind, text: cueText(chosen.id, config), atMs: nowMs },
  };
}

/** Every cue id, for tests and for building a settings list. */
export const ALL_CUE_IDS: readonly LiveCueId[] = [
  'hr.high',
  'hr.low',
  'hr.inZone',
  'cadence.faster',
  'cadence.slower',
  'cadence.onTarget',
  'pace.faster',
  'pace.slower',
  'pace.onTarget',
];
