// The phone's own copy of everything that can sync.
//
// "Local-first" means the phone's copy is the real one: the app reads and
// writes here and works exactly the same with no account and no signal.
// Syncing is a separate, optional step that copies changes to and from the
// server later.
//
// The store remembers, for every record:
//   - the record itself (see records.ts)
//   - whether it is "dirty": changed on this phone and not yet sent
// and, for the store as a whole: the server cursor (how far we have pulled),
// which account the data was last synced with, and when.
//
// Where the bytes go is a separate little interface (Persistence), so tests
// run in memory and the app uses a JSON file (see filePersistence below and
// expoPersistence.ts).

import {
  type Collection,
  diffSince,
  isValidRecord,
  keyOf,
  makeRecord,
  makeTombstone,
  type MergeResult,
  mergeRecord,
  recordKey,
  sameContent,
  type SyncConflict,
  type SyncRecord,
} from './records';

/** Reads and writes one blob of text. `read` gives null when nothing was ever saved. */
export type Persistence = {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
};

/** Keeps the text in memory only: for tests, and for running with nothing saved. */
export function memoryPersistence(initial: string | null = null): Persistence & { text: string | null; writes: number } {
  const self = {
    text: initial,
    writes: 0,
    async read() {
      return self.text;
    },
    async write(text: string) {
      self.text = text;
      self.writes += 1;
    },
  };
  return self;
}

/** The few expo-file-system functions the file store needs (so tests can fake them). */
export type FileSystemLike = {
  getInfoAsync(uri: string): Promise<{ exists: boolean }>;
  readAsStringAsync(uri: string): Promise<string>;
  writeAsStringAsync(uri: string, contents: string): Promise<void>;
  moveAsync(options: { from: string; to: string }): Promise<void>;
  deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
};

