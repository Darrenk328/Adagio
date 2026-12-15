// The Activity model (2.0 "Move Your Way"). Adagio used to coach one thing,
// a runner's cadence. Now a "rhythm" can be steps, pedal turns, swim
// strokes or the phases of a strength rep, and each kind of movement is one
// row in the table below. Coaching, the beat, haptics, plans, history and
// analysis read this table instead of assuming a run.
//
// Running is one Activity, and it must behave exactly as it did: its row
// is built from the old sport table (sport.ts) unchanged, and
// __tests__/runBehaviourLock.test.ts fails if a runner would notice a
// difference.
//
// Pure data and functions (no React), so Jest can test it.

import * as gentle from '../safety/gentleDefaults';
import { GENTLE_CUES } from '../safety/copy';
import { SPORT_CONFIG, type Sport, type SportCue, type SportZone } from '../sport/sport';

export type ActivityId = 'walk' | 'run' | 'cycle' | 'swim' | 'strength' | 'recovery';

/** Home and onboarding list them in this order: Walk first. */
export const ACTIVITY_ORDER: readonly ActivityId[] = ['walk', 'cycle', 'swim', 'strength', 'run', 'recovery'];

/** Where a rhythm can come from. */
export type RhythmSource =
  | 'appleWatch' // the Watch's own step count
  | 'phone' // the iPhone's motion sensors (HealthKit workout)
  | 'garmin' // the Adagio Connect IQ app
  | 'footpod' // a Bluetooth running sensor
  | 'bikeSensor' // a Bluetooth Cycling Speed and Cadence sensor on the crank
  | 'phoneOnLeg' // an estimate from the phone's accelerometer, strapped to a leg
  | 'swimStrokes' // stroke counts from a watch in the water
  | 'manualTempo'; // no sensor: the person picks the tempo and follows it

/** How firmly an activity is coached. */
export type CoachingStyle = 'standard' | 'gentle';

/** The limits that protect older and recovering users. Values come from safety/gentleDefaults.ts. */
export type SafetyProfile = {
  /** At least this long between coaching cues. */
  cueGapMs: number;
  /** No cues this soon after starting. */
  quietStartMs: number;
  /** The same off-target cue at most this many times until something changes. */
  maxRepeats: number;
  /** False: the coach never asks the person to go quicker. */
  allowQuickerCue: boolean;
  /** False: the optional "gentle nudge" above comfortable is not offered. */
  allowNudge: boolean;
  /** The ceiling starts this far above the comfortable rhythm (the person can change it). */
  ceilingAboveComfortable: number;
  /** The first-time "I've checked with my doctor or physical therapist" checkbox. */
  requiresAcknowledgement: boolean;
  /** Show the "Feeling unwell? Stop now" button during a session. */
  unwellButton: boolean;
};

/** The three coaching cues, the zone words and the banner titles for an activity. */
export type ActivityCoachWords = {
  spokenCues: Record<SportCue, string>;
  bannerTitles: Record<SportCue, string>;
  zoneWords: Record<SportZone, string>;
};

export interface Activity {
  id: ActivityId;
  /** "Walking" */
  name: string;
  /** Plain words, never jargon: "steps per minute". */
  rhythmUnit: string;
  rhythmSources: readonly RhythmSource[];
  /** How songs are fitted to the rhythm. 'halfOrDouble': a song may also be felt at half or double speed. */
  musicMatching: 'bpm' | 'halfOrDouble' | 'none';
  coachingStyle: CoachingStyle;
  safety: SafetyProfile;
  /** [min, max] a target may be, in the rhythm unit. */
  defaultRange: [number, number];

  // ---- Beyond the direction's minimum: what the screens and the engine need ----

