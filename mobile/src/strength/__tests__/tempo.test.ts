import { wordingProblems } from '../../safety/copy';
import { STRENGTH } from '../../safety/gentleDefaults';
import {
  EXERCISES,
  PHASE_WORD,
  READY_SEC,
  STRENGTH_NOTE,
  makeTempoPlan,
  positionWords,
  repSeconds,
  setSeconds,
  tempoCue,
  tempoLabel,
  tempoPosition,
  tempoWords,
  totalSeconds,
  type TempoPosition,
} from '../tempo';

const plan = makeTempoPlan({ tempo: { lowerSec: 3, pauseSec: 1, liftSec: 1 }, sets: 2, reps: 3, restSec: 20 });

describe('the plan', () => {
  test('3-1-1 is five seconds a repetition', () => {
    expect(repSeconds(plan.tempo)).toBe(5);
    expect(setSeconds(plan)).toBe(READY_SEC + 15);
    // Two sets and one rest: no rest after the last set.
    expect(totalSeconds(plan)).toBe(2 * 20 + 20);
    expect(tempoLabel(plan.tempo)).toBe('3-1-1');
    expect(tempoWords(plan.tempo)).toBe('Lower for 3 seconds, pause for 1, lift for 1.');
    expect(tempoWords({ lowerSec: 2, pauseSec: 0, liftSec: 2 })).toBe('Lower for 2 seconds, lift for 2.');
  });

  test('is kept inside the safe limits whatever was saved', () => {
    const wild = makeTempoPlan({ tempo: { lowerSec: 99, pauseSec: -4, liftSec: 0 }, sets: 40, reps: 500, restSec: 1 });
    expect(wild.tempo).toEqual({ lowerSec: STRENGTH.phaseLimitsSec.max, pauseSec: 0, liftSec: 1 });
    expect(wild.sets).toBe(STRENGTH.sets.max);
    expect(wild.reps).toBe(STRENGTH.reps.max);
    expect(wild.restSec).toBe(STRENGTH.restSec.min);
    const broken = makeTempoPlan({ tempo: { lowerSec: NaN, pauseSec: NaN, liftSec: NaN }, sets: NaN, reps: NaN, restSec: NaN });
    expect(repSeconds(broken.tempo)).toBeGreaterThanOrEqual(2);
    expect(Number.isFinite(totalSeconds(broken))).toBe(true);
  });
});

describe('where the session is', () => {
  const at = (sec: number) => tempoPosition(plan, sec);

  test('the count-in, then lower, pause, lift for each repetition', () => {
    expect(at(0)).toMatchObject({ phase: 'ready', set: 1, rep: 0, count: 1, phaseSec: 5 });
    expect(at(4.9)).toMatchObject({ phase: 'ready', count: 5 });
    expect(at(5)).toMatchObject({ phase: 'lower', set: 1, rep: 1, repsDone: 0, count: 1, phaseSec: 3 });
    expect(at(6)).toMatchObject({ phase: 'lower', count: 2 });
    expect(at(7)).toMatchObject({ phase: 'lower', count: 3 });
    expect(at(8)).toMatchObject({ phase: 'pause', rep: 1, count: 1 });
    expect(at(9)).toMatchObject({ phase: 'lift', rep: 1, count: 1 });
    expect(at(10)).toMatchObject({ phase: 'lower', rep: 2, repsDone: 1 });
    expect(at(19.5)).toMatchObject({ phase: 'lift', rep: 3 });
  });

  test('rest between sets, then the next set, then done', () => {
    expect(at(20)).toMatchObject({ phase: 'rest', set: 1, repsDone: 3, count: 1, phaseSec: 20 });
    expect(at(39)).toMatchObject({ phase: 'rest', remainingSec: 1 });
    expect(at(40)).toMatchObject({ phase: 'ready', set: 2 });
    expect(at(45)).toMatchObject({ phase: 'lower', set: 2, rep: 1 });
    expect(at(59.9)).toMatchObject({ phase: 'lift', set: 2, rep: 3 });
    expect(at(60)).toMatchObject({ phase: 'done' });
    expect(at(9999)).toMatchObject({ phase: 'done' });
    expect(at(-5)).toMatchObject({ phase: 'ready', set: 1 });
  });

  test('every second of every plan is in exactly one phase, and the repetitions add up', () => {
    for (const p of [
      plan,
      makeTempoPlan({ tempo: { lowerSec: 2, pauseSec: 0, liftSec: 2 }, sets: 3, reps: 5, restSec: 30 }),
      makeTempoPlan({ tempo: { lowerSec: 4, pauseSec: 2, liftSec: 1 }, sets: 1, reps: 10, restSec: 60 }),
    ]) {
      let lowers = 0;
      let previous: TempoPosition | null = null;
      for (let s = 0; s < totalSeconds(p); s += 1) {
        const pos = tempoPosition(p, s);
        expect(pos.phase).not.toBe('done');
        expect(pos.count).toBeGreaterThanOrEqual(1);
        expect(pos.count).toBeLessThanOrEqual(pos.phaseSec);
        if (pos.phase === 'lower' && (previous?.phase !== 'lower' || previous.rep !== pos.rep)) lowers += 1;
        previous = pos;
      }
      expect(lowers).toBe(p.sets * p.reps);
      expect(tempoPosition(p, totalSeconds(p)).phase).toBe('done');
    }
  });

  test('a tempo with no pause never shows a pause', () => {
    const p = makeTempoPlan({ tempo: { lowerSec: 2, pauseSec: 0, liftSec: 2 }, sets: 1, reps: 3, restSec: 20 });
    for (let s = 0; s < totalSeconds(p); s += 0.5) expect(tempoPosition(p, s).phase).not.toBe('pause');
  });
});

