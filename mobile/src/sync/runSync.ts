import { AppState } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as RunSync from '../../modules/run-sync';
import type { RunFields } from '../../modules/run-sync';
import type { WorkoutRecord } from '../workout/WorkoutHistoryContext';
import { MIN_RUNNING_CADENCE } from '../cadence/cadenceCoach';
import { FEATURES } from '../featureFlags';
import type { CadenceSource } from '../settings/SettingsContext';
import { activityOf } from '../activity/activity';

// iCloud sync for finished runs: one "Run" record per run in the runner's
// private CloudKit database, read by adagiorunning.com's "My runs" page.
//
// Runs go into a small queue file first, then upload in the background. If
// the phone is offline or not signed in to iCloud, they stay queued and are
// retried when the app next comes to the foreground. Nothing here ever
// throws into the run screen.

const QUEUE_FILE = `${FileSystem.documentDirectory}run-sync-queue.json`;
/**
 * Exists once this install has queued its past runs (the one-time backfill),
 * one per CloudKit environment: a phone that ran an Xcode build (Development)
 * and then installs TestFlight (Production) backfills again into Production.
 */
const backfillDoneFile = () => `${FileSystem.documentDirectory}run-sync-backfill-done-${RunSync.environment()}`;
const MAX_QUEUED = 100;
/** Runs that fail for a reason retrying won't fix are dropped after this many tries. */
const MAX_PERMANENT_FAILURES = 5;
const CADENCE_BUCKET_SEC = 5;

/** Sync runs only when the feature is switched on and the native module is in this build. */
const syncEnabled = () => FEATURES.icloudSync && RunSync.isAvailable();

type QueuedRun = { recordName: string; fields: RunFields; failures: number };

// The website knows three sources. Bluetooth footpods report through the
// iPhone app, so their runs count as iPhone runs.
const SOURCE: Record<CadenceSource, RunFields['source']> = {
  appleWatch: 'Watch',
  garmin: 'Garmin',
  healthkit: 'iPhone',
  bleSensor: 'iPhone',
  none: 'iPhone',
};

/** The summary fields for one run. Only measured values; anything missing is left out. */
export function buildRunFields(run: WorkoutRecord): RunFields {
  const fields: RunFields = {
    date: run.startedAtMs ?? run.endedAt - run.durationSec * 1000,
    duration: run.durationSec,
    haptic: run.pulse ? 1 : 0,
    source: SOURCE[run.cadenceSource] ?? 'iPhone',
  };

  const distance = measuredDistance(run);
  if (distance != null) fields.distance = Math.round(distance);

  // Same average as the summary screen: standing/walking readings left out.
  const samples = run.samples ?? [];
  const all = samples.map((s) => s.cadence);
  const running = all.filter((c) => c >= MIN_RUNNING_CADENCE);
  const cadences = running.length > 0 ? running : all;
  if (cadences.length > 0) fields.avgCadence = Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length);

  // Interval runs have one target per segment, so no single targetBPM.
  if (run.targetCadence != null) fields.targetBPM = run.targetCadence;

  const trace = cadenceEvery5s(run);
  if (trace.length > 0) fields.cadence = trace;

  const songs = (run.songs ?? []).map((s) => `${s.title} — ${s.artist}`);
  if (songs.length > 0) fields.songs = songs;

  return fields;
}

/** Phone GPS, else the watch's own distance. Speed-based estimates aren't sent. */
function measuredDistance(run: WorkoutRecord): number | null {
  if (run.gpsDistanceMeters != null && run.gpsDistanceMeters > 0) return run.gpsDistanceMeters;
  const watch = (run.samples ?? []).map((s) => s.distanceMeters).filter((v): v is number => v != null);
  if (watch.length >= 2) {
    const meters = watch[watch.length - 1] - watch[0];
    if (meters > 0) return meters; // 0 means the watch never measured any
  }
  return null;
}

/** Average cadence in each 5-second window of the run (empty windows skipped). */
function cadenceEvery5s(run: WorkoutRecord): number[] {
  const buckets = new Map<number, { sum: number; n: number }>();
  for (const s of run.samples ?? []) {
    const key = Math.floor(s.t / CADENCE_BUCKET_SEC);
    const b = buckets.get(key) ?? { sum: 0, n: 0 };
    b.sum += s.cadence;
    b.n += 1;
    buckets.set(key, b);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => Math.round(b.sum / b.n));
}

