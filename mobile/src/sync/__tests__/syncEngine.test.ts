import { createLocalStore, memoryPersistence, type LocalStore } from '../localStore';
import { MOCK_createSyncServer, type MOCK_SyncServer } from '../mockSyncServer';
import { makeRecord, makeTombstone, type SyncRecord } from '../records';
import { ownSyncApi, type FetchLike, SyncApiError } from '../syncApi';
import { backoffDelay, createSyncEngine, DEFAULT_BACKOFF, type GetSession, type SyncEngineOptions, type SyncSession } from '../syncEngine';
import { SYNC_ENABLED } from '../syncConfig';
import { syncStatusText, timeAgo } from '../statusText';

const START = 1_800_000_000_000;
const MOCK_SESSION: SyncSession = { userId: 'MOCK_USER_1', accessToken: 'MOCK_ACCESS_TOKEN' };

type Rig = {
  now: { (): number; ms: number };
  server: MOCK_SyncServer;
  store: LocalStore;
  engine: ReturnType<typeof createSyncEngine>;
  /** Retries the engine has scheduled: [delayMs, run]. */
  timers: { delay: number; run: () => void; cancelled: boolean }[];
  session: { current: SyncSession | null };
  getSession: jest.Mock;
};

function rig(options: Partial<SyncEngineOptions> & { session?: SyncSession | null; store?: LocalStore; server?: MOCK_SyncServer } = {}): Rig {
  const now = (() => now.ms) as Rig['now'];
  now.ms = START;
  const server = options.server ?? MOCK_createSyncServer({ now });
  const store = options.store ?? createLocalStore(memoryPersistence(), now);
  const session = { current: options.session === undefined ? MOCK_SESSION : options.session };
  const timers: Rig['timers'] = [];
  const getSession = jest.fn((() => session.current) as GetSession);
  const engine = createSyncEngine({
    store,
    api: server.api,
    getSession,
    now,
    random: () => 0, // no jitter: delays are exact
    schedule: (run, delay) => {
      const timer = { delay, run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    ...options,
  });
  return { now, server, store, engine, timers, session, getSession };
}

const serverData = (server: MOCK_SyncServer, key: string) => server.records.get(key)?.record;

describe('sync is off unless everything is in place', () => {
  test('SYNC_ENABLED ships as false', () => {
    expect(SYNC_ENABLED).toBe(false);
  });

  test('signed out: never syncs, never calls the server, state is off', async () => {
    const r = rig({ session: null });
    await r.store.put('runs', 'a', { v: 1 });
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: false, reason: 'signed_out', pushed: 0, pulled: 0 });
    expect(r.engine.getState()).toMatchObject({ status: 'off', offReason: 'signed_out' });
    expect(r.server.calls).toEqual({ push: [], pull: [] });
    expect(r.store.dirtyCount()).toBe(1); // still safely on the phone
    expect(r.timers).toEqual([]);
  });

  test('a getSession that throws counts as signed out', async () => {
    const r = rig({
      getSession: () => {
        throw new Error('MOCK keychain locked');
      },
    });
    expect((await r.engine.syncNow()).reason).toBe('signed_out');
    expect(r.server.calls.pull).toEqual([]);
  });

  test('disabled: off before the session is even asked for', async () => {
    const r = rig({ enabled: false });
    expect(r.engine.getState()).toMatchObject({ status: 'off', offReason: 'disabled' });
    expect((await r.engine.syncNow()).reason).toBe('disabled');
    expect(r.getSession).not.toHaveBeenCalled();
    expect(r.server.calls.pull).toEqual([]);
  });

  test('no backend URL: off, and fetch is never called', async () => {
    const fetchSpy = jest.fn();
    const r = rig({ api: ownSyncApi(fetchSpy as unknown as FetchLike, '') });
    expect((await r.engine.syncNow()).reason).toBe('not_configured');
    expect(r.engine.getState().offReason).toBe('not_configured');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('the backend answering "not_configured" turns sync off with no retry', async () => {
    const r = rig();
    r.server.configured = false;
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: false, reason: 'not_configured' });
    expect(r.engine.getState()).toMatchObject({ status: 'off', offReason: 'not_configured', error: null });
    expect(r.timers).toEqual([]);
  });

  test('signing out later turns a working engine off again', async () => {
    const r = rig();
    await r.engine.syncNow();
    expect(r.engine.getState().status).toBe('idle');
    r.session.current = null;
    await r.engine.syncNow();
    expect(r.engine.getState().status).toBe('off');
  });
});

