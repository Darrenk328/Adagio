// One session of a gentle activity, before and after: what it is set up
// with (the preset), the words for its screen, and its kind summary.
// Pure functions; the screens are in activity/ui.

import { SUMMARY_MESSAGES } from '../safety/copy';
import { ceilingFor, comfortableTarget, NO_CHOICE, sessionCoaching, type RhythmChoice } from '../safety/safety';
import { ACTIVITIES, capitalise, type ActivityId } from './activity';
import { rhythmKey, type ActivityProfile } from './profile';

/** Everything a session screen needs to start. Passed between screens as route params. */
export type SessionPreset = {
  activity: ActivityId;
  /** Gentle coaching for cycling (the other gentle activities always are). */
  gentle?: boolean;
  /** The rhythm to hold: the person's comfortable rhythm, plus their nudge, capped by their ceiling. */
  targetCadence: number;
  tolerance: number;
  /** No target is ever coached above this. */
  ceiling: number;
  /** "Walk for 10 minutes": a kind note at that time. Never ends the session by itself. */
  plannedMinutes?: number | null;
  /** Shown as the session's name: "Gentle walk", "Easy spin". */
  title?: string;
  /** Started from a plan: the session to tick off when it is saved. */
  planSessionId?: string;
  /** Riding or moving indoors: no GPS. */
  indoor?: boolean;
  /** The comfortable rhythm has not been measured: the target is only the cautious default. */
  uncalibrated?: boolean;
  /** Cycling with no pedal sensor: pedal speed is estimated from the phone on the rider's leg. */
  phoneEstimate?: boolean;
  /** The optional mood check-in answer given before starting (1 to 5). */
  moodBefore?: number;
};

/** The saved rhythm choice for an activity (or "nothing chosen yet"). */
export function rhythmChoiceFor(profile: ActivityProfile, activity: ActivityId, gentle = false): RhythmChoice {
  const key = rhythmKey(activity, gentle);
  return (key && profile.rhythm[key]) || NO_CHOICE;
}

/** Builds the preset for an activity from what the person has saved. */
export function buildPreset(
  profile: ActivityProfile,
  activity: ActivityId,
  options: { plannedMinutes?: number | null; title?: string; planSessionId?: string; gentle?: boolean; indoor?: boolean; /** False: no Bluetooth pedal sensor is chosen. */ hasPedalSensor?: boolean } = {},
): SessionPreset {
  const gentle = activity === 'cycle' ? (options.gentle ?? profile.cycleGentle) : undefined;
  const coaching = sessionCoaching(activity, { gentle });
  const choice = rhythmChoiceFor(profile, activity, !!gentle);
  const indoor = options.indoor ?? (activity === 'cycle' ? profile.cycleIndoor : activity === 'recovery');
  return {
    activity,
    ...(gentle ? { gentle: true } : {}),
    targetCadence: comfortableTarget(coaching, choice),
    tolerance: coaching.tolerance,
    ceiling: ceilingFor(coaching, choice),
    plannedMinutes: options.plannedMinutes ?? null,
    ...(options.title ? { title: options.title } : {}),
    ...(options.planSessionId ? { planSessionId: options.planSessionId } : {}),
    ...(indoor ? { indoor: true } : {}),
    ...(choice.comfortable == null ? { uncalibrated: true } : {}),
    ...(activity === 'cycle' && profile.cyclePhoneEstimate && options.hasPedalSensor === false ? { phoneEstimate: true } : {}),
  };
}

/** "Walk", "Gentle ride", or the plan's own name. */
export function sessionTitle(preset: Pick<SessionPreset, 'activity' | 'gentle' | 'title'>): string {
  if (preset.title) return preset.title;
  if (preset.activity === 'cycle') return preset.gentle ? 'Gentle ride' : 'Ride';
  if (preset.activity === 'recovery') return 'Gentle walk';
  return capitalise(ACTIVITIES[preset.activity].noun);
}

