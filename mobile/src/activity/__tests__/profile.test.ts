import { DEFAULT_PROFILE, mayStart, mergeProfile, parseProfile, rhythmKey, shownActivities, withRhythm } from '../profile';

describe('activity profile', () => {
  test('nothing saved, broken JSON and odd shapes all give the safe defaults', () => {
    expect(parseProfile(null)).toEqual(DEFAULT_PROFILE);
    expect(parseProfile('')).toEqual(DEFAULT_PROFILE);
    expect(parseProfile('{not json')).toEqual(DEFAULT_PROFILE);
    expect(parseProfile('[]')).toEqual(DEFAULT_PROFILE);
    expect(parseProfile('"walk"')).toEqual(DEFAULT_PROFILE);
  });

  test('the defaults are the cautious ones', () => {
    expect(DEFAULT_PROFILE.recoveryAcknowledged).toBe(false);
    expect(DEFAULT_PROFILE.moodCheckIn).toBe(false);
    expect(DEFAULT_PROFILE.lastActivity).toBe('walk');
    expect(DEFAULT_PROFILE.rhythm).toEqual({});
  });

  test('saved values come back', () => {
    const saved = mergeProfile(DEFAULT_PROFILE, { simpleView: true, interests: ['recovery', 'walk'], lastActivity: 'cycle', cycleGentle: true });
    const loaded = parseProfile(JSON.stringify(saved));
    expect(loaded).toEqual(saved);
    // Interests come back in the app's order, Walk first.
    expect(loaded.interests).toEqual(['walk', 'recovery']);
  });

  test('odd values are replaced, not trusted', () => {
    const loaded = parseProfile(
      JSON.stringify({
        simpleView: 'yes',
        recoveryAcknowledged: 1,
        lastActivity: 'yoga',
        interests: ['walk', 'yoga', 7],
        cueVolume: 9,
        swim: { poolLengthMeters: 33, targetStrokes: 500, restSec: 1 },
        strength: { sets: 99, reps: 0, restSec: 5, tempo: { lowerSec: 60, pauseSec: -4, liftSec: 'x' } },
        rhythm: { walk: { comfortable: 900, ceiling: 100, nudge: -5 }, recovery: 'fast', cycle: { comfortable: 85 } },
      }),
    );
    expect(loaded.simpleView).toBe(false);
    // Only a real `true` counts as having ticked the box.
    expect(loaded.recoveryAcknowledged).toBe(false);
    expect(loaded.lastActivity).toBe('walk');
    expect(loaded.interests).toEqual(['walk']);
    expect(loaded.cueVolume).toBe(1);
    expect(loaded.swim).toEqual({ poolLengthMeters: 25, targetStrokes: 80, restSec: 10 });
    expect(loaded.strength).toEqual({ sets: 5, reps: 3, restSec: 20, tempo: { lowerSec: 8, pauseSec: 0, liftSec: 1 } });
    expect(loaded.rhythm.walk).toEqual({ comfortable: null, ceiling: 100, nudge: 0 });
    expect(loaded.rhythm.recovery).toBeUndefined();
    expect(loaded.rhythm.cycle).toEqual({ comfortable: 85, ceiling: null, nudge: 0 });
  });

  test('saving one activity’s rhythm keeps the others', () => {
    let p = withRhythm(DEFAULT_PROFILE, 'walk', { comfortable: 102 });
    p = withRhythm(p, 'recovery', { comfortable: 66, ceiling: 70 });
    p = withRhythm(p, 'walk', { nudge: 3 });
    expect(p.rhythm.walk).toEqual({ comfortable: 102, nudge: 3, ceiling: null });
    expect(p.rhythm.recovery).toEqual({ comfortable: 66, nudge: 0, ceiling: 70 });
  });

  test('a comfortable rhythm outside the activity range is not kept', () => {
    // 150 is not a recovery walk.
    expect(withRhythm(DEFAULT_PROFILE, 'recovery', { comfortable: 150 }).rhythm.recovery?.comfortable).toBeNull();
    // 110 turns a minute is not a gentle ride, but is a fine standard one.
    expect(withRhythm(DEFAULT_PROFILE, 'cycleGentle', { comfortable: 110 }).rhythm.cycleGentle?.comfortable).toBeNull();
    expect(withRhythm(DEFAULT_PROFILE, 'cycle', { comfortable: 110 }).rhythm.cycle?.comfortable).toBe(110);
  });

  test('which rhythm a session uses', () => {
    expect(rhythmKey('walk', false)).toBe('walk');
    expect(rhythmKey('recovery', false)).toBe('recovery');
    expect(rhythmKey('cycle', false)).toBe('cycle');
    expect(rhythmKey('cycle', true)).toBe('cycleGentle');
    expect(rhythmKey('run', false)).toBeNull();
    expect(rhythmKey('swim', false)).toBeNull();
  });

  test('no interests picked shows every activity, Walk first', () => {
    expect(shownActivities(DEFAULT_PROFILE)).toEqual(['walk', 'cycle', 'swim', 'strength', 'run', 'recovery']);
    expect(shownActivities(mergeProfile(DEFAULT_PROFILE, { interests: ['run', 'walk'] }))).toEqual(['walk', 'run']);
  });

  test('Recovery mode cannot start until the box is ticked; nothing else is gated', () => {
    expect(mayStart('recovery', DEFAULT_PROFILE)).toBe(false);
    expect(mayStart('recovery', mergeProfile(DEFAULT_PROFILE, { recoveryAcknowledged: true }))).toBe(true);
    for (const id of ['walk', 'run', 'cycle', 'swim', 'strength'] as const) expect(mayStart(id, DEFAULT_PROFILE)).toBe(true);
  });
  test('a ride starts on Gentle unless the rider chose Standard', () => {
    expect(DEFAULT_PROFILE.cycleGentle).toBe(true);
    expect(mergeProfile(DEFAULT_PROFILE, {}).cycleGentle).toBe(true);
    expect(parseProfile(JSON.stringify({ cycleGentle: 'yes' })).cycleGentle).toBe(true);
    expect(mergeProfile(DEFAULT_PROFILE, { cycleGentle: false }).cycleGentle).toBe(false);
  });
});