describe('happy path', () => {
  test('pushes local changes, pulls server changes, saves the cursor and ends idle', async () => {
    const r = rig();
    await r.store.put('runs', 'mine', { v: 'local' });
    r.server.writeFromOtherDevice(makeRecord('workouts', 'theirs', { v: 'server' }, START - 1000));
    const states: string[] = [];
    r.engine.subscribe((s) => states.push(s.status));

    const result = await r.engine.syncNow();

    expect(result).toMatchObject({ ok: true, pushed: 1, pulled: 1, conflicts: [], rejected: [] });
    expect(serverData(r.server, 'runs/mine')?.data).toEqual({ v: 'local' });
    expect(r.store.get('workouts', 'theirs')?.data).toEqual({ v: 'server' });
    expect(r.store.dirtyCount()).toBe(0);
    expect(r.store.getCursor()).toBe('2');
    expect(r.store.getOwner()).toBe('MOCK_USER_1');
    expect(r.engine.getState()).toMatchObject({ status: 'idle', lastSyncedAt: START, pending: 0, error: null });
    expect(states[0]).toBe('syncing');
    expect(states[states.length - 1]).toBe('idle');
  });

  test('a second sync with nothing new sends nothing and pulls from the saved cursor', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    await r.engine.syncNow();
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: true, pushed: 0, pulled: 0 });
    expect(r.server.calls.push).toHaveLength(1);
    expect(r.server.calls.pull).toEqual(['', '1']);
  });

  test('deletes travel as tombstones in both directions', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    await r.store.put('runs', 'b', { v: 1 });
    await r.engine.syncNow();
    await r.store.remove('runs', 'a');
    r.now.ms += 5000;
    r.server.writeFromOtherDevice(makeTombstone('runs', 'b', r.now.ms));
    await r.engine.syncNow();
    expect(serverData(r.server, 'runs/a')?.deleted).toBe(true);
    expect(r.store.get('runs', 'b')?.deleted).toBe(true);
    expect(r.store.list('runs')).toEqual([]);
  });

  test('two phones on one account end up with the same data', async () => {
    const a = rig();
    const b = rig({ server: a.server });
    await a.store.put('runs', 'from-a', { v: 'a' });
    await b.store.put('workouts', 'from-b', { v: 'b' });
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();
    const dump = (s: LocalStore) => s.list().map((x) => `${x.collection}/${x.id}`).sort();
    expect(dump(a.store)).toEqual(['runs/from-a', 'workouts/from-b']);
    expect(dump(b.store)).toEqual(dump(a.store));
  });

  test('pulled records are handed to onRemoteChanges (so the app can show them)', async () => {
    const seen: SyncRecord[] = [];
    const r = rig({ onRemoteChanges: (records) => seen.push(...records) });
    r.server.writeFromOtherDevice(makeRecord('runs', 'theirs', { v: 1 }, START - 5));
    await r.store.put('runs', 'mine', { v: 1 });
    await r.engine.syncNow();
    expect(seen.map((x) => x.id)).toEqual(['theirs']); // not our own echo
  });

  test('big pushes are split into batches; big pulls are paged', async () => {
    const r = rig({ maxBatch: 3 });
    for (let i = 0; i < 8; i += 1) await r.store.put('runs', `local-${i}`, { i });
    r.server.pageSize = 4;
    for (let i = 0; i < 6; i += 1) r.server.writeFromOtherDevice(makeRecord('plans', `remote-${i}`, { i }, START - 10));
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: true, pushed: 8, pulled: 6 });
    expect(r.server.calls.push.map((batch) => batch.length)).toEqual([3, 3, 2]);
    expect(r.server.calls.pull.length).toBeGreaterThanOrEqual(4); // 14 records, 4 per page
    expect(r.store.list('plans')).toHaveLength(6);
  });

  test('a push is also limited by size, but one oversized record still goes alone', async () => {
    const r = rig({ maxBatchChars: 300 });
    await r.store.put('runs', 'big', { blob: 'x'.repeat(500) });
    await r.store.put('runs', 'small-1', { v: 1 });
    await r.store.put('runs', 'small-2', { v: 2 });
    await r.engine.syncNow();
    expect(r.server.calls.push.map((batch) => batch.map((x) => x.id))).toEqual([['big'], ['small-1', 'small-2']]);
  });

  test('calling syncNow while a sync is running returns the same run (no double sync)', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    const [first, second] = await Promise.all([r.engine.syncNow(), r.engine.syncNow()]);
    expect(second).toBe(first);
    expect(r.server.calls.push).toHaveLength(1);
  });

  test('the last sync time survives a restart', async () => {
    const persistence = memoryPersistence();
    const first = rig({ store: createLocalStore(persistence, () => START) });
    await first.engine.syncNow();
    const second = rig({ store: createLocalStore(persistence, () => START), session: MOCK_SESSION });
    second.server.offline = true;
    await second.engine.syncNow();
    expect(second.engine.getState()).toMatchObject({ status: 'error', lastSyncedAt: START });
  });
});

