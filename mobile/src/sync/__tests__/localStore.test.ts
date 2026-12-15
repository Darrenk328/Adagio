import { createLocalStore, filePersistence, memoryPersistence, type FileSystemLike } from '../localStore';
import { makeRecord, makeTombstone } from '../records';

function clock(start = 1_800_000_000_000) {
  const fn = () => fn.ms;
  fn.ms = start;
  return fn;
}

/** A pretend expo-file-system backed by a Map, that can be told to fail. */
function MOCK_fileSystem() {
  const files = new Map<string, string>();
  const fs: FileSystemLike & { files: Map<string, string>; failMove: boolean; failWrite: boolean } = {
    files,
    failMove: false,
    failWrite: false,
    async getInfoAsync(uri) {
      return { exists: files.has(uri) };
    },
    async readAsStringAsync(uri) {
      const text = files.get(uri);
      if (text === undefined) throw new Error('no such file');
      return text;
    },
    async writeAsStringAsync(uri, contents) {
      if (fs.failWrite) {
        files.set(uri, contents.slice(0, 10)); // half-written
        throw new Error('MOCK disk full');
      }
      files.set(uri, contents);
    },
    async moveAsync({ from, to }) {
      if (fs.failMove) throw new Error('MOCK killed mid-move');
      files.set(to, files.get(from) as string);
      files.delete(from);
    },
    async deleteAsync(uri) {
      files.delete(uri);
    },
  };
  return fs;
}

describe('local store: reading and writing', () => {
  test('put then get and list; data is copied, not shared', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const data = { name: 'Morning run', nested: { n: 1 } };
    const record = await store.put('runs', 'a', data);
    data.nested.n = 99;
    expect(record).toMatchObject({ collection: 'runs', id: 'a', deleted: false, updatedAt: 1_800_000_000_000 });
    expect(store.get('runs', 'a')?.data).toEqual({ name: 'Morning run', nested: { n: 1 } });
    expect(store.list('runs')).toHaveLength(1);
    expect(store.list('plans')).toHaveLength(0);
    expect(store.get('plans', 'a')).toBeUndefined();
  });

  test('refuses ids and data the server would refuse', async () => {
    const store = createLocalStore();
    await expect(store.put('runs', 'bad id', { n: 1 })).rejects.toThrow();
    await expect(store.put('runs', 'a', [1, 2] as unknown as object)).rejects.toThrow();
    expect(store.dirtyCount()).toBe(0);
  });

  test('every local change gets a later updatedAt, even if the clock goes backwards', async () => {
    const now = clock();
    const store = createLocalStore(memoryPersistence(), now);
    const first = await store.put('runs', 'a', { v: 1 });
    now.ms -= 60_000;
    const second = await store.put('runs', 'a', { v: 2 });
    const third = await store.remove('runs', 'a');
    expect(second.updatedAt).toBe(first.updatedAt + 1);
    expect(third?.updatedAt).toBe(first.updatedAt + 2);
  });

  test('remove leaves a tombstone, hidden from list unless asked for', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    await store.put('runs', 'a', { v: 1 });
    const tombstone = await store.remove('runs', 'a');
    expect(tombstone).toMatchObject({ deleted: true, data: null });
    expect(store.list('runs')).toEqual([]);
    expect(store.list('runs', { includeDeleted: true })).toHaveLength(1);
    expect(await store.remove('runs', 'never-existed')).toBeUndefined();
  });
});

describe('local store: dirty tracking', () => {
  test('new, changed and deleted records are dirty, oldest change first', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    await store.put('runs', 'a', { v: 1 });
    await store.put('runs', 'b', { v: 1 });
    await store.put('runs', 'a', { v: 2 });
    expect(store.dirty().map((r) => r.id)).toEqual(['b', 'a']);
    expect(store.dirtyCount()).toBe(2);
  });

  test('putting identical data again changes nothing and stays clean', async () => {
    const persistence = memoryPersistence();
    const store = createLocalStore(persistence, clock());
    const first = await store.put('runs', 'a', { v: 1, w: { x: 1, y: 2 } });
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: first.updatedAt }]);
    const writes = persistence.writes;
    const again = await store.put('runs', 'a', { w: { y: 2, x: 1 }, v: 1 });
    expect(again.updatedAt).toBe(first.updatedAt);
    expect(store.dirtyCount()).toBe(0);
    expect(persistence.writes).toBe(writes);
  });

  test('markClean clears only what was really sent', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const a = await store.put('runs', 'a', { v: 1 });
    await store.put('runs', 'b', { v: 1 });
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: a.updatedAt }, { collection: 'runs', id: 'ghost', updatedAt: 1 }]);
    expect(store.dirty().map((r) => r.id)).toEqual(['b']);
  });

  test('a record edited while its push was in the air stays dirty', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const sent = await store.put('runs', 'a', { v: 1 });
    await store.put('runs', 'a', { v: 2 }); // edited before the server answered
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: sent.updatedAt }]);
    expect(store.dirtyCount()).toBe(1);
    expect(store.get('runs', 'a')?.data).toEqual({ v: 2 });
  });

  test('markClean adopts the time the server stored when it differs', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const sent = await store.put('runs', 'a', { v: 1 });
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: sent.updatedAt, serverUpdatedAt: sent.updatedAt - 500 }]);
    expect(store.get('runs', 'a')?.updatedAt).toBe(sent.updatedAt - 500);
    expect(store.dirtyCount()).toBe(0);
  });

  test('deleting a clean record makes a dirty tombstone', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const a = await store.put('runs', 'a', { v: 1 });
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: a.updatedAt }]);
    await store.remove('runs', 'a');
    expect(store.dirty()).toMatchObject([{ id: 'a', deleted: true }]);
  });
});