  /** "walk": for "Start walk", "End walk?". */
  noun: string;
  /** Button text: "Start walk". */
  startLabel: string;
  /** One friendly line under the name on the picker. */
  tagline: string;
  /** Short unit after a number: "steps/min". Explained on first use, never "SPM". */
  shortUnit: string;
  /** How the number is explained the first time it appears. */
  unitExplained: string;
  /** Used until the person has measured their own comfortable rhythm. */
  defaultTarget: number;
  defaultTolerance: number;
  /** Below this the person has stopped (or is coasting): no cues. */
  minActive: number;
  words: ActivityCoachWords;
  /** Ionicons names. */
  icon: string;
  iconOutline: string;
  /**
   * How a session of this activity runs:
   *   'rhythm': the workout engine (live rhythm against a target),
   *   'watchSwim': on the watch, in the water; the phone shows the result,
   *   'tempo': the strength rep metronome.
   */
  session: 'rhythm' | 'watchSwim' | 'tempo';
  /** The older sport table row this activity uses for bike/run-only code (song matching maths, Strava, TCX). */
  engineSport: Sport;
  /** The unit string saved in history and passed between screens since 1.0 ('spm' | 'rpm'). */
  storedUnit: 'spm' | 'rpm';
  /** A comfortable-pace calibration makes sense for this activity. */
  calibrates: boolean;
  /** Still being tested: shows a "beta" tag. */
  beta: boolean;
};

const STANDARD_SAFETY: SafetyProfile = {
  // Exactly the 2.0 live coach's defaults (coaching/liveCoach.ts), so running does not change.
  cueGapMs: 25_000,
  quietStartMs: 60_000,
  maxRepeats: 2,
  allowQuickerCue: true,
  allowNudge: true,
  ceilingAboveComfortable: 0,
  requiresAcknowledgement: false,
  unwellButton: false,
};

function gentleSafety(d: gentle.RhythmDefaults, extra: Partial<SafetyProfile> = {}): SafetyProfile {
  return {
    cueGapMs: gentle.GENTLE_CUE_GAP_MS,
    quietStartMs: gentle.GENTLE_QUIET_START_MS,
    maxRepeats: gentle.GENTLE_MAX_REPEATS,
    allowQuickerCue: d.allowQuickerCue,
    allowNudge: d.allowNudge,
    ceilingAboveComfortable: d.ceilingAboveComfortable,
    requiresAcknowledgement: false,
    unwellButton: false,
    ...extra,
  };
}

const GENTLE_WORDS: ActivityCoachWords = {
  spokenCues: { faster: GENTLE_CUES.quicker, slower: GENTLE_CUES.easeOff, onTarget: GENTLE_CUES.backInRange },
  bannerTitles: { faster: 'A little quicker', slower: 'Ease off', onTarget: 'Great rhythm' },
  zoneWords: { onTarget: 'Comfortable', tooSlow: 'A little quicker', tooFast: 'Ease off' },
};

/** Recovery never asks for more: the "quicker" words are the steady ones. */
const RECOVERY_WORDS: ActivityCoachWords = {
  spokenCues: { faster: GENTLE_CUES.steady, slower: GENTLE_CUES.easeOff, onTarget: GENTLE_CUES.backInRange },
  bannerTitles: { faster: 'Nice and steady', slower: 'Ease off', onTarget: 'Great rhythm' },
  zoneWords: { onTarget: 'Comfortable', tooSlow: 'Nice and steady', tooFast: 'Ease off' },
};

function wordsOf(sport: Sport): ActivityCoachWords {
  const c = SPORT_CONFIG[sport];
  return { spokenCues: c.spokenCues, bannerTitles: c.bannerTitles, zoneWords: c.zoneWords };
}

const RUN = SPORT_CONFIG.run;
const BIKE = SPORT_CONFIG.bike;