describe('conflicts (last writer wins)', () => {
  test('the server has a newer copy: the push is rejected, the server copy is taken, and the conflict is reported', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 'mine' });
    r.server.writeFromOtherDevice(makeRecord('runs', 'a', { v: 'theirs' }, START + 60_000));
    const result = await r.engine.syncNow();
    expect(result.ok).toBe(true);
    expect(result.rejected).toMatchObject([{ id: 'a', reason: 'stale' }]);
    expect(result.conflicts).toMatchObject([{ key: 'runs/a', winner: 'remote' }]);
    expect(r.store.get('runs', 'a')?.data).toEqual({ v: 'theirs' });
    expect(r.store.dirtyCount()).toBe(0);
    expect(r.engine.getState().conflicts).toBe(1);
  });

  test('the phone has the newer copy: it replaces the server copy', async () => {
    const r = rig();
    r.server.writeFromOtherDevice(makeRecord('runs', 'a', { v: 'theirs' }, START - 60_000));
    await r.store.put('runs', 'a', { v: 'mine' });
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: true, pushed: 1, rejected: [] });
    expect(serverData(r.server, 'runs/a')?.data).toEqual({ v: 'mine' });
    expect(r.store.get('runs', 'a')?.data).toEqual({ v: 'mine' });
  });

  test('deleted elsewhere after my edit: the delete wins; deleted before my edit: my edit wins', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 'edit' });
    await r.store.put('runs', 'b', { v: 'edit' });
    r.server.writeFromOtherDevice(makeTombstone('runs', 'a', START + 1000));
    r.server.writeFromOtherDevice(makeTombstone('runs', 'b', START - 1000));
    await r.engine.syncNow();
    expect(r.store.get('runs', 'a')?.deleted).toBe(true);
    expect(r.store.get('runs', 'b')?.deleted).toBe(false);
    expect(serverData(r.server, 'runs/b')?.deleted).toBe(false);
  });

  test('exact tie with different contents settles on the server copy on both sides', async () => {
    const r = rig();
    const mine = await r.store.put('runs', 'a', { v: 'mine' });
    r.server.writeFromOtherDevice(makeRecord('runs', 'a', { v: 'theirs' }, mine.updatedAt));
    const result = await r.engine.syncNow();
    expect(result.rejected).toMatchObject([{ reason: 'conflict' }]);
    expect(r.store.get('runs', 'a')?.data).toEqual({ v: 'theirs' });
    expect(r.store.dirtyCount()).toBe(0);
  });

  test('a phone with its clock a year ahead: the server pulls the time back and the phone adopts it', async () => {
    const r = rig();
    const year = 365 * 24 * 3600 * 1000;
    await r.store.put('runs', 'a', { v: 1 }, START + year);
    await r.engine.syncNow();
    expect(r.store.get('runs', 'a')?.updatedAt).toBe(START + 5 * 60_000);
    expect(r.store.dirtyCount()).toBe(0);
    // And the next sync has nothing to do (no ping-pong).
    expect(await r.engine.syncNow()).toMatchObject({ pushed: 0, pulled: 0 });
  });

  test('records the server refuses for good are not sent again until they change', async () => {
    const r = rig();
    await r.store.put('runs', 'huge', { v: 1 });
    await r.store.put('runs', 'fine', { v: 1 });
    r.server.rejectAlways.set('runs/huge', 'too_large');
    const first = await r.engine.syncNow();
    expect(first).toMatchObject({ ok: true, pushed: 1 });
    expect(first.rejected).toMatchObject([{ id: 'huge', reason: 'too_large' }]);
    expect(r.engine.getState()).toMatchObject({ status: 'idle', pending: 1, blocked: 1 });
    await r.engine.syncNow();
    expect(r.server.calls.push).toHaveLength(1); // not re-sent
    // Once it changes, it is tried again.
    r.server.rejectAlways.clear();
    r.now.ms += 1000;
    await r.store.put('runs', 'huge', { v: 2 });
    await r.engine.syncNow();
    expect(serverData(r.server, 'runs/huge')?.data).toEqual({ v: 2 });
    expect(r.engine.getState()).toMatchObject({ pending: 0, blocked: 0 });
  });
});

