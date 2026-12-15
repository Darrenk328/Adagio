import type { WorkoutRecord } from '../../workout/WorkoutHistoryContext';
import type { PulseSettings } from '../../pulse/PulseSettingsContext';
import type { StructuredWorkout } from '../../workouts/model';
import { parseLibrary, serialiseLibrary } from '../../workouts/serialisation';
import {
  appSettingsFromRecords,
  appSettingsToRecord,
  planReconcile,
  plansToRecords,
  pulseSettingsFromRecords,
  pulseSettingsToRecord,
  reconcileCollection,
  recordsToPlans,
  recordsToRuns,
  recordsToWorkouts,
  runsToRecords,
  runToRecord,
  workoutsToRecords,
} from '../adapters';
import { createLocalStore, memoryPersistence } from '../localStore';
import { isValidRecord, makeRecord, makeTombstone, type SyncRecord } from '../records';

// Real-shaped samples: the same fields the app saves today.

const RUN: WorkoutRecord = {
  id: '1794000000000-k3x9qa',
  endedAt: 1_794_000_000_000,
  startedAtMs: 1_793_998_200_000,
  playlistName: 'Tempo Tuesday',
  durationSec: 1800,
  cadenceSource: 'appleWatch',
  unit: 'spm',
  tolerance: 5,
  targetCadence: 172,
  paceUnit: 'min/km',
  targetPaceSeconds: 330,
  samples: [
    { t: 1, cadence: 168, speedMps: 3.1, steps: 3 },
    { t: 2, cadence: 171, speedMps: 3.2, steps: 6 },
  ],
  songs: [{ id: 'song-1', title: 'Yellow', artist: 'Coldplay' }],
  route: [[51.5, -0.12, 1_793_998_200_000, 12]],
  gpsDistanceMeters: 5400,
  musicFree: false,
  pulse: { faster: 3, slower: 1, onTarget: 4 },
} as unknown as WorkoutRecord;

const OLDER_RUN = { ...RUN, id: '1793000000000-aaaaaa', endedAt: 1_793_000_000_000, playlistName: 'Easy Sunday' } as WorkoutRecord;

// A copy of DEFAULT_PULSE_SETTINGS (the real one lives in a React file Jest doesn't load).
const PULSE_DEFAULTS: PulseSettings = {
  enabled: false,
  offPaceCues: true,
  backOnTarget: true,
  metronome: 'off',
  metronomeEveryStep: false,
  beatFollowsMusic: true,
  metronomeSound: false,
  beatFootfallSync: false,
  timingNudgeMs: 0,
  visuals: true,
  spokenCues: false,
  keepScreenOn: false,
  onboardingSeen: false,
  homeCardDismissed: false,
};

const WORKOUT: StructuredWorkout = {
  id: 'workout-1794000000000-abc123',
  name: 'Pyramid',
  description: 'Up and down',
  sport: 'run',
  createdAt: 1_794_000_000_000,
  updatedAt: 1_794_000_500_000,
  steps: [
    { id: 'step-1', kind: 'warmup', duration: { type: 'time', seconds: 300 }, cadenceTarget: 165 },
    {
      type: 'repeat',
      id: 'rep-1',
      times: 3,
      steps: [
        { id: 'step-2', kind: 'work', duration: { type: 'distance', meters: 400 }, cadenceTarget: 180 },
        { id: 'step-3', kind: 'recovery', duration: { type: 'time', seconds: 90 }, cadenceTarget: null },
      ],
    },
  ],
} as unknown as StructuredWorkout;

describe('runs', () => {
  test('a run round-trips unchanged', () => {
    const records = runsToRecords([RUN, OLDER_RUN]);
    expect(records.every(isValidRecord)).toBe(true);
    expect(records[0]).toMatchObject({ collection: 'runs', id: RUN.id, updatedAt: RUN.endedAt, deleted: false });
    expect(recordsToRuns(records)).toEqual([RUN, OLDER_RUN]);
  });

  test('survives a trip through JSON (the network) unchanged', () => {
    const wire = JSON.parse(JSON.stringify(runsToRecords([RUN]))) as SyncRecord[];
    expect(recordsToRuns(wire)).toEqual([RUN]);
  });

  test('comes back newest first whatever order the records are in', () => {
    expect(recordsToRuns(runsToRecords([OLDER_RUN, RUN])).map((r) => r.id)).toEqual([RUN.id, OLDER_RUN.id]);
  });

  test('a finished Strava upload travels and bumps updatedAt; one still uploading does not travel', () => {
    const done = { ...RUN, strava: { status: 'done', activityId: '123', attemptedAt: RUN.endedAt + 60_000 } } as WorkoutRecord;
    const record = runToRecord(done);
    expect(record.updatedAt).toBe(RUN.endedAt + 60_000);
    expect(record.data?.strava).toEqual(done.strava);
    const busy = { ...RUN, strava: { status: 'uploading', attemptedAt: RUN.endedAt + 60_000 } } as WorkoutRecord;
    expect(runToRecord(busy).data).not.toHaveProperty('strava');
  });

  test('tombstones, other collections and junk are left out when reading back', () => {
    const records: SyncRecord[] = [
      ...runsToRecords([RUN]),
      makeTombstone('runs', OLDER_RUN.id, 5),
      makeRecord('plans', 'p1', { id: 'p1' }, 5),
      makeRecord('runs', 'junk', { hello: 'world' }, 5),
      makeRecord('runs', 'wrong-id', { ...RUN }, 5), // data.id doesn't match the record id
    ];
    expect(recordsToRuns(records)).toEqual([RUN]);
  });

  test('a run with an id the server would refuse is skipped rather than breaking sync', () => {
    expect(runsToRecords([{ ...RUN, id: 'has spaces' } as WorkoutRecord])).toEqual([]);
  });
});

