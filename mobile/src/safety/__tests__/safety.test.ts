import { COACH_TONES, GENTLE_CUES } from '../copy';
import { ACTIVITIES, type ActivityId } from '../../activity/activity';
import { coachStep, initialLiveCoachState, type LiveCoachConfig, type LiveCoachState } from '../../coaching/liveCoach';
import * as gentle from '../gentleDefaults';
import {
  NO_CHOICE,
  allowedNudge,
  capToCeiling,
  ceilingFor,
  cleanHeartRateLimit,
  coachSettings,
  comfortableTarget,
  encouragementStep,
  initialEncouragement,
  sessionCoaching,
} from '../safety';

const GENTLE_IDS: ActivityId[] = ['walk', 'recovery', 'swim', 'strength'];

describe('gentle defaults stay inside the rules', () => {
  test('gentle cues are 45 to 60 seconds apart', () => {
    expect(gentle.GENTLE_CUE_GAP_MS).toBeGreaterThanOrEqual(gentle.GENTLE_CUE_GAP_LIMITS_MS.min);
    expect(gentle.GENTLE_CUE_GAP_MS).toBeLessThanOrEqual(gentle.GENTLE_CUE_GAP_LIMITS_MS.max);
    for (const id of GENTLE_IDS) expect(ACTIVITIES[id].safety.cueGapMs).toBe(gentle.GENTLE_CUE_GAP_MS);
    expect(sessionCoaching('cycle', { gentle: true }).safety.cueGapMs).toBe(gentle.GENTLE_CUE_GAP_MS);
  });

  test('the nudge is small: +2 to +5, off by default', () => {
    expect(gentle.NUDGE.default).toBe(0);
    expect(gentle.NUDGE.max).toBe(5);
    expect(gentle.NUDGE.choices.filter((n) => n !== 0).every((n) => n >= 2 && n <= 5)).toBe(true);
  });

  test('gentle cycling suggests 50 to 70 turns a minute and never allows more than its range', () => {
    expect(gentle.CYCLE_GENTLE_SUGGESTED).toEqual({ min: 50, max: 70 });
    const c = sessionCoaching('cycle', { gentle: true });
    expect(c.style).toBe('gentle');
    expect(c.range.max).toBeLessThan(ACTIVITIES.cycle.defaultRange[1]);
    expect(c.defaultTarget).toBeGreaterThanOrEqual(50);
    expect(c.defaultTarget).toBeLessThanOrEqual(70);
  });

  test('the walking plan grows slowly and keeps rest days', () => {
    expect(gentle.PROGRESSION.walkStartMinutes).toBe(5);
    expect(gentle.PROGRESSION.walkGoalMinutes).toBe(20);
    expect(gentle.PROGRESSION.walkAddMinutesPerWeek).toBeLessThanOrEqual(3);
    expect(gentle.PROGRESSION.minRestDaysPerWeek).toBeGreaterThanOrEqual(1);
  });

  test('a standard ride is unchanged by the gentle option being off', () => {
    const c = sessionCoaching('cycle');
    expect(c.style).toBe('standard');
    expect(c.words).toBe(ACTIVITIES.cycle.words);
    expect(c.safety).toBe(ACTIVITIES.cycle.safety);
  });
});

