import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_COST, hashPassword, needsRehash, passwordProblem, verifyPassword } from '../src/account/passwords.js';

const CHEAP = { N: 16, r: 1, p: 1 };
const MOCK_PASSWORD = 'MOCK-correct-horse-42';

test('scrypt: round trip with the real (default) cost', async () => {
  const stored = await hashPassword(MOCK_PASSWORD);
  assert.match(stored, /^scrypt\$32768\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.equal(await verifyPassword(MOCK_PASSWORD, stored), true);
  assert.equal(await verifyPassword('MOCK-wrong-password', stored), false);
  assert.equal(DEFAULT_COST.N, 32768);
});

test('scrypt: the same password hashes differently each time (random salt)', async () => {
  const a = await hashPassword(MOCK_PASSWORD, CHEAP);
  const b = await hashPassword(MOCK_PASSWORD, CHEAP);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword(MOCK_PASSWORD, a, CHEAP), true);
  assert.equal(await verifyPassword(MOCK_PASSWORD, b, CHEAP), true);
});

test('scrypt: the stored hash never contains the password', async () => {
  const stored = await hashPassword(MOCK_PASSWORD, CHEAP);
  assert.equal(stored.includes(MOCK_PASSWORD), false);
});

test('scrypt: no stored hash (unknown user) is always false, and never throws', async () => {
  assert.equal(await verifyPassword(MOCK_PASSWORD, null, CHEAP), false);
  assert.equal(await verifyPassword(MOCK_PASSWORD, undefined, CHEAP), false);
  assert.equal(await verifyPassword(MOCK_PASSWORD, 'not-a-hash', CHEAP), false);
  assert.equal(await verifyPassword(MOCK_PASSWORD, 'scrypt$3$8$1$AAAA$BBBB', CHEAP), false);
});

test('scrypt: odd password inputs are false, never a crash', async () => {
  const stored = await hashPassword(MOCK_PASSWORD, CHEAP);
  for (const bad of [undefined, null, '', 42, {}, [], 'x'.repeat(500)]) {
    assert.equal(await verifyPassword(bad, stored, CHEAP), false);
  }
  await assert.rejects(() => hashPassword('', CHEAP));
  await assert.rejects(() => hashPassword('x'.repeat(500), CHEAP));
});

test('scrypt: a hash made with a weaker cost still verifies, and is flagged for re-hashing', async () => {
  const weak = await hashPassword(MOCK_PASSWORD, CHEAP);
  assert.equal(await verifyPassword(MOCK_PASSWORD, weak), true);
  assert.equal(needsRehash(weak), true);
  assert.equal(needsRehash(weak, CHEAP), false);
  assert.equal(needsRehash('garbage'), true);
});

test('password rules: short, common, simple and same-as-email passwords are weak', () => {
  assert.equal(passwordProblem(MOCK_PASSWORD), null);
  assert.equal(passwordProblem('short1'), 'too_short');
  assert.equal(passwordProblem('Password123'), 'too_common');
  assert.equal(passwordProblem('aaaaaaaaaa'), 'too_simple');
  assert.equal(passwordProblem('x'.repeat(201)), 'too_long');
  assert.equal(passwordProblem(undefined), 'missing');
  assert.equal(passwordProblem('runner@example.test', 'Runner@Example.test'), 'same_as_email');
});