function parses(text: string | null): boolean {
  if (text === null) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves to one JSON file, safely: the new text is written to "<file>.tmp"
 * first and then moved over the real file. If the app is killed half way,
 * the real file is still the old, complete one. And if the move itself was
 * interrupted (the real file is missing or broken), reading falls back to
 * the .tmp file, which is complete by then.
 */
export function filePersistence(fs: FileSystemLike, uri: string): Persistence {
  const tmp = `${uri}.tmp`;
  const readIfThere = async (path: string): Promise<string | null> => {
    try {
      if (!(await fs.getInfoAsync(path)).exists) return null;
      return await fs.readAsStringAsync(path);
    } catch {
      return null;
    }
  };
  return {
    async read() {
      const main = await readIfThere(uri);
      if (parses(main)) return main;
      const spare = await readIfThere(tmp);
      return parses(spare) ? spare : null;
    },
    async write(text: string) {
      await fs.writeAsStringAsync(tmp, text);
      await fs.moveAsync({ from: tmp, to: uri });
    },
  };
}

type Entry = { record: SyncRecord; dirty: boolean; rev: number };

type StoreFile = {
  version: 1;
  /** User id this data was last synced with (null = never synced). */
  owner: string | null;
  /** The server's cursor: how far we have pulled. '' = from the beginning. */
  cursor: string;
  lastSyncedAt: number | null;
  /** Local change counter. */
  rev: number;
  entries: Entry[];
};

export type PushedRef = {
  collection: Collection;
  id: string;
  /** The updatedAt that was SENT. If the record changed again since, it stays dirty. */
  updatedAt: number;
  /** The updatedAt the server stored, when it differs (clock-skew guard). */
  serverUpdatedAt?: number;
};

export type LocalStore = {
  /** Reads the saved state. Safe to call many times; only the first does work. */
  load(): Promise<void>;
  get<T = unknown>(collection: Collection, id: string): SyncRecord<T> | undefined;
  /** Live (not deleted) records, unless includeDeleted is set. */
  list<T = unknown>(collection?: Collection, options?: { includeDeleted?: boolean }): SyncRecord<T>[];
  /** Save a record made or changed on this phone. Marks it dirty. No-op when nothing changed. */
  put<T extends object>(collection: Collection, id: string, data: T, updatedAt?: number): Promise<SyncRecord<T>>;
  /** Delete: leaves a tombstone, marked dirty. Returns undefined when there was nothing to delete. */
  remove(collection: Collection, id: string, updatedAt?: number): Promise<SyncRecord | undefined>;
  /** Records waiting to be sent, oldest change first. */
  dirty(): SyncRecord[];
  dirtyCount(): number;
  /** Call after the server accepted these. */
  markClean(pushed: readonly PushedRef[]): Promise<void>;
  /** Merge records that came from the server. Never marks the winners dirty. */
  applyRemote(records: readonly SyncRecord[]): Promise<MergeResult>;
  getCursor(): string;
  setCursor(cursor: string): Promise<void>;
  getLastSyncedAt(): number | null;
  setLastSyncedAt(at: number): Promise<void>;
  getOwner(): string | null;
  /**
   * Say which account this data syncs with. Changing it starts syncing from
   * scratch: the cursor is reset and every record is marked dirty.
   */
  setOwner(userId: string | null): Promise<void>;
  /** Local changes after a local `rev` (for screens that want to follow the store). */
  changesSince(rev: number): { changes: SyncRecord[]; cursor: number };
  /** Called after every change (local or from the server). Returns "stop listening". */
  subscribe(listener: () => void): () => void;
};

export function createLocalStore(persistence: Persistence = memoryPersistence(), now: () => number = Date.now): LocalStore {
  const entries = new Map<string, Entry>();
  let owner: string | null = null;
  let cursor = '';
  let lastSyncedAt: number | null = null;
  let rev = 0;
  let loading: Promise<void> | null = null;
  // Writes happen one at a time, in order, so an older snapshot can never
  // land on top of a newer one.
  let writeQueue: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  function snapshot(): string {
    const file: StoreFile = { version: 1, owner, cursor, lastSyncedAt, rev, entries: [...entries.values()] };
    return JSON.stringify(file);
  }

  function save(): Promise<void> {
    for (const listener of [...listeners]) listener();
    const result = writeQueue.then(() => persistence.write(snapshot()));
    writeQueue = result.catch(() => {});
    return result;
  }

  async function readSaved(): Promise<void> {
    let text: string | null = null;
    try {
      text = await persistence.read();
    } catch {
      text = null;
    }
    if (!text) return;
    let file: Partial<StoreFile>;
    try {
      file = JSON.parse(text) as Partial<StoreFile>;
    } catch {
      return; // a broken file starts empty; the app's own data files are untouched
    }
    if (!file || typeof file !== 'object' || !Array.isArray(file.entries)) return;
    owner = typeof file.owner === 'string' ? file.owner : null;
    cursor = typeof file.cursor === 'string' ? file.cursor : '';
    lastSyncedAt = typeof file.lastSyncedAt === 'number' ? file.lastSyncedAt : null;
    for (const raw of file.entries) {
      if (!raw || !isValidRecord(raw.record)) continue;
      const entryRev = typeof raw.rev === 'number' ? raw.rev : 0;
      const record = raw.record.deleted ? { ...raw.record, data: null } : raw.record;
      entries.set(keyOf(record), { record, dirty: raw.dirty !== false, rev: entryRev });
      rev = Math.max(rev, entryRev);
    }
    rev = Math.max(rev, typeof file.rev === 'number' ? file.rev : 0);
  }

  const touch = (key: string, record: SyncRecord, dirty: boolean) => {
    rev += 1;
    entries.set(key, { record, dirty, rev });
  };

  /** A local change is always later than the version it replaces, even if the clock went backwards. */
  const stamp = (existing: Entry | undefined, wanted: number | undefined) =>
    Math.max(Math.round(wanted ?? now()), (existing?.record.updatedAt ?? 0) + 1);

  return {
    load() {
      if (!loading) loading = readSaved();
      return loading;
    },

    get<T>(collection: Collection, id: string) {
      return entries.get(recordKey(collection, id))?.record as SyncRecord<T> | undefined;
    },

    list<T>(collection?: Collection, { includeDeleted = false }: { includeDeleted?: boolean } = {}) {
      return [...entries.values()]
        .map((e) => e.record)
        .filter((r) => (!collection || r.collection === collection) && (includeDeleted || !r.deleted)) as SyncRecord<T>[];
    },

    async put<T extends object>(collection: Collection, id: string, data: T, updatedAt?: number) {
      const key = recordKey(collection, id);
      const existing = entries.get(key);
      const candidate = makeRecord(collection, id, data, 0);
      if (!isValidRecord({ ...candidate, updatedAt: 1 })) throw new Error('sync: not a valid record');
      if (existing && sameContent(existing.record, candidate)) return existing.record as SyncRecord<T>;
      // Store a deep copy so later changes to the caller's object can't sneak in.
      const record = makeRecord(collection, id, JSON.parse(JSON.stringify(data)) as T, stamp(existing, updatedAt));
      touch(key, record, true);
      await save();
      return record;
    },

    async remove(collection: Collection, id: string, updatedAt?: number) {
      const key = recordKey(collection, id);
      const existing = entries.get(key);
      if (!existing) return undefined;
      if (existing.record.deleted) return existing.record;
      const record = makeTombstone(collection, id, stamp(existing, updatedAt));
      touch(key, record, true);
      await save();
      return record;
    },

    dirty() {
      return [...entries.values()]
        .filter((e) => e.dirty)
        .sort((a, b) => a.rev - b.rev)
        .map((e) => e.record);
    },

    dirtyCount() {
      let count = 0;
      for (const e of entries.values()) if (e.dirty) count += 1;
      return count;
    },

    async markClean(pushed: readonly PushedRef[]) {
      let changed = false;
      for (const ref of pushed) {
        const entry = entries.get(recordKey(ref.collection, ref.id));
        // Changed again while the push was in the air? Then it's still dirty.
        if (!entry || !entry.dirty || entry.record.updatedAt !== ref.updatedAt) continue;
        entry.dirty = false;
        if (ref.serverUpdatedAt !== undefined && ref.serverUpdatedAt !== ref.updatedAt) {
          entry.record = { ...entry.record, updatedAt: ref.serverUpdatedAt };
        }
        changed = true;
      }
      if (changed) await save();
    },

    async applyRemote(records: readonly SyncRecord[]) {
      const applied: SyncRecord[] = [];
      const keptLocal: SyncRecord[] = [];
      const conflicts: SyncConflict[] = [];
      let changed = false;
      for (const incoming of records) {
        if (!isValidRecord(incoming)) continue;
        const remote: SyncRecord = incoming.deleted ? { ...incoming, data: null } : incoming;
        const key = keyOf(remote);
        const entry = entries.get(key);
        const result = mergeRecord(entry?.record, remote, { now: now(), localDirty: entry?.dirty ?? false });
        if (result.conflict) conflicts.push(result.conflict);
        if (result.winner === 'remote') {
          touch(key, remote, false);
          applied.push(remote);
          changed = true;
        } else if (result.winner === 'same' && entry) {
          // Both sides agree: nothing left to send.
          if (entry.dirty || entry.record !== result.record) changed = true;
          entry.dirty = false;
          entry.record = result.record;
        } else if (entry) {
          // The phone's copy is newer than the server's: make sure it gets sent.
          if (!entry.dirty) changed = true;
          entry.dirty = true;
          keptLocal.push(entry.record);
        }
      }
      if (changed) await save();
      return { records: [...entries.values()].map((e) => e.record), applied, keptLocal, conflicts };
    },

    getCursor: () => cursor,
    async setCursor(next: string) {
      if (next === cursor) return;
      cursor = next;
      await save();
    },

    getLastSyncedAt: () => lastSyncedAt,
    async setLastSyncedAt(at: number) {
      lastSyncedAt = at;
      await save();
    },

    getOwner: () => owner,
    async setOwner(userId: string | null) {
      if (userId === owner) return;
      owner = userId;
      cursor = '';
      lastSyncedAt = null;
      for (const entry of entries.values()) entry.dirty = true;
      await save();
    },

    changesSince(since: number) {
      const { changes, cursor: next } = diffSince([...entries.values()], since);
      return { changes, cursor: next };
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
