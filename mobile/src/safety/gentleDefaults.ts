// ============================================================================
// GENTLE DEFAULTS: every number that decides how gently Adagio treats
// older and recovering users lives in this one file.
//
// STATUS: MUST be reviewed by a licensed physical therapist before release.
//
// Nobody on the team is medically qualified. These values were chosen to be
// cautious (short sessions, wide comfortable ranges, slow optional
// progression, cues far apart) and are placeholders until a physical
// therapist has reviewed them. Do not copy a number from here into another
// file: import it, so the review covers everything.
//
// Rules these numbers serve (docs/DIRECTION-2.0.md, section 3):
//   - Every target starts from the person's own measured comfortable rhythm.
//   - Going faster is small, optional and chosen by the person.
//   - There is a ceiling the person sets; no target or cue ever goes above it.
//   - Gentle cues come no more often than every 45 to 60 seconds.
//   - Adagio is a wellness app. Nothing here is a medical recommendation.
// ============================================================================

/** Time between coaching cues in gentle activities. The spec allows 45 to 60 s. */
export const GENTLE_CUE_GAP_MS = 50_000;
/** The band the cue gap must stay in, checked by a test. */
export const GENTLE_CUE_GAP_LIMITS_MS = { min: 45_000, max: 60_000 } as const;

/** No coaching cues this soon after a gentle session starts: time to settle in. */
export const GENTLE_QUIET_START_MS = 90_000;

/** The same "ease off" or "a little quicker" cue is given at most this many times in a row. */
export const GENTLE_MAX_REPEATS = 1;

/** A kind word after this long moving steadily in the comfortable range. */
export const ENCOURAGEMENT_EVERY_MS = 180_000;

/** Comfortable-pace calibration: "Walk normally for 2 minutes." */
export const CALIBRATION = {
  durationSec: 120,
  /** The first part is left out: people start slow and settle. */
  settleSec: 20,
  /** Fewer usable readings than this and Adagio asks the person to try again. */
  minReadings: 10,
} as const;

/** An optional "gentle nudge" above the comfortable rhythm, in the activity's own unit. */
export const NUDGE = {
  /** Off unless the person chooses one. */
  default: 0,
  choices: [0, 2, 3, 5] as readonly number[],
  max: 5,
} as const;

export type RhythmDefaults = {
  /** Targets outside this are refused (almost certainly a typing mistake, or too much). */
  range: { min: number; max: number };
  /** Used only until the person has measured their own comfortable rhythm. */
  uncalibratedTarget: number;
  /** How far from the target still counts as "in your comfortable range". */
  tolerance: number;
  /** The ceiling starts this far above the comfortable rhythm; the person can change it. */
  ceilingAboveComfortable: number;
  /** Below this the person has stopped; no cues. */
  minActive: number;
  /** Whether a "a little quicker" cue is ever given. */
  allowQuickerCue: boolean;
  /** Whether the optional nudge is offered at all. */
  allowNudge: boolean;
};

/** Walking: steps per minute. */
export const WALK: RhythmDefaults = {
  range: { min: 50, max: 140 },
  uncalibratedTarget: 100,
  tolerance: 8,
  ceilingAboveComfortable: 10,
  minActive: 30,
  allowQuickerCue: true,
  allowNudge: true,
};

/** Recovery walking: slower, wider, and never asked to go quicker. */
export const RECOVERY: RhythmDefaults = {
  range: { min: 30, max: 115 },
  uncalibratedTarget: 80,
  tolerance: 10,
  ceilingAboveComfortable: 5,
  minActive: 20,
  allowQuickerCue: false,
  allowNudge: false,
};

/** Gentle cycling: pedal turns per minute. */
export const CYCLE_GENTLE: RhythmDefaults = {
  range: { min: 40, max: 90 },
  uncalibratedTarget: 60,
  tolerance: 8,
  ceilingAboveComfortable: 10,
  minActive: 20,
  allowQuickerCue: true,
  allowNudge: true,
};
/** The gentle pedal-speed range suggested on the cycling setup screen. */
export const CYCLE_GENTLE_SUGGESTED = { min: 50, max: 70 } as const;

/** Swimming: strokes per minute (each arm pull counts, as the watch counts them). */
export const SWIM = {
  range: { min: 10, max: 80 },
  /** 0 = no target: just count. The default, until the swimmer has a swim to go on. */
  defaultTarget: 0,
  /** No new strokes for this long means resting at the wall. */
  restAfterIdleSec: 8,
  poolLengths: [
    { label: '25 metres', meters: 25 },
    { label: '50 metres', meters: 50 },
    { label: '25 yards', meters: 22.86 },
  ],
  restIntervalSec: { default: 30, min: 10, max: 180 },
} as const;

/** Strength tempo: seconds for each part of one repetition. */
export const STRENGTH = {
  /** 3 seconds lowering, 1 second pause, 1 second lifting. */
  defaultTempo: { lowerSec: 3, pauseSec: 1, liftSec: 1 },
  phaseLimitsSec: { min: 0, max: 8 },
  sets: { default: 2, min: 1, max: 5 },
  reps: { default: 8, min: 3, max: 15 },
  restSec: { default: 60, min: 20, max: 180 },
} as const;

/** Recovery mode session lengths, in minutes. Sample content until a PT reviews it. */
export const RECOVERY_SESSIONS = {
  walkMinutes: { min: 3, max: 10, default: 3 },
  chairMinutes: { min: 3, max: 10, default: 5 },
} as const;

/** How slowly plans grow. */
export const PROGRESSION = {
  /** "Build to a daily 20-minute walk": start here… */
  walkStartMinutes: 5,
  /** …finish here… */
  walkGoalMinutes: 20,
  /** …adding no more than this each week. */
  walkAddMinutesPerWeek: 2,
  /** Rest days are part of every plan. */
  minRestDaysPerWeek: 2,
  /**
   * The most a gentle plan may add to a session from one week to the next,
   * in minutes. A step up is only ever offered, never applied by itself:
   * the person has to say yes.
   */
  maxAddMinutesPerWeek: { walk: 2, recovery: 1, cycle: 3, mix: 2 },
  /** A session only counts towards a plan once it is at least this long. */
  minCountedSessionSec: 60,
} as const;

/** The optional heart-rate limit is whatever the person types, kept inside this. */
export const HEART_RATE_LIMIT_RANGE = { min: 80, max: 200 } as const;