export const ACTIVITIES: Record<ActivityId, Activity> = {
  walk: {
    id: 'walk',
    name: 'Walking',
    rhythmUnit: 'steps per minute',
    rhythmSources: ['appleWatch', 'phone', 'garmin', 'footpod'],
    musicMatching: 'halfOrDouble',
    coachingStyle: 'gentle',
    safety: gentleSafety(gentle.WALK),
    defaultRange: [gentle.WALK.range.min, gentle.WALK.range.max],
    noun: 'walk',
    startLabel: 'Start walk',
    tagline: 'A steady walk, with music to keep you company',
    shortUnit: 'steps/min',
    unitExplained: 'Steps per minute: how many steps you take in a minute.',
    defaultTarget: gentle.WALK.uncalibratedTarget,
    defaultTolerance: gentle.WALK.tolerance,
    minActive: gentle.WALK.minActive,
    words: GENTLE_WORDS,
    icon: 'walk',
    iconOutline: 'walk-outline',
    session: 'rhythm',
    engineSport: 'run',
    storedUnit: 'spm',
    calibrates: true,
    beta: false,
  },
  run: {
    id: 'run',
    name: 'Running',
    rhythmUnit: RUN.spokenUnit,
    rhythmSources: ['garmin', 'appleWatch', 'phone', 'footpod'],
    musicMatching: 'halfOrDouble',
    coachingStyle: 'standard',
    safety: STANDARD_SAFETY,
    defaultRange: [RUN.range.min, RUN.range.max],
    noun: RUN.workoutNoun,
    startLabel: 'Start run',
    tagline: 'Your music, matched to your running steps',
    shortUnit: RUN.unitLabel,
    unitExplained: 'Cadence: the number of steps you take each minute.',
    defaultTarget: RUN.defaultTarget,
    defaultTolerance: RUN.defaultTolerance,
    minActive: RUN.minActiveCadence,
    words: wordsOf('run'),
    icon: 'stopwatch',
    iconOutline: 'stopwatch-outline',
    session: 'rhythm',
    engineSport: 'run',
    storedUnit: 'spm',
    calibrates: false,
    beta: false,
  },
  cycle: {
    id: 'cycle',
    name: 'Cycling',
    rhythmUnit: 'pedal turns per minute',
    rhythmSources: ['bikeSensor', 'phoneOnLeg'],
    musicMatching: 'halfOrDouble',
    coachingStyle: 'standard',
    safety: STANDARD_SAFETY,
    defaultRange: [BIKE.range.min, BIKE.range.max],
    noun: BIKE.workoutNoun,
    startLabel: 'Start ride',
    tagline: 'Indoors or out, pedal to the beat',
    shortUnit: 'turns/min',
    unitExplained: 'Pedal speed: how many full turns of the pedals you make in a minute.',
    defaultTarget: BIKE.defaultTarget,
    defaultTolerance: BIKE.defaultTolerance,
    minActive: BIKE.minActiveCadence,
    words: wordsOf('bike'),
    icon: BIKE.icon,
    iconOutline: BIKE.iconOutline,
    session: 'rhythm',
    engineSport: 'bike',
    storedUnit: 'rpm',
    calibrates: true,
    beta: false,
  },
  swim: {
    id: 'swim',
    name: 'Swimming',
    rhythmUnit: 'strokes per minute',
    rhythmSources: ['swimStrokes', 'manualTempo'],
    // Bluetooth does not work underwater: the beat is felt on the wrist, and
    // music (if any) is a playlist copied to waterproof headphones beforehand.
    musicMatching: 'bpm',
    coachingStyle: 'gentle',
    safety: gentleSafety(
      { ...gentle.WALK, allowQuickerCue: false, allowNudge: false, ceilingAboveComfortable: 0 },
    ),
    defaultRange: [gentle.SWIM.range.min, gentle.SWIM.range.max],
    noun: 'swim',
    startLabel: 'Start swim',
    tagline: 'Feel your stroke rhythm on your wrist',
    shortUnit: 'strokes/min',
    unitExplained: 'Strokes per minute: how many arm strokes you take in a minute.',
    defaultTarget: gentle.SWIM.defaultTarget,
    defaultTolerance: 4,
    minActive: 5,
    words: GENTLE_WORDS,
    icon: 'water',
    iconOutline: 'water-outline',
    session: 'watchSwim',
    engineSport: 'run',
    storedUnit: 'spm',
    calibrates: false,
    beta: true,
  },
  strength: {
    id: 'strength',
    name: 'Strength',
    rhythmUnit: 'seconds for each part of a rep',
    rhythmSources: ['manualTempo'],
    musicMatching: 'bpm',
    coachingStyle: 'gentle',
    safety: gentleSafety({ ...gentle.WALK, allowQuickerCue: false, allowNudge: false, ceilingAboveComfortable: 0 }),
    defaultRange: [gentle.STRENGTH.phaseLimitsSec.min, gentle.STRENGTH.phaseLimitsSec.max],
    noun: 'session',
    startLabel: 'Start session',
    tagline: 'Slow, steady reps to a count',
    shortUnit: 'sec',
    unitExplained: 'Tempo: how many seconds to lower, pause and lift. 3-1-1 means 3 seconds down, 1 pause, 1 up.',
    defaultTarget: 0,
    defaultTolerance: 0,
    minActive: 0,
    words: GENTLE_WORDS,
    icon: 'barbell',
    iconOutline: 'barbell-outline',
    session: 'tempo',
    engineSport: 'run',
    storedUnit: 'spm',
    calibrates: false,
    beta: false,
  },
  recovery: {
    id: 'recovery',
    name: 'Recovery',
    rhythmUnit: 'steps per minute',
    rhythmSources: ['appleWatch', 'phone', 'garmin', 'footpod', 'manualTempo'],
    musicMatching: 'halfOrDouble',
    coachingStyle: 'gentle',
    safety: gentleSafety(gentle.RECOVERY, { requiresAcknowledgement: true, unwellButton: true }),
    defaultRange: [gentle.RECOVERY.range.min, gentle.RECOVERY.range.max],
    noun: 'session',
    startLabel: 'Start session',
    tagline: 'Gentle movement, with your care team’s okay',
    shortUnit: 'steps/min',
    unitExplained: 'Steps per minute: how many steps you take in a minute.',
    defaultTarget: gentle.RECOVERY.uncalibratedTarget,
    defaultTolerance: gentle.RECOVERY.tolerance,
    minActive: gentle.RECOVERY.minActive,
    words: RECOVERY_WORDS,
    icon: 'heart',
    iconOutline: 'heart-outline',
    session: 'rhythm',
    engineSport: 'run',
    storedUnit: 'spm',
    calibrates: true,
    beta: false,
  },
};