describe('never push past comfortable', () => {
  const walk = sessionCoaching('walk');
  const recovery = sessionCoaching('recovery');

  test('the target is the person’s own comfortable rhythm', () => {
    expect(comfortableTarget(walk, { comfortable: 96, nudge: 0, ceiling: null })).toBe(96);
    expect(comfortableTarget(recovery, { comfortable: 64, nudge: 0, ceiling: null })).toBe(64);
  });

  test('before calibrating, the cautious default is used', () => {
    expect(comfortableTarget(walk, NO_CHOICE)).toBe(gentle.WALK.uncalibratedTarget);
    expect(comfortableTarget(recovery, NO_CHOICE)).toBe(gentle.RECOVERY.uncalibratedTarget);
  });

  test('the optional nudge adds a few steps, never more than 5', () => {
    expect(comfortableTarget(walk, { comfortable: 96, nudge: 3, ceiling: null })).toBe(99);
    expect(comfortableTarget(walk, { comfortable: 96, nudge: 5, ceiling: null })).toBe(101);
    expect(allowedNudge(walk, 40)).toBe(5);
    expect(comfortableTarget(walk, { comfortable: 96, nudge: 40, ceiling: null })).toBe(101);
    expect(allowedNudge(walk, -3)).toBe(0);
    expect(allowedNudge(walk, NaN)).toBe(0);
  });

  test('recovery has no nudge at all', () => {
    expect(allowedNudge(recovery, 5)).toBe(0);
    expect(comfortableTarget(recovery, { comfortable: 64, nudge: 5, ceiling: null })).toBe(64);
  });

  test('no target is ever above the ceiling the person set', () => {
    expect(comfortableTarget(walk, { comfortable: 96, nudge: 5, ceiling: 98 })).toBe(98);
    expect(comfortableTarget(walk, { comfortable: 110, nudge: 0, ceiling: 100 })).toBe(100);
    for (let comfortable = 50; comfortable <= 140; comfortable += 7) {
      for (const nudge of [0, 2, 3, 5, 50]) {
        for (const ceiling of [null, 60, 90, 120]) {
          const choice = { comfortable, nudge, ceiling };
          expect(comfortableTarget(walk, choice)).toBeLessThanOrEqual(ceilingFor(walk, choice));
        }
      }
    }
  });

  test('the default ceiling is a little above comfortable, inside the activity range', () => {
    expect(ceilingFor(walk, { comfortable: 96, nudge: 0, ceiling: null })).toBe(96 + gentle.WALK.ceilingAboveComfortable);
    expect(ceilingFor(recovery, { comfortable: 64, nudge: 0, ceiling: null })).toBe(64 + gentle.RECOVERY.ceilingAboveComfortable);
    expect(ceilingFor(walk, { comfortable: 138, nudge: 0, ceiling: null })).toBe(gentle.WALK.range.max);
    expect(ceilingFor(walk, { comfortable: 96, nudge: 0, ceiling: 900 })).toBe(gentle.WALK.range.max);
  });

  test('capToCeiling: the engine’s last line of defence', () => {
    expect(capToCeiling(120, 100)).toBe(100);
    expect(capToCeiling(90, 100)).toBe(90);
    expect(capToCeiling(120, null)).toBe(120);
    expect(capToCeiling(120, undefined)).toBe(120);
    expect(capToCeiling(undefined, 100)).toBeUndefined();
    expect(capToCeiling(120, NaN)).toBe(120);
  });
});

describe('gentle coaching through the live coach', () => {
  function replay(id: ActivityId, readings: number[], target: number, extra: Partial<LiveCoachConfig> = {}) {
    const coaching = sessionCoaching(id);
    const s = coachSettings(coaching);
    const config: LiveCoachConfig = {
      cadence: { target, tolerance: coaching.tolerance, minActive: coaching.minActive },
      minGapMs: s.minGapMs,
      warmupMs: s.warmupMs,
      maxRepeats: s.maxRepeats,
      allowFaster: s.allowFaster,
      texts: {
        'cadence.faster': coaching.words.spokenCues.faster,
        'cadence.slower': coaching.words.spokenCues.slower,
        'cadence.onTarget': coaching.words.spokenCues.onTarget,
        ...(s.heartRateTexts ? { 'hr.high': s.heartRateTexts.high, 'hr.inZone': s.heartRateTexts.inZone } : {}),
      },
      ...extra,
    };
    let state: LiveCoachState = initialLiveCoachState();
    const cues: { sec: number; id: string; text: string }[] = [];
    readings.forEach((cadence, i) => {
      const step = coachStep(state, { cadence }, config, 5_000_000 + i * 3000);
      state = step.state;
      if (step.cue) cues.push({ sec: i * 3, id: step.cue.id, text: step.cue.text });
    });
    return cues;
  }
  const many = (value: number, count: number) => Array.from({ length: count }, () => value);

  test('walking too fast: one kind "ease off", then quiet', () => {
    const cues = replay('walk', many(125, 200), 100);
    expect(cues.map((c) => c.text)).toEqual([GENTLE_CUES.easeOff]);
    expect(cues[0].sec).toBeGreaterThanOrEqual(gentle.GENTLE_QUIET_START_MS / 1000);
  });

  test('cues are never closer together than the gentle gap', () => {
    // In and out of range for ten minutes.
    const readings: number[] = [];
    for (let i = 0; i < 200; i += 1) readings.push(Math.floor(i / 12) % 2 === 0 ? 125 : 100);
    const cues = replay('walk', readings, 100);
    expect(cues.length).toBeGreaterThan(2);
    for (let i = 1; i < cues.length; i += 1) {
      expect((cues[i].sec - cues[i - 1].sec) * 1000).toBeGreaterThanOrEqual(gentle.GENTLE_CUE_GAP_LIMITS_MS.min);
    }
  });

  test('recovery is never asked to go quicker, however slow the walk', () => {
    const cues = replay('recovery', many(45, 300), 70);
    expect(cues).toEqual([]);
  });

  test('walking may get one gentle "a little quicker", worded as an invitation', () => {
    const cues = replay('walk', many(80, 200), 100);
    expect(cues.map((c) => c.text)).toEqual([GENTLE_CUES.quicker]);
    expect(COACH_TONES.warm.quicker).toBe('A little quicker, if that feels good.');
  });

  test('over the heart-rate limit the only cue is "ease off and slow down", and never "quicker"', () => {
    const coaching = sessionCoaching('walk');
    const s = coachSettings(coaching);
    const config: LiveCoachConfig = {
      cadence: { target: 100, tolerance: coaching.tolerance, minActive: coaching.minActive },
      heartRate: { lowBpm: 80, highBpm: 120 },
      minGapMs: s.minGapMs,
      warmupMs: s.warmupMs,
      maxRepeats: s.maxRepeats,
      allowFaster: s.allowFaster,
      texts: { 'hr.high': s.heartRateTexts!.high, 'hr.inZone': s.heartRateTexts!.inZone, 'cadence.faster': coaching.words.spokenCues.faster },
    };
    let state: LiveCoachState = initialLiveCoachState();
    const texts: string[] = [];
    for (let i = 0; i < 200; i += 1) {
      // Walking slowly (which would normally invite "a little quicker") with a high heart rate.
      const step = coachStep(state, { cadence: 80, heartRateBpm: 135 }, config, 9_000_000 + i * 3000);
      state = step.state;
      if (step.cue) texts.push(step.cue.text);
    }
    expect(texts.length).toBeGreaterThan(0);
    expect(new Set(texts)).toEqual(new Set(['Let’s ease off and slow down.']));
  });

  test('no gentle cue says "push", "harder" or "faster"', () => {
    for (const id of [...GENTLE_IDS, 'cycle' as ActivityId]) {
      const c = sessionCoaching(id, { gentle: true });
      for (const text of [...Object.values(c.words.spokenCues), ...Object.values(c.words.bannerTitles), ...Object.values(c.words.zoneWords)]) {
        expect(text).not.toMatch(/push|harder|faster|speed up|pick up/i);
      }
    }
  });
});

