// The "record envelope": the one shape every piece of synced data travels
// in, plus the rules for deciding which copy wins when the phone and the
// server disagree.
//
// Everything in this file is pure (no storage, no network, no clock of its
// own), so the rules can be tested exhaustively.
//
// The rules, in plain words:
//   1. Last writer wins. Each record carries `updatedAt` (when it was last
//      changed, Unix ms). The copy with the later time wins.
//   2. Deleting leaves a "tombstone" (deleted: true, data: null) instead of
//      nothing, so the delete can travel to other devices. A tombstone is
//      just another version: it wins or loses by its time like any edit.
//   3. Exact tie, different contents: a delete beats an edit; otherwise the
//      server's copy wins. (The server uses the same rule, so both sides
//      always end up agreeing.)
//   4. Clock-skew guard: a time more than 5 minutes in the future is treated
//      as "now + 5 minutes" when comparing, so a device whose clock is set
//      to next year can't win every argument until next year.

export const COLLECTIONS = ['runs', 'settings', 'workouts', 'plans'] as const;
export type Collection = (typeof COLLECTIONS)[number];

export type SyncRecord<T = unknown> = {
  collection: Collection;
  /** Unique inside its collection. Letters, digits and . _ : - only (the server enforces this). */
  id: string;
  /** Unix ms of the last change. */
  updatedAt: number;
  /** True = this is a tombstone: the record was deleted. */
  deleted: boolean;
  /** The actual content. Always null for tombstones. */
  data: T | null;
};

/** How far ahead of "now" a timestamp may be before it is pulled back. Same number as the server. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function isCollection(value: unknown): value is Collection {
  return typeof value === 'string' && (COLLECTIONS as readonly string[]).includes(value);
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/** One string that names a record across all collections. */
export function recordKey(collection: Collection, id: string): string {
  return `${collection}/${id}`;
}
export const keyOf = (record: Pick<SyncRecord, 'collection' | 'id'>): string => recordKey(record.collection, record.id);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Checks something that came from the network or a file really is a record. */
export function isValidRecord(value: unknown): value is SyncRecord {
  if (!isPlainObject(value)) return false;
  if (!isCollection(value.collection) || !isValidId(value.id)) return false;
  if (typeof value.updatedAt !== 'number' || !Number.isSafeInteger(value.updatedAt) || value.updatedAt <= 0) return false;
  if (typeof value.deleted !== 'boolean') return false;
  return value.deleted ? value.data === null || value.data === undefined : isPlainObject(value.data);
}

/** JSON text with object keys sorted, so equal objects always give equal text. */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .filter((k) => object[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(object[k])}`)
    .join(',')}}`;
}

/** True when two records say the same thing (ignoring updatedAt). */
export function sameContent(a: SyncRecord, b: SyncRecord): boolean {
  if (a.deleted !== b.deleted) return false;
  return a.deleted || stableStringify(a.data) === stableStringify(b.data);
}

export function makeRecord<T>(collection: Collection, id: string, data: T, updatedAt: number): SyncRecord<T> {
  return { collection, id, updatedAt, deleted: false, data };
}

export function makeTombstone(collection: Collection, id: string, updatedAt: number): SyncRecord<never> {
  return { collection, id, updatedAt, deleted: true, data: null };
}

/** The time used for comparing: the record's own, but never further ahead than now + 5 minutes. */
export function effectiveTime(record: Pick<SyncRecord, 'updatedAt'>, now: number): number {
  return Math.min(record.updatedAt, now + MAX_CLOCK_SKEW_MS);
}

export type SyncConflict = {
  key: string;
  /** The phone's copy and the server's copy, as they were. */
  local: SyncRecord;
  remote: SyncRecord;
  /** Which one was kept. */
  winner: 'local' | 'remote';
};

