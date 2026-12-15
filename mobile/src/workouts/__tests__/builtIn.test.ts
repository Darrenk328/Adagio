import { buildSampleWorkouts, cadenceAt, DEFAULT_BASE_CADENCE } from '../builtIn';
import { estimateTotalSeconds, expandSteps, hasDistanceSteps, toSegments, validateWorkout } from '../model';

const byName = (base: number, name: string) => {
  const found = buildSampleWorkouts(base).find((w) => w.name === name);
  if (!found) throw new Error(`no workout called ${name}`);
  return found;
};

describe('cadenceAt', () => {
  it('rounds to whole steps per minute', () => {
    expect(cadenceAt(170, 5)).toBe(179); // 178.5 rounds up
    expect(cadenceAt(170, 8)).toBe(184); // 183.6
    expect(cadenceAt(170, -2)).toBe(167); // 166.6
    expect(cadenceAt(170, 0)).toBe(170);
  });
});

describe('buildSampleWorkouts', () => {
  const workouts = buildSampleWorkouts(170);

  it('has five run workouts with the expected names', () => {
    expect(workouts.map((w) => w.name)).toEqual(['Cadence Builder', 'Steady 30', 'Quick Feet', 'Pyramid', 'Long Easy']);
    expect(workouts.every((w) => w.sport === 'run' && w.builtIn === true)).toBe(true);
  });

  it('gives each a stable, unique id and a one-line description', () => {
    expect(new Set(workouts.map((w) => w.id)).size).toBe(5);
    expect(buildSampleWorkouts(182).map((w) => w.id)).toEqual(workouts.map((w) => w.id));
    for (const w of workouts) {
      expect(w.id.startsWith('builtin-')).toBe(true);
      expect(w.description.length).toBeGreaterThan(20);
      expect(w.description.length).toBeLessThan(110);
      expect(w.description).not.toContain('\n');
    }
  });

  it('all pass validation at a range of base cadences', () => {
    for (const base of [140, 155, 170, 185, 200]) {
      for (const w of buildSampleWorkouts(base)) expect(validateWorkout(w)).toEqual({ ok: true, issues: [] });
    }
  });

  it('are all time-only, so the existing engine can run every one', () => {
    for (const w of workouts) {
      expect(hasDistanceSteps(w)).toBe(false);
      expect(toSegments(w, { easyCadence: 170 }).ok).toBe(true);
    }
  });

  it('use whole-number targets only', () => {
    for (const w of buildSampleWorkouts(173)) {
      for (const s of expandSteps(w)) if (s.cadenceTarget !== null) expect(Number.isInteger(s.cadenceTarget)).toBe(true);
    }
  });

  it('have unique step ids once expanded', () => {
    for (const w of workouts) {
      const ids = expandSteps(w).map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('make no medical or injury claims', () => {
    const text = workouts.map((w) => `${w.name} ${w.description}`).join(' ').toLowerCase();
    for (const word of ['injur', 'prevent', 'heal', 'pain', 'medical', 'cure', 'treat', 'safe', 'risk', 'proven']) {
      expect(text).not.toContain(word);
    }
  });

  it('Cadence Builder: warm-up, 6 x (1 min at +5% / 2 min at base), cool-down', () => {
    const steps = expandSteps(byName(170, 'Cadence Builder'));
    expect(steps).toHaveLength(14);
    expect(steps[0].kind).toBe('warmup');
    expect(steps[13].kind).toBe('cooldown');
    const work = steps.filter((s) => s.kind === 'work');
    expect(work).toHaveLength(6);
    expect(work.every((s) => s.cadenceTarget === 179 && s.duration.type === 'time' && s.duration.seconds === 60)).toBe(true);
    const rec = steps.filter((s) => s.kind === 'recovery');
    expect(rec.every((s) => s.cadenceTarget === 170 && s.duration.type === 'time' && s.duration.seconds === 120)).toBe(true);
    expect(estimateTotalSeconds(byName(170, 'Cadence Builder'))).toBe(28 * 60);
  });

  it('Steady 30: 5 + 20 at base + 5 = 30 minutes', () => {
    const w = byName(176, 'Steady 30');
    const steps = expandSteps(w);
    expect(steps.map((s) => (s.duration.type === 'time' ? s.duration.seconds : 0))).toEqual([300, 1200, 300]);
    expect(steps[1].cadenceTarget).toBe(176);
    expect(estimateTotalSeconds(w)).toBe(30 * 60);
  });

  it('Quick Feet: 30-second pickups at +8%', () => {
    const work = expandSteps(byName(170, 'Quick Feet')).filter((s) => s.kind === 'work');
    expect(work.length).toBeGreaterThanOrEqual(6);
    expect(work.every((s) => s.cadenceTarget === 184 && s.duration.type === 'time' && s.duration.seconds === 30)).toBe(true);
  });

  it('Pyramid: 1-2-3-2-1 minutes at +4% with equal recoveries', () => {
    const steps = expandSteps(byName(170, 'Pyramid'));
    const seconds = (kind: string) => steps.filter((s) => s.kind === kind).map((s) => (s.duration.type === 'time' ? s.duration.seconds : 0));
    expect(seconds('work')).toEqual([60, 120, 180, 120, 60]);
    expect(seconds('recovery')).toEqual([60, 120, 180, 120, 60]);
    expect(steps.filter((s) => s.kind === 'work').every((s) => s.cadenceTarget === 177)).toBe(true);
  });

  it('Long Easy: 45 minutes at base -2% with a relaxed tolerance', () => {
    const w = byName(170, 'Long Easy');
    const steps = expandSteps(w);
    expect(estimateTotalSeconds(w)).toBe(45 * 60);
    expect(steps[0].cadenceTarget).toBe(167);
    expect(steps[0].toleranceOverride).toBeGreaterThan(5);
  });

  it('follows the base cadence', () => {
    expect(expandSteps(byName(180, 'Cadence Builder'))[1].cadenceTarget).toBe(189);
    expect(expandSteps(byName(160, 'Cadence Builder'))[1].cadenceTarget).toBe(168);
  });

  it('falls back to a sensible base for broken input and clamps extremes', () => {
    expect(expandSteps(byName(NaN, 'Steady 30'))[1].cadenceTarget).toBe(DEFAULT_BASE_CADENCE);
    expect(expandSteps(byName(20, 'Steady 30'))[1].cadenceTarget).toBe(120);
    expect(expandSteps(byName(900, 'Steady 30'))[1].cadenceTarget).toBe(220);
    for (const w of buildSampleWorkouts(900)) expect(validateWorkout(w).ok).toBe(true);
  });
});
