import {
  diffSince,
  effectiveTime,
  isValidRecord,
  makeRecord,
  makeTombstone,
  MAX_CLOCK_SKEW_MS,
  mergeRecord,
  mergeRecords,
  recordKey,
  sameContent,
  stableStringify,
  type SyncRecord,
} from '../records';

const NOW = 1_800_000_000_000;
const run = (id: string, updatedAt: number, name = id): SyncRecord => makeRecord('runs', id, { name }, updatedAt);
const gone = (id: string, updatedAt: number): SyncRecord => makeTombstone('runs', id, updatedAt);

describe('record envelope', () => {
  test('recordKey keeps collections apart', () => {
    expect(recordKey('runs', 'a')).not.toBe(recordKey('plans', 'a'));
  });

  test('isValidRecord accepts records and tombstones, refuses junk', () => {
    expect(isValidRecord(run('a', 5))).toBe(true);
    expect(isValidRecord(gone('a', 5))).toBe(true);
    const bad: unknown[] = [
      null,
      'text',
      [],
      { ...run('a', 5), collection: 'users' },
      { ...run('a', 5), id: 'has spaces' },
      { ...run('a', 5), id: '' },
      { ...run('a', 5), updatedAt: 0 },
      { ...run('a', 5), updatedAt: 1.5 },
      { ...run('a', 5), updatedAt: '5' },
      { ...run('a', 5), deleted: 'no' },
      { ...run('a', 5), data: null },
      { ...run('a', 5), data: [1] },
      { ...gone('a', 5), data: { still: 'here' } },
    ];
    for (const value of bad) expect(isValidRecord(value)).toBe(false);
  });

  test('stableStringify ignores key order and undefined values', () => {
    expect(stableStringify({ b: 1, a: { d: [1, { y: 1, x: 2 }], c: null }, u: undefined })).toBe(stableStringify({ a: { c: null, d: [1, { x: 2, y: 1 }] }, b: 1 }));
    expect(stableStringify({ a: 1 })).not.toBe(stableStringify({ a: '1' }));
  });

  test('sameContent ignores updatedAt, but not deleted', () => {
    expect(sameContent(run('a', 1), run('a', 99))).toBe(true);
    expect(sameContent(run('a', 1, 'x'), run('a', 1, 'y'))).toBe(false);
    expect(sameContent(run('a', 1), gone('a', 1))).toBe(false);
    expect(sameContent(gone('a', 1), gone('a', 7))).toBe(true);
  });
});

describe('mergeRecord: last writer wins', () => {
  test('no local copy: the server record is taken', () => {
    expect(mergeRecord(undefined, run('a', 5), { now: NOW })).toMatchObject({ winner: 'remote', conflict: null });
  });

  test('the later updatedAt wins, either way round', () => {
    expect(mergeRecord(run('a', 10, 'local'), run('a', 20, 'remote'), { now: NOW }).record.data).toEqual({ name: 'remote' });
    expect(mergeRecord(run('a', 30, 'local'), run('a', 20, 'remote'), { now: NOW }).record.data).toEqual({ name: 'local' });
    expect(mergeRecord(run('a', 30, 'local'), run('a', 20, 'remote'), { now: NOW }).winner).toBe('local');
  });

  test('identical content is "same" and keeps the later time', () => {
    const result = mergeRecord(run('a', 10), run('a', 20), { now: NOW });
    expect(result.winner).toBe('same');
    expect(result.record.updatedAt).toBe(20);
    expect(mergeRecord(run('a', 30), run('a', 20), { now: NOW }).record.updatedAt).toBe(30);
  });

  test('exact tie with different content: the server copy wins', () => {
    const result = mergeRecord(run('a', 10, 'local'), run('a', 10, 'remote'), { now: NOW });
    expect(result.winner).toBe('remote');
  });
});

describe('mergeRecord: tombstones', () => {
  test('a newer delete beats an older edit', () => {
    expect(mergeRecord(run('a', 10), gone('a', 20), { now: NOW }).record.deleted).toBe(true);
    expect(mergeRecord(gone('a', 20), run('a', 10), { now: NOW }).record.deleted).toBe(true);
  });

  test('a newer edit brings a deleted record back', () => {
    expect(mergeRecord(gone('a', 10), run('a', 20), { now: NOW }).record.deleted).toBe(false);
    expect(mergeRecord(run('a', 20), gone('a', 10), { now: NOW }).record.deleted).toBe(false);
  });

  test('on an exact tie, the delete wins whichever side it is on', () => {
    expect(mergeRecord(gone('a', 10), run('a', 10), { now: NOW })).toMatchObject({ winner: 'local' });
    expect(mergeRecord(run('a', 10), gone('a', 10), { now: NOW })).toMatchObject({ winner: 'remote' });
  });

  test('two deletes agree', () => {
    expect(mergeRecord(gone('a', 10), gone('a', 20), { now: NOW }).winner).toBe('same');
  });
});

