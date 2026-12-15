// What the person has told Adagio about how they like to move: which
// activities they picked, Simple view, their comfortable rhythm and ceiling
// for each activity, and the acknowledgements they have ticked.
//
// Pure helpers (no React); ActivityProfileContext.tsx loads and saves it.
// Saved on the phone only, as one small JSON blob. Nothing here is sent
// anywhere, and nothing about the person's health is recorded: the
// Recovery acknowledgement is a yes/no, not a condition.

import { STRENGTH, SWIM } from '../safety/gentleDefaults';
import { cleanHeartRateLimit, sessionCoaching, type RhythmChoice } from '../safety/safety';
import { ACTIVITY_ORDER, isActivityId, type ActivityId } from './activity';

export type TempoSetting = { lowerSec: number; pauseSec: number; liftSec: number };

export type ActivityProfile = {
  /** The 2.0 onboarding has been finished (or skipped). */
  onboardingDone: boolean;
  /** "What would you like to do?" Empty = show everything. */
  interests: ActivityId[];
  /** The activity the Home button starts. */
  lastActivity: ActivityId;
  /** Big text, one main action per screen, fewer options. */
  simpleView: boolean;
  /** The wellness disclaimer has been shown and accepted once. */
  disclaimerSeen: boolean;
  /** The Recovery mode checkbox was ticked. A yes/no only. */
  recoveryAcknowledged: boolean;
  /** Comfortable rhythm, nudge and ceiling, per activity (gentle cycling is 'cycleGentle'). */
  rhythm: Partial<Record<RhythmKey, RhythmChoice>>;
  /** Gentle pedal speeds and gentle cues for rides. */
  cycleGentle: boolean;
  /** Riding indoors (a trainer or exercise bike) rather than outside. */
  cycleIndoor: boolean;
  /** No pedal sensor: estimate pedal speed from this iPhone on the rider's leg. */
  cyclePhoneEstimate: boolean;
  /** How loud spoken cues are next to the music, 0.2 to 1. */
  cueVolume: number;
  /** "How do you feel?" before and after a session. Off unless the person turns it on. */
  moodCheckIn: boolean;
  swim: { poolLengthMeters: number; targetStrokes: number; restSec: number };
  strength: { tempo: TempoSetting; sets: number; reps: number; restSec: number };
};

export type RhythmKey = 'walk' | 'recovery' | 'cycle' | 'cycleGentle';

export const DEFAULT_PROFILE: ActivityProfile = {
  onboardingDone: false,
  interests: [],
  lastActivity: 'walk',
  simpleView: false,
  disclaimerSeen: false,
  recoveryAcknowledged: false,
  rhythm: {},
  // Gentle is the starting choice for a ride (safety defaults, direction section 3). Standard is one tap away on the setup screen.
  cycleGentle: true,
  cycleIndoor: true,
  cyclePhoneEstimate: false,
  cueVolume: 1,
  moodCheckIn: false,
  swim: { poolLengthMeters: 25, targetStrokes: SWIM.defaultTarget, restSec: SWIM.restIntervalSec.default },
  strength: {
    tempo: { ...STRENGTH.defaultTempo },
    sets: STRENGTH.sets.default,
    reps: STRENGTH.reps.default,
    restSec: STRENGTH.restSec.default,
  },
};

export const PROFILE_KEY = 'adagio_activity_profile';

/** Which saved rhythm a session uses. */
export function rhythmKey(activity: ActivityId, gentle: boolean): RhythmKey | null {
  if (activity === 'walk' || activity === 'recovery') return activity;
  if (activity === 'cycle') return gentle ? 'cycleGentle' : 'cycle';
  return null;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanRhythm(key: RhythmKey, raw: unknown): RhythmChoice | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const coaching = sessionCoaching(key === 'cycleGentle' ? 'cycle' : key, { gentle: key === 'cycleGentle' });
  const inRange = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= coaching.range.min && v <= coaching.range.max ? Math.round(v) : null;
  const comfortable = inRange(r.comfortable);
  const ceiling = inRange(r.ceiling);
  const nudge = typeof r.nudge === 'number' && Number.isFinite(r.nudge) && r.nudge > 0 ? Math.round(r.nudge) : 0;
  return { comfortable, ceiling, nudge };
}

