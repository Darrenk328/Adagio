import { FEATURES } from '../../featureFlags';
import { SUPPORT_LINE, SUPPORT_RESOURCE, wordingProblems } from '../../safety/copy';
import { MOODS, MOOD_PRIVATE_NOTE, MOOD_QUESTION_AFTER, MOOD_QUESTION_BEFORE, isMood, moodEnabled, moodLabel, showSupport } from '../mood';
import { DEFAULT_PROFILE } from '../profile';

describe('mood check-in', () => {
  test('is off by default twice over: the build flag and the person’s own switch', () => {
    expect(FEATURES.moodCheckIn).toBe(false);
    expect(DEFAULT_PROFILE.moodCheckIn).toBe(false);
    expect(moodEnabled(false, { moodCheckIn: true })).toBe(false);
    expect(moodEnabled(true, { moodCheckIn: false })).toBe(false);
    expect(moodEnabled(true, { moodCheckIn: true })).toBe(true);
  });

  test('five plain answers, no clinical words', () => {
    expect(MOODS.map((m) => m.value)).toEqual([1, 2, 3, 4, 5]);
    for (const text of [...MOODS.map((m) => m.label), MOOD_QUESTION_BEFORE, MOOD_QUESTION_AFTER, MOOD_PRIVATE_NOTE]) {
      expect(wordingProblems(text)).toEqual([]);
      expect(text).not.toMatch(/depress|anxi|disorder|mental illness|score/i);
    }
    expect(moodLabel(4)).toBe('Good');
    expect(moodLabel(null)).toBeNull();
  });

  test('only real answers are accepted', () => {
    expect(isMood(3)).toBe(true);
    for (const bad of [0, 6, 2.5, '3', null, undefined]) expect(isMood(bad)).toBe(false);
  });

  test('the support line is shown for the lowest answer, and it points to 988', () => {
    expect(showSupport(1)).toBe(true);
    for (const v of [2, 3, 4, 5, null] as const) expect(showSupport(v)).toBe(false);
    expect(SUPPORT_LINE).toBe('If you’re struggling, talk to someone you trust or a professional.');
    expect(SUPPORT_RESOURCE.url).toBe('https://988lifeline.org');
  });
});
