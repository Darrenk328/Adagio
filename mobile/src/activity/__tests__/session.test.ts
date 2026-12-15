import { wordingProblems } from '../../safety/copy';
import * as gentle from '../../safety/gentleDefaults';
import { DEFAULT_PROFILE, mergeProfile, withRhythm } from '../profile';
import { buildPreset, comfortStatus, minutesText, plannedTimeMessage, plannedTimeReached, sessionTitle, summariseSession } from '../session';

describe('session presets', () => {
  test('before calibrating: the cautious default, flagged as uncalibrated', () => {
    const preset = buildPreset(DEFAULT_PROFILE, 'walk');
    expect(preset).toMatchObject({
      activity: 'walk',
      targetCadence: gentle.WALK.uncalibratedTarget,
      tolerance: gentle.WALK.tolerance,
      ceiling: gentle.WALK.uncalibratedTarget + gentle.WALK.ceilingAboveComfortable,
      uncalibrated: true,
    });
    expect(preset.gentle).toBeUndefined();
  });

  test('after calibrating: the person’s own rhythm, their nudge, capped by their ceiling', () => {
    let p = withRhythm(DEFAULT_PROFILE, 'walk', { comfortable: 96 });
    expect(buildPreset(p, 'walk')).toMatchObject({ targetCadence: 96, ceiling: 106 });
    expect(buildPreset(p, 'walk').uncalibrated).toBeUndefined();
    p = withRhythm(p, 'walk', { nudge: 5 });
    expect(buildPreset(p, 'walk').targetCadence).toBe(101);
    p = withRhythm(p, 'walk', { ceiling: 98 });
    expect(buildPreset(p, 'walk')).toMatchObject({ targetCadence: 98, ceiling: 98 });
  });

  test('recovery is indoor by default, with no nudge', () => {
    const p = withRhythm(DEFAULT_PROFILE, 'recovery', { comfortable: 64, nudge: 5 });
    expect(buildPreset(p, 'recovery', { plannedMinutes: 5 })).toMatchObject({ targetCadence: 64, ceiling: 69, plannedMinutes: 5, indoor: true });
  });

  test('cycling: gentle rides use the gentle rhythm and range, standard rides their own', () => {
    let p = mergeProfile(DEFAULT_PROFILE, { cycleGentle: true, cycleIndoor: true });
    p = withRhythm(p, 'cycleGentle', { comfortable: 58 });
    p = withRhythm(p, 'cycle', { comfortable: 88 });
    expect(buildPreset(p, 'cycle')).toMatchObject({ gentle: true, targetCadence: 58, ceiling: 68, indoor: true });
    expect(buildPreset(p, 'cycle', { gentle: false, indoor: false })).toMatchObject({ targetCadence: 88 });
    expect(buildPreset(p, 'cycle', { gentle: false }).gentle).toBeUndefined();
    expect(buildPreset(p, 'cycle', { gentle: false, indoor: false }).indoor).toBeUndefined();
  });

  test('titles', () => {
    expect(sessionTitle({ activity: 'walk' })).toBe('Walk');
    expect(sessionTitle({ activity: 'cycle', gentle: true })).toBe('Gentle ride');
    expect(sessionTitle({ activity: 'cycle' })).toBe('Ride');
    expect(sessionTitle({ activity: 'recovery' })).toBe('Gentle walk');
    expect(sessionTitle({ activity: 'walk', title: 'Steady walking' })).toBe('Steady walking');
  });
});

describe('the status line on the session screen', () => {
  const base = { activity: 'walk' as const, target: 100, tolerance: 8, live: true, noSource: false };

  test('comfortable, above and below, in words', () => {
    expect(comfortStatus({ ...base, current: 104 })).toMatchObject({ state: 'comfortable', text: 'Comfortable' });
    expect(comfortStatus({ ...base, current: 120 })).toMatchObject({ state: 'above', text: 'Ease off' });
    expect(comfortStatus({ ...base, current: 80 })).toMatchObject({ state: 'below', text: 'A little quicker' });
  });

  test('recovery below the range is never told to go quicker', () => {
    expect(comfortStatus({ ...base, activity: 'recovery', current: 50, target: 70, tolerance: 10 }).text).toBe('Nice and steady');
  });

  test('no sensor, and waiting for one', () => {
    expect(comfortStatus({ ...base, current: null, noSource: true }).text).toBe('Move at your own pace');
    expect(comfortStatus({ ...base, current: null, live: false }).text).toBe('Connecting…');
    expect(comfortStatus({ ...base, current: null }).text).toBe('Start whenever you are ready');
  });
});

