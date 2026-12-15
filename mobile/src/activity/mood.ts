// The optional mood check-in (direction 6.7). Off unless the build flag is
// on AND the person turns it on in Settings. It records one word before
// and after a session, on the phone only. Adagio never analyses it, never
// scores it, and never gives advice from it. The support line and the
// crisis-line link are shown in Settings and whenever the lowest answer is
// picked.

export type Mood = 1 | 2 | 3 | 4 | 5;

export const MOODS: readonly { value: Mood; label: string; icon: string }[] = [
  { value: 1, label: 'Low', icon: 'rainy-outline' },
  { value: 2, label: 'A bit flat', icon: 'cloudy-outline' },
  { value: 3, label: 'Okay', icon: 'partly-sunny-outline' },
  { value: 4, label: 'Good', icon: 'sunny-outline' },
  { value: 5, label: 'Great', icon: 'happy-outline' },
];

export const MOOD_QUESTION_BEFORE = 'How do you feel right now?';
export const MOOD_QUESTION_AFTER = 'How do you feel now?';
export const MOOD_PRIVATE_NOTE = 'Optional. Kept on this iPhone only.';

export function isMood(value: unknown): value is Mood {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

export function moodLabel(value: Mood | null | undefined): string | null {
  return MOODS.find((m) => m.value === value)?.label ?? null;
}

/** Show the support line under the question: only for the lowest answer. */
export function showSupport(value: Mood | null | undefined): boolean {
  return value === 1;
}

/** The check-in is offered only when the build has it and the person turned it on. */
export function moodEnabled(flagOn: boolean, profile: { moodCheckIn: boolean }): boolean {
  return flagOn && profile.moodCheckIn;
}
