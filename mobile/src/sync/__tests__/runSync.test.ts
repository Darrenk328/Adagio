import type { WorkoutRecord } from '../../workout/WorkoutHistoryContext';

// In-memory stand-ins for the phone's files and the CloudKit module.
const files = new Map<string, string>();
const saveRun = jest.fn();

jest.mock('react-native', () => ({ AppState: { addEventListener: jest.fn() } }));
jest.mock('expo-file-system', () => ({
  documentDirectory: 'file:///docs/',
  getInfoAsync: async (path: string) => ({ exists: files.has(path) }),
  readAsStringAsync: async (path: string) => files.get(path) ?? '',
  writeAsStringAsync: async (path: string, text: string) => void files.set(path, text),
}));
let cloudEnvironment = 'production';
jest.mock('../../../modules/run-sync', () => ({
  isAvailable: () => true,
  environment: () => cloudEnvironment,
  saveRun: (...args: unknown[]) => saveRun(...args),
}));

process.env.EXPO_PUBLIC_ENABLE_ICLOUD_SYNC = '1';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildRunFields, syncRun, flushRunSync, backfillRunSyncOnce } = require('../runSync') as typeof import('../runSync');

const QUEUE = 'file:///docs/run-sync-queue.json';
const queued = () => JSON.parse(files.get(QUEUE) ?? '[]') as { recordName: string; failures: number }[];

function run(overrides: Partial<WorkoutRecord> = {}): WorkoutRecord {
  return {
    id: 'r1',
    endedAt: 1_000_000,
    startedAtMs: 400_000,
    playlistName: 'Run',
    durationSec: 600,
    cadenceSource: 'healthkit',
    unit: 'spm',
    tolerance: 5,
    paceUnit: 'mi',
    targetCadence: 170,
    samples: [],
    songs: [],
    ...overrides,
  } as WorkoutRecord;
}

describe('buildRunFields', () => {
  it('sends the summary with exactly the website field names', () => {
    const samples = [
      { t: 0, cadence: 0 },
      { t: 1, cadence: 168 },
      { t: 4, cadence: 172 },
      { t: 6, cadence: 174 },
      { t: 12, cadence: 176 },
    ];
    const fields = buildRunFields(run({ samples, songs: [{ id: 's', title: 'Song', artist: 'Band' }] }));
    expect(fields).toEqual({
      date: 400_000,
      duration: 600,
      haptic: 0,
      source: 'iPhone',
      avgCadence: 173, // the standing reading (0) is left out, like the summary screen
      targetBPM: 170,
      cadence: [113, 174, 176], // one average per 5-second window: 0-4 s, 5-9 s, 10-14 s
      songs: ['Song — Band'],
    });
  });

  it('leaves out what the run does not have', () => {
    const fields = buildRunFields(run({ targetCadence: undefined, startedAtMs: undefined }));
    expect(fields).toEqual({ date: 1_000_000 - 600_000, duration: 600, haptic: 0, source: 'iPhone' });
  });

  it('marks Pulse Mode runs and maps every cadence source', () => {
    expect(buildRunFields(run({ pulse: { faster: 1, slower: 0, onTarget: 2 } })).haptic).toBe(1);
    expect(buildRunFields(run({ cadenceSource: 'appleWatch' })).source).toBe('Watch');
    expect(buildRunFields(run({ cadenceSource: 'garmin' })).source).toBe('Garmin');
    expect(buildRunFields(run({ cadenceSource: 'bleSensor' })).source).toBe('iPhone');
    expect(buildRunFields(run({ cadenceSource: 'none' })).source).toBe('iPhone');
  });

  it('uses GPS distance first, then the watch, and never a zero or an estimate', () => {
    const watch = [{ t: 0, cadence: 170, distanceMeters: 1000 }, { t: 5, cadence: 170, distanceMeters: 1800 }];
    expect(buildRunFields(run({ gpsDistanceMeters: 2500.4, samples: watch })).distance).toBe(2500);
    expect(buildRunFields(run({ samples: watch })).distance).toBe(800);
    const still = watch.map((s) => ({ ...s, distanceMeters: 1000 }));
    expect(buildRunFields(run({ samples: still })).distance).toBeUndefined();
    const speedOnly = [{ t: 0, cadence: 170, speedMps: 3 }, { t: 5, cadence: 170, speedMps: 3 }];
    expect(buildRunFields(run({ samples: speedOnly })).distance).toBeUndefined();
  });
});