describe('planned time', () => {
  test('told once, at the planned minute, and never ends the session', () => {
    expect(plannedTimeReached(299, 5, false)).toBe(false);
    expect(plannedTimeReached(300, 5, false)).toBe(true);
    expect(plannedTimeReached(301, 5, true)).toBe(false);
    expect(plannedTimeReached(9999, null, false)).toBe(false);
    expect(plannedTimeMessage(5, 'walk')).toBe('That’s your 5 minutes. Finish your walk whenever you like.');
    expect(plannedTimeMessage(1, 'session')).toBe('That’s your 1 minute. Finish your session whenever you like.');
  });
});

describe('the end-of-session summary', () => {
  const samples = (values: number[], stepSec = 5) => values.map((cadence, i) => ({ t: i * stepSec, cadence }));

  test('time, steps, average and time in the comfortable range', () => {
    // 10 minutes: 100 steps a minute throughout.
    const s = summariseSession({
      activity: 'walk',
      durationSec: 600,
      targetCadence: 100,
      tolerance: 8,
      samples: samples(Array.from({ length: 121 }, () => 100)),
      startedAtMs: 1_700_000_000_000,
    });
    expect(s.minutes).toBe(10);
    expect(s.average).toBe(100);
    expect(s.count).toBe(1000);
    expect(s.comfortablePercent).toBe(100);
  });

  test('standing still does not count towards the average or the range', () => {
    const values = [...Array.from({ length: 60 }, () => 96), ...Array.from({ length: 20 }, () => 0), ...Array.from({ length: 40 }, () => 120)];
    const s = summariseSession({ activity: 'walk', durationSec: 600, targetCadence: 96, tolerance: 8, samples: samples(values) });
    expect(s.average).toBe(106);
    expect(s.comfortablePercent).toBe(60);
  });

  test('the watch’s own step count is used when it sends one', () => {
    const withSteps = [
      { t: 0, cadence: 100, steps: 40 },
      { t: 60, cadence: 100, steps: 141 },
      { t: 120, cadence: 100, steps: 239 },
    ];
    expect(summariseSession({ activity: 'walk', durationSec: 120, targetCadence: 100, tolerance: 8, samples: withSteps }).count).toBe(199);
  });

  test('a long gap in readings is not counted as walking the whole time', () => {
    const gappy = [
      { t: 0, cadence: 100 },
      { t: 5, cadence: 100 },
      { t: 305, cadence: 100 },
      { t: 310, cadence: 100 },
    ];
    // 5 s + 10 s (capped) + 5 s at 100 a minute.
    expect(summariseSession({ activity: 'walk', durationSec: 310, targetCadence: 100, tolerance: 8, samples: gappy }).count).toBe(33);
  });

  test('no sensor: time and a kind message, nothing made up', () => {
    const s = summariseSession({ activity: 'recovery', durationSec: 190, tolerance: 10, samples: [] });
    expect(s).toMatchObject({ minutes: 3, count: null, average: null, comfortablePercent: null });
    expect(s.message.length).toBeGreaterThan(5);
  });

  test('the message is kind, never a grade, and the same each time the session is opened', () => {
    for (let i = 0; i < 12; i += 1) {
      const record = { activity: 'walk' as const, durationSec: 300 + i, tolerance: 8, samples: [], startedAtMs: 1_700_000_000_000 + i * 1000 };
      const a = summariseSession(record);
      expect(summariseSession(record).message).toBe(a.message);
      expect(wordingProblems(a.message)).toEqual([]);
      expect(a.message).not.toMatch(/score|grade|bad|fail|only|should have|\d/i);
    }
  });

  test('the message names the right activity', () => {
    const messages = new Set<string>();
    for (let i = 0; i < 8; i += 1) {
      messages.add(summariseSession({ activity: 'cycle', gentle: true, durationSec: 600, tolerance: 8, samples: [], startedAtMs: i * 1000 }).message);
    }
    expect([...messages].some((m) => /walk/.test(m))).toBe(false);
  });

  test('minutes in words', () => {
    expect(minutesText(1)).toBe('1 minute');
    expect(minutesText(12)).toBe('12 minutes');
  });
});
