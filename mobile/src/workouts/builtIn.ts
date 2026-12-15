/**
 * The sample workouts that ship with Adagio.
 *
 * Every cadence target is worked out from the runner's own base cadence
 * (for example "+5%"), so the same workout suits a 160 spm runner and a
 * 180 spm runner. Targets are rounded to whole steps per minute.
 *
 * Wording note: these are practice sessions for step rhythm. The
 * descriptions deliberately make no health or injury claims.
 */
import type { RepeatBlock, StepKind, StructuredWorkout, WorkoutStep } from './model';

/** Used when we don't know the runner's base cadence yet. */
export const DEFAULT_BASE_CADENCE = 170;
const MIN_BASE = 120;
const MAX_BASE = 220;

/** Base cadence moved by a percentage, as a whole number: cadenceAt(170, 5) = 179. */
export function cadenceAt(baseCadence: number, percent: number): number {
  return Math.round(baseCadence * (1 + percent / 100));
}

function safeBase(baseCadence: number): number {
  if (!Number.isFinite(baseCadence)) return DEFAULT_BASE_CADENCE;
  return Math.min(MAX_BASE, Math.max(MIN_BASE, Math.round(baseCadence)));
}

function step(id: string, kind: StepKind, seconds: number, cadenceTarget: number | null, extra: Partial<WorkoutStep> = {}): WorkoutStep {
  return { id, kind, duration: { type: 'time', seconds }, cadenceTarget, ...extra };
}

function repeat(id: string, times: number, steps: WorkoutStep[]): RepeatBlock {
  return { type: 'repeat', id, times, steps };
}

const MIN = 60;

/**
 * Builds the five sample workouts for a runner with this base cadence.
 * The ids never change, so the app can recognise a built-in workout later.
 */
export function buildSampleWorkouts(baseCadence: number): StructuredWorkout[] {
  const base = safeBase(baseCadence);
  const at = (percent: number) => cadenceAt(base, percent);
  const builtIn = (id: string, name: string, description: string, steps: StructuredWorkout['steps']): StructuredWorkout => ({
    id: `builtin-${id}`,
    name,
    description,
    sport: 'run',
    steps,
    builtIn: true,
    createdAt: 0,
    updatedAt: 0,
  });

  return [
    builtIn('cadence-builder', 'Cadence Builder', 'Six one-minute efforts at a slightly quicker step rate, with easy running between.', [
      step('cb-warm', 'warmup', 5 * MIN, null),
      repeat('cb-rep', 6, [step('cb-work', 'work', 1 * MIN, at(5)), step('cb-rec', 'recovery', 2 * MIN, base)]),
      step('cb-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('steady-30', 'Steady 30', 'Thirty minutes: an easy start, twenty minutes holding your usual cadence, an easy finish.', [
      step('s30-warm', 'warmup', 5 * MIN, null),
      step('s30-work', 'work', 20 * MIN, base, { label: 'Steady' }),
      step('s30-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('quick-feet', 'Quick Feet', 'Eight short 30-second pickups with light, quick steps and plenty of easy running.', [
      step('qf-warm', 'warmup', 5 * MIN, null),
      repeat('qf-rep', 8, [step('qf-work', 'work', 30, at(8), { label: 'Pickup' }), step('qf-rec', 'recovery', 90, null)]),
      step('qf-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('pyramid', 'Pyramid', 'Efforts of 1, 2, 3, 2 and 1 minutes at a quicker cadence, each followed by the same time easy.', [
      step('py-warm', 'warmup', 5 * MIN, null),
      ...[1, 2, 3, 2, 1].flatMap((minutes, i) => [
        step(`py-work-${i + 1}`, 'work', minutes * MIN, at(4)),
        step(`py-rec-${i + 1}`, 'recovery', minutes * MIN, base),
      ]),
      step('py-cool', 'cooldown', 5 * MIN, null),
    ]),
    builtIn('long-easy', 'Long Easy', 'Forty-five relaxed minutes just under your usual cadence, with a wider target zone.', [
      step('le-work', 'work', 45 * MIN, at(-2), { label: 'Easy run', toleranceOverride: 8 }),
    ]),
  ];
}
