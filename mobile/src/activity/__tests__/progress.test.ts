import { wordingProblems } from '../../safety/copy';
import { DEFAULT_PROFILE, mergeProfile } from '../profile';
import { activitiesIn, activityIcon, filterByActivity, suggestedActivity, summariseMovement, summaryScreenFor, weekSentence } from '../progress';

// Wednesday 9 December 2026, noon. The week began Monday 7 December.
const now = new Date(2026, 11, 9, 12, 0, 0);
const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).getTime();

describe('minutes moved this week', () => {
  const records = [
    { endedAt: at(7), durationSec: 600, activity: 'walk' as const },
    { endedAt: at(7, 17), durationSec: 300, activity: 'recovery' as const },
    { endedAt: at(8), durationSec: 1200, unit: 'rpm' }, // a ride saved before 2.0
    { endedAt: at(9), durationSec: 1500, unit: 'spm' }, // a run saved before 2.0
    { endedAt: at(6), durationSec: 9999, activity: 'walk' as const }, // last week
    { endedAt: at(12), durationSec: 9999, activity: 'walk' as const }, // in the future (clock change)
  ];

  test('counts every activity, this week only', () => {
    const s = summariseMovement(records, now);
    expect(s.sessions).toBe(4);
    expect(s.minutes).toBe(60);
    expect(s.activeDays).toBe(3);
    expect(s.byActivity).toEqual([
      { activity: 'walk', sessions: 1, minutes: 10 },
      { activity: 'cycle', sessions: 1, minutes: 20 },
      { activity: 'run', sessions: 1, minutes: 25 },
      { activity: 'recovery', sessions: 1, minutes: 5 },
    ]);
  });

  test('the sentence is kind, and an empty week is a fresh start', () => {
    expect(weekSentence(summariseMovement([], now))).toBe('A fresh week. Start whenever you like.');
    expect(weekSentence(summariseMovement(records.slice(0, 1), now))).toBe('You’ve moved for 10 minutes this week.');
    expect(weekSentence(summariseMovement(records, now))).toBe('You’ve moved for 60 minutes this week, 4 different ways.');
    for (const set of [[], records.slice(0, 1), records]) {
      const text = weekSentence(summariseMovement(set, now));
      expect(wordingProblems(text)).toEqual([]);
      expect(text).not.toMatch(/streak|only|missed|behind|should/i);
    }
  });
});

describe('what to offer first', () => {
  test('walking by default, then whatever they did last', () => {
    expect(suggestedActivity(DEFAULT_PROFILE)).toBe('walk');
    expect(suggestedActivity(mergeProfile(DEFAULT_PROFILE, { lastActivity: 'cycle' }))).toBe('cycle');
  });

  test('not an activity they have taken off their list', () => {
    const p = mergeProfile(DEFAULT_PROFILE, { interests: ['walk', 'swim'], lastActivity: 'run' });
    expect(suggestedActivity(p)).toBe('walk');
  });
});

describe('opening a saved session', () => {
  test('runs and standard rides keep their summary; gentle sessions get the kind one', () => {
    expect(summaryScreenFor({ unit: 'spm' })).toBe('WorkoutSummary');
    expect(summaryScreenFor({ unit: 'rpm' })).toBe('WorkoutSummary');
    expect(summaryScreenFor({ activity: 'cycle', gentle: true })).toBe('MoveSummary');
    expect(summaryScreenFor({ activity: 'walk' })).toBe('MoveSummary');
    expect(summaryScreenFor({ activity: 'recovery' })).toBe('MoveSummary');
  });

  test('icons', () => {
    expect(activityIcon({ activity: 'walk' })).toBe('walk');
    expect(activityIcon({ unit: 'rpm' })).toBe('bicycle');
  });
});

describe("History's activity filter", () => {
  const records = [
    { id: 'a', activity: 'run' as const },
    { id: 'b', activity: 'walk' as const },
    { id: 'c', unit: 'RPM' }, // a ride saved before activities existed
    { id: 'd' }, // a run saved before activities existed
    { id: 'e', activity: 'walk' as const },
  ];

  test('lists the activities that are present, Walk first', () => {
    expect(activitiesIn(records)).toEqual(['walk', 'cycle', 'run']);
    expect(activitiesIn([])).toEqual([]);
  });

  test('"all" keeps everything, in the same order', () => {
    expect(filterByActivity(records, 'all')).toBe(records);
  });

  test('one activity keeps only its sessions, old records included', () => {
    expect(filterByActivity(records, 'walk').map((r) => r.id)).toEqual(['b', 'e']);
    expect(filterByActivity(records, 'run').map((r) => r.id)).toEqual(['a', 'd']);
    expect(filterByActivity(records, 'cycle').map((r) => r.id)).toEqual(['c']);
    expect(filterByActivity(records, 'swim')).toEqual([]);
  });
});
