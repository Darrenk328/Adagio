import { useMemo, useRef } from 'react';
import { expandSteps, type ExpandedStep, type StructuredWorkout } from './model';
import { initialProgressState, workoutProgress, type ProgressState, type WorkoutProgress } from './progress';

/**
 * The React side of progress.ts: keeps the small "where did this step
 * begin" state between renders, so a screen can just pass the totals.
 *
 *   const { steps, progress } = useWorkoutProgress(workout, { elapsedSec, distanceMeters });
 *
 * Pass the engine's active clock (it stops while paused) and distance.
 * A different workout, or the clock going back to zero, starts again.
 */
export function useWorkoutProgress(
  workout: StructuredWorkout,
  totals: { elapsedSec: number; distanceMeters: number },
  options: { paceSecPerKm?: number } = {},
): { steps: ExpandedStep[]; progress: WorkoutProgress<ExpandedStep> } {
  const steps = useMemo(() => expandSteps(workout), [workout]);
  const stateRef = useRef<{ steps: ExpandedStep[]; state: ProgressState }>({ steps, state: initialProgressState() });
  if (stateRef.current.steps !== steps || totals.elapsedSec < stateRef.current.state.stepStartElapsedSec) {
    stateRef.current = { steps, state: initialProgressState() };
  }
  const progress = workoutProgress(steps, totals, stateRef.current.state, options);
  stateRef.current.state = progress.state;
  return { steps, progress };
}
