import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTIONS, SYNC_LIMITS } from '../src/routes/account.js';
import { closeAll, startAccountApp } from '../test-support/accountHelpers.js';

after(closeAll);

/** An app with one signed-in user and short helpers for push / pull. */
async function startSync(options = {}) {
  const app = await startAccountApp(options);
  const session = await app.register();
  const token = session.accessToken;
  const push = (changes, as = token) => app.call('POST', '/sync/push', { changes }, as);
  const pull = (query = '', as = token) => app.call('GET', `/sync/changes${query}`, undefined, as);
  const change = (id, extra = {}) => ({ collection: 'runs', id, updatedAt: app.clock(), deleted: false, data: { name: id }, ...extra });
  return { ...app, session, token, push, pull, change };
}

test('sync: both routes need a Bearer token', async () => {
  const app = await startAccountApp();
  for (const res of [await app.call('GET', '/sync/changes'), await app.call('POST', '/sync/push', { changes: [] }), await app.call('GET', '/sync/changes', undefined, 'junk')]) {
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'invalid_credentials');
  }
});

test('sync: push then pull gives the records back, with a cursor', async () => {
  const s = await startSync();
  const a = s.change('run-a');
  const b = s.change('pulse', { collection: 'settings', data: { enabled: true } });
  const pushed = await s.push([a, b]);
  assert.equal(pushed.status, 200);
  assert.deepEqual(pushed.body.accepted, ['run-a', 'pulse']);
  assert.deepEqual(pushed.body.rejected, []);
  assert.equal(pushed.body.cursor, '2');
  const pulled = await s.pull();
  assert.equal(pulled.status, 200);
  assert.deepEqual(pulled.body.changes, [a, b]);
  assert.equal(pulled.body.cursor, '2');
  assert.equal(pulled.body.hasMore, false);
});

test('sync: pulling with the cursor returns only what changed since', async () => {
  const s = await startSync();
  await s.push([s.change('run-a'), s.change('run-b')]);
  const { cursor } = (await s.pull()).body;
  assert.deepEqual((await s.pull(`?since=${cursor}`)).body, { changes: [], cursor, hasMore: false });
  s.clock.advance(1000);
  await s.push([s.change('run-b', { data: { name: 'edited' } })]);
  const next = (await s.pull(`?since=${cursor}`)).body;
  assert.deepEqual(next.changes.map((c) => [c.id, c.data.name]), [['run-b', 'edited']]);
  assert.equal(next.cursor, '3');
});

test('sync: the collections filter works, and unknown collections are refused', async () => {
  const s = await startSync();
  await s.push(COLLECTIONS.map((collection) => s.change(`id-${collection}`, { collection })));
  const some = (await s.pull('?collections=settings,plans')).body;
  assert.deepEqual(some.changes.map((c) => c.collection), ['settings', 'plans']);
  assert.equal((await s.pull('?collections=runs,settings,workouts,plans')).body.changes.length, 4);
  for (const bad of ['?collections=users', '?collections=runs,passwords', '?collections=', '?collections=,,']) {
    assert.equal((await s.pull(bad)).status, 400, bad);
  }
});

test('sync: bad cursors are a 400', async () => {
  const s = await startSync();
  for (const bad of ['?since=abc', '?since=-1', '?since=1.5', '?since=1e9', `?since=${'9'.repeat(30)}`, '?since=1&since=2']) {
    assert.equal((await s.pull(bad)).status, 400, bad);
  }
  assert.equal((await s.pull('?since=')).status, 200);
  assert.equal((await s.pull('?since=999')).body.cursor, '999');
});

test('sync: last writer wins. An older change is rejected and the server copy comes back', async () => {
  const s = await startSync();
  const newer = s.change('run-a', { updatedAt: 2000, data: { name: 'newer' } });
  await s.push([newer]);
  const res = await s.push([s.change('run-a', { updatedAt: 1000, data: { name: 'older' } })]);
  assert.deepEqual(res.body.accepted, []);
  assert.deepEqual(res.body.rejected, [{ id: 'run-a', collection: 'runs', reason: 'stale', server: newer }]);
  assert.equal((await s.pull()).body.changes[0].data.name, 'newer');
});