describe('what is said and tapped', () => {
  const run = () => {
    const out: string[] = [];
    let previous: TempoPosition | null = null;
    for (let s = 0; s <= totalSeconds(plan); s += 1) {
      const pos = tempoPosition(plan, s);
      const cue = tempoCue(plan, previous, pos);
      out.push(`${s}:${cue.say ?? ''}:${cue.tap ?? ''}`);
      previous = pos;
    }
    return out;
  };

  test('one word at each change, light taps on the seconds between', () => {
    const cues = run();
    expect(cues.slice(0, 11)).toEqual([
      '0:Get ready.:strong',
      '1::',
      '2::',
      '3::',
      '4::',
      '5:1. Lower.:strong',
      '6::light',
      '7::light',
      '8:Pause.:strong',
      '9:Lift.:strong',
      '10:2. Lower.:strong',
    ]);
  });

  test('rest is announced, its last three seconds are counted in, and the end is said once', () => {
    const cues = run();
    expect(cues[20]).toBe('20:Rest. 20 seconds.:strong');
    expect(cues[21]).toBe('21::');
    expect(cues.slice(37, 41)).toEqual(['37:3:light', '38:2:light', '39:1:light', '40:Set 2. Get ready.:strong']);
    expect(cues[60]).toBe('60:All done. Well done.:strong');
    const done = tempoPosition(plan, 61);
    expect(tempoCue(plan, tempoPosition(plan, 60), done)).toEqual({ say: null, tap: null });
  });

  test('never more than one spoken cue a second, and never advice on how to move', () => {
    for (const line of run()) {
      const say = line.split(':')[1];
      expect(say.length).toBeLessThan(30);
      expect(say).not.toMatch(/straight|knees|back|posture|form|should|correct/i);
    }
  });

  test('position in words', () => {
    expect(positionWords(plan, tempoPosition(plan, 0))).toBe('Set 1 of 2, get ready');
    expect(positionWords(plan, tempoPosition(plan, 11))).toBe('Set 1 of 2, repetition 2 of 3');
    expect(positionWords(plan, tempoPosition(plan, 25))).toBe('Rest before set 2 of 2');
    expect(positionWords(plan, tempoPosition(plan, 60))).toBe('All sets done');
  });
});

describe('exercises', () => {
  test('are names only, with chair options, and wellness wording', () => {
    expect(EXERCISES.filter((e) => e.position === 'seated').length).toBeGreaterThanOrEqual(3);
    expect(new Set(EXERCISES.map((e) => e.id)).size).toBe(EXERCISES.length);
    for (const e of EXERCISES) {
      expect(Object.keys(e).sort()).toEqual(['id', 'name', 'position']);
      expect(wordingProblems(e.name)).toEqual([]);
    }
    expect(wordingProblems(STRENGTH_NOTE)).toEqual([]);
    expect(Object.values(PHASE_WORD).every((w) => wordingProblems(w).length === 0)).toBe(true);
  });
});