describe('settings', () => {
  test('Pulse settings round-trip', () => {
    const mine: PulseSettings = { ...PULSE_DEFAULTS, enabled: true, metronome: 'guide', timingNudgeMs: -40, keepScreenOn: true };
    const record = pulseSettingsToRecord(mine, 1000);
    expect(record).toMatchObject({ collection: 'settings', id: 'pulse', updatedAt: 1000 });
    expect(pulseSettingsFromRecords([record], PULSE_DEFAULTS)).toEqual(mine);
  });

  test('missing, wrong-typed and unknown Pulse fields fall back to defaults / are dropped', () => {
    const record = makeRecord('settings', 'pulse', { enabled: 'yes', metronome: 'disco', timingNudgeMs: 'fast', visuals: false, fromTheFuture: 1 }, 5);
    const read = pulseSettingsFromRecords([record], PULSE_DEFAULTS);
    expect(read).toEqual({ ...PULSE_DEFAULTS, visuals: false });
    expect(read).not.toHaveProperty('fromTheFuture');
  });

  test('no Pulse record (or a deleted one) gives null, so the app keeps what it has', () => {
    expect(pulseSettingsFromRecords([], PULSE_DEFAULTS)).toBeNull();
    expect(pulseSettingsFromRecords([makeTombstone('settings', 'pulse', 5)], PULSE_DEFAULTS)).toBeNull();
  });

  test('app settings round-trip, and bad values fall back', () => {
    const defaults = { defaultTolerance: 5, cadenceSource: 'none' as const };
    const record = appSettingsToRecord({ defaultTolerance: 8, cadenceSource: 'garmin' }, 1000);
    expect(record).toMatchObject({ collection: 'settings', id: 'app' });
    expect(appSettingsFromRecords([record], defaults)).toEqual({ defaultTolerance: 8, cadenceSource: 'garmin' });
    const bad = makeRecord('settings', 'app', { defaultTolerance: -3, cadenceSource: 'treadmill' }, 5);
    expect(appSettingsFromRecords([bad], defaults)).toEqual(defaults);
    expect(appSettingsFromRecords([], defaults)).toBeNull();
  });

  test('the two settings records do not get mixed up', () => {
    const records = [pulseSettingsToRecord({ ...PULSE_DEFAULTS, enabled: true }, 1), appSettingsToRecord({ defaultTolerance: 3, cadenceSource: 'bleSensor' }, 1)];
    expect(pulseSettingsFromRecords(records, PULSE_DEFAULTS)?.enabled).toBe(true);
    expect(appSettingsFromRecords(records, { defaultTolerance: 5, cadenceSource: 'none' })?.cadenceSource).toBe('bleSensor');
  });
});

describe('saved structured workouts', () => {
  test('a workout round-trips, and matches what the library file itself would give', () => {
    const records = workoutsToRecords([WORKOUT]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ collection: 'workouts', id: WORKOUT.id, updatedAt: WORKOUT.updatedAt });
    const back = recordsToWorkouts(JSON.parse(JSON.stringify(records)) as SyncRecord[]);
    expect(back).toEqual(parseLibrary(serialiseLibrary([WORKOUT])).workouts);
    expect(back[0].steps).toHaveLength(2);
  });

  test('built-in sample workouts never sync', () => {
    expect(workoutsToRecords([{ ...WORKOUT, id: 'builtin-pyramid', builtIn: true }])).toEqual([]);
  });

  test('broken workout records are skipped; the good ones still come through, newest first', () => {
    const newer = { ...WORKOUT, id: 'workout-2', name: 'Newer', updatedAt: WORKOUT.updatedAt + 1000 };
    const records: SyncRecord[] = [
      ...workoutsToRecords([WORKOUT, newer]),
      makeRecord('workouts', 'no-steps', { id: 'no-steps', name: 'Empty', steps: [] }, 5),
      makeRecord('workouts', 'not-a-workout', { hello: 'world' }, 5),
      makeRecord('workouts', 'id-mismatch', { ...WORKOUT, id: 'something-else' }, 5),
      makeTombstone('workouts', 'deleted-one', 5),
    ];
    expect(recordsToWorkouts(records).map((w) => w.name)).toEqual(['Newer', 'Pyramid']);
  });
});