describe('offline, interruptions and retries', () => {
  test('offline: state is error, data stays dirty, and a retry is scheduled', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    r.server.offline = true;
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: false, reason: 'network' });
    expect(r.engine.getState()).toMatchObject({ status: 'error', pending: 1, error: { kind: 'network' }, nextRetryAt: START + 5000 });
    expect(r.store.get('runs', 'a')?.data).toEqual({ v: 1 });
    expect(r.timers).toHaveLength(1);
  });

  test('back online: the scheduled retry syncs everything', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    r.server.offline = true;
    await r.engine.syncNow();
    r.server.offline = false;
    r.timers[0].run();
    await r.engine.syncNow(); // joins the retry that just started
    expect(r.engine.getState()).toMatchObject({ status: 'idle', pending: 0, nextRetryAt: null });
    expect(serverData(r.server, 'runs/a')).toBeDefined();
  });

  test('backoff doubles each failure, up to the maximum, and resets after a success', async () => {
    const r = rig();
    r.server.offline = true;
    for (let i = 0; i < 5; i += 1) await r.engine.syncNow();
    expect(r.timers.map((t) => t.delay)).toEqual([5000, 10_000, 20_000, 40_000, 80_000]);
    // Starting a new sync cancels the retry that was waiting.
    expect(r.timers.slice(0, 4).every((t) => t.cancelled)).toBe(true);
    r.server.offline = false;
    await r.engine.syncNow();
    r.server.offline = true;
    await r.engine.syncNow();
    expect(r.timers[r.timers.length - 1].delay).toBe(5000);
  });

  test('backoffDelay: capped, never zero, and jitter only ever shortens it', () => {
    expect(backoffDelay(1, DEFAULT_BACKOFF, () => 0)).toBe(5000);
    expect(backoffDelay(3, DEFAULT_BACKOFF, () => 0)).toBe(20_000);
    expect(backoffDelay(50, DEFAULT_BACKOFF, () => 0)).toBe(DEFAULT_BACKOFF.maxMs);
    expect(backoffDelay(1000, DEFAULT_BACKOFF, () => 0)).toBe(DEFAULT_BACKOFF.maxMs);
    expect(backoffDelay(0, DEFAULT_BACKOFF, () => 0)).toBe(5000);
    expect(backoffDelay(3, DEFAULT_BACKOFF, () => 0.999)).toBeGreaterThanOrEqual(10_000);
    expect(backoffDelay(3, DEFAULT_BACKOFF, () => 0.999)).toBeLessThan(20_000);
  });

  test('interrupted push (server saved it, the answer was lost): the retry is harmless and nothing is duplicated', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    await r.store.put('runs', 'b', { v: 1 });
    r.server.dropNextPushResponse();
    const first = await r.engine.syncNow();
    expect(first.ok).toBe(false);
    expect(r.server.records.size).toBe(2); // the server did save them
    expect(r.store.dirtyCount()).toBe(2); // ...but the phone can't know that yet
    const second = await r.engine.syncNow();
    expect(second).toMatchObject({ ok: true, pushed: 2, rejected: [], conflicts: [] });
    expect(r.server.records.size).toBe(2);
    expect(r.store.dirtyCount()).toBe(0);
    expect(r.store.getCursor()).toBe('2'); // the server didn't write them twice
  });

  test('interrupted between push and pull: the next sync finishes the job', async () => {
    const r = rig();
    await r.store.put('runs', 'mine', { v: 1 });
    r.server.writeFromOtherDevice(makeRecord('runs', 'theirs', { v: 1 }, START - 10));
    const realPull = r.server.api.pull;
    r.server.api.pull = async () => {
      throw new SyncApiError('network');
    };
    expect((await r.engine.syncNow()).ok).toBe(false);
    expect(r.store.dirtyCount()).toBe(0); // the push part is done and remembered
    expect(r.store.getCursor()).toBe(''); // the cursor did not move
    r.server.api.pull = realPull;
    const second = await r.engine.syncNow();
    expect(second).toMatchObject({ ok: true, pushed: 0, pulled: 1 });
    expect(r.server.calls.push).toHaveLength(1);
  });

  test('interrupted between pull pages: already-saved pages are kept and the rest is fetched next time', async () => {
    const r = rig();
    r.server.pageSize = 2;
    for (let i = 0; i < 5; i += 1) r.server.writeFromOtherDevice(makeRecord('runs', `r${i}`, { i }, START - 10));
    const realPull = r.server.api.pull;
    let calls = 0;
    r.server.api.pull = async (...args) => {
      calls += 1;
      if (calls === 2) throw new SyncApiError('network');
      return realPull(...args);
    };
    await r.engine.syncNow();
    expect(r.store.list('runs')).toHaveLength(2);
    expect(r.store.getCursor()).toBe('2');
    await r.engine.syncNow();
    expect(r.store.list('runs')).toHaveLength(5);
  });

  test('an edit made while the push is in the air is not lost and not marked as sent', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    const realPush = r.server.api.push;
    r.server.api.push = async (token, changes) => {
      const answer = await realPush(token, changes);
      if (r.server.calls.push.length === 1) {
        r.now.ms += 1000;
        await r.store.put('runs', 'a', { v: 2 }); // the runner edits mid-sync
      }
      return answer;
    };
    await r.engine.syncNow();
    expect(r.store.get('runs', 'a')?.data).toEqual({ v: 2 });
    // The same sync notices the new edit and sends it too.
    expect(serverData(r.server, 'runs/a')?.data).toEqual({ v: 2 });
    expect(r.store.dirtyCount()).toBe(0);
  });

  test('server errors and rate limits are retried; the error message is safe and reassuring', async () => {
    for (const kind of ['server', 'rate_limited'] as const) {
      const r = rig();
      r.server.failNext(kind);
      await r.engine.syncNow();
      const state = r.engine.getState();
      expect(state).toMatchObject({ status: 'error', error: { kind } });
      expect(state.error?.message).toMatch(/Sync|server/);
      expect(r.timers).toHaveLength(1);
    }
  });

  test('stop() cancels a waiting retry', async () => {
    const r = rig();
    r.server.offline = true;
    await r.engine.syncNow();
    r.engine.stop();
    expect(r.timers[0].cancelled).toBe(true);
  });
});