describe('local store: applying server records', () => {
  const NOW = 1_800_000_000_000;

  test('new and newer server records are saved and are NOT dirty', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    await store.applyRemote([makeRecord('runs', 'a', { v: 'server' }, NOW - 10)]);
    const result = await store.applyRemote([makeRecord('runs', 'a', { v: 'server2' }, NOW - 5), makeRecord('plans', 'p', { v: 1 }, NOW - 5)]);
    expect(result.applied).toHaveLength(2);
    expect(store.get('runs', 'a')?.data).toEqual({ v: 'server2' });
    expect(store.dirtyCount()).toBe(0);
  });

  test('a newer local edit survives an older server record, stays dirty, and is reported as a conflict', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    await store.put('runs', 'a', { v: 'mine' });
    const result = await store.applyRemote([makeRecord('runs', 'a', { v: 'theirs' }, NOW - 1000)]);
    expect(store.get('runs', 'a')?.data).toEqual({ v: 'mine' });
    expect(store.dirtyCount()).toBe(1);
    expect(result.applied).toEqual([]);
    expect(result.conflicts).toMatchObject([{ key: 'runs/a', winner: 'local' }]);
  });

  test('a newer server record replaces a dirty local edit (and says so)', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    await store.put('runs', 'a', { v: 'mine' });
    const result = await store.applyRemote([makeRecord('runs', 'a', { v: 'theirs' }, NOW + 1000)]);
    expect(store.get('runs', 'a')?.data).toEqual({ v: 'theirs' });
    expect(store.dirtyCount()).toBe(0);
    expect(result.conflicts).toMatchObject([{ winner: 'remote' }]);
  });

  test('a server tombstone deletes the local record; an older one does not', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    await store.put('runs', 'a', { v: 1 });
    await store.put('runs', 'b', { v: 1 });
    await store.applyRemote([makeTombstone('runs', 'a', NOW + 5000), makeTombstone('runs', 'b', NOW - 5000)]);
    expect(store.get('runs', 'a')?.deleted).toBe(true);
    expect(store.get('runs', 'b')?.deleted).toBe(false);
  });

  test('the server sending back exactly what we have marks it clean (our own push echoed)', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    const mine = await store.put('runs', 'a', { v: 1 });
    const result = await store.applyRemote([{ ...mine }]);
    expect(store.dirtyCount()).toBe(0);
    expect(result.applied).toEqual([]);
    expect(result.conflicts).toEqual([]);
  });

  test('a clean local record that is newer than the server copy is queued to be sent', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    const mine = await store.put('runs', 'a', { v: 'newer' });
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: mine.updatedAt }]);
    await store.applyRemote([makeRecord('runs', 'a', { v: 'older' }, NOW - 9999)]);
    expect(store.dirty().map((r) => r.id)).toEqual(['a']);
  });

  test('junk from the server is ignored', async () => {
    const store = createLocalStore(memoryPersistence(), clock(NOW));
    const junk = [null, { collection: 'users', id: 'x', updatedAt: 1, deleted: false, data: {} }, { id: 'no-collection' }] as never[];
    const result = await store.applyRemote(junk);
    expect(result.applied).toEqual([]);
    expect(store.list()).toEqual([]);
  });
});