/** Makes any object safe: unknown values fall back to the defaults. */
function clean(raw: Record<string, unknown>): ActivityProfile {
  const d = DEFAULT_PROFILE;
  const interests = Array.isArray(raw.interests) ? ACTIVITY_ORDER.filter((id) => (raw.interests as unknown[]).includes(id)) : d.interests;
  const rhythm: ActivityProfile['rhythm'] = {};
  if (raw.rhythm && typeof raw.rhythm === 'object') {
    for (const key of ['walk', 'recovery', 'cycle', 'cycleGentle'] as const) {
      const cleaned = cleanRhythm(key, (raw.rhythm as Record<string, unknown>)[key]);
      if (cleaned) rhythm[key] = cleaned;
    }
  }
  const swimRaw = (raw.swim && typeof raw.swim === 'object' ? raw.swim : {}) as Record<string, unknown>;
  const strengthRaw = (raw.strength && typeof raw.strength === 'object' ? raw.strength : {}) as Record<string, unknown>;
  const tempoRaw = (strengthRaw.tempo && typeof strengthRaw.tempo === 'object' ? strengthRaw.tempo : {}) as Record<string, unknown>;
  const phase = (v: unknown, fallback: number) => Math.round(num(v, fallback, STRENGTH.phaseLimitsSec.min, STRENGTH.phaseLimitsSec.max));
  const targetStrokes = Math.round(num(swimRaw.targetStrokes, d.swim.targetStrokes, 0, SWIM.range.max));
  return {
    onboardingDone: raw.onboardingDone === true,
    interests,
    lastActivity: isActivityId(raw.lastActivity) ? raw.lastActivity : d.lastActivity,
    simpleView: raw.simpleView === true,
    disclaimerSeen: raw.disclaimerSeen === true,
    recoveryAcknowledged: raw.recoveryAcknowledged === true,
    rhythm,
    cycleGentle: typeof raw.cycleGentle === 'boolean' ? raw.cycleGentle : d.cycleGentle,
    cycleIndoor: raw.cycleIndoor !== false,
    cyclePhoneEstimate: raw.cyclePhoneEstimate === true,
    cueVolume: num(raw.cueVolume, d.cueVolume, 0.2, 1),
    moodCheckIn: raw.moodCheckIn === true,
    swim: {
      poolLengthMeters: SWIM.poolLengths.some((p) => p.meters === swimRaw.poolLengthMeters) ? (swimRaw.poolLengthMeters as number) : d.swim.poolLengthMeters,
      // 0 = no target; otherwise inside the stroke-rate range.
      targetStrokes: targetStrokes === 0 ? 0 : Math.max(SWIM.range.min, targetStrokes),
      restSec: Math.round(num(swimRaw.restSec, d.swim.restSec, SWIM.restIntervalSec.min, SWIM.restIntervalSec.max)),
    },
    strength: {
      tempo: {
        lowerSec: phase(tempoRaw.lowerSec, d.strength.tempo.lowerSec),
        pauseSec: phase(tempoRaw.pauseSec, d.strength.tempo.pauseSec),
        liftSec: phase(tempoRaw.liftSec, d.strength.tempo.liftSec),
      },
      sets: Math.round(num(strengthRaw.sets, d.strength.sets, STRENGTH.sets.min, STRENGTH.sets.max)),
      reps: Math.round(num(strengthRaw.reps, d.strength.reps, STRENGTH.reps.min, STRENGTH.reps.max)),
      restSec: Math.round(num(strengthRaw.restSec, d.strength.restSec, STRENGTH.restSec.min, STRENGTH.restSec.max)),
    },
  };
}

/** Reads what was saved. Nothing saved, broken JSON or odd values all give a safe profile. */
export function parseProfile(stored: string | null | undefined): ActivityProfile {
  if (!stored) return DEFAULT_PROFILE;
  try {
    const raw = JSON.parse(stored);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_PROFILE;
    return clean(raw as Record<string, unknown>);
  } catch {
    return DEFAULT_PROFILE;
  }
}

/** Applies a change and cleans the result. */
export function mergeProfile(current: ActivityProfile, patch: Partial<ActivityProfile>): ActivityProfile {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return clean({ ...current, ...defined });
}

/** Saves one activity's rhythm choice (comfortable, nudge, ceiling), keeping the others. */
export function withRhythm(current: ActivityProfile, key: RhythmKey, patch: Partial<RhythmChoice>): ActivityProfile {
  const before = current.rhythm[key] ?? { comfortable: null, nudge: 0, ceiling: null };
  return mergeProfile(current, { rhythm: { ...current.rhythm, [key]: { ...before, ...patch } } });
}

/** The activities to show, Walk first. No interests picked = all of them. */
export function shownActivities(profile: ActivityProfile): ActivityId[] {
  return profile.interests.length > 0 ? ACTIVITY_ORDER.filter((id) => profile.interests.includes(id)) : [...ACTIVITY_ORDER];
}

/** Recovery mode may start only after the checkbox has been ticked. */
export function mayStart(activity: ActivityId, profile: ActivityProfile): boolean {
  return activity !== 'recovery' || profile.recoveryAcknowledged;
}

export { cleanHeartRateLimit };
