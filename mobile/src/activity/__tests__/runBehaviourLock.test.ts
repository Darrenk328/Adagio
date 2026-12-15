// Written BEFORE the 2.0 "Move Your Way" Activity refactor, against the
// code as it was on release/2.0. It pins down what a runner (and a rider)
// gets today: the words, the ranges, and the exact cues of two replayed
// workouts. If one of these fails, the refactor changed running or riding.
// Fix the code, not this file.

import { coachReading, initialCoachState, MIN_RUNNING_CADENCE, MIN_CUE_INTERVAL_MS } from '../../cadence/cadenceCoach';
import { coachStep, initialLiveCoachState, type LiveCoachConfig, type LiveCoachState } from '../../coaching/liveCoach';
import { SPORT_CONFIG } from '../../sport/sport';

/** A made-up run: one cadence reading every 3 s. */
function scriptedRun(): number[] {
  const readings: number[] = [];
  const push = (value: number, count: number) => {
    for (let i = 0; i < count; i += 1) readings.push(value);
  };
  push(150, 10); // standing start, slow
  push(160, 25); // too slow for 170 ± 5
  push(170, 20); // on target
  push(182, 30); // too fast
  push(171, 10); // back
  push(40, 5); // stopped at a crossing
  push(158, 40); // slow again, for a long time
  push(169, 10);
  return readings;
}

describe('running behaviour is locked in', () => {
  test('the run and bike tables are exactly what they were', () => {
    expect(SPORT_CONFIG.run).toEqual({
      sport: 'run',
      label: 'Run',
      workoutNoun: 'run',
      beta: false,
      unitLabel: 'spm',
      spokenUnit: 'steps per minute',
      targetLabel: 'Target cadence',
      defaultTarget: 170,
      range: { min: 120, max: 220 },
      defaultTolerance: 5,
      presets: [150, 160, 170, 180],
      minActiveCadence: 60,
      spokenCues: { faster: 'Pick up the pace a bit.', slower: 'Ease off the pace a bit.', onTarget: 'Back on target' },
      bannerTitles: { faster: 'Speed up', slower: 'Slow down', onTarget: 'Back on target' },
      zoneWords: { onTarget: 'On target', tooSlow: 'Speed up', tooFast: 'Slow down' },
      icon: 'walk',
      iconOutline: 'walk-outline',
      cadenceSources: ['garmin', 'appleWatch', 'healthkit', 'bleSensor'],
      sensorNeededCopy: 'Pick a cadence source in Settings to get live coaching.',
      stravaSportType: 'Run',
      tcxSport: 'Running',
      stravaName: 'Run with Adagio',
      legacyActivity: 'running',
    });
    expect(SPORT_CONFIG.bike.spokenCues).toEqual({ faster: 'Spin faster.', slower: 'Ease off.', onTarget: 'Back on target' });
    expect(SPORT_CONFIG.bike.range).toEqual({ min: 50, max: 130 });
    expect(SPORT_CONFIG.bike.defaultTarget).toBe(85);
    expect(SPORT_CONFIG.bike.minActiveCadence).toBe(20);
    expect(SPORT_CONFIG.bike.cadenceSources).toEqual(['bleSensor']);
    expect(MIN_RUNNING_CADENCE).toBe(60);
    expect(MIN_CUE_INTERVAL_MS).toBe(25_000);
  });

  test('1.x coaching (smart coaching off): the same cues at the same moments', () => {
    const state = initialCoachState();
    const cues: string[] = [];
    scriptedRun().forEach((cadence, i) => {
      const now = 1_000_000 + i * 3000;
      // The engine gives the coach no reading at all below the minimum (standing still).
      if (cadence < MIN_RUNNING_CADENCE) return;
      const cue = coachReading(state, cadence, 170, 5, now);
      if (cue) cues.push(`${i * 3}s ${cue}`);
    });
    expect(cues).toEqual(LOCKED_CLASSIC);
  });

  test('2.0 smart coaching, running words: the same cues at the same moments', () => {
    const config: LiveCoachConfig = { sport: 'run', cadence: { target: 170, tolerance: 5 } };
    let state: LiveCoachState = initialLiveCoachState();
    const cues: string[] = [];
    scriptedRun().forEach((cadence, i) => {
      const now = 1_000_000 + i * 3000;
      const step = coachStep(state, { cadence }, config, now);
      state = step.state;
      if (step.cue) cues.push(`${i * 3}s ${step.cue.id} "${step.cue.text}"`);
    });
    expect(cues).toEqual(LOCKED_SMART_RUN);
  });

  test('2.0 smart coaching, riding words and a heart-rate ceiling', () => {
    const config: LiveCoachConfig = {
      sport: 'bike',
      cadence: { target: 85, tolerance: 5 },
      heartRate: { lowBpm: 120, highBpm: 160 },
    };
    let state: LiveCoachState = initialLiveCoachState();
    const cues: string[] = [];
    for (let i = 0; i < 120; i += 1) {
      const now = 2_000_000 + i * 3000;
      const rpm = i < 40 ? 70 : i < 80 ? 86 : 99;
      const heartRateBpm = i >= 60 && i < 90 ? 172 : 140;
      const step = coachStep(state, { cadence: rpm, heartRateBpm }, config, now);
      state = step.state;
      if (step.cue) cues.push(`${i * 3}s ${step.cue.id} "${step.cue.text}"`);
    }
    expect(cues).toEqual(LOCKED_SMART_BIKE);
  });
});

const LOCKED_CLASSIC: string[] = [
  '6s faster',
  '33s faster',
  '60s faster',
  '87s faster',
  '108s onTarget',
  '171s slower',
  '198s slower',
  '225s slower',
  '252s slower',
  '258s onTarget',
  '306s faster',
  '333s faster',
  '360s faster',
  '387s faster',
  '414s faster',
  '423s onTarget',
];
const LOCKED_SMART_RUN: string[] = [
  '60s cadence.faster "Pick up the pace a bit."',
  '87s cadence.faster "Pick up the pace a bit."',
  '114s cadence.onTarget "Back on target"',
  '171s cadence.slower "Ease off the pace a bit."',
  '198s cadence.slower "Ease off the pace a bit."',
  '258s cadence.onTarget "Back on target"',
  '306s cadence.faster "Pick up the pace a bit."',
  '333s cadence.faster "Pick up the pace a bit."',
  '423s cadence.onTarget "Back on target"',
];
const LOCKED_SMART_BIKE: string[] = [
  '60s cadence.faster "Spin faster."',
  '87s cadence.faster "Spin faster."',
  '123s cadence.onTarget "Cadence back on target."',
  '186s hr.high "Heart rate is above your zone. Ease off."',
  '213s hr.high "Heart rate is above your zone. Ease off."',
  '246s cadence.slower "Ease off."',
  '273s cadence.slower "Ease off."',
  '300s hr.inZone "Heart rate back in your zone."',
];