describe('the upload queue', () => {
  beforeEach(() => {
    files.clear();
    saveRun.mockReset();
    cloudEnvironment = 'production';
  });

  it('uploads a finished run and empties the queue', async () => {
    saveRun.mockResolvedValue({ ok: true, retry: false, code: 'saved' });
    syncRun(run());
    await flushRunSync();
    expect(saveRun).toHaveBeenCalledWith('run-r1', expect.objectContaining({ duration: 600 }));
    expect(queued()).toEqual([]);
  });

  it('keeps runs queued while offline and sends them later', async () => {
    saveRun.mockResolvedValue({ ok: false, retry: true, code: 'offline' });
    syncRun(run({ id: 'a' }));
    syncRun(run({ id: 'b' }));
    await flushRunSync();
    expect(queued().map((q) => q.recordName)).toEqual(['run-a', 'run-b']);

    saveRun.mockResolvedValue({ ok: true, retry: false, code: 'saved' });
    await flushRunSync();
    expect(queued()).toEqual([]);
  });

  it('gives up on a run after 5 failures retrying will not fix', async () => {
    saveRun.mockResolvedValue({ ok: false, retry: false, code: 'ckError12' });
    syncRun(run());
    await flushRunSync();
    for (let i = 0; i < 4; i++) await flushRunSync();
    expect(queued()).toEqual([]);
    expect(saveRun.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it('backfills past runs once per install, oldest first, without duplicates', async () => {
    saveRun.mockResolvedValue({ ok: false, retry: true, code: 'offline' });
    const history = [run({ id: 'new' }), run({ id: 'old' })]; // newest first, like the history file
    await backfillRunSyncOnce(history);
    await flushRunSync();
    expect(queued().map((q) => q.recordName)).toEqual(['run-old', 'run-new']);

    syncRun(run({ id: 'new' })); // the same run again replaces its queued copy
    await backfillRunSyncOnce(history); // second launch: already done
    await flushRunSync();
    expect(queued().map((q) => q.recordName)).toEqual(['run-old', 'run-new']);
  });

  it('backfills again when the same phone moves from an Xcode build to TestFlight', async () => {
    saveRun.mockResolvedValue({ ok: true, retry: false, code: 'saved' });
    const history = [run({ id: 'old' })];
    cloudEnvironment = 'development'; // an Xcode build
    await backfillRunSyncOnce(history);
    await flushRunSync();
    expect(saveRun).toHaveBeenCalledTimes(1);

    cloudEnvironment = 'production'; // TestFlight installed over it, files kept
    await backfillRunSyncOnce(history);
    await flushRunSync();
    expect(saveRun).toHaveBeenCalledTimes(2);

    await backfillRunSyncOnce(history); // and only once there too
    await flushRunSync();
    expect(saveRun).toHaveBeenCalledTimes(2);
  });
});

describe('2.0 Move Your Way: what stays on the phone', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { syncsToICloud } = require('../runSync') as typeof import('../runSync');

  it('runs and rides sync as before; old records with no activity are runs or rides', () => {
    expect(syncsToICloud({ unit: 'spm' })).toBe(true);
    expect(syncsToICloud({ unit: 'RPM' })).toBe(true);
    expect(syncsToICloud({ activity: 'run', unit: 'spm' })).toBe(true);
    expect(syncsToICloud({ activity: 'cycle', unit: 'rpm' })).toBe(true);
  });

  it('walks, recovery sessions, swims and strength sessions never go to iCloud', async () => {
    for (const activity of ['walk', 'recovery', 'swim', 'strength'] as const) {
      expect(syncsToICloud({ activity, unit: 'spm' })).toBe(false);
    }
    files.clear();
    saveRun.mockReset();
    saveRun.mockResolvedValue({ ok: true });
    syncRun(run({ id: 'w1', activity: 'walk' }));
    syncRun(run({ id: 'rec1', activity: 'recovery' }));
    await flushRunSync();
    expect(saveRun).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it('the one-time backfill leaves them out too', async () => {
    files.clear();
    saveRun.mockReset();
    saveRun.mockResolvedValue({ ok: true });
    await backfillRunSyncOnce([run({ id: 'w2', activity: 'walk' }), run({ id: 'r9' }), run({ id: 'rec2', activity: 'recovery' })]);
    await flushRunSync();
    expect(saveRun.mock.calls.map((c) => c[0])).toEqual(['run-r9']);
  });
});