/** Where the person is against their comfortable range, in plain words and an icon name (never colour alone). */
export function comfortStatus(input: {
  activity: ActivityId;
  gentle?: boolean;
  current: number | null;
  target: number;
  tolerance: number;
  /** The rhythm source is connected and sending. */
  live: boolean;
  /** No rhythm source is chosen at all. */
  noSource: boolean;
  /** The reading is the phone-on-leg estimate. */
  estimate?: boolean;
}): { state: 'none' | 'comfortable' | 'above' | 'below'; icon: string; text: string } {
  const words = sessionCoaching(input.activity, { gentle: input.gentle }).words.zoneWords;
  if (input.noSource) return { state: 'none', icon: 'time-outline', text: 'Move at your own pace' };
  if (input.current == null) {
    return { state: 'none', icon: 'ellipse-outline', text: input.estimate && input.live ? 'Pedal steadily for a few seconds' : input.live ? 'Start whenever you are ready' : 'Connecting…' };
  }
  const diff = input.current - input.target;
  if (Math.abs(diff) <= input.tolerance) return { state: 'comfortable', icon: 'checkmark-circle', text: words.onTarget };
  return diff > 0 ? { state: 'above', icon: 'arrow-down-circle', text: words.tooFast } : { state: 'below', icon: 'leaf', text: words.tooSlow };
}

/** The note when the planned time is reached. The session carries on until the person stops it. */
export function plannedTimeMessage(plannedMinutes: number, noun: string): string {
  return `That’s your ${plannedMinutes} minute${plannedMinutes === 1 ? '' : 's'}. Finish your ${noun} whenever you like.`;
}

/** True exactly once: at the second the planned time is reached. */
export function plannedTimeReached(elapsedSec: number, plannedMinutes: number | null | undefined, alreadyTold: boolean): boolean {
  return !alreadyTold && plannedMinutes != null && plannedMinutes > 0 && elapsedSec >= plannedMinutes * 60;
}

export type MoveSummary = {
  minutes: number;
  durationSec: number;
  /** Total steps (or pedal turns), when the rhythm was measured. */
  count: number | null;
  /** Average rhythm while moving. */
  average: number | null;
  /** 0 to 100: the share of moving readings inside the comfortable range. */
  comfortablePercent: number | null;
  /** A kind line. Never a score or a grade. */
  message: string;
};

/**
 * The numbers for the end of a gentle session: time, steps, average
 * rhythm, time in the comfortable range, and a kind message. No scores.
 */
export function summariseSession(record: {
  activity?: ActivityId;
  gentle?: boolean;
  durationSec: number;
  targetCadence?: number;
  tolerance: number;
  samples: { t: number; cadence: number; steps?: number }[];
  startedAtMs?: number;
  unit?: string;
}): MoveSummary {
  const activity: ActivityId = record.activity ?? 'walk';
  const coaching = sessionCoaching(activity, { gentle: record.gentle });
  const moving = record.samples.filter((s) => Number.isFinite(s.cadence) && s.cadence >= coaching.minActive);
  const average = moving.length > 0 ? Math.round(moving.reduce((sum, s) => sum + s.cadence, 0) / moving.length) : null;

  // Steps: the watch's own count when it sends one, otherwise rhythm × time.
  let count: number | null = null;
  const stepReadings = record.samples.map((s) => s.steps).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (stepReadings.length >= 2) {
    count = Math.max(0, Math.round(stepReadings[stepReadings.length - 1] - stepReadings[0]));
  } else if (moving.length >= 2) {
    let total = 0;
    for (let i = 1; i < record.samples.length; i += 1) {
      const a = record.samples[i - 1];
      const b = record.samples[i];
      const dt = Math.min(b.t - a.t, 10); // a gap (a pause, a lost signal) counts for at most 10 s
      if (dt > 0 && a.cadence >= coaching.minActive) total += (a.cadence * dt) / 60;
    }
    count = Math.round(total);
  }

  let comfortablePercent: number | null = null;
  if (record.targetCadence != null && moving.length > 0) {
    const inRange = moving.filter((s) => Math.abs(s.cadence - (record.targetCadence as number)) <= record.tolerance).length;
    comfortablePercent = Math.round((inRange / moving.length) * 100);
  }

  // The same session always shows the same message (picked from its start time), so it does not change when reopened.
  const seed = Math.abs(Math.floor((record.startedAtMs ?? record.durationSec) / 1000));
  const message = SUMMARY_MESSAGES[seed % SUMMARY_MESSAGES.length].replace('walk', ACTIVITIES[activity].noun);

  return {
    minutes: Math.max(record.durationSec > 0 ? 1 : 0, Math.round(record.durationSec / 60)),
    durationSec: record.durationSec,
    count,
    average,
    comfortablePercent,
    message,
  };
}

/** "12 minutes", "1 minute". */
export function minutesText(minutes: number): string {
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}
