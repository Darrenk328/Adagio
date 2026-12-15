// How the sync engine talks to a server.
//
// `SyncApi` is deliberately tiny (push some changes, pull some changes) so
// the engine doesn't care what is on the other end. `ownSyncApi` talks to
// Adagio's own backend (/sync/push and /sync/changes). A Supabase or
// Firebase version would be another function returning the same two methods.

import { type Collection, isCollection, isValidId, isValidRecord, type SyncRecord } from './records';

/** Why a sync call failed, in terms the engine can act on. */
export type SyncErrorKind =
  | 'network' // no signal, timeout, DNS: try again later
  | 'server' // the server had a problem (5xx): try again later
  | 'rate_limited' // slow down: try again later
  | 'auth' // the access token wasn't accepted: refresh it or sign in again
  | 'not_configured' // the backend has no accounts switched on: don't retry
  | 'bad_request' // we sent something the server refused outright: don't retry
  | 'different_account'; // this phone's data belongs to another account (raised by the engine)

export class SyncApiError extends Error {
  kind: SyncErrorKind;
  constructor(kind: SyncErrorKind, message: string = kind) {
    super(message);
    this.name = 'SyncApiError';
    this.kind = kind;
  }
}

export type PushAccepted = { collection: Collection; id: string; /** The time the server stored. */ updatedAt: number };
export type PushRejected = {
  collection: Collection;
  id: string;
  /** 'stale' | 'conflict' (the server's copy is in `server`), or 'invalid' | 'too_large' | 'quota'. */
  reason: string;
  server?: SyncRecord;
};
export type PushResult = { accepted: PushAccepted[]; rejected: PushRejected[] };
export type PullResult = { changes: SyncRecord[]; cursor: string; hasMore: boolean };

export type SyncApi = {
  /** False when there is nowhere to sync to (no backend URL). The engine then stays off. */
  isConfigured(): boolean;
  push(accessToken: string, changes: readonly SyncRecord[]): Promise<PushResult>;
  pull(accessToken: string, cursor: string, collections: readonly Collection[]): Promise<PullResult>;
};

/** The parts of fetch we use (so tests can pass a fake). */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const REQUEST_TIMEOUT_MS = 30_000;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Talks to Adagio's own backend. `baseUrl` '' means "no backend": isConfigured() is false. */
export function ownSyncApi(fetchImpl: FetchLike, baseUrl: string): SyncApi {
  const root = baseUrl.replace(/\/+$/, '');

  async function request(path: string, accessToken: string, body?: unknown): Promise<Record<string, unknown>> {
    const controller = typeof AbortController === 'undefined' ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
    let res: Awaited<ReturnType<FetchLike>>;
    let json: unknown = null;
    try {
      res = await fetchImpl(`${root}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(controller ? { signal: controller.signal } : {}),
      });
      json = await res.json().catch(() => null);
    } catch {
      throw new SyncApiError('network');
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.ok && isObject(json)) return json;
    const code = isObject(json) && isObject(json.error) ? json.error.code : undefined;
    if (res.status === 401) throw new SyncApiError('auth');
    if (res.status === 429) throw new SyncApiError('rate_limited');
    if (res.status === 503 && code === 'not_configured') throw new SyncApiError('not_configured');
    if (res.status >= 500 || res.ok) throw new SyncApiError('server');
    throw new SyncApiError('bad_request');
  }

  return {
    isConfigured: () => root !== '',

    async push(accessToken, changes) {
      const json = await request('/sync/push', accessToken, { changes });
      const accepted: PushAccepted[] = [];
      if (Array.isArray(json.acceptedRecords)) {
        for (const item of json.acceptedRecords) {
          if (isObject(item) && isCollection(item.collection) && isValidId(item.id) && typeof item.updatedAt === 'number') {
            accepted.push({ collection: item.collection, id: item.id, updatedAt: item.updatedAt });
          }
        }
      }
      const rejected: PushRejected[] = [];
      if (Array.isArray(json.rejected)) {
        for (const item of json.rejected) {
          if (!isObject(item) || !isCollection(item.collection) || !isValidId(item.id)) continue;
          rejected.push({
            collection: item.collection,
            id: item.id,
            reason: typeof item.reason === 'string' ? item.reason : 'unknown',
            ...(isValidRecord(item.server) ? { server: item.server } : {}),
          });
        }
      }
      return { accepted, rejected };
    },

    async pull(accessToken, cursor, collections) {
      const query = `since=${encodeURIComponent(cursor)}&collections=${encodeURIComponent(collections.join(','))}`;
      const json = await request(`/sync/changes?${query}`, accessToken);
      if (!Array.isArray(json.changes) || typeof json.cursor !== 'string') throw new SyncApiError('server');
      return { changes: json.changes.filter(isValidRecord), cursor: json.cursor, hasMore: json.hasMore === true };
    },
  };
}