export function activity(id: ActivityId): Activity {
  return ACTIVITIES[id];
}

export function isActivityId(value: unknown): value is ActivityId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACTIVITIES, value);
}

export function isGentle(id: ActivityId): boolean {
  return ACTIVITIES[id].coachingStyle === 'gentle';
}

/** The Activity for the older code's Sport ('run' | 'bike'). */
export function activityForSport(sport: Sport): ActivityId {
  return sport === 'bike' ? 'cycle' : 'run';
}

/**
 * Which activity a saved workout (or a screen's route params) is.
 *
 * Workouts saved before 2.0 "Move Your Way" have no `activity`: they were
 * all runs, except rides, which are the ones measured in RPM. So old runs
 * become 'run' without anybody doing anything.
 */
export function activityOf(record: { activity?: unknown; unit?: string | null } | null | undefined): ActivityId {
  if (record && isActivityId(record.activity)) return record.activity;
  return (record?.unit ?? '').toLowerCase() === 'rpm' ? 'cycle' : 'run';
}

/** Stamps `activity` on records that lack it. Returns the same array when nothing changed. */
export function migrateActivityField<T extends { activity?: unknown; unit?: string | null }>(records: T[]): (T & { activity: ActivityId })[] {
  let changed = false;
  const next = records.map((record) => {
    if (isActivityId(record.activity)) return record as T & { activity: ActivityId };
    changed = true;
    return { ...record, activity: activityOf(record) };
  });
  return changed ? next : (records as (T & { activity: ActivityId })[]);
}

/** True when the number is an allowed target for the activity. */
export function isTargetAllowed(id: ActivityId, target: number): boolean {
  const [min, max] = ACTIVITIES[id].defaultRange;
  return Number.isFinite(target) && target >= min && target <= max;
}

/** Rounds and squeezes a target into the activity's range. Rubbish in gives the default. */
export function clampActivityTarget(id: ActivityId, target: unknown): number {
  const a = ACTIVITIES[id];
  const n = typeof target === 'string' && target.trim() !== '' ? Number(target) : target;
  if (typeof n !== 'number' || !Number.isFinite(n)) return a.defaultTarget;
  return Math.max(a.defaultRange[0], Math.min(a.defaultRange[1], Math.round(n)));
}

/** "104 steps/min" */
export function formatRhythm(id: ActivityId, value: number): string {
  return `${Math.round(value)} ${ACTIVITIES[id].shortUnit}`;
}

/** "104 steps per minute", for VoiceOver and speech. */
export function spokenRhythm(id: ActivityId, value: number): string {
  return `${Math.round(value)} ${ACTIVITIES[id].rhythmUnit}`;
}

/** "walk" → "Walk", for titles. */
export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
