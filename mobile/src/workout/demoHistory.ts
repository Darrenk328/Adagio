import type { WorkoutRecord } from './WorkoutHistoryContext';

/**
 * DEVELOPMENT ONLY (EXPO_PUBLIC_DEMO_HISTORY=1): made-up runs, so History,
 * trends and run analysis can be looked at in the simulator, which has no
 * real runs. Never used in a release build, and never written to disk:
 * the real history file is left alone.
 *
 * The runs tell a believable story: about three a week for five weeks,
 * average cadence creeping up from 164 toward 170, and cadence sagging a
 * little in the last third of the longer runs.
 */
export const DEMO_HISTORY = __DEV__ && process.env.EXPO_PUBLIC_DEMO_HISTORY === '1';

/** Small repeatable random-number generator, so the demo looks the same every launch. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

export function buildDemoHistory(now: Date = new Date()): WorkoutRecord[] {
  const random = seeded(7);
  const records: WorkoutRecord[] = [];
  // Days ago, minutes, name.
  const plan: [number, number, string][] = [
    [1, 28, 'Cadence Builder'], [3, 35, 'Run without music'], [5, 52, 'Long Easy'],
    [8, 30, 'Steady 30'], [10, 28, 'Cadence Builder'], [12, 48, 'Long Easy'],
    [15, 26, 'Quick Feet'], [17, 32, 'Run without music'], [19, 45, 'Long Easy'],
    [22, 30, 'Steady 30'], [24, 25, 'Run without music'], [26, 40, 'Long Easy'],
    [29, 24, 'Run without music'], [31, 30, 'Steady 30'], [33, 36, 'Long Easy'],
  ];
  plan.forEach(([daysAgo, minutes, name], index) => {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 7 + (index % 3) * 5, 20 + index);
    const durationSec = minutes * 60;
    // Newer runs have a higher base cadence (the "progress").
    const base = 170 - daysAgo * 0.18;
    const target = 170;
    const samples = [];
    for (let t = 0; t <= durationSec; t += 5) {
      const progress = t / durationSec;
      const warmUp = t < 180 ? -6 * (1 - t / 180) : 0;
      const fade = minutes >= 40 && progress > 0.66 ? -7 * ((progress - 0.66) / 0.34) : 0;
      const wobble = (random() - 0.5) * 5 + Math.sin(t / 47) * 1.5;
      // A short stop at a crossing in some runs.
      const stopped = index % 4 === 2 && t > 600 && t < 640;
      samples.push({ t, cadence: stopped ? 0 : Math.round(base + warmUp + fade + wobble), speedMps: stopped ? 0 : 2.9 + (random() - 0.5) * 0.3 });
    }
    records.push({
      id: `demo-${index}`,
      endedAt: end.getTime(),
      startedAtMs: end.getTime() - durationSec * 1000,
      playlistName: name,
      durationSec,
      cadenceSource: 'appleWatch',
      unit: 'spm',
      tolerance: 5,
      targetCadence: target,
      paceUnit: 'km',
      samples,
      songs: [],
      musicFree: true,
      gpsDistanceMeters: Math.round(durationSec * 2.9),
      pulse: { faster: 2 + (index % 4), slower: index % 2, onTarget: 3 + (index % 3) },
    } as WorkoutRecord);
  });
  return records.sort((a, b) => b.endedAt - a.endedAt);
}