test('sync: a newer change replaces the server copy', async () => {
  const s = await startSync();
  await s.push([s.change('run-a', { updatedAt: 1000, data: { name: 'older' } })]);
  const res = await s.push([s.change('run-a', { updatedAt: 2000, data: { name: 'newer' } })]);
  assert.deepEqual(res.body.accepted, ['run-a']);
  const pulled = (await s.pull()).body.changes;
  assert.equal(pulled.length, 1);
  assert.equal(pulled[0].data.name, 'newer');
});

test('sync: sending the same change twice is accepted and changes nothing (safe to retry)', async () => {
  const s = await startSync();
  const a = s.change('run-a', { data: { x: 1, y: { b: 2, a: 1 } } });
  await s.push([a]);
  // Same content, keys in a different order.
  const again = await s.push([{ ...a, data: { y: { a: 1, b: 2 }, x: 1 } }]);
  assert.deepEqual(again.body.accepted, ['run-a']);
  assert.equal(again.body.cursor, '1'); // not written again
});

test('sync: an exact tie with different contents keeps the server copy and reports a conflict', async () => {
  const s = await startSync();
  const first = s.change('run-a', { updatedAt: 1000, data: { name: 'first' } });
  await s.push([first]);
  const res = await s.push([s.change('run-a', { updatedAt: 1000, data: { name: 'second' } })]);
  assert.deepEqual(res.body.rejected, [{ id: 'run-a', collection: 'runs', reason: 'conflict', server: first }]);
});

test('sync: a delete is a tombstone; it is pulled as deleted with no data', async () => {
  const s = await startSync();
  await s.push([s.change('run-a', { updatedAt: 1000 })]);
  const res = await s.push([{ collection: 'runs', id: 'run-a', updatedAt: 2000, deleted: true, data: { ignored: 'MOCK_LEFTOVER' } }]);
  assert.deepEqual(res.body.accepted, ['run-a']);
  assert.deepEqual((await s.pull()).body.changes, [{ collection: 'runs', id: 'run-a', updatedAt: 2000, deleted: true, data: null }]);
  assert.equal(JSON.stringify(s.store.state.records).includes('MOCK_LEFTOVER'), false);
});

test('sync: an older edit cannot bring a deleted record back; a newer one can', async () => {
  const s = await startSync();
  await s.push([{ collection: 'runs', id: 'run-a', updatedAt: 2000, deleted: true, data: null }]);
  const old = await s.push([s.change('run-a', { updatedAt: 1500 })]);
  assert.equal(old.body.rejected[0].reason, 'stale');
  assert.equal(old.body.rejected[0].server.deleted, true);
  const fresh = await s.push([s.change('run-a', { updatedAt: 2500 })]);
  assert.deepEqual(fresh.body.accepted, ['run-a']);
  assert.equal((await s.pull()).body.changes[0].deleted, false);
});

test('sync: on an exact tie, a delete beats an edit', async () => {
  const s = await startSync();
  await s.push([s.change('run-a', { updatedAt: 1000 })]);
  const res = await s.push([{ collection: 'runs', id: 'run-a', updatedAt: 1000, deleted: true, data: null }]);
  assert.deepEqual(res.body.accepted, ['run-a']);
  const back = await s.push([s.change('run-a', { updatedAt: 1000 })]);
  assert.equal(back.body.rejected[0].reason, 'conflict');
});

test('sync: one user can never see or overwrite another user\'s records', async () => {
  const s = await startSync();
  const other = await s.register('other@example.test');
  await s.push([s.change('shared-id', { data: { owner: 'MOCK_ME' } })]);
  await s.push([s.change('shared-id', { updatedAt: s.clock() + 10, data: { owner: 'MOCK_OTHER' } })], other.accessToken);
  assert.equal((await s.pull()).body.changes[0].data.owner, 'MOCK_ME');
  const theirs = (await s.pull('', other.accessToken)).body.changes;
  assert.equal(theirs.length, 1);
  assert.equal(theirs[0].data.owner, 'MOCK_OTHER');
});

test('sync: invalid changes are rejected one by one; good ones in the same push still go through', async () => {
  const s = await startSync();
  const res = await s.push([
    s.change('good-1'),
    s.change('bad collection', { collection: 'users' }),
    s.change('bad id with spaces'),
    s.change('../../etc/passwd'),
    s.change('no-time', { updatedAt: 'yesterday' }),
    s.change('neg-time', { updatedAt: -5 }),
    s.change('float-time', { updatedAt: 1.5 }),
    s.change('array-data', { data: [1, 2] }),
    s.change('null-data', { data: null }),
    s.change('string-data', { data: 'hello' }),
    s.change('no-deleted', { deleted: 'no' }),
    null,
    'text',
    s.change('good-2'),
  ]);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.accepted, ['good-1', 'good-2']);
  assert.equal(res.body.rejected.length, 12);
  assert.ok(res.body.rejected.every((r) => r.reason === 'invalid'));
  // Input that failed validation is not echoed back.
  assert.equal(JSON.stringify(res.body).includes('passwd'), false);
  assert.equal(JSON.stringify(res.body).includes('spaces'), false);
});

