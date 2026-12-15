// MOCK_ sync server: an in-memory stand-in for the backend's /sync routes,
// for tests (and for trying the sync screens with no backend at all).
// It follows the same rules as backend/src/routes/account.js: last writer
// wins, tombstones, the tie rules and the clock-skew guard.
//
// It can also misbehave on purpose (go offline, fail after saving, reject
// the token) so the engine's error handling can be tested.

import { type Collection, keyOf, MAX_CLOCK_SKEW_MS, sameContent, type SyncRecord } from './records';
import { type PullResult, type PushResult, type SyncApi, SyncApiError, type SyncErrorKind } from './syncApi';

export type MOCK_SyncServer = {
  api: SyncApi;
  /** Every record the "server" holds, by key. */
  records: Map<string, { record: SyncRecord; seq: number }>;
  /** Pretend another device saved this (applies last-writer-wins like a push). */
  writeFromOtherDevice(record: SyncRecord): void;
  /** While true, every call fails like a phone with no signal. */
  offline: boolean;
  /** While false, the server answers "not_configured". */
  configured: boolean;
  /** The only access token accepted. */
  validToken: string;
  /** Make the next N calls fail with this kind of error. */
  failNext(kind: SyncErrorKind, times?: number): void;
  /** The next push is SAVED by the server, but the answer is lost on the way back. */
  dropNextPushResponse(): void;
  /** Reject these record keys with a reason (e.g. 'too_large'). */
  rejectAlways: Map<string, string>;
  pageSize: number;
  calls: { push: SyncRecord[][]; pull: string[] };
};

export function MOCK_createSyncServer({ now = Date.now, validToken = 'MOCK_ACCESS_TOKEN' }: { now?: () => number; validToken?: string } = {}): MOCK_SyncServer {
  let seq = 0;
  let failures: SyncErrorKind[] = [];
  let dropPush = false;

  const guard = (token: string) => {
    if (server.offline) throw new SyncApiError('network');
    const failure = failures.shift();
    if (failure) throw new SyncApiError(failure);
    if (!server.configured) throw new SyncApiError('not_configured');
    if (token !== server.validToken) throw new SyncApiError('auth');
  };

  /** Returns null when accepted, or the reason. */
  const write = (incoming: SyncRecord): { reason: string | null; stored: SyncRecord } => {
    const key = keyOf(incoming);
    const record: SyncRecord = {
      ...incoming,
      data: incoming.deleted ? null : (JSON.parse(JSON.stringify(incoming.data)) as unknown),
      updatedAt: Math.min(incoming.updatedAt, now() + MAX_CLOCK_SKEW_MS),
    };
    const existing = server.records.get(key)?.record;
    if (existing) {
      if (existing.updatedAt > record.updatedAt) return { reason: 'stale', stored: existing };
      if (existing.updatedAt === record.updatedAt) {
        if (sameContent(existing, record)) return { reason: null, stored: existing };
        if (!(record.deleted && !existing.deleted)) return { reason: 'conflict', stored: existing };
      }
    }
    seq += 1;
    server.records.set(key, { record, seq });
    return { reason: null, stored: record };
  };

  const server: MOCK_SyncServer = {
    records: new Map(),
    offline: false,
    configured: true,
    validToken,
    rejectAlways: new Map(),
    pageSize: 100,
    calls: { push: [], pull: [] },
    failNext(kind, times = 1) {
      failures = [...failures, ...Array.from({ length: times }, () => kind)];
    },
    dropNextPushResponse() {
      dropPush = true;
    },
    writeFromOtherDevice(record) {
      write(record);
    },
    api: {
      isConfigured: () => true,
      async push(token, changes): Promise<PushResult> {
        guard(token);
        server.calls.push.push([...changes]);
        const result: PushResult = { accepted: [], rejected: [] };
        for (const change of changes) {
          const forced = server.rejectAlways.get(keyOf(change));
          if (forced) {
            result.rejected.push({ collection: change.collection, id: change.id, reason: forced });
            continue;
          }
          const { reason, stored } = write(change);
          if (reason) result.rejected.push({ collection: change.collection, id: change.id, reason, server: stored });
          else result.accepted.push({ collection: change.collection, id: change.id, updatedAt: stored.updatedAt });
        }
        if (dropPush) {
          dropPush = false;
          throw new SyncApiError('network');
        }
        return result;
      },
      async pull(token, cursor, collections: readonly Collection[]): Promise<PullResult> {
        guard(token);
        server.calls.pull.push(cursor);
        const since = cursor === '' ? 0 : Number(cursor);
        const rows = [...server.records.values()]
          .filter((row) => row.seq > since && collections.includes(row.record.collection))
          .sort((a, b) => a.seq - b.seq);
        const page = rows.slice(0, server.pageSize);
        return {
          changes: page.map((row) => row.record),
          cursor: page.length > 0 ? String(page[page.length - 1].seq) : cursor,
          hasMore: page.length < rows.length,
        };
      },
    },
  };
  return server;
}
