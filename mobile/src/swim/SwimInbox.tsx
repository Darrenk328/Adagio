import { useEffect, useRef } from 'react';
import * as HealthKitCadence from '../../modules/healthkit-cadence';
import * as GarminCadence from '../../modules/garmin-cadence';
import type { WorkoutSummaryParams } from '../navigation/WorkoutStack';
import { useWorkoutHistory } from '../workout/WorkoutHistoryContext';
import { alreadySaved, fromAppleWatch, fromGarmin, swimTitle, type SwimRecordInput } from './swim';

/**
 * Saves swims as the watch delivers them. A swim is recorded on the Apple
 * Watch or Garmin alone and its summary arrives later, whenever the phone
 * is next in reach, so this listens for the whole time the app is open and
 * also collects anything that arrived while it was closed. Each swim is
 * saved once (its start time identifies it). Swims stay on the phone: they
 * are not sent to iCloud or Strava.
 *
 * Renders nothing. Needs WorkoutHistoryProvider above it.
 */
export default function SwimInbox() {
  const { workouts, isLoading, addWorkout } = useWorkoutHistory();
  const latest = useRef(workouts);
  latest.current = workouts;
  // Start times saved in this session, so two deliveries a moment apart can't both be saved.
  const seen = useRef<number[]>([]);

  useEffect(() => {
    if (isLoading) return;
    const save = (input: SwimRecordInput | null) => {
      if (!input) return;
      if (alreadySaved(latest.current, input.startedAtMs) || seen.current.some((t) => Math.abs(t - input.startedAtMs) <= 2000)) return;
      seen.current.push(input.startedAtMs);
      const summary: WorkoutSummaryParams = {
        playlistName: swimTitle(input.swim),
        durationSec: input.durationSec,
        cadenceSource: input.swim.source,
        unit: 'spm',
        activity: 'swim',
        tolerance: 0,
        ...(input.swim.targetStrokesPerMin != null ? { targetCadence: input.swim.targetStrokesPerMin } : {}),
        paceUnit: 'mi',
        samples: [],
        songs: [],
        startedAtMs: input.startedAtMs,
        musicFree: true,
        swim: input.swim,
      };
      void addWorkout(summary, { endedAt: input.startedAtMs + input.durationSec * 1000 }).catch(() => {
        // Not saved: let a later delivery try again.
        seen.current = seen.current.filter((t) => t !== input.startedAtMs);
      });
    };

    let watchSub: { remove: () => void } | null = null;
    let garminSub: { remove: () => void } | null = null;
    try {
      // Listen first, then collect what arrived earlier (the module's own advice).
      watchSub = HealthKitCadence.addSwimSummaryListener((s) => save(fromAppleWatch(s)));
      void HealthKitCadence.consumePendingSwimSummaries()
        .then((list) => list.forEach((s) => save(fromAppleWatch(s))))
        .catch(() => {});
    } catch {
      // A build made before swimming existed: nothing to listen to.
    }
    try {
      garminSub = GarminCadence.addSwimSummaryListener((s) => save(fromGarmin(s)));
    } catch {
      // As above.
    }
    return () => {
      watchSub?.remove();
      garminSub?.remove();
    };
  }, [isLoading, addWorkout]);

  return null;
}
