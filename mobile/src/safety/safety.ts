// The safety rules as plain functions (docs/DIRECTION-2.0.md, section 3).
// Every number comes from gentleDefaults.ts. Nothing here knows about
// React, so each rule has a test (see __tests__/safety.test.ts), and the
// rules cannot be switched off from a screen.
//
//   1. Never push past comfortable: targets start from the person's own
//      measured rhythm; the optional nudge is small; nothing exceeds the
//      ceiling the person set.
//   2. Gentle coaching: kind words, far apart.
//   3. Heart-rate limit (optional): only ever "ease off". No interpretation.

import { ACTIVITIES, type ActivityCoachWords, type ActivityId, type CoachingStyle, type SafetyProfile } from '../activity/activity';
import { GENTLE_CUES } from './copy';
import * as gentle from './gentleDefaults';

/** What one session is coached with: the activity's row, or its gentle version. */
export type SessionCoaching = {
  activity: ActivityId;
  style: CoachingStyle;
  safety: SafetyProfile;
  words: ActivityCoachWords;
  range: { min: number; max: number };
  defaultTarget: number;
  tolerance: number;
  minActive: number;
};

/**
 * Cycling is the one activity with both styles: a standard ride, or a
 * gentle one (recovery and older riders) with its own slower range.
 * Everything else has the style in its table row.
 */
export function sessionCoaching(id: ActivityId, options: { gentle?: boolean } = {}): SessionCoaching {
  const a = ACTIVITIES[id];
  if (id === 'cycle' && options.gentle) {
    const d = gentle.CYCLE_GENTLE;
    return {
      activity: id,
      style: 'gentle',
      safety: {
        cueGapMs: gentle.GENTLE_CUE_GAP_MS,
        quietStartMs: gentle.GENTLE_QUIET_START_MS,
        maxRepeats: gentle.GENTLE_MAX_REPEATS,
        allowQuickerCue: d.allowQuickerCue,
        allowNudge: d.allowNudge,
        ceilingAboveComfortable: d.ceilingAboveComfortable,
        requiresAcknowledgement: false,
        unwellButton: false,
      },
      words: {
        spokenCues: { faster: GENTLE_CUES.quicker, slower: GENTLE_CUES.pedalSlower, onTarget: GENTLE_CUES.backInRange },
        bannerTitles: { faster: 'A little quicker', slower: 'Ease off', onTarget: 'Great rhythm' },
        zoneWords: { onTarget: 'Comfortable', tooSlow: 'A little quicker', tooFast: 'Ease off' },
      },
      range: d.range,
      defaultTarget: d.uncalibratedTarget,
      tolerance: d.tolerance,
      minActive: d.minActive,
    };
  }
  return {
    activity: id,
    style: a.coachingStyle,
    safety: a.safety,
    words: a.words,
    range: { min: a.defaultRange[0], max: a.defaultRange[1] },
    defaultTarget: a.defaultTarget,
    tolerance: a.defaultTolerance,
    minActive: a.minActive,
  };
}

/** What the person has told Adagio about their own rhythm for one activity. */
export type RhythmChoice = {
  /** Their measured comfortable rhythm, or null if they have not measured it yet. */
  comfortable: number | null;
  /** The optional nudge above comfortable they picked (0 = stay at comfortable). */
  nudge: number;
  /** The ceiling they set, or null to use the default (comfortable + a little). */
  ceiling: number | null;
};

export const NO_CHOICE: RhythmChoice = { comfortable: null, nudge: 0, ceiling: null };

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** The nudge really used: one of the small allowed steps, never more than the maximum, 0 where nudges are not offered. */
export function allowedNudge(coaching: SessionCoaching, nudge: number): number {
  if (!coaching.safety.allowNudge || !Number.isFinite(nudge) || nudge <= 0) return 0;
  return Math.min(Math.round(nudge), gentle.NUDGE.max);
}

/** The ceiling really used: what the person set (kept inside the activity's range), or comfortable plus the default margin. */
export function ceilingFor(coaching: SessionCoaching, choice: RhythmChoice): number {
  const { range } = coaching;
  if (choice.ceiling != null && Number.isFinite(choice.ceiling)) return clamp(Math.round(choice.ceiling), range.min, range.max);
  const base = choice.comfortable ?? coaching.defaultTarget;
  return clamp(Math.round(base + coaching.safety.ceilingAboveComfortable), range.min, range.max);
}