export type MergeOneResult = {
  /** The record to keep. */
  record: SyncRecord;
  /** 'same' = both copies already agreed. */
  winner: 'local' | 'remote' | 'same';
  /**
   * Set when BOTH sides changed the record since they last agreed (the
   * phone's copy had unsynced edits and the server's is different). One
   * side's edit was dropped; the UI may want to say so.
   */
  conflict: SyncConflict | null;
};

export type MergeOptions = {
  /** Current time, Unix ms (for the clock-skew guard). */
  now: number;
  /** True when the phone's copy has changes that were never synced. */
  localDirty?: boolean;
};

/** Decide between the phone's copy (may be missing) and the server's copy of ONE record. */
export function mergeRecord(local: SyncRecord | undefined, remote: SyncRecord, { now, localDirty = false }: MergeOptions): MergeOneResult {
  if (!local) return { record: remote, winner: 'remote', conflict: null };
  if (sameContent(local, remote)) {
    // Nothing to argue about. Keep the later time so both sides settle on one.
    return { record: local.updatedAt >= remote.updatedAt ? local : remote, winner: 'same', conflict: null };
  }
  const localTime = effectiveTime(local, now);
  const remoteTime = effectiveTime(remote, now);
  let winner: 'local' | 'remote';
  if (localTime !== remoteTime) winner = localTime > remoteTime ? 'local' : 'remote';
  else if (local.deleted !== remote.deleted) winner = local.deleted ? 'local' : 'remote';
  else winner = 'remote';
  const conflict = localDirty ? { key: keyOf(remote), local, remote, winner } : null;
  return { record: winner === 'local' ? local : remote, winner, conflict };
}

export type MergeResult = {
  /** Every record after merging (the phone's and the server's, one per key). */
  records: SyncRecord[];
  /** Server records that won and must be saved on the phone. */
  applied: SyncRecord[];
  /** Phone records that won and still need to go to the server. */
  keptLocal: SyncRecord[];
  conflicts: SyncConflict[];
};

/**
 * Merge a batch of server records into the phone's records.
 *   dirtyKeys - keys (see recordKey) of phone records with unsynced changes
 */
export function mergeRecords(
  local: readonly SyncRecord[],
  remote: readonly SyncRecord[],
  { now, dirtyKeys = new Set<string>() }: { now: number; dirtyKeys?: ReadonlySet<string> },
): MergeResult {
  const byKey = new Map<string, SyncRecord>();
  for (const record of local) byKey.set(keyOf(record), record);
  const applied: SyncRecord[] = [];
  const keptLocal: SyncRecord[] = [];
  const conflicts: SyncConflict[] = [];
  for (const incoming of remote) {
    const key = keyOf(incoming);
    const result = mergeRecord(byKey.get(key), incoming, { now, localDirty: dirtyKeys.has(key) });
    byKey.set(key, result.record);
    if (result.winner === 'remote') applied.push(result.record);
    if (result.winner === 'local') keptLocal.push(result.record);
    if (result.conflict) conflicts.push(result.conflict);
  }
  return { records: [...byKey.values()], applied, keptLocal, conflicts };
}

/** A record plus the store's own change counter (bigger = changed more recently). */
export type Versioned = { rev: number; record: SyncRecord };

/**
 * Everything that changed after `cursor`, oldest change first, and the
 * cursor to use next time. A cursor is just the `rev` of the last change
 * you have seen (start with 0).
 */
export function diffSince(
  entries: readonly Versioned[],
  cursor: number,
  { collections, limit = Infinity }: { collections?: readonly Collection[]; limit?: number } = {},
): { changes: SyncRecord[]; cursor: number; hasMore: boolean } {
  const matching = entries
    .filter((e) => e.rev > cursor && (!collections || collections.includes(e.record.collection)))
    .sort((a, b) => a.rev - b.rev);
  const page = matching.slice(0, limit);
  return {
    changes: page.map((e) => e.record),
    cursor: page.length > 0 ? page[page.length - 1].rev : cursor,
    hasMore: page.length < matching.length,
  };
}