describe('sign-in edge cases', () => {
  test('an expired access token is refreshed once and the sync carries on', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    r.server.validToken = 'MOCK_NEW_TOKEN';
    r.getSession.mockImplementation((options?: { forceRefresh?: boolean }) =>
      options?.forceRefresh ? { userId: 'MOCK_USER_1', accessToken: 'MOCK_NEW_TOKEN' } : MOCK_SESSION,
    );
    const result = await r.engine.syncNow();
    expect(result.ok).toBe(true);
    expect(r.getSession).toHaveBeenCalledWith({ forceRefresh: true });
    expect(serverData(r.server, 'runs/a')).toBeDefined();
  });

  test('a token that cannot be refreshed: error "auth", no automatic retry, data kept', async () => {
    const r = rig();
    await r.store.put('runs', 'a', { v: 1 });
    r.server.validToken = 'MOCK_SOMETHING_ELSE';
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: false, reason: 'auth' });
    expect(r.engine.getState()).toMatchObject({ status: 'error', error: { kind: 'auth' }, nextRetryAt: null });
    expect(r.timers).toEqual([]);
    expect(r.store.dirtyCount()).toBe(1);
  });

  test('data made while signed out is adopted by the first account that syncs', async () => {
    const r = rig({ session: null });
    await r.store.put('runs', 'before-account', { v: 1 });
    await r.engine.syncNow();
    r.session.current = MOCK_SESSION;
    await r.engine.syncNow();
    expect(serverData(r.server, 'runs/before-account')).toBeDefined();
    expect(r.store.getOwner()).toBe('MOCK_USER_1');
  });

  test("a DIFFERENT account never silently receives the first account's data", async () => {
    const r = rig();
    await r.store.put('runs', 'private-run', { v: 1 });
    await r.engine.syncNow();
    r.session.current = { userId: 'MOCK_USER_2', accessToken: 'MOCK_ACCESS_TOKEN' };
    const pushesBefore = r.server.calls.push.length;
    const pullsBefore = r.server.calls.pull.length;
    const result = await r.engine.syncNow();
    expect(result).toMatchObject({ ok: false, reason: 'different_account' });
    expect(r.engine.getState()).toMatchObject({ status: 'error', error: { kind: 'different_account' }, nextRetryAt: null });
    expect(r.server.calls.push.length).toBe(pushesBefore);
    expect(r.server.calls.pull.length).toBe(pullsBefore);
  });
});

