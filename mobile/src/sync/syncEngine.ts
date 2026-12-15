// The sync engine: copies changes between the phone's local store and a
// server. One job, `syncNow()`:
//
//   1. push   - send every "dirty" record (changed here, not yet sent)
//   2. pull   - ask the server for everything that changed since last time
//   3. merge  - last writer wins (records.ts), save the result
//   4. save the cursor, so next time only newer changes are fetched
//
// What it promises:
//   - It NEVER runs when nobody is signed in, when sync is switched off, or
//     when there is no backend. Then its status is 'off' and no request is
//     ever made.
//   - Calling syncNow() while a sync is running just waits for that one.
//   - It is safe to interrupt at any point (app killed, signal lost): a
//     record stays dirty until the server has confirmed it, the cursor only
//     moves after the pulled changes are saved, and sending the same change
//     twice is harmless.
//   - When something goes wrong it waits longer and longer before trying
//     again on its own (5 s, 10 s, 20 s ... up to 15 minutes).

import type { LocalStore, PushedRef } from './localStore';
import { COLLECTIONS, type Collection, keyOf, type SyncConflict, type SyncRecord } from './records';
import { type PushRejected, type SyncApi, SyncApiError, type SyncErrorKind } from './syncApi';

export type SyncSession = { userId: string; accessToken: string };

/**
 * Returns who is signed in, or null. Called with { forceRefresh: true } when
 * the server refused the access token, so the account layer can refresh it.
 */
export type GetSession = (options?: { forceRefresh?: boolean }) => Promise<SyncSession | null> | SyncSession | null;

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'error';
export type SyncOffReason = 'disabled' | 'signed_out' | 'not_configured';

export type SyncState = {
  status: SyncStatus;
  /** Why it's off (only when status is 'off'). */
  offReason: SyncOffReason | null;
  /** Unix ms of the last successful sync, or null. */
  lastSyncedAt: number | null;
  /** Changes on this phone still waiting to be sent. */
  pending: number;
  /** What went wrong (only when status is 'error'). */
  error: { kind: SyncErrorKind; message: string } | null;
  /** When the engine will try again by itself (Unix ms), or null. */
  nextRetryAt: number | null;
  /** Records where both this phone and another device had changed things, in the last sync. */
  conflicts: number;
  /** Records the server refused for good (too large, over the limit): they stay on this phone only. */
  blocked: number;
};

export type SyncRunResult = {
  ok: boolean;
  /** Why nothing happened / what failed, when ok is false. */
  reason?: SyncOffReason | SyncErrorKind;
  pushed: number;
  pulled: number;
  conflicts: SyncConflict[];
  rejected: PushRejected[];
};

export type Backoff = { baseMs: number; maxMs: number };
export const DEFAULT_BACKOFF: Backoff = { baseMs: 5_000, maxMs: 15 * 60_000 };

/**
 * How long to wait before retry number `attempt` (1 = first retry). Doubles
 * each time up to the maximum, then is shortened by a random 0-50% so many
 * phones don't all retry at the same instant.
 */
export function backoffDelay(attempt: number, { baseMs, maxMs }: Backoff = DEFAULT_BACKOFF, random: () => number = Math.random): number {
  const doubled = baseMs * 2 ** Math.min(Math.max(attempt, 1) - 1, 30);
  return Math.round(Math.min(maxMs, doubled) * (1 - 0.5 * random()));
}

const MESSAGES: Record<SyncErrorKind, string> = {
  network: "Couldn't reach the server. Your data is safe on this iPhone.",
  server: 'The server had a problem. Your data is safe on this iPhone.',
  rate_limited: 'Too many requests. Sync will try again later.',
  auth: 'Please sign in again to keep syncing.',
  not_configured: 'Sync is not available yet.',
  bad_request: "Sync couldn't send your data. Your data is safe on this iPhone.",
  different_account: 'The data on this iPhone belongs to a different account.',
};

/** Errors worth trying again on our own. The rest need the person (or a new app version). */
const RETRYABLE: SyncErrorKind[] = ['network', 'server', 'rate_limited'];

export type Scheduler = (fn: () => void, delayMs: number) => () => void;
const timeoutScheduler: Scheduler = (fn, delayMs) => {
  const handle = setTimeout(fn, delayMs);
  return () => clearTimeout(handle);
};