describe('local store: cursor, owner and persistence', () => {
  test('everything survives a restart: records, dirty flags, cursor, owner, last sync time', async () => {
    const persistence = memoryPersistence();
    const first = createLocalStore(persistence, clock());
    await first.load();
    const a = await first.put('runs', 'a', { v: 1 });
    await first.put('runs', 'b', { v: 1 });
    await first.remove('runs', 'b');
    await first.markClean([{ collection: 'runs', id: 'a', updatedAt: a.updatedAt }]);
    await first.setOwner('user-1');
    await first.put('settings', 'pulse', { enabled: true });
    await first.setCursor('42');
    await first.setLastSyncedAt(777);

    const second = createLocalStore(persistence, clock());
    await second.load();
    expect(second.get('runs', 'a')?.data).toEqual({ v: 1 });
    expect(second.get('runs', 'b')?.deleted).toBe(true);
    expect(second.getCursor()).toBe('42');
    expect(second.getOwner()).toBe('user-1');
    expect(second.getLastSyncedAt()).toBe(777);
    // setOwner marked everything dirty again.
    expect(second.dirty().map((r) => r.id).sort()).toEqual(['a', 'b', 'pulse']);
  });

  test('changing the owner resets the cursor and marks everything dirty; same owner does nothing', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const a = await store.put('runs', 'a', { v: 1 });
    await store.setOwner('user-1');
    await store.markClean([{ collection: 'runs', id: 'a', updatedAt: a.updatedAt }]);
    await store.setCursor('9');
    await store.setOwner('user-1');
    expect(store.getCursor()).toBe('9');
    expect(store.dirtyCount()).toBe(0);
    await store.setOwner('user-2');
    expect(store.getCursor()).toBe('');
    expect(store.dirtyCount()).toBe(1);
  });

  test('a broken or foreign saved file starts empty instead of crashing', async () => {
    for (const text of ['{ not json', '[]', '"hello"', '{"entries":"nope"}', '{"entries":[{"record":{"collection":"users"}} , null]}']) {
      const store = createLocalStore(memoryPersistence(text));
      await store.load();
      expect(store.list()).toEqual([]);
    }
  });

  test('load is safe to call many times', async () => {
    const persistence = memoryPersistence();
    const reads = jest.spyOn(persistence, 'read');
    const store = createLocalStore(persistence);
    await Promise.all([store.load(), store.load(), store.load()]);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  test('changesSince follows local changes with a cursor', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    await store.put('runs', 'a', { v: 1 });
    const first = store.changesSince(0);
    expect(first.changes.map((r) => r.id)).toEqual(['a']);
    await store.put('runs', 'b', { v: 1 });
    await store.remove('runs', 'a');
    expect(store.changesSince(first.cursor).changes.map((r) => [r.id, r.deleted])).toEqual([['b', false], ['a', true]]);
  });

  test('subscribers hear about changes until they unsubscribe', async () => {
    const store = createLocalStore(memoryPersistence(), clock());
    const heard = jest.fn();
    const stop = store.subscribe(heard);
    await store.put('runs', 'a', { v: 1 });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    await store.put('runs', 'a', { v: 2 });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('file persistence (atomic write)', () => {
  const FILE = 'file:///MOCK/sync-store.json';

  test('writes go to a temp file and are moved into place; nothing is left behind', async () => {
    const fs = MOCK_fileSystem();
    const persistence = filePersistence(fs, FILE);
    expect(await persistence.read()).toBeNull();
    await persistence.write('{"a":1}');
    expect([...fs.files.keys()]).toEqual([FILE]);
    expect(await persistence.read()).toBe('{"a":1}');
  });

  test('a write that fails half way leaves the previous file intact', async () => {
    const fs = MOCK_fileSystem();
    const persistence = filePersistence(fs, FILE);
    await persistence.write('{"version":"old"}');
    fs.failWrite = true;
    await expect(persistence.write('{"version":"new"}')).rejects.toThrow();
    expect(await persistence.read()).toBe('{"version":"old"}');
  });

  test('killed between writing and moving: the old file is still read', async () => {
    const fs = MOCK_fileSystem();
    const persistence = filePersistence(fs, FILE);
    await persistence.write('{"version":"old"}');
    fs.failMove = true;
    await expect(persistence.write('{"version":"new"}')).rejects.toThrow();
    expect(await persistence.read()).toBe('{"version":"old"}');
  });

  test('main file missing or broken: falls back to a complete temp file', async () => {
    const fs = MOCK_fileSystem();
    const persistence = filePersistence(fs, FILE);
    fs.files.set(`${FILE}.tmp`, '{"version":"new"}');
    expect(await persistence.read()).toBe('{"version":"new"}');
    fs.files.set(FILE, '{"version":"ol');
    expect(await persistence.read()).toBe('{"version":"new"}');
    fs.files.set(`${FILE}.tmp`, '{"half');
    expect(await persistence.read()).toBeNull();
  });

  test('a store on top of it round-trips through the "file"', async () => {
    const fs = MOCK_fileSystem();
    const first = createLocalStore(filePersistence(fs, FILE), clock());
    await first.load();
    await first.put('workouts', 'w1', { name: 'Pyramid' });
    const second = createLocalStore(filePersistence(fs, FILE), clock());
    await second.load();
    expect(second.get('workouts', 'w1')?.data).toEqual({ name: 'Pyramid' });
  });

  test('a failed save does not stop later saves', async () => {
    const fs = MOCK_fileSystem();
    const store = createLocalStore(filePersistence(fs, FILE), clock());
    fs.failWrite = true;
    await expect(store.put('runs', 'a', { v: 1 })).rejects.toThrow();
    fs.failWrite = false;
    await store.put('runs', 'b', { v: 1 });
    const again = createLocalStore(filePersistence(fs, FILE), clock());
    await again.load();
    expect(again.list('runs').map((r) => r.id).sort()).toEqual(['a', 'b']);
  });
});