describe('status row wording', () => {
  const base = { status: 'off', offReason: 'disabled', lastSyncedAt: null, pending: 0, error: null, nextRetryAt: null, conflicts: 0, blocked: 0 } as const;

  test('off: says the data stays on this iPhone, with no Retry', () => {
    expect(syncStatusText(base, START)).toMatchObject({ title: 'Sync is off: your data stays on this iPhone', showRetry: false, tone: 'off' });
    const signedOut = syncStatusText({ ...base, offReason: 'signed_out' }, START);
    expect(signedOut.title).toBe('Sync is off: your data stays on this iPhone');
    expect(signedOut.detail).toMatch(/never have to/);
    expect(syncStatusText({ ...base, offReason: 'not_configured' }, START).title).toMatch(/stays on this iPhone/);
  });

  test('idle: "Synced 2 minutes ago", and pending / conflict notes', () => {
    const idle = { ...base, status: 'idle', offReason: null, lastSyncedAt: START - 2 * 60_000 } as const;
    expect(syncStatusText(idle, START)).toMatchObject({ title: 'Synced 2 minutes ago', detail: '', showRetry: false, accessibilityLabel: 'Synced 2 minutes ago' });
    expect(syncStatusText({ ...idle, pending: 1 }, START).detail).toBe('1 change waiting to sync.');
    expect(syncStatusText({ ...idle, pending: 3, conflicts: 1, blocked: 2 }, START).detail).toMatch(/3 changes waiting.*2 items could not.*1 item was changed on two devices/);
    expect(syncStatusText({ ...idle, lastSyncedAt: null }, START).title).toBe('Not synced yet');
  });

  test('timeAgo steps', () => {
    expect(timeAgo(START - 5000, START)).toBe('just now');
    expect(timeAgo(START - 61_000, START)).toBe('1 minute ago');
    expect(timeAgo(START - 3 * 3600_000, START)).toBe('3 hours ago');
    expect(timeAgo(START - 30 * 3600_000, START)).toBe('yesterday');
    expect(timeAgo(START - 5 * 86_400_000, START)).toBe('5 days ago');
    expect(timeAgo(START + 5000, START)).toBe('just now'); // clock went backwards
  });

  test('syncing and error: error shows Retry, the reason and when it will try again', () => {
    expect(syncStatusText({ ...base, status: 'syncing', offReason: null }, START)).toMatchObject({ title: 'Syncing…', tone: 'busy', showRetry: false });
    const error = syncStatusText({ ...base, status: 'error', offReason: null, error: { kind: 'network', message: 'MOCK reason.' }, nextRetryAt: START + 120_000 }, START);
    expect(error).toMatchObject({ title: "Sync didn't finish", showRetry: true, tone: 'problem' });
    expect(error.detail).toBe('MOCK reason. Trying again in about 2 minutes.');
    expect(error.accessibilityLabel).toBe("Sync didn't finish. MOCK reason. Trying again in about 2 minutes.");
  });
});
