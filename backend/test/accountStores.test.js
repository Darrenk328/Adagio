import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStoreFromEnv, FileStore, MemoryStore, PostgresStore, StoreError } from '../src/account/stores/index.js';

const user = (id, email) => ({ id, email, passwordHash: 'MOCK_HASH', displayName: null, providers: ['email'], appleSub: null, googleSub: null, createdAt: 1 });
const record = (id, updatedAt = 10, extra = {}) => ({ collection: 'runs', id, updatedAt, deleted: false, data: { n: 1 }, bytes: 7, ...extra });
const tmpDir = () => mkdtempSync(path.join(os.tmpdir(), 'adagio-store-test-'));

test('memory store: users by id, email and provider; duplicate emails refused', async () => {
  const s = new MemoryStore();
  await s.createUser(user('u1', 'a@example.test'));
  await s.createUser({ ...user('u2', null), appleSub: 'MOCK_SUB' });
  await s.createUser(user('u3', null)); // several users may have no email
  assert.equal((await s.getUserByEmail('a@example.test')).id, 'u1');
  assert.equal((await s.getUserByProviderSub('apple', 'MOCK_SUB')).id, 'u2');
  assert.equal(await s.getUserByProviderSub('google', 'MOCK_SUB'), null);
  assert.equal(await s.getUserByEmail(null), null);
  await assert.rejects(() => s.createUser(user('u4', 'a@example.test')), (err) => err instanceof StoreError && err.code === 'email_in_use');
  await assert.rejects(() => s.updateUser('u3', { email: 'a@example.test' }), StoreError);
});

test('memory store: what you get back is a copy (changing it does not change the store)', async () => {
  const s = new MemoryStore();
  await s.createUser(user('u1', 'a@example.test'));
  const copy = await s.getUserById('u1');
  copy.providers.push('google');
  assert.deepEqual((await s.getUserById('u1')).providers, ['email']);
});

test('memory store: a refresh token can be used exactly once', async () => {
  const s = new MemoryStore();
  await s.insertRefreshToken({ hash: 'h1', userId: 'u1', familyId: 'f1', authTime: 1, createdAt: 1, expiresAt: 100 });
  const results = await Promise.all([s.useRefreshToken('h1', 5), s.useRefreshToken('h1', 5), s.useRefreshToken('h1', 5)]);
  assert.deepEqual(results.sort(), [false, false, true]);
  assert.equal(await s.useRefreshToken('missing', 5), false);
});

test('memory store: revoking a family leaves other families alone', async () => {
  const s = new MemoryStore();
  await s.insertRefreshToken({ hash: 'h1', userId: 'u1', familyId: 'f1', authTime: 1, createdAt: 1, expiresAt: 100 });
  await s.insertRefreshToken({ hash: 'h2', userId: 'u1', familyId: 'f2', authTime: 1, createdAt: 1, expiresAt: 100 });
  await s.revokeRefreshFamily('f1');
  assert.equal((await s.getRefreshToken('h1')).revoked, true);
  assert.equal((await s.getRefreshToken('h2')).revoked, false);
  assert.equal(await s.useRefreshToken('h1', 5), false);
});

test('memory store: reset tokens are single use, expire, and a new one replaces the old', async () => {
  const s = new MemoryStore();
  await s.insertResetToken({ hash: 'r1', userId: 'u1', expiresAt: 100 });
  await s.insertResetToken({ hash: 'r2', userId: 'u1', expiresAt: 100 });
  assert.equal(await s.consumeResetToken('r1', 50), null); // replaced
  assert.equal(await s.consumeResetToken('r2', 50), 'u1');
  assert.equal(await s.consumeResetToken('r2', 50), null); // used
  await s.insertResetToken({ hash: 'r3', userId: 'u1', expiresAt: 100 });
  assert.equal(await s.consumeResetToken('r3', 100), null); // expired
});