/**
 * The target for a gentle session: the person's comfortable rhythm, plus
 * the small nudge they chose (if any), and never above their ceiling.
 */
export function comfortableTarget(coaching: SessionCoaching, choice: RhythmChoice): number {
  const base = choice.comfortable != null && Number.isFinite(choice.comfortable) ? choice.comfortable : coaching.defaultTarget;
  const wanted = clamp(Math.round(base + allowedNudge(coaching, choice.nudge)), coaching.range.min, coaching.range.max);
  return Math.min(wanted, ceilingFor(coaching, choice));
}

/**
 * The last line of defence, used by the workout engine on EVERY target it
 * is about to coach or send to a watch: with a ceiling set, the target is
 * never above it, whatever a plan, a preset or a typing mistake asked for.
 */
export function capToCeiling(target: number | undefined, ceiling: number | null | undefined): number | undefined {
  if (target == null || ceiling == null || !Number.isFinite(ceiling)) return target;
  return Math.min(target, ceiling);
}

/** What the live coach (coaching/liveCoach.ts) is given for a session. */
export type CoachSettings = {
  minGapMs: number;
  warmupMs: number;
  maxRepeats: number;
  allowFaster: boolean;
  /** Words for the heart-rate cues; undefined = the coach's own. */
  heartRateTexts?: { high: string; inZone: string };
};

export function coachSettings(coaching: SessionCoaching): CoachSettings {
  const gentleStyle = coaching.style === 'gentle';
  return {
    minGapMs: coaching.safety.cueGapMs,
    warmupMs: coaching.safety.quietStartMs,
    maxRepeats: coaching.safety.maxRepeats,
    allowFaster: coaching.safety.allowQuickerCue,
    ...(gentleStyle ? { heartRateTexts: { high: GENTLE_CUES.heartRateHigh, inZone: GENTLE_CUES.heartRateFine } } : {}),
  };
}

/** The optional heart-rate limit, kept inside a sensible range. Null or rubbish = no limit. */
export function cleanHeartRateLimit(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const { min, max } = gentle.HEART_RATE_LIMIT_RANGE;
  if (n < min || n > max) return null;
  return Math.round(n);
}

// ---------------------------------------------------------------------------
// Encouragement: a kind word now and then while things are going well.

export type EncouragementState = {
  /** When the person last came into their comfortable range (null = not in it). */
  steadySinceMs: number | null;
  /** When Adagio last said anything at all (a cue or a kind word). */
  lastSpokenMs: number | null;
  /** Which of the kind words is next. */
  next: number;
};

export function initialEncouragement(): EncouragementState {
  return { steadySinceMs: null, lastSpokenMs: null, next: 0 };
}

/**
 * Call on every reading of a gentle session. Returns a kind word when the
 * person has been steady for a while and nothing has been said recently.
 * Never changes `state`.
 */
export function encouragementStep(
  state: EncouragementState,
  input: { inRange: boolean; nowMs: number; /** A coaching cue was just given: start the wait again. */ cueJustGiven?: boolean },
  coaching: SessionCoaching,
  /** The kind words to choose from. Default: the tone in use. */
  words: readonly string[] = GENTLE_CUES.encouragement,
): { state: EncouragementState; text: string | null } {
  const next: EncouragementState = { ...state };
  if (input.cueJustGiven) next.lastSpokenMs = input.nowMs;
  if (!input.inRange) {
    next.steadySinceMs = null;
    return { state: next, text: null };
  }
  if (next.steadySinceMs == null) next.steadySinceMs = input.nowMs;
  const steadyFor = input.nowMs - next.steadySinceMs;
  const quietFor = next.lastSpokenMs == null ? Infinity : input.nowMs - next.lastSpokenMs;
  if (steadyFor < gentle.ENCOURAGEMENT_EVERY_MS || quietFor < Math.max(coaching.safety.cueGapMs, gentle.ENCOURAGEMENT_EVERY_MS)) {
    return { state: next, text: null };
  }
  // The minimal tone has no kind words: it stays quiet while all is well.
  if (words.length === 0) return { state: next, text: null };
  const text = words[next.next % words.length];
  next.next += 1;
  next.lastSpokenMs = input.nowMs;
  next.steadySinceMs = input.nowMs;
  return { state: next, text };
}
