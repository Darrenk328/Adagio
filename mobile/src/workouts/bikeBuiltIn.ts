import type { RepeatBlock, StepKind, StructuredWorkout, WorkoutStep } from './model';

/** A comfortable everyday pedalling cadence, used until the rider sets their own. */
export const DEFAULT_BASE_RPM = 85;
const MIN_RPM = 60;
const MAX_RPM = 110;
const MIN = 60;

function step(id: string, kind: StepKind, seconds: number, cadenceTarget: number | null, extra: Partial<WorkoutStep> = {}): WorkoutStep {
  return { id, kind, duration: { type: 'time', seconds }, cadenceTarget, ...extra };
}

function repeat(id: string, times: number, steps: WorkoutStep[]): RepeatBlock {
  return { type: 'repeat', id, times, steps };
}

/**
 * The sample cycling workouts (2.0), built around the rider's usual
 * pedalling cadence in RPM. They are cadence sessions, not power or
 * heart-rate sessions: each step says how fast to turn the pedals.
 * Targets are capped at 120 rpm; above that most riders start to bounce.
 */
export function buildSampleRides(baseRpm: number = DEFAULT_BASE_RPM): StructuredWorkout[] {
  const base = Number.isFinite(baseRpm) ? Math.min(MAX_RPM, Math.max(MIN_RPM, Math.round(baseRpm))) : DEFAULT_BASE_RPM;
  const at = (delta: number) => Math.min(120, Math.max(50, base + delta));
  const builtIn = (id: string, name: string, description: string, steps: StructuredWorkout['steps']): StructuredWorkout => ({
    id: `builtin-ride-${id}`,
    name,
    description,
    sport: 'bike',
    steps,
    builtIn: true,
    createdAt: 0,
    updatedAt: 0,
  });

  return [
    builtIn('spin-ups', 'Spin-ups', 'Six one-minute spells of quicker pedalling in an easy gear, with easy spinning between.', [
      step('su-warm', 'warmup', 8 * MIN, null),
      repeat('su-rep', 6, [step('su-work', 'work', 1 * MIN, at(15), { label: 'Spin-up' }), step('su-rec', 'recovery', 2 * MIN, base)]),
      step('su-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('steady-spin', 'Steady Spin', 'Thirty minutes holding one smooth cadence. Good for an easy day.', [
      step('ss-warm', 'warmup', 5 * MIN, null),
      step('ss-work', 'work', 20 * MIN, base, { label: 'Steady' }),
      step('ss-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('cadence-ladder', 'Cadence Ladder', 'Three minutes each at rising cadences, then back down. Change gear to keep the effort easy.', [
      step('cl-warm', 'warmup', 6 * MIN, null),
      ...[0, 5, 10, 15, 10, 5].map((delta, i) => step(`cl-${i + 1}`, 'work', 3 * MIN, at(delta), { label: `${at(delta)} rpm` })),
      step('cl-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('low-and-high', 'Low and High', 'Alternates three minutes of slower, firmer pedalling with three minutes of quick, light pedalling.', [
      step('lh-warm', 'warmup', 8 * MIN, null),
      repeat('lh-rep', 4, [
        step('lh-low', 'work', 3 * MIN, at(-15), { label: 'Low cadence' }),
        step('lh-high', 'work', 3 * MIN, at(10), { label: 'High cadence' }),
      ]),
      step('lh-cool', 'cooldown', 6 * MIN, null),
    ]),
    builtIn('long-easy', 'Long Easy Ride', 'An hour of relaxed riding at a cadence a touch under your usual, with an easy start and finish.', [
      step('le-warm', 'warmup', 5 * MIN, null),
      step('le-work', 'work', 50 * MIN, at(-3), { label: 'Easy', toleranceOverride: 8 }),
      step('le-cool', 'cooldown', 5 * MIN, null),
    ]),
  ];
}