describe('heart-rate limit', () => {
  test('kept inside a sensible range; anything else means no limit', () => {
    expect(cleanHeartRateLimit(120)).toBe(120);
    expect(cleanHeartRateLimit('135')).toBe(135);
    expect(cleanHeartRateLimit(40)).toBeNull();
    expect(cleanHeartRateLimit(300)).toBeNull();
    expect(cleanHeartRateLimit('')).toBeNull();
    expect(cleanHeartRateLimit('abc')).toBeNull();
    expect(cleanHeartRateLimit(null)).toBeNull();
  });
});

describe('encouragement', () => {
  const walk = sessionCoaching('walk');
  const warmWords = COACH_TONES.warm.encouragement;

  test('the minimal tone stays quiet while all is well', () => {
    let state = initialEncouragement();
    const said: string[] = [];
    for (let sec = 0; sec <= 1800; sec += 3) {
      const step = encouragementStep(state, { inRange: true, nowMs: sec * 1000 }, walk, COACH_TONES.minimal.encouragement);
      state = step.state;
      if (step.text) said.push(step.text);
    }
    expect(said).toEqual([]);
  });

  test('a kind word after a few steady minutes, then not again for a while', () => {
    let state = initialEncouragement();
    const said: { sec: number; text: string }[] = [];
    for (let sec = 0; sec <= 900; sec += 3) {
      const step = encouragementStep(state, { inRange: true, nowMs: 1_000_000 + sec * 1000 }, walk, warmWords);
      state = step.state;
      if (step.text) said.push({ sec, text: step.text });
    }
    expect(said.length).toBe(5);
    expect(said[0].sec).toBe(gentle.ENCOURAGEMENT_EVERY_MS / 1000);
    for (let i = 1; i < said.length; i += 1) {
      expect((said[i].sec - said[i - 1].sec) * 1000).toBeGreaterThanOrEqual(gentle.ENCOURAGEMENT_EVERY_MS);
    }
    // Different words each time, not the same one on repeat.
    expect(new Set(said.slice(0, 4).map((s) => s.text)).size).toBe(4);
  });

  test('nothing while out of range, and the wait starts again', () => {
    let state = initialEncouragement();
    const said: number[] = [];
    for (let sec = 0; sec <= 400; sec += 3) {
      const inRange = sec < 150 || sec > 200;
      const step = encouragementStep(state, { inRange, nowMs: sec * 1000 }, walk, warmWords);
      state = step.state;
      if (step.text) said.push(sec);
    }
    // Steady from 201 s: the first kind word is three minutes after that.
    expect(said).toEqual([381]);
  });

  test('never right after a coaching cue', () => {
    let state = initialEncouragement();
    const said: number[] = [];
    for (let sec = 0; sec <= 400; sec += 3) {
      const step = encouragementStep(state, { inRange: true, nowMs: sec * 1000, cueJustGiven: sec === 171 }, walk, warmWords);
      state = step.state;
      if (step.text) said.push(sec);
    }
    expect(said).toEqual([351]);
  });
});