describe('mergeRecord: clock-skew guard', () => {
  test('effectiveTime pulls a far-future time back to now + 5 minutes', () => {
    expect(effectiveTime({ updatedAt: NOW + 10 * MAX_CLOCK_SKEW_MS }, NOW)).toBe(NOW + MAX_CLOCK_SKEW_MS);
    expect(effectiveTime({ updatedAt: NOW - 5 }, NOW)).toBe(NOW - 5);
    expect(effectiveTime({ updatedAt: NOW + 1000 }, NOW)).toBe(NOW + 1000);
  });

  test('a local record stamped next year does not beat a server record stamped next year + 1 day', () => {
    const year = 365 * 24 * 3600 * 1000;
    // Both are clamped to the same time, so it is a tie, and the server copy wins a tie.
    const result = mergeRecord(run('a', NOW + year, 'local'), run('a', NOW + year + 86_400_000, 'remote'), { now: NOW });
    expect(result.winner).toBe('remote');
    expect(mergeRecord(run('a', NOW + year + 86_400_000, 'local'), run('a', NOW + year, 'remote'), { now: NOW }).winner).toBe('remote');
  });

  test('a far-future local record still beats a genuinely old server record', () => {
    expect(mergeRecord(run('a', NOW * 2, 'local'), run('a', NOW - 1000, 'remote'), { now: NOW }).winner).toBe('local');
  });
});

describe('conflict reporting', () => {
  test('no conflict when the local copy had no unsynced changes', () => {
    expect(mergeRecord(run('a', 10, 'old'), run('a', 20, 'new'), { now: NOW, localDirty: false }).conflict).toBeNull();
  });

  test('a conflict is reported when both sides changed, saying who won', () => {
    const local = run('a', 10, 'mine');
    const remote = run('a', 20, 'theirs');
    const lost = mergeRecord(local, remote, { now: NOW, localDirty: true });
    expect(lost.conflict).toEqual({ key: 'runs/a', local, remote, winner: 'remote' });
    const won = mergeRecord(run('a', 30, 'mine'), remote, { now: NOW, localDirty: true });
    expect(won.conflict?.winner).toBe('local');
  });

  test('dirty but identical is not a conflict', () => {
    expect(mergeRecord(run('a', 10), run('a', 20), { now: NOW, localDirty: true }).conflict).toBeNull();
  });
});

describe('mergeRecords (a batch)', () => {
  test('merges by key, reports applied / keptLocal / conflicts, and leaves untouched records alone', () => {
    const local = [run('a', 10, 'a-local'), run('b', 50, 'b-local'), run('c', 10, 'c-local'), run('only-local', 5)];
    const remote = [run('a', 20, 'a-remote'), run('b', 40, 'b-remote'), gone('c', 30), run('only-remote', 7)];
    const result = mergeRecords(local, remote, { now: NOW, dirtyKeys: new Set(['runs/b', 'runs/c']) });
    const byId = Object.fromEntries(result.records.map((r) => [r.id, r]));
    expect(byId.a.data).toEqual({ name: 'a-remote' });
    expect(byId.b.data).toEqual({ name: 'b-local' });
    expect(byId.c.deleted).toBe(true);
    expect(byId['only-local']).toBeDefined();
    expect(byId['only-remote']).toBeDefined();
    expect(result.applied.map((r) => r.id).sort()).toEqual(['a', 'c', 'only-remote']);
    expect(result.keptLocal.map((r) => r.id)).toEqual(['b']);
    expect(result.conflicts.map((c) => [c.key, c.winner])).toEqual([['runs/b', 'local'], ['runs/c', 'remote']]);
  });

  test('merging is the same whichever order the server records arrive in', () => {
    const local = [run('a', 10)];
    const versions = [run('a', 20, 'v2'), run('a', 30, 'v3'), gone('a', 25)];
    const forwards = mergeRecords(local, versions, { now: NOW }).records;
    const backwards = mergeRecords(local, [...versions].reverse(), { now: NOW }).records;
    expect(forwards).toEqual(backwards);
    expect(forwards[0].data).toEqual({ name: 'v3' });
  });

  test('merging the same batch twice changes nothing the second time', () => {
    const remote = [run('a', 20), gone('b', 20)];
    const once = mergeRecords([run('a', 10, 'old')], remote, { now: NOW });
    const twice = mergeRecords(once.records, remote, { now: NOW });
    expect(twice.records).toEqual(once.records);
    expect(twice.applied).toEqual([]);
  });

  test('the same id in two collections is two records', () => {
    const result = mergeRecords([makeRecord('workouts', 'x', { n: 1 }, 10)], [makeRecord('plans', 'x', { n: 2 }, 10)], { now: NOW });
    expect(result.records).toHaveLength(2);
  });
});

describe('diffSince', () => {
  const entries = [
    { rev: 3, record: run('c', 1) },
    { rev: 1, record: run('a', 1) },
    { rev: 2, record: makeRecord('plans', 'p', { n: 1 }, 1) },
    { rev: 5, record: gone('a', 2) },
  ];

  test('returns changes after the cursor, oldest first, with the next cursor', () => {
    expect(diffSince(entries, 0)).toMatchObject({ cursor: 5, hasMore: false });
    expect(diffSince(entries, 0).changes.map((r) => r.id)).toEqual(['a', 'p', 'c', 'a']);
    expect(diffSince(entries, 2).changes.map((r) => r.id)).toEqual(['c', 'a']);
  });

  test('nothing new keeps the cursor where it was', () => {
    expect(diffSince(entries, 5)).toEqual({ changes: [], cursor: 5, hasMore: false });
    expect(diffSince([], 0)).toEqual({ changes: [], cursor: 0, hasMore: false });
  });

  test('can filter by collection and page with a limit', () => {
    expect(diffSince(entries, 0, { collections: ['plans'] }).changes.map((r) => r.id)).toEqual(['p']);
    const page = diffSince(entries, 0, { limit: 2 });
    expect(page).toMatchObject({ cursor: 2, hasMore: true });
    expect(diffSince(entries, page.cursor, { limit: 2 })).toMatchObject({ cursor: 5, hasMore: false });
  });
});