describe('plans (generic)', () => {
  test('plans round-trip whatever their shape, using their own updatedAt when they have one', () => {
    const plans = [
      { id: 'plan-5k', updatedAt: 1234, name: 'First 5K', weeks: [{ runs: 3 }] },
      { id: 'plan-10k', name: 'No timestamp' },
    ];
    const records = plansToRecords(plans, 9999);
    expect(records.map((r) => r.updatedAt)).toEqual([1234, 9999]);
    expect(records.every(isValidRecord)).toBe(true);
    expect(recordsToPlans(records)).toEqual(plans);
  });

  test('plans without a usable id are skipped', () => {
    expect(plansToRecords([{ id: '' }, { id: 'ok' }, { id: 'bad id' }], 1).map((r) => r.id)).toEqual(['ok']);
  });
});

describe('feeding the store (reconcile)', () => {
  test('planReconcile: new and changed records are put; unchanged ones are not', () => {
    const stored = [makeRecord('workouts', 'a', { v: 1 }, 10), makeRecord('workouts', 'b', { v: 1 }, 10)];
    const current = [makeRecord('workouts', 'a', { v: 1 }, 10), makeRecord('workouts', 'b', { v: 2 }, 20), makeRecord('workouts', 'c', { v: 1 }, 20)];
    const plan = planReconcile(stored, current, { removeMissing: true });
    expect(plan.puts.map((r) => r.id)).toEqual(['b', 'c']);
    expect(plan.removes).toEqual([]);
  });

  test('planReconcile: missing items are removed only when asked (never for runs)', () => {
    const stored = [makeRecord('runs', 'old', { v: 1 }, 10), makeRecord('runs', 'new', { v: 1 }, 20), makeTombstone('runs', 'gone', 5)];
    const current = [makeRecord('runs', 'new', { v: 1 }, 20)];
    expect(planReconcile(stored, current, { removeMissing: true }).removes).toEqual(['old']);
    expect(planReconcile(stored, current, { removeMissing: false }).removes).toEqual([]);
  });

  test('planReconcile: a delete is not undone by an item that has not changed since', () => {
    const stored = [makeTombstone('workouts', 'a', 50)];
    expect(planReconcile(stored, [makeRecord('workouts', 'a', { v: 1 }, 40)], { removeMissing: true }).puts).toEqual([]);
    expect(planReconcile(stored, [makeRecord('workouts', 'a', { v: 2 }, 60)], { removeMissing: true }).puts).toHaveLength(1);
  });

  test('reconcileCollection writes to the store, and doing it again does nothing', async () => {
    const store = createLocalStore(memoryPersistence(), () => 1_800_000_000_000);
    const first = await reconcileCollection(store, 'runs', runsToRecords([RUN, OLDER_RUN]), { removeMissing: false });
    expect(first).toEqual({ written: 2, removed: 0 });
    expect(store.dirtyCount()).toBe(2);
    expect(recordsToRuns(store.list('runs'))).toEqual([RUN, OLDER_RUN]);
    const second = await reconcileCollection(store, 'runs', runsToRecords([RUN, OLDER_RUN]), { removeMissing: false });
    expect(second).toEqual({ written: 0, removed: 0 });
  });

  test('the 50-run history cap does not delete older runs from the account', async () => {
    const store = createLocalStore(memoryPersistence(), () => 1_800_000_000_000);
    await reconcileCollection(store, 'runs', runsToRecords([RUN, OLDER_RUN]), { removeMissing: false });
    // The older run has dropped off the phone's history list.
    await reconcileCollection(store, 'runs', runsToRecords([RUN]), { removeMissing: false });
    expect(store.list('runs')).toHaveLength(2);
  });

  test('deleting a saved workout in the app becomes a tombstone', async () => {
    const store = createLocalStore(memoryPersistence(), () => 1_800_000_000_000);
    const other = { ...WORKOUT, id: 'workout-2' };
    await reconcileCollection(store, 'workouts', workoutsToRecords([WORKOUT, other]), { removeMissing: true });
    const result = await reconcileCollection(store, 'workouts', workoutsToRecords([other]), { removeMissing: true });
    expect(result).toEqual({ written: 0, removed: 1 });
    expect(store.get('workouts', WORKOUT.id)?.deleted).toBe(true);
    expect(recordsToWorkouts(store.list('workouts')).map((w) => w.id)).toEqual(['workout-2']);
  });
});
