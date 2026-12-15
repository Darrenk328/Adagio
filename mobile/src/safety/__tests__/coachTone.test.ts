import { COACH_TONE } from '../coachTone';
import { COACH_TONES, GENTLE_CUES, SUMMARY_MESSAGES, wordingProblems, type CoachWords } from '../copy';

const lines = (w: CoachWords): string[] => [w.quicker, w.easeOff, w.pedalSlower, w.steady, w.backInRange, w.heartRateHigh, w.heartRateFine, ...w.encouragement, ...w.summary];

describe('the two coaching tones', () => {
  test('the app uses one of them', () => {
    expect(['warm', 'minimal']).toContain(COACH_TONE);
    expect(GENTLE_CUES).toBe(COACH_TONES[COACH_TONE]);
    expect(SUMMARY_MESSAGES).toBe(GENTLE_CUES.summary);
  });

  test.each(['warm', 'minimal'] as const)('%s: wellness wording, gentle, and nothing about pushing', (tone) => {
    for (const line of lines(COACH_TONES[tone])) {
      expect(wordingProblems(line)).toEqual([]);
      expect(line).not.toMatch(/\b(push|harder|faster|hurry|come on|must|should|behind|too slow|lazy)\b/i);
      expect(line).not.toMatch(/!/);
      // Short enough to say slowly in a few seconds (the longest is a written end-of-session line).
      expect(line.split(' ').length).toBeLessThanOrEqual(9);
    }
  });

  test('the heart-rate line is the direction’s wording in both tones', () => {
    expect(COACH_TONES.warm.heartRateHigh).toBe('Let’s ease off and slow down.');
    expect(COACH_TONES.minimal.heartRateHigh).toBe('Let’s ease off and slow down.');
  });

  test('minimal says less: shorter lines and no kind words in between', () => {
    const warm = COACH_TONES.warm;
    const minimal = COACH_TONES.minimal;
    for (const key of ['quicker', 'easeOff', 'pedalSlower', 'steady', 'backInRange', 'heartRateFine'] as const) {
      expect(minimal[key].length).toBeLessThan(warm[key].length);
    }
    expect(minimal.encouragement).toEqual([]);
    expect(warm.encouragement.length).toBeGreaterThanOrEqual(4);
  });

  test('every tone has an end-of-session message, and none is a score', () => {
    for (const tone of ['warm', 'minimal'] as const) {
      expect(COACH_TONES[tone].summary.length).toBeGreaterThan(0);
      for (const m of COACH_TONES[tone].summary) expect(m).not.toMatch(/score|grade|bad|fail|only|should have|\d/i);
    }
  });
});