test('memory store: records get a rising seq; listChanges pages by count and bytes', async () => {
  const s = new MemoryStore();
  for (const id of ['a', 'b', 'c']) await s.putRecord('u1', record(id));
  await s.putRecord('u2', record('other'));
  await s.putRecord('u1', record('a', 20)); // rewritten: moves to the end
  const all = await s.listChanges('u1', { since: 0, collections: ['runs'] });
  assert.deepEqual(all.records.map((r) => r.id), ['b', 'c', 'a']);
  assert.equal(all.hasMore, false);
  const page = await s.listChanges('u1', { since: 0, collections: ['runs'], limit: 2 });
  assert.deepEqual(page.records.map((r) => r.id), ['b', 'c']);
  assert.equal(page.hasMore, true);
  const byBytes = await s.listChanges('u1', { since: 0, collections: ['runs'], maxBytes: 10 });
  assert.equal(byBytes.records.length, 1);
  assert.equal(byBytes.hasMore, true);
  assert.deepEqual((await s.listChanges('u1', { since: 0, collections: ['plans'] })).records, []);
  assert.deepEqual(await s.getUsage('u1'), { count: 3, bytes: 21 });
  assert.equal(await s.getMaxSeq('u1'), 5);
  assert.equal(await s.getMaxSeq('nobody'), 0);
});

test('memory store: deleteUser removes the user, their tokens and their records, and nobody else\'s', async () => {
  const s = new MemoryStore();
  await s.createUser(user('u1', 'a@example.test'));
  await s.createUser(user('u2', 'b@example.test'));
  for (const u of ['u1', 'u2']) {
    await s.insertRefreshToken({ hash: `rt-${u}`, userId: u, familyId: `f-${u}`, authTime: 1, createdAt: 1, expiresAt: 100 });
    await s.insertResetToken({ hash: `reset-${u}`, userId: u, expiresAt: 100 });
    await s.putRecord(u, record('run1'));
  }
  assert.equal(await s.deleteUser('u1'), true);
  assert.equal(await s.deleteUser('u1'), false);
  assert.equal(JSON.stringify(s.state).includes('u1'), false);
  assert.equal((await s.getUserById('u2')).id, 'u2');
  assert.ok(await s.getRefreshToken('rt-u2'));
  assert.ok(await s.getRecord('u2', 'runs', 'run1'));
});

test('memory store: purgeExpired drops old tokens only', async () => {
  const s = new MemoryStore();
  await s.insertRefreshToken({ hash: 'old', userId: 'u1', familyId: 'f', authTime: 1, createdAt: 1, expiresAt: 10 });
  await s.insertRefreshToken({ hash: 'new', userId: 'u1', familyId: 'f', authTime: 1, createdAt: 1, expiresAt: 1000 });
  await s.insertResetToken({ hash: 'r', userId: 'u1', expiresAt: 10 });
  assert.equal(await s.purgeExpired(500), 2);
  assert.equal(await s.getRefreshToken('old'), null);
  assert.ok(await s.getRefreshToken('new'));
});