test('sync: a body without a changes array is a 400; too many changes is a 413', async () => {
  const s = await startSync({ syncLimits: { maxChangesPerPush: 3 } });
  assert.equal((await s.call('POST', '/sync/push', {}, s.token)).status, 400);
  assert.equal((await s.call('POST', '/sync/push', { changes: 'all' }, s.token)).status, 400);
  assert.equal((await s.push(['a', 'b', 'c', 'd'].map((id) => s.change(id)))).status, 413);
  assert.equal((await s.push([])).status, 200);
});

test('sync: a record over the size limit is rejected as too_large', async () => {
  const s = await startSync({ syncLimits: { maxRecordBytes: 100 } });
  const res = await s.push([s.change('big', { data: { blob: 'x'.repeat(200) } }), s.change('small')]);
  assert.deepEqual(res.body.accepted, ['small']);
  assert.deepEqual(res.body.rejected, [{ id: 'big', collection: 'runs', reason: 'too_large' }]);
});

test('sync: the per-user record count limit rejects new records (quota) but still allows edits and deletes', async () => {
  const s = await startSync({ syncLimits: { maxRecordsPerUser: 2 } });
  await s.push([s.change('a', { updatedAt: 1000 }), s.change('b', { updatedAt: 1000 })]);
  const res = await s.push([s.change('c'), s.change('a', { updatedAt: 2000, data: { name: 'edited' } }), { collection: 'runs', id: 'b', updatedAt: 2000, deleted: true, data: null }]);
  assert.deepEqual(res.body.accepted, ['a', 'b']);
  assert.deepEqual(res.body.rejected, [{ id: 'c', collection: 'runs', reason: 'quota' }]);
});

test('sync: the per-user byte limit counts what is stored, and editing a record smaller frees room', async () => {
  const s = await startSync({ syncLimits: { maxBytesPerUser: 100 } });
  const big = { blob: 'x'.repeat(60) };
  assert.deepEqual((await s.push([s.change('a', { updatedAt: 1000, data: big })])).body.accepted, ['a']);
  assert.equal((await s.push([s.change('b', { data: big })])).body.rejected[0].reason, 'quota');
  await s.push([s.change('a', { updatedAt: 2000, data: { blob: 'x' } })]);
  assert.deepEqual((await s.push([s.change('b', { data: big })])).body.accepted, ['b']);
  // Another user has their own allowance.
  const other = await s.register('other@example.test');
  assert.deepEqual((await s.push([s.change('a', { data: big })], other.accessToken)).body.accepted, ['a']);
});

test('sync: a timestamp far in the future is pulled back to "now + 5 minutes" (clock-skew guard)', async () => {
  const s = await startSync();
  const nextYear = s.clock() + 365 * 24 * 60 * 60 * 1000;
  const res = await s.push([s.change('run-a', { updatedAt: nextYear })]);
  const limit = s.clock() + SYNC_LIMITS.maxClockSkewMs;
  assert.deepEqual(res.body.acceptedRecords, [{ collection: 'runs', id: 'run-a', updatedAt: limit }]);
  assert.equal((await s.pull()).body.changes[0].updatedAt, limit);
  // So a normal edit ten minutes later still wins.
  s.clock.advance(10 * 60 * 1000);
  assert.deepEqual((await s.push([s.change('run-a', { data: { name: 'later' } })])).body.accepted, ['run-a']);
});

test('sync: pulls are paged; following the cursor reaches everything exactly once', async () => {
  const s = await startSync({ syncLimits: { pageSize: 3 } });
  await s.push(Array.from({ length: 8 }, (_, i) => s.change(`run-${i}`)));
  const seen = [];
  let cursor = '';
  let pages = 0;
  for (;;) {
    const { body } = await s.pull(`?since=${cursor}`);
    seen.push(...body.changes.map((c) => c.id));
    cursor = body.cursor;
    pages += 1;
    if (!body.hasMore) break;
  }
  assert.equal(pages, 3);
  assert.deepEqual(seen, Array.from({ length: 8 }, (_, i) => `run-${i}`));
});