export type SyncEngineOptions = {
  store: LocalStore;
  api: SyncApi;
  getSession: GetSession;
  now?: () => number;
  /** The master switch. False = status 'off', nothing ever sent. */
  enabled?: boolean;
  collections?: readonly Collection[];
  backoff?: Backoff;
  random?: () => number;
  /** How "try again later" is scheduled (tests pass their own). */
  schedule?: Scheduler;
  /** Most records in one push request. */
  maxBatch?: number;
  /** Rough size limit for one push request, in characters of JSON (the backend accepts 1 MB). */
  maxBatchChars?: number;
  /** Called with server records that were saved to the phone, so the app can show them. */
  onRemoteChanges?: (records: SyncRecord[]) => void;
};

export type SyncEngine = {
  getState(): SyncState;
  subscribe(listener: (state: SyncState) => void): () => void;
  /** Sync now. Never throws; the result (and getState()) say how it went. */
  syncNow(): Promise<SyncRunResult>;
  /** Cancel any scheduled retry (call when the provider unmounts or the user signs out). */
  stop(): void;
};

const MAX_PUSH_ROUNDS = 200;
const MAX_PULL_PAGES = 500;

export function createSyncEngine({
  store,
  api,
  getSession,
  now = Date.now,
  enabled = true,
  collections = COLLECTIONS,
  backoff = DEFAULT_BACKOFF,
  random = Math.random,
  schedule = timeoutScheduler,
  maxBatch = 50,
  maxBatchChars = 400_000,
  onRemoteChanges,
}: SyncEngineOptions): SyncEngine {
  let state: SyncState = {
    status: 'off',
    offReason: enabled ? 'signed_out' : 'disabled',
    lastSyncedAt: null,
    pending: 0,
    error: null,
    nextRetryAt: null,
    conflicts: 0,
    blocked: 0,
  };
  const listeners = new Set<(state: SyncState) => void>();
  let inFlight: Promise<SyncRunResult> | null = null;
  let cancelRetry: (() => void) | null = null;
  let failures = 0;
  // Records the server refused for good, remembered as "key -> the updatedAt
  // that was refused". They are skipped until they change again.
  const blocked = new Map<string, number>();

  function setState(patch: Partial<SyncState>) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener(state);
  }

  function clearRetry() {
    cancelRetry?.();
    cancelRetry = null;
  }

  function goOff(reason: SyncOffReason): SyncRunResult {
    clearRetry();
    failures = 0;
    setState({ status: 'off', offReason: reason, error: null, nextRetryAt: null });
    return { ok: false, reason, pushed: 0, pulled: 0, conflicts: [], rejected: [] };
  }

  const isBlocked = (record: SyncRecord) => blocked.get(keyOf(record)) === record.updatedAt;
  const sendable = () => store.dirty().filter((record) => !isBlocked(record));

  /** The next few dirty records that fit in one request. Always at least one. */
  function nextBatch(): SyncRecord[] {
    const batch: SyncRecord[] = [];
    let chars = 0;
    for (const record of sendable()) {
      const size = JSON.stringify(record).length;
      if (batch.length > 0 && (batch.length >= maxBatch || chars + size > maxBatchChars)) break;
      batch.push(record);
      chars += size;
    }
    return batch;
  }

  async function run(): Promise<SyncRunResult> {
    clearRetry();
    if (!enabled) return goOff('disabled');
    if (!api.isConfigured()) return goOff('not_configured');
    let session: SyncSession | null;
    try {
      session = await getSession();
    } catch {
      session = null;
    }
    if (!session) return goOff('signed_out');

    setState({ status: 'syncing', offReason: null, error: null, nextRetryAt: null });
    const result: SyncRunResult = { ok: false, pushed: 0, pulled: 0, conflicts: [], rejected: [] };

    // One retry with a refreshed token if the server says the token is no good.
    let token = session.accessToken;
    const withAuth = async <T>(call: (accessToken: string) => Promise<T>): Promise<T> => {
      try {
        return await call(token);
      } catch (err) {
        if (!(err instanceof SyncApiError) || err.kind !== 'auth') throw err;
        const fresh = await getSession({ forceRefresh: true });
        if (!fresh || fresh.accessToken === token || fresh.userId !== session!.userId) throw err;
        token = fresh.accessToken;
        return call(token);
      }
    };

    try {
      await store.load();
      setState({ lastSyncedAt: store.getLastSyncedAt(), pending: store.dirtyCount() });

      // Whose data is this? Data made while signed out is adopted by the
      // first account that syncs. After that, a DIFFERENT account must never
      // silently receive it: stop and let the person decide.
      const owner = store.getOwner();
      if (owner === null) await store.setOwner(session.userId);
      else if (owner !== session.userId) throw new SyncApiError('different_account');

      // ---- 1. push ----
      for (let round = 0; round < MAX_PUSH_ROUNDS; round += 1) {
        const batch = nextBatch();
        if (batch.length === 0) break;
        const sentAt = new Map(batch.map((record) => [keyOf(record), record.updatedAt]));
        const response = await withAuth((t) => api.push(t, batch));

        const clean: PushedRef[] = [];
        for (const item of response.accepted) {
          const sent = sentAt.get(keyOf(item));
          if (sent !== undefined) clean.push({ collection: item.collection, id: item.id, updatedAt: sent, serverUpdatedAt: item.updatedAt });
        }
        await store.markClean(clean);
        result.pushed += clean.length;

        const answered = new Set([...response.accepted, ...response.rejected].map(keyOf));
        for (const item of response.rejected) {
          const key = keyOf(item);
          const sent = sentAt.get(key);
          if (sent === undefined) continue;
          result.rejected.push(item);
          if (item.server) {
            // The server has a newer copy: take it (last writer wins).
            const merged = await store.applyRemote([item.server]);
            result.conflicts.push(...merged.conflicts);
            if (merged.applied.length > 0) onRemoteChanges?.(merged.applied);
          }
          // Still dirty and unchanged after all that? Don't send it again and again.
          const after = store.get(item.collection, item.id);
          if (after && after.updatedAt === sent && store.dirty().some((r) => keyOf(r) === key)) blocked.set(key, sent);
        }
        // A record the server didn't mention at all would be sent forever: block it too.
        for (const record of batch) if (!answered.has(keyOf(record))) blocked.set(keyOf(record), record.updatedAt);
      }

      // ---- 2. pull, 3. merge, 4. save the cursor ----
      for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
        const cursor = store.getCursor();
        const response = await withAuth((t) => api.pull(t, cursor, collections));
        const merged = await store.applyRemote(response.changes);
        result.pulled += merged.applied.length;
        result.conflicts.push(...merged.conflicts);
        // Only now, with the changes safely saved, does the cursor move.
        await store.setCursor(response.cursor);
        if (merged.applied.length > 0) onRemoteChanges?.(merged.applied);
        if (!response.hasMore || response.cursor === cursor) break;
      }

      // Forget blocks for records that have changed or gone since.
      for (const [key, at] of [...blocked]) {
        if (!store.dirty().some((r) => keyOf(r) === key && r.updatedAt === at)) blocked.delete(key);
      }

      const at = now();
      await store.setLastSyncedAt(at);
      failures = 0;
      result.ok = true;
      setState({ status: 'idle', lastSyncedAt: at, pending: store.dirtyCount(), error: null, nextRetryAt: null, conflicts: result.conflicts.length, blocked: blocked.size });
      return result;
    } catch (err) {
      const kind: SyncErrorKind = err instanceof SyncApiError ? err.kind : 'network';
      result.reason = kind;
      if (kind === 'not_configured') return { ...goOff('not_configured'), pushed: result.pushed, pulled: result.pulled };
      failures += 1;
      let nextRetryAt: number | null = null;
      if (RETRYABLE.includes(kind)) {
        const delay = backoffDelay(failures, backoff, random);
        nextRetryAt = now() + delay;
        cancelRetry = schedule(() => {
          cancelRetry = null;
          void syncNow();
        }, delay);
      }
      setState({ status: 'error', error: { kind, message: MESSAGES[kind] }, nextRetryAt, pending: store.dirtyCount(), conflicts: result.conflicts.length, blocked: blocked.size });
      return result;
    }
  }

  function syncNow(): Promise<SyncRunResult> {
    if (!inFlight) {
      inFlight = run().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    syncNow,
    stop: clearRetry,
  };
}