test('file store: data survives a "restart", and no temp files are left behind', async () => {
  const dir = tmpDir();
  try {
    const first = new FileStore(dir);
    await first.createUser(user('u1', 'a@example.test'));
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => first.putRecord('u1', record(id))));
    const second = new FileStore(dir);
    assert.equal((await second.getUserByEmail('a@example.test')).id, 'u1');
    assert.equal((await second.listChanges('u1', { since: 0, collections: ['runs'] })).records.length, 4);
    // seq carries on from where it was, so cursors stay valid.
    assert.equal((await second.putRecord('u1', record('e'))).seq, 5);
    assert.deepEqual(readdirSync(dir), ['adagio-accounts.dev.json']);
    JSON.parse(readFileSync(path.join(dir, 'adagio-accounts.dev.json'), 'utf8')); // whole, valid JSON
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('file store: a broken file starts empty instead of crashing', async () => {
  const dir = tmpDir();
  try {
    const first = new FileStore(dir);
    await first.createUser(user('u1', 'a@example.test'));
    (await import('node:fs')).writeFileSync(first.file, '{ not json');
    const originalError = console.error;
    console.error = () => {};
    try {
      const second = new FileStore(dir);
      assert.equal(await second.getUserById('u1'), null);
    } finally {
      console.error = originalError;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store from env: nothing set, or pg / DATABASE_URL missing, means "not configured" (null)', async () => {
  assert.equal(await createStoreFromEnv({}), null);
  assert.equal(await createStoreFromEnv({ ACCOUNT_STORE: 'postgres' }), null);
  const noPg = () => Promise.reject(new Error('Cannot find package pg'));
  assert.equal(await createStoreFromEnv({ DATABASE_URL: 'postgres://MOCK' }, { loadPg: noPg }), null);
  assert.equal(await createStoreFromEnv({ ACCOUNT_STORE: 'nonsense' }), null);
});

test('store from env: memory and file are for local dev, and refused on a real host', async () => {
  assert.equal((await createStoreFromEnv({ ACCOUNT_STORE: 'memory' })).kind, 'memory');
  assert.equal(await createStoreFromEnv({ ACCOUNT_STORE: 'memory', NODE_ENV: 'production' }), null);
  assert.equal(await createStoreFromEnv({ ACCOUNT_STORE: 'file', RENDER: 'true', ACCOUNT_DATA_DIR: '/nonexistent/MOCK' }), null);
  const dir = tmpDir();
  try {
    assert.equal((await createStoreFromEnv({ ACCOUNT_STORE: 'file', ACCOUNT_DATA_DIR: dir })).kind, 'file');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store from env: with DATABASE_URL and a pg module, a PostgresStore is built', async () => {
  class MOCK_Pool {
    constructor(options) {
      this.options = options;
    }
  }
  const s = await createStoreFromEnv({ DATABASE_URL: 'postgres://MOCK' }, { loadPg: async () => ({ default: { Pool: MOCK_Pool } }) });
  assert.equal(s.kind, 'postgres');
  assert.equal(s.isConfigured(), true);
  assert.equal(s.pool.options.connectionString, 'postgres://MOCK');
});

// The Postgres store has never met a real database. This only checks, with
// a fake pool, that values always travel as $n parameters and never inside
// the SQL text, and that rows are mapped back to the store's shape.
test('postgres store (fake pool): every value is a parameter, never part of the SQL text', async () => {
  const calls = [];
  const pool = {
    query: async (text, params = []) => {
      calls.push({ text, params });
      return { rows: [], rowCount: 0 };
    },
  };
  const s = new PostgresStore(pool);
  const MARK = "MOCK'; DROP TABLE users;--";
  await s.createUser({ ...user(MARK, MARK), displayName: MARK });
  await s.getUserByEmail(MARK);
  await s.getUserByProviderSub('apple', MARK);
  await s.getUserByProviderSub(MARK, MARK); // an unknown provider falls back to google_sub, never into the SQL
  await s.updateUser(MARK, { displayName: MARK, [MARK]: MARK }); // unknown fields are ignored
  await s.insertRefreshToken({ hash: MARK, userId: MARK, familyId: MARK, authTime: 1, createdAt: 1, expiresAt: 2 });
  await s.useRefreshToken(MARK, 1);
  await s.revokeRefreshFamily(MARK);
  await s.insertResetToken({ hash: MARK, userId: MARK, expiresAt: 2 });
  await s.consumeResetToken(MARK, 1);
  await s.getRecord(MARK, MARK, MARK);
  await s.listChanges(MARK, { since: 0, collections: [MARK] });
  await s.deleteUser(MARK);
  assert.ok(calls.length >= 13);
  for (const { text, params } of calls) {
    assert.equal(text.includes('MOCK'), false, text);
    assert.equal(text.includes('DROP'), false, text);
    assert.ok(params.length >= 1);
  }
});

test('postgres store (fake pool): rows are mapped to the store shape; unique violation becomes email_in_use', async () => {
  const pool = {
    query: async (text) => {
      if (text.startsWith('INSERT INTO users')) throw Object.assign(new Error('duplicate'), { code: '23505' });
      if (text.includes('FROM users')) {
        return { rows: [{ id: 'u1', email: 'a@example.test', password_hash: 'MOCK_HASH', display_name: null, providers: ['email'], apple_sub: null, google_sub: null, email_verified: true, tokens_not_before: '5000', created_at: '1700000000000' }] };
      }
      if (text.includes('FROM records')) {
        return { rows: [{ user_id: 'u1', collection: 'runs', id: 'r1', updated_at: '10', deleted: false, data: { n: 1 }, bytes: 7, seq: '3' }, { user_id: 'u1', collection: 'runs', id: 'r2', updated_at: '11', deleted: true, data: null, bytes: 0, seq: '4' }] };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const s = new PostgresStore(pool);
  await assert.rejects(() => s.createUser(user('u1', 'a@example.test')), (err) => err instanceof StoreError && err.code === 'email_in_use');
  const u = await s.getUserById('u1');
  assert.deepEqual(u, { id: 'u1', email: 'a@example.test', passwordHash: 'MOCK_HASH', displayName: null, providers: ['email'], appleSub: null, googleSub: null, emailVerified: true, tokensNotBefore: 5000, createdAt: 1700000000000 });
  const page = await s.listChanges('u1', { since: 0, collections: ['runs'], limit: 1 });
  assert.deepEqual(page.records.map((r) => [r.id, r.seq, r.updatedAt]), [['r1', 3, 10]]);
  assert.equal(page.hasMore, true);
});

test('memory store: one account per provider id; deleteAllRecords empties one user only', async () => {
  const s = new MemoryStore();
  await s.createUser({ ...user('u1', null), appleSub: 'MOCK_SUB' });
  await assert.rejects(() => s.createUser({ ...user('u2', null), appleSub: 'MOCK_SUB' }), (err) => err instanceof StoreError && err.code === 'provider_in_use');
  await s.createUser({ ...user('u2', null), googleSub: 'MOCK_SUB' }); // the same text at the other provider is somebody else
  await assert.rejects(() => s.updateUser('u2', { appleSub: 'MOCK_SUB' }), (err) => err instanceof StoreError && err.code === 'provider_in_use');
  await s.putRecord('u1', record('r1'));
  await s.putRecord('u1', record('r2', 11, { deleted: true, data: null, bytes: 0 }));
  await s.putRecord('u2', record('r1'));
  assert.equal(await s.deleteAllRecords('u1'), 2);
  assert.deepEqual(await s.getUsage('u1'), { count: 0, bytes: 0 });
  assert.equal((await s.getUsage('u2')).count, 1);
  assert.ok(await s.getUserById('u1'));
});

test('postgres store (fake pool): a unique violation is named after the rule that was broken', async () => {
  let constraint;
  const pool = {
    query: async (text) => {
      if (text.startsWith('INSERT INTO users') || text.startsWith('UPDATE users')) throw Object.assign(new Error('duplicate'), { code: '23505', constraint });
      return { rows: [], rowCount: 0 };
    },
  };
  const s = new PostgresStore(pool);
  const codeOf = async (run) => run().then(() => 'no error', (err) => (err instanceof StoreError ? err.code : `raw:${err.code}`));
  for (const [name, expected] of [
    ['users_email_key', 'email_in_use'],
    ['users_apple_sub_key', 'provider_in_use'],
    ['users_google_sub_key', 'provider_in_use'],
    ['users_pkey', 'raw:23505'], // not something to tell the person about: stays an error
    [undefined, 'email_in_use'],
  ]) {
    constraint = name;
    assert.equal(await codeOf(() => s.createUser(user('u1', 'a@example.test'))), expected, String(name));
    assert.equal(await codeOf(() => s.updateUser('u1', { email: 'a@example.test' })), expected, String(name));
  }
});

test('postgres store: listens for pool errors, and logs them without crashing or leaking the message', async () => {
  const listeners = {};
  const pool = { query: async () => ({ rows: [], rowCount: 0 }), on: (event, fn) => void (listeners[event] = fn) };
  const s = new PostgresStore(pool);
  assert.equal(typeof listeners.error, 'function');
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  try {
    listeners.error(Object.assign(new Error('MOCK connection to postgres://MOCK_USER:MOCK_PW@host lost'), { code: 'ECONNRESET' }));
    listeners.error(undefined);
  } finally {
    console.error = original;
  }
  assert.deepEqual(lines, ['[account] database pool error: Error ECONNRESET', '[account] database pool error: Error']);
  // A pool-like object with no .on (the fakes above) is fine too.
  assert.equal(new PostgresStore({ query: async () => ({ rows: [] }) }).isConfigured(), true);
  await s.deleteAllRecords('u1');
});