async function readQueue(): Promise<QueuedRun[]> {
  try {
    const info = await FileSystem.getInfoAsync(QUEUE_FILE);
    if (!info.exists) return [];
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(QUEUE_FILE));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeQueue(queue: QueuedRun[]): Promise<void> {
  await FileSystem.writeAsStringAsync(QUEUE_FILE, JSON.stringify(queue));
}

// One flush at a time; queue edits wait for it so nothing is lost.
let chain: Promise<void> = Promise.resolve();
const serial = (job: () => Promise<void>) => {
  chain = chain.then(job).catch((err) => console.warn('[runSync]', err));
  return chain;
};

/**
 * Only runs and rides go to iCloud, as they did before 2.0 "Move Your Way".
 * Walks, recovery sessions, swims and strength sessions stay on the phone
 * unless the person exports them themselves (docs/DIRECTION-2.0.md 6.11, 6.12).
 */
export function syncsToICloud(run: Pick<WorkoutRecord, 'activity' | 'unit'>): boolean {
  const activity = activityOf(run);
  return activity === 'run' || activity === 'cycle';
}

/** Adds runs to the queue file (replacing any queued copy of the same run). */
function enqueue(runs: WorkoutRecord[]): Promise<void> {
  const entries: QueuedRun[] = [];
  for (const run of runs) {
    if (!syncsToICloud(run)) continue;
    try {
      entries.push({ recordName: `run-${run.id}`, fields: buildRunFields(run), failures: 0 });
    } catch (err) {
      console.warn(`[runSync] could not build the record for run ${run.id}:`, err);
    }
  }
  const names = new Set(entries.map((e) => e.recordName));
  return serial(async () => {
    const queue = (await readQueue()).filter((q) => !names.has(q.recordName));
    await writeQueue([...queue, ...entries].slice(-MAX_QUEUED));
  });
}

/** Queues a finished run for iCloud and starts uploading. Fire and forget. */
export function syncRun(run: WorkoutRecord): void {
  if (!syncEnabled()) return;
  void enqueue([run]);
  void flushRunSync();
}

/**
 * One time per install: queue every run already in the phone's history, so
 * the website shows the runner's full history from day one. Same record
 * names as new runs, so anything already uploaded is overwritten, not duplicated.
 */
export async function backfillRunSyncOnce(history: WorkoutRecord[]): Promise<void> {
  if (!syncEnabled()) return;
  try {
    if ((await FileSystem.getInfoAsync(backfillDoneFile())).exists) return;
    if (history.length > 0) await enqueue([...history].reverse()); // oldest first
    await FileSystem.writeAsStringAsync(backfillDoneFile(), String(Date.now()));
    void flushRunSync();
  } catch (err) {
    console.warn('[runSync] backfill failed, will try again next launch:', err);
  }
}

/** Uploads everything queued, oldest first. Stops at the first run that should wait (offline etc.). */
export function flushRunSync(): Promise<void> {
  if (!syncEnabled()) return Promise.resolve();
  return serial(async () => {
    let queue = await readQueue();
    while (queue.length > 0) {
      const [next] = queue;
      const result = await RunSync.saveRun(next.recordName, next.fields).catch(
        (): RunSync.SaveResult => ({ ok: false, retry: true, code: 'bridge' }),
      );
      if (result.ok) {
        queue = queue.slice(1);
      } else if (result.retry) {
        console.log(`[runSync] waiting to retry (${result.code}); ${queue.length} queued`);
        break;
      } else {
        next.failures += 1;
        console.warn(`[runSync] ${next.recordName} failed (${result.code}), try ${next.failures}`);
        queue = next.failures >= MAX_PERMANENT_FAILURES ? queue.slice(1) : [...queue.slice(1), next];
        if (next.failures < MAX_PERMANENT_FAILURES) break; // try it again next time
      }
      await writeQueue(queue);
    }
    await writeQueue(queue);
  });
}

let started = false;
/** Call once at launch: uploads anything left over, and again whenever the app returns to the foreground. */
export function startRunSync(): void {
  if (started || !syncEnabled()) return;
  started = true;
  void flushRunSync();
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void flushRunSync();
  });
}