test('sync: the same id may exist in two collections without clashing', async () => {
  const s = await startSync();
  const res = await s.push([s.change('same', { collection: 'workouts' }), s.change('same', { collection: 'plans', data: { kind: 'plan' } })]);
  assert.deepEqual(res.body.accepted, ['same', 'same']);
  assert.deepEqual(res.body.acceptedRecords.map((r) => r.collection), ['workouts', 'plans']);
  assert.equal((await s.pull()).body.changes.length, 2);
});

test('sync: a delete for an id the server has never seen counts towards the record limit (no free tombstones)', async () => {
  const s = await startSync({ syncLimits: { maxRecordsPerUser: 2 } });
  const tombstone = (id) => ({ collection: 'runs', id, updatedAt: 1000, deleted: true, data: null });
  await s.push([s.change('a', { updatedAt: 1000 })]);
  const res = await s.push([tombstone('ghost-1'), tombstone('ghost-2'), tombstone('ghost-3')]);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.accepted, ['ghost-1']);
  assert.deepEqual(res.body.rejected, [
    { id: 'ghost-2', collection: 'runs', reason: 'quota' },
    { id: 'ghost-3', collection: 'runs', reason: 'quota' },
  ]);
  assert.equal((await s.store.getUsage(s.session.user.id)).count, 2);
  // Deleting (and re-deleting) records that ARE there is still always allowed.
  const real = await s.push([{ ...tombstone('a'), updatedAt: 2000 }, { ...tombstone('ghost-1'), updatedAt: 2000 }]);
  assert.deepEqual(real.body.accepted, ['a', 'ghost-1']);
  assert.deepEqual(real.body.rejected, []);
  assert.equal((await s.store.getUsage(s.session.user.id)).count, 2);
});

test('sync: a record with a NUL character (or half a surrogate pair) anywhere in it is invalid; the rest of the batch is saved', async () => {
  const s = await startSync();
  const res = await s.push([
    s.change('ok-1'),
    s.change('nul-value', { data: { name: 'bad\u0000name' } }),
    s.change('nul-deep', { data: { laps: [{ note: ['fine', 'x\u0000'] }] } }),
    s.change('nul-key', { data: { 'k\u0000': 1 } }),
    s.change('half-pair', { data: { name: 'broken \ud83d' } }),
    s.change('ok-2', { data: { name: 'the six characters \\u0000 are fine, and so is \ud83c\udfc3' } }),
  ]);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.accepted, ['ok-1', 'ok-2']);
  assert.deepEqual(res.body.rejected.map((r) => [r.id, r.reason]), [['nul-value', 'invalid'], ['nul-deep', 'invalid'], ['nul-key', 'invalid'], ['half-pair', 'invalid']]);
  assert.equal(JSON.stringify(s.store.state.records).includes('\\u0000name'), false);
  // A tombstone carries no data, so leftover data on it is not even looked at.
  assert.deepEqual((await s.push([{ collection: 'runs', id: 'ok-1', updatedAt: s.clock() + 1, deleted: true, data: { x: '\u0000' } }])).body.accepted, ['ok-1']);
});

test('sync: a store failure on one record rejects that record only; the batch still answers 200', async () => {
  const s = await startSync();
  const realPut = s.store.putRecord.bind(s.store);
  s.store.putRecord = async (userId, record) => {
    if (record.id === 'cursed') throw Object.assign(new Error('MOCK unsupported Unicode escape sequence'), { code: '22P05' });
    return realPut(userId, record);
  };
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  let res;
  try {
    res = await s.push([s.change('before'), s.change('cursed', { data: { name: 'MOCK_PRIVATE' } }), s.change('after')]);
  } finally {
    console.error = original;
  }
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.accepted, ['before', 'after']);
  assert.deepEqual(res.body.acceptedRecords.map((r) => r.id), ['before', 'after']);
  assert.deepEqual(res.body.rejected, [{ id: 'cursed', collection: 'runs', reason: 'error' }]);
  assert.equal(res.body.cursor, '2');
  assert.deepEqual(lines, ['[account] sync push record error: Error 22P05']);
  // The failed record did not use up any allowance.
  assert.equal((await s.store.getUsage(s.session.user.id)).count, 2);
});
