// Every safety and wellness sentence the app shows or says, in one place,
// so the wording rules (docs/DIRECTION-2.0.md, section 2) can be checked by
// a test instead of by memory. Wellness wording only: Adagio is not a
// medical app and must never read like one.

import { COACH_TONE, type CoachTone } from './coachTone';

/** Shown on activity setup, Recovery mode and Simple view. Exact wording from the direction. */
export const WELLNESS_DISCLAIMER =
  'Adagio is for general wellness, not medical advice. If you have a health condition, have recently been in the hospital, or are recovering from an injury, check with your doctor or physical therapist before starting.';

/** The Recovery mode checkbox, required the first time. Nothing about the person's health is stored. */
export const RECOVERY_ACKNOWLEDGEMENT =
  'I’ve checked with my doctor or physical therapist that walking or light exercise is okay for me.';

/** The Recovery mode stop button and what it shows. */
export const UNWELL_BUTTON = 'Feeling unwell? Stop now';
export const UNWELL_MESSAGE =
  'If you feel chest pain, dizziness or shortness of breath, stop and get medical help. In an emergency call 911 (or your local emergency number).';

/**
 * The summary after "Feeling unwell? Stop now". No praise and no "see you next
 * time": the person has just said they feel unwell.
 */
export const UNWELL_SUMMARY_TITLE = 'Saved';
export const UNWELL_SUMMARY = 'Your session is saved. Rest for as long as you need.';

/** Mood check-in: the line in Settings, and where it points. */
export const SUPPORT_LINE = 'If you’re struggling, talk to someone you trust or a professional.';
export const SUPPORT_RESOURCE = {
  label: '988 Suicide & Crisis Lifeline (US)',
  url: 'https://988lifeline.org',
  outsideUS: 'Outside the US, please contact your local support services.',
} as const;

export const SWIM_SAFETY = 'Swim where there’s a lifeguard, and never swim alone.';
export const SWIM_CHECK_FIRST = 'If you are older or recovering, check with your doctor before swimming.';

export const OUTDOOR_WALK_TIP =
  'Walking outside? Try Pulse Mode: your watch or phone taps the beat, so your ears stay free for traffic and people around you.';
export const OUTDOOR_RIDE_TIP =
  'Riding outside? Use one earbud or haptics only, so you can hear what is around you.';

/** The pitch, word for word (in-app, README, store copy drafts). */
export const PITCH =
  'Adagio connects physical fitness and mental wellbeing through music, helping everyone, from older adults on a daily walk to people building strength after an injury or hospital stay, move more and enjoy it.';

/** Sample content must say so until a physical therapist has reviewed it. */
export const SAMPLE_CONTENT_NOTE = 'Sample programme. Not yet reviewed by a physical therapist.';

export type CoachWords = {
  quicker: string;
  easeOff: string;
  /** Cycling's "ease off". */
  pedalSlower: string;
  /** Recovery never asks for more: this is said in place of "quicker". */
  steady: string;
  backInRange: string;
  heartRateHigh: string;
  heartRateFine: string;
  /** A kind word every few steady minutes. Empty = stay quiet. */
  encouragement: readonly string[];
  /** For the end of a session. Never a score or a grade. "walk" is swapped for the activity. */
  summary: readonly string[];
};

/**
 * What the gentle coach says, in each tone (see safety/coachTone.ts).
 * Short, kind, never "push". The heart-rate line is the direction's exact
 * wording in both.
 */
export const COACH_TONES: Record<CoachTone, CoachWords> = {
  warm: {
    quicker: 'A little quicker, if that feels good.',
    easeOff: 'Nice and easy. Slow down a little.',
    pedalSlower: 'Nice and easy. Pedal a little slower.',
    steady: 'Nice and steady.',
    backInRange: 'Great rhythm.',
    heartRateHigh: 'Let’s ease off and slow down.',
    heartRateFine: 'Nice. Carry on at this pace.',
    encouragement: ['Nice and steady.', 'Great rhythm.', 'Take a break whenever you like.', 'You’re doing well.'],
    summary: ['Well done. Every bit of movement counts.', 'Nice work. You showed up today.', 'That’s a good walk. Rest when you need to.', 'Lovely. See you next time.'],
  },
  minimal: {
    quicker: 'A little quicker.',
    easeOff: 'Slow down a little.',
    pedalSlower: 'Pedal a little slower.',
    steady: 'Steady.',
    backInRange: 'Good.',
    heartRateHigh: 'Let’s ease off and slow down.',
    heartRateFine: 'Carry on.',
    encouragement: [],
    summary: ['Well done.', 'Nice walk.'],
  },
};

/** The words in use. */
export const GENTLE_CUES: CoachWords = COACH_TONES[COACH_TONE];

/** Kind words for the end of a session. Never a score or a grade. */
export const SUMMARY_MESSAGES: readonly string[] = GENTLE_CUES.summary;

/**
 * Words that would make Adagio sound like a medical product. Checked
 * against every string in this file, the activity table and the plans by
 * safety/__tests__/wellnessWording.test.ts.
 *
 * "physical therapist" and "doctor" are allowed only in "check with your…"
 * sentences, which the test also verifies.
 */
export const BANNED_WORDING: readonly RegExp[] = [
  /\brehab(ilitation)?\b/i,
  /\btherapy\b/i,
  /\btherapeutic\b/i,
  /\btreat(s|ed|ing|ment)?\b/i,
  /\bcure[sd]?\b/i,
  /\bdiagnos/i,
  /\bclinical(ly)?\b/i,
  /\bdoctor[- ]recommended\b/i,
  /\bprescri/i,
  /\bsymptom/i,
  /\bpatient/i,
  /\bparkinson/i,
  // "Stroke" is fine for swimming and pedalling; not as an illness.
  /\b(had|after|following|post)[- ]an? stroke\b/i,
  /\bstroke (recovery|survivor|victim)/i,
  /\bdepression\b/i,
  /\banxiety\b/i,
  /\bpush harder\b/i,
  /\bno pain,? no gain\b/i,
  /\bstreak/i,
];

/** Returns the banned patterns a piece of text trips, as strings (empty = fine). */
export function wordingProblems(text: string): string[] {
  return BANNED_WORDING.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source);
}
