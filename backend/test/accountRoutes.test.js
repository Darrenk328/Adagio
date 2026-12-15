import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import {
  createAccountRouters,
  createFailedLoginCounter,
  DEFAULT_RATE_LIMITS,
  MAX_FAILED_LOGINS,
  noMailProvider,
  normaliseEmail,
  publicUser,
  rateLimitKey,
  RECENT_LOGIN_MS,
  REFRESH_TOKEN_MS,
  RESET_TOKEN_MS,
  stableStringify,
} from '../src/routes/account.js';
import { signJwt, verifyJwt } from '../src/account/jwt.js';
import { APPLE_ISSUER, createAppleVerifier, IdTokenError } from '../src/account/idTokens.js';
import { MemoryStore, StoreError } from '../src/account/stores/index.js';
import { closeAll, MOCK_JWT_SECRET, MOCK_PASSWORD, MOCK_provider, startAccountApp } from '../test-support/accountHelpers.js';
import { serve } from '../test-support/helpers.js';

after(closeAll);

const EMAIL = 'runner@example.test';
const assertError = (res, status, code) => {
  assert.equal(res.status, status);
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, 'string');
};

// ---- not configured ----

test('no secret: every /account and /sync route answers 503 not_configured', async () => {
  const app = await startAccountApp({ secret: undefined });
  for (const [method, path] of [
    ['POST', '/account/register'], ['POST', '/account/login'], ['POST', '/account/apple'], ['POST', '/account/google'],
    ['POST', '/account/refresh'], ['POST', '/account/logout'], ['POST', '/account/forgot'], ['POST', '/account/reset'],
    ['GET', '/account/me'], ['PATCH', '/account/me'], ['DELETE', '/account/me'], ['GET', '/sync/changes'], ['POST', '/sync/push'],
  ]) {
    const res = await app.call(method, path, method === 'GET' || method === 'DELETE' ? undefined : { email: EMAIL, password: MOCK_PASSWORD });
    assertError(res, 503, 'not_configured');
  }
  assert.deepEqual(app.store.state.users, {});
});

test('a secret that is too short counts as not configured', async () => {
  const app = await startAccountApp({ secret: 'MOCK_short' });
  assertError(await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD }), 503, 'not_configured');
});

test('a secret but no store (no database): 503 not_configured', async () => {
  const app = await startAccountApp({ store: undefined, getStore: async () => null });
  assertError(await app.call('POST', '/account/register', { email: EMAIL, password: MOCK_PASSWORD }), 503, 'not_configured');
  const broken = await startAccountApp({
    store: undefined,
    getStore: async () => {
      throw new Error('MOCK database down');
    },
  });
  assertError(await broken.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD }), 503, 'not_configured');
});

// ---- register ----

test('register: 201 with user, access token, refresh token and expiresAt', async () => {
  const app = await startAccountApp();
  const res = await app.call('POST', '/account/register', { email: '  Runner@Example.TEST ', password: MOCK_PASSWORD });
  assert.equal(res.status, 201);
  assert.deepEqual(Object.keys(res.body).sort(), ['accessToken', 'expiresAt', 'refreshToken', 'user']);
  assert.deepEqual(Object.keys(res.body.user).sort(), ['createdAt', 'displayName', 'email', 'id', 'providers']);
  assert.equal(res.body.user.email, EMAIL);
  assert.deepEqual(res.body.user.providers, ['email']);
  assert.equal(res.body.user.displayName, null);
  assert.equal(res.body.user.createdAt, app.clock());
  assert.equal(res.body.expiresAt, app.clock() + 15 * 60 * 1000);
  const claims = verifyJwt(res.body.accessToken, MOCK_JWT_SECRET, { nowMs: app.clock() });
  assert.equal(claims.sub, res.body.user.id);
  assert.equal(claims.exp - claims.iat, 900);
});

test('register: the password and the refresh token are stored only as hashes', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  const dump = JSON.stringify(app.store.state);
  assert.equal(dump.includes(MOCK_PASSWORD), false);
  assert.equal(dump.includes(session.refreshToken), false);
  assert.ok(dump.includes(createHash('sha256').update(session.refreshToken).digest('hex')));
  assert.match(Object.values(app.store.state.users)[0].passwordHash, /^scrypt\$/);
});

test('register: bad emails are invalid_email, and the input is not echoed back', async () => {
  const app = await startAccountApp();
  for (const email of ['', 'no-at-sign', 'a@b', 'two@@example.test', 'spa ce@example.test', '<script>@example.test', 42, null, undefined, `${'x'.repeat(260)}@example.test`]) {
    const res = await app.call('POST', '/account/register', { email, password: MOCK_PASSWORD });
    assertError(res, 400, 'invalid_email');
    if (typeof email === 'string' && email.length > 3) assert.equal(JSON.stringify(res.body).includes(email), false);
  }
});

test('register: weak passwords are weak_password', async () => {
  const app = await startAccountApp();
  for (const password of ['short', 'password123', 'aaaaaaaaaaaa', EMAIL, undefined, 12345678, 'x'.repeat(300)]) {
    assertError(await app.call('POST', '/account/register', { email: EMAIL, password }), 400, 'weak_password');
  }
  assert.deepEqual(app.store.state.users, {});
});

test('register: the same email twice (any letter case) is email_in_use', async () => {
  const app = await startAccountApp();
  await app.register(EMAIL);
  assertError(await app.call('POST', '/account/register', { email: 'RUNNER@example.test', password: MOCK_PASSWORD }), 409, 'email_in_use');
  assert.equal(Object.keys(app.store.state.users).length, 1);
});

test('odd bodies (array, string, huge) are refused without a crash', async () => {
  const app = await startAccountApp();
  assertError(await app.call('POST', '/account/register', [1, 2, 3]), 400, 'unknown');
  const huge = await app.call('POST', '/account/login', { email: EMAIL, password: 'x'.repeat(20_000) });
  assertError(huge, 413, 'unknown');
  assertError(await app.call('POST', '/account/login'), 401, 'invalid_credentials');
});

// ---- login ----

test('login: right password gives a session; providers and id match the registered user', async () => {
  const app = await startAccountApp();
  const registered = await app.register();
  const res = await app.call('POST', '/account/login', { email: 'RUNNER@example.test', password: MOCK_PASSWORD });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.id, registered.user.id);
  assert.notEqual(res.body.refreshToken, registered.refreshToken);
});

test('login: wrong password and unknown email give the SAME status, code and message', async () => {
  const app = await startAccountApp();
  await app.register();
  const wrong = await app.call('POST', '/account/login', { email: EMAIL, password: 'MOCK-wrong-password' });
  const nobody = await app.call('POST', '/account/login', { email: 'nobody@example.test', password: MOCK_PASSWORD });
  const malformed = await app.call('POST', '/account/login', { email: 'not-an-email', password: 5 });
  assertError(wrong, 401, 'invalid_credentials');
  assert.deepEqual(nobody.body, wrong.body);
  assert.deepEqual(malformed.body, wrong.body);
  assert.equal(nobody.status, 401);
});

test('login: an Apple-only account (no password) cannot be logged into with any password', async () => {
  const app = await startAccountApp();
  await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  for (const password of ['', 'null', 'undefined', MOCK_PASSWORD]) {
    assertError(await app.call('POST', '/account/login', { email: 'apple@example.test', password }), 401, 'invalid_credentials');
  }
});

test('login: too many wrong passwords for one email locks that email for a while, even with the right password', async () => {
  const app = await startAccountApp({ rateLimits: { login: 1000 } });
  await app.register();
  for (let i = 0; i < MAX_FAILED_LOGINS; i += 1) {
    assertError(await app.call('POST', '/account/login', { email: EMAIL, password: `MOCK-guess-${i}` }), 401, 'invalid_credentials');
  }
  assertError(await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD }), 429, 'rate_limited');
  app.clock.advance(16 * 60 * 1000);
  assert.equal((await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD })).status, 200);
});

// ---- rate limits ----

test('rate limit wiring: the per-IP limit answers 429 rate_limited in the API error shape', async () => {
  const app = await startAccountApp({ rateLimits: { login: 3, forgot: 1 } });
  for (let i = 0; i < 3; i += 1) assert.equal((await app.call('POST', '/account/login', { email: `x${i}@example.test`, password: MOCK_PASSWORD })).status, 401);
  const limited = await app.call('POST', '/account/login', { email: 'x9@example.test', password: MOCK_PASSWORD });
  assertError(limited, 429, 'rate_limited');
  assert.ok(limited.headers.get('ratelimit'));
  // Each route has its own counter.
  assert.equal((await app.call('POST', '/account/forgot', { email: EMAIL })).status, 202);
  assertError(await app.call('POST', '/account/forgot', { email: EMAIL }), 429, 'rate_limited');
  assert.equal((await app.call('POST', '/account/register', { email: EMAIL, password: MOCK_PASSWORD })).status, 201);
});

test('rate limit defaults are tight on the routes worth attacking', () => {
  assert.ok(DEFAULT_RATE_LIMITS.login <= 10);
  assert.ok(DEFAULT_RATE_LIMITS.register <= 10);
  assert.ok(DEFAULT_RATE_LIMITS.forgot <= 5);
  assert.ok(DEFAULT_RATE_LIMITS.reset <= 10);
});

test('failed-login counter: counts per email, expires, clears, and stays bounded', () => {
  const counter = createFailedLoginCounter({ max: 2, windowMs: 1000, maxEntries: 3 });
  counter.fail('a@example.test', 0);
  assert.equal(counter.blocked('a@example.test', 1), false);
  counter.fail('a@example.test', 1);
  assert.equal(counter.blocked('a@example.test', 2), true);
  assert.equal(counter.blocked('b@example.test', 2), false);
  assert.equal(counter.blocked('a@example.test', 1001), false); // window over
  counter.fail('a@example.test', 2000);
  counter.fail('a@example.test', 2000);
  counter.clear('a@example.test');
  assert.equal(counter.blocked('a@example.test', 2001), false);
  // Bounded: the oldest entry is dropped once there are too many.
  for (const who of ['p', 'q', 'r', 's']) {
    counter.fail(`${who}@example.test`, 3000);
    counter.fail(`${who}@example.test`, 3000);
  }
  assert.equal(counter.blocked('p@example.test', 3001), false);
  assert.equal(counter.blocked('s@example.test', 3001), true);
});

// ---- refresh / logout ----

test('refresh: gives a new session and a NEW refresh token; the access token works', async () => {
  const app = await startAccountApp();
  const first = await app.register();
  app.clock.advance(60_000);
  const res = await app.call('POST', '/account/refresh', { refreshToken: first.refreshToken });
  assert.equal(res.status, 200);
  assert.notEqual(res.body.refreshToken, first.refreshToken);
  assert.equal(res.body.user.id, first.user.id);
  assert.equal(res.body.expiresAt, app.clock() + 900_000);
  assert.equal((await app.call('GET', '/account/me', undefined, res.body.accessToken)).status, 200);
});

test('refresh: reusing an old refresh token revokes the whole family (the newest token stops working too)', async () => {
  const app = await startAccountApp();
  const first = await app.register();
  const second = (await app.call('POST', '/account/refresh', { refreshToken: first.refreshToken })).body;
  const third = (await app.call('POST', '/account/refresh', { refreshToken: second.refreshToken })).body;
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Somebody replays the very first token.
    assertError(await app.call('POST', '/account/refresh', { refreshToken: first.refreshToken }), 401, 'invalid_credentials');
  } finally {
    console.warn = originalWarn;
  }
  // The legitimate, newest token is now dead as well.
  assertError(await app.call('POST', '/account/refresh', { refreshToken: third.refreshToken }), 401, 'invalid_credentials');
});

test('refresh: reuse in one family does not sign out a separate login (another device)', async () => {
  const app = await startAccountApp();
  const phone = await app.register();
  const tablet = (await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD })).body;
  await app.call('POST', '/account/refresh', { refreshToken: phone.refreshToken });
  const originalWarn = console.warn;
  console.warn = () => {};
  await app.call('POST', '/account/refresh', { refreshToken: phone.refreshToken }); // reuse
  console.warn = originalWarn;
  assert.equal((await app.call('POST', '/account/refresh', { refreshToken: tablet.refreshToken })).status, 200);
});

test('refresh: unknown, junk and expired refresh tokens are refused', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  for (const refreshToken of ['', 'short', 'x'.repeat(43), 'x'.repeat(500), 42, null, undefined, session.accessToken]) {
    assertError(await app.call('POST', '/account/refresh', { refreshToken }), 401, 'invalid_credentials');
  }
  app.clock.advance(REFRESH_TOKEN_MS + 1);
  assertError(await app.call('POST', '/account/refresh', { refreshToken: session.refreshToken }), 401, 'invalid_credentials');
});

test('logout: 204, and the refresh token (and its descendants) stop working', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  const out = await app.call('POST', '/account/logout', { refreshToken: session.refreshToken });
  assert.equal(out.status, 204);
  assert.equal(out.body, null);
  assertError(await app.call('POST', '/account/refresh', { refreshToken: session.refreshToken }), 401, 'invalid_credentials');
});

test('logout: unknown or missing tokens still answer 204', async () => {
  const app = await startAccountApp();
  assert.equal((await app.call('POST', '/account/logout', { refreshToken: 'MOCK_unknown_refresh_token_value' })).status, 204);
  assert.equal((await app.call('POST', '/account/logout', {})).status, 204);
});

// ---- access tokens / me ----

test('me: GET returns the user; PATCH changes the display name (trimmed, control characters removed)', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  assert.deepEqual((await app.call('GET', '/account/me', undefined, session.accessToken)).body, { user: session.user });
  const res = await app.call('PATCH', '/account/me', { displayName: '  Darren\u0000 \n K  ' }, session.accessToken);
  assert.equal(res.status, 200);
  assert.equal(res.body.user.displayName, 'Darren K');
  assert.equal((await app.call('GET', '/account/me', undefined, session.accessToken)).body.user.displayName, 'Darren K');
  assert.equal((await app.call('PATCH', '/account/me', { displayName: '' }, session.accessToken)).body.user.displayName, null);
});

test('me: PATCH refuses non-strings and over-long names; other fields are ignored', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  assertError(await app.call('PATCH', '/account/me', { displayName: 42 }, session.accessToken), 400, 'unknown');
  assertError(await app.call('PATCH', '/account/me', { displayName: 'x'.repeat(51) }, session.accessToken), 400, 'unknown');
  assertError(await app.call('PATCH', '/account/me', {}, session.accessToken), 400, 'unknown');
  const res = await app.call('PATCH', '/account/me', { displayName: 'Ok', email: 'evil@example.test', providers: ['apple'], id: 'x' }, session.accessToken);
  assert.equal(res.body.user.email, EMAIL);
  assert.equal(res.body.user.id, session.user.id);
  assert.deepEqual(res.body.user.providers, ['email']);
});

test('me: missing, malformed, forged and wrong-type tokens are 401', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  const forged = signJwt({ sub: session.user.id, typ: 'access', iss: 'adagio' }, 'MOCK_attacker_secret_0123456789_0123456789', { expiresInSec: 900, nowMs: app.clock() });
  const wrongType = signJwt({ sub: session.user.id, typ: 'refresh', iss: 'adagio' }, MOCK_JWT_SECRET, { expiresInSec: 900, nowMs: app.clock() });
  const wrongIssuer = signJwt({ sub: session.user.id, typ: 'access', iss: 'someone' }, MOCK_JWT_SECRET, { expiresInSec: 900, nowMs: app.clock() });
  const ghost = signJwt({ sub: 'no-such-user', typ: 'access', iss: 'adagio' }, MOCK_JWT_SECRET, { expiresInSec: 900, nowMs: app.clock() });
  for (const token of [undefined, 'junk', forged, wrongType, wrongIssuer, ghost, session.refreshToken]) {
    assertError(await app.call('GET', '/account/me', undefined, token), 401, 'invalid_credentials');
  }
});

test('me: an access token stops working after 15 minutes', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  app.clock.advance(14 * 60 * 1000);
  assert.equal((await app.call('GET', '/account/me', undefined, session.accessToken)).status, 200);
  app.clock.advance(60 * 1000);
  assertError(await app.call('GET', '/account/me', undefined, session.accessToken), 401, 'invalid_credentials');
});

// ---- delete ----

test('delete: 204, then the user, tokens and ALL synced data are gone; another user is untouched', async () => {
  const app = await startAccountApp();
  const me = await app.register();
  const other = await app.register('other@example.test');
  const run = { collection: 'runs', id: 'run-1', updatedAt: app.clock(), deleted: false, data: { secret: 'MOCK_PRIVATE_RUN' } };
  await app.call('POST', '/sync/push', { changes: [run] }, me.accessToken);
  await app.call('POST', '/sync/push', { changes: [{ ...run, data: { keep: 'MOCK_OTHER_RUN' } }] }, other.accessToken);
  await app.call('POST', '/account/forgot', { email: EMAIL });
  assert.ok(JSON.stringify(app.store.state).includes('MOCK_PRIVATE_RUN'));

  const res = await app.call('DELETE', '/account/me', undefined, me.accessToken);
  assert.equal(res.status, 204);
  const dump = JSON.stringify(app.store.state);
  assert.equal(dump.includes(me.user.id), false);
  assert.equal(dump.includes('MOCK_PRIVATE_RUN'), false);
  assert.equal(dump.includes(EMAIL), false);
  assert.ok(dump.includes('MOCK_OTHER_RUN'));
  // Nothing of theirs works any more.
  assertError(await app.call('GET', '/account/me', undefined, me.accessToken), 401, 'invalid_credentials');
  assertError(await app.call('GET', '/sync/changes', undefined, me.accessToken), 401, 'invalid_credentials');
  assertError(await app.call('POST', '/account/refresh', { refreshToken: me.refreshToken }), 401, 'invalid_credentials');
  assertError(await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD }), 401, 'invalid_credentials');
  assert.equal((await app.call('GET', '/account/me', undefined, other.accessToken)).status, 200);
  // The email is free again.
  assert.equal((await app.call('POST', '/account/register', { email: EMAIL, password: MOCK_PASSWORD })).status, 201);
});

test('delete: needs a recent sign-in; a session kept alive only by refreshing gets requires_recent_login', async () => {
  const app = await startAccountApp();
  const first = await app.register();
  app.clock.advance(RECENT_LOGIN_MS + 1000);
  const refreshed = (await app.call('POST', '/account/refresh', { refreshToken: first.refreshToken })).body;
  assertError(await app.call('DELETE', '/account/me', undefined, refreshed.accessToken), 403, 'requires_recent_login');
  assert.equal(Object.keys(app.store.state.users).length, 1);
  // Signing in again fixes it.
  const fresh = (await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD })).body;
  assert.equal((await app.call('DELETE', '/account/me', undefined, fresh.accessToken)).status, 204);
});

test('delete: without a token nothing is deleted', async () => {
  const app = await startAccountApp();
  await app.register();
  assertError(await app.call('DELETE', '/account/me'), 401, 'invalid_credentials');
  assert.equal(Object.keys(app.store.state.users).length, 1);
});

// ---- forgot / reset ----

test('forgot: 202 with the same body whether or not the email exists; mail only goes to real accounts', async () => {
  const app = await startAccountApp();
  await app.register();
  const real = await app.call('POST', '/account/forgot', { email: EMAIL });
  const fake = await app.call('POST', '/account/forgot', { email: 'nobody@example.test' });
  const junk = await app.call('POST', '/account/forgot', { email: 'not an email' });
  for (const res of [real, fake, junk]) {
    assert.equal(res.status, 202);
    assert.deepEqual(res.body, {});
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.mails.length, 1);
  assert.equal(app.mails[0].to, EMAIL);
  assert.equal(app.mails[0].expiresAt, app.clock() + RESET_TOKEN_MS);
  // The token is stored hashed.
  assert.equal(JSON.stringify(app.store.state).includes(app.mails[0].token), false);
});

test('forgot: a mailer that throws still gives 202', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const app = await startAccountApp({
      sendMail: async () => {
        throw new Error('MOCK mail provider down');
      },
    });
    await app.register();
    assert.equal((await app.call('POST', '/account/forgot', { email: EMAIL })).status, 202);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    console.error = originalError;
  }
});

test('the default mailer sends nothing and logs neither the address nor the token', async () => {
  const lines = [];
  const originalWarn = console.warn;
  console.warn = (...args) => lines.push(args.join(' '));
  try {
    await noMailProvider({ to: EMAIL, token: 'MOCK_RESET_TOKEN', expiresAt: 1 });
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(lines, ['[account] reset email not sent: no mail provider configured']);
});

test('reset: sets the new password, signs every device out, and old access tokens stop working', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  app.clock.advance(5000);
  const res = await app.call('POST', '/account/reset', { token: app.mails[0].token, password: 'MOCK-brand-new-pass-7' });
  assert.equal(res.status, 204);
  assertError(await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD }), 401, 'invalid_credentials');
  assertError(await app.call('POST', '/account/refresh', { refreshToken: session.refreshToken }), 401, 'invalid_credentials');
  assertError(await app.call('GET', '/account/me', undefined, session.accessToken), 401, 'invalid_credentials');
  app.clock.advance(2000);
  const login = await app.call('POST', '/account/login', { email: EMAIL, password: 'MOCK-brand-new-pass-7' });
  assert.equal(login.status, 200);
  assert.equal((await app.call('GET', '/account/me', undefined, login.body.accessToken)).status, 200);
});

test('reset: a token works once only', async () => {
  const app = await startAccountApp();
  await app.register();
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  const { token } = app.mails[0];
  assert.equal((await app.call('POST', '/account/reset', { token, password: 'MOCK-brand-new-pass-7' })).status, 204);
  assertError(await app.call('POST', '/account/reset', { token, password: 'MOCK-another-pass-8' }), 400, 'invalid_credentials');
});

test('reset: expired, unknown and junk tokens are refused', async () => {
  const app = await startAccountApp();
  await app.register();
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  for (const token of ['MOCK_unknown_reset_token_value_000', '', 42, undefined, 'x'.repeat(500)]) {
    assertError(await app.call('POST', '/account/reset', { token, password: 'MOCK-brand-new-pass-7' }), 400, 'invalid_credentials');
  }
  app.clock.advance(RESET_TOKEN_MS + 1);
  assertError(await app.call('POST', '/account/reset', { token: app.mails[0].token, password: 'MOCK-brand-new-pass-7' }), 400, 'invalid_credentials');
  assert.equal((await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD })).status, 200);
});

test('reset: a weak new password is refused WITHOUT using up the token', async () => {
  const app = await startAccountApp();
  await app.register();
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  const { token } = app.mails[0];
  assertError(await app.call('POST', '/account/reset', { token, password: 'short' }), 400, 'weak_password');
  assert.equal((await app.call('POST', '/account/reset', { token, password: 'MOCK-brand-new-pass-7' })).status, 204);
});

test('reset: asking twice makes the first link useless', async () => {
  const app = await startAccountApp();
  await app.register();
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.mails.length, 2);
  assertError(await app.call('POST', '/account/reset', { token: app.mails[0].token, password: 'MOCK-brand-new-pass-7' }), 400, 'invalid_credentials');
  assert.equal((await app.call('POST', '/account/reset', { token: app.mails[1].token, password: 'MOCK-brand-new-pass-7' })).status, 204);
});

// ---- Apple / Google ----

test('apple: first sign-in creates a user; the second finds the same one', async () => {
  const seen = [];
  const app = await startAccountApp({
    verifyApple: async (token, nonce) => {
      seen.push([token, nonce]);
      return { sub: 'MOCK_APPLE_SUB', email: 'apple@example.test', emailVerified: true };
    },
  });
  const first = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.user.providers, ['apple']);
  assert.equal(first.body.user.email, 'apple@example.test');
  assert.deepEqual(seen[0], ['MOCK_TOKEN', 'MOCK_NONCE_12345']);
  const second = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.equal(second.body.user.id, first.body.user.id);
  assert.equal(Object.keys(app.store.state.users).length, 1);
  assert.equal((await app.call('GET', '/account/me', undefined, second.body.accessToken)).status, 200);
});

test('apple: with no email in the token, an email sent by the app is never stored (taken or free) and never joins accounts', async () => {
  const app = await startAccountApp({ verifyApple: async () => ({ sub: 'MOCK_APPLE_SUB', email: null, emailVerified: false }) });
  const victim = await app.register('victim@example.test');
  const res = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345', email: 'victim@example.test' });
  assert.equal(res.status, 200);
  assert.notEqual(res.body.user.id, victim.user.id);
  assert.equal(res.body.user.email, null);
  const other = await startAccountApp({ verifyApple: async () => ({ sub: 'MOCK_APPLE_SUB', email: null, emailVerified: false }) });
  const free = await other.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345', email: 'Free@Example.test' });
  assert.equal(free.status, 200);
  assert.equal(free.body.user.email, null);
  assert.equal(JSON.stringify(other.store.state).toLowerCase().includes('free@example.test'), false);
});

test('apple/google: a failed token check is 401; missing audience is 503 not_configured; provider down is 503', async () => {
  const failing = (code) => async () => {
    throw new IdTokenError(code, 'MOCK_reason');
  };
  const bad = await startAccountApp({ verifyApple: failing('invalid'), verifyGoogle: failing('invalid') });
  assertError(await bad.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' }), 401, 'invalid_credentials');
  assertError(await bad.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' }), 401, 'invalid_credentials');
  assert.deepEqual(bad.store.state.users, {});
  const off = await startAccountApp({ verifyApple: failing('not_configured'), verifyGoogle: failing('not_configured') });
  assertError(await off.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' }), 503, 'not_configured');
  assertError(await off.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' }), 503, 'not_configured');
  const down = await startAccountApp({ verifyGoogle: failing('unavailable') });
  assertError(await down.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' }), 503, 'unknown');
});

test('apple/google: missing fields are a 400, and the verifier is never called', async () => {
  let called = 0;
  const count = async () => {
    called += 1;
    return { sub: 'x', email: null, emailVerified: false };
  };
  const app = await startAccountApp({ verifyApple: count, verifyGoogle: count });
  assertError(await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN' }), 400, 'unknown');
  assertError(await app.call('POST', '/account/apple', { nonce: 'MOCK_NONCE_12345' }), 400, 'unknown');
  assertError(await app.call('POST', '/account/google', { idToken: 42 }), 400, 'unknown');
  assert.equal(called, 0);
});

test('google: a verified email that matches a password account joins it, and removes the never-proven password', async () => {
  const app = await startAccountApp({ verifyGoogle: async () => ({ sub: 'MOCK_GOOGLE_SUB', email: EMAIL, emailVerified: true }) });
  // Somebody (maybe a stranger) registered this email with a password first.
  const squatter = await app.register(EMAIL);
  app.clock.advance(5000);
  const res = await app.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.id, squatter.user.id);
  assert.deepEqual(res.body.user.providers, ['google']);
  // The old password and the old sessions no longer work.
  assertError(await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD }), 401, 'invalid_credentials');
  assertError(await app.call('POST', '/account/refresh', { refreshToken: squatter.refreshToken }), 401, 'invalid_credentials');
  assertError(await app.call('GET', '/account/me', undefined, squatter.accessToken), 401, 'invalid_credentials');
  assert.equal((await app.call('GET', '/account/me', undefined, res.body.accessToken)).status, 200);
});

test('google: once the email is proven (password reset), joining keeps the password', async () => {
  const app = await startAccountApp({ verifyGoogle: async () => ({ sub: 'MOCK_GOOGLE_SUB', email: EMAIL, emailVerified: true }) });
  await app.register(EMAIL);
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  await app.call('POST', '/account/reset', { token: app.mails[0].token, password: 'MOCK-brand-new-pass-7' });
  const res = await app.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' });
  assert.deepEqual(res.body.user.providers, ['email', 'google']);
  assert.equal((await app.call('POST', '/account/login', { email: EMAIL, password: 'MOCK-brand-new-pass-7' })).status, 200);
});

test('google: an UNverified email never joins an existing account', async () => {
  const app = await startAccountApp({ verifyGoogle: async () => ({ sub: 'MOCK_GOOGLE_SUB', email: EMAIL, emailVerified: false }) });
  const owner = await app.register(EMAIL);
  const res = await app.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' });
  assert.equal(res.status, 200);
  assert.notEqual(res.body.user.id, owner.user.id);
  assert.equal(res.body.user.email, null);
  assert.equal((await app.call('POST', '/account/login', { email: EMAIL, password: MOCK_PASSWORD })).status, 200);
});

test('apple end to end: the real verifier with a pretend Apple key pair, through the route', async () => {
  const provider = MOCK_provider();
  const app = await startAccountApp({});
  const verify = createAppleVerifier({ fetch: provider.fetch, getAudience: () => 'test.adagio.MOCK', now: app.clock });
  const real = await startAccountApp({ verifyApple: verify, now: app.clock });
  const nonce = 'MOCK_raw_nonce_abcdefgh';
  const nowSec = Math.floor(app.clock() / 1000);
  const claims = { iss: APPLE_ISSUER, aud: 'test.adagio.MOCK', sub: 'MOCK_APPLE_SUB_E2E', iat: nowSec, exp: nowSec + 600, nonce: createHash('sha256').update(nonce).digest('hex'), email: 'e2e@example.test', email_verified: true };
  const ok = await real.call('POST', '/account/apple', { identityToken: provider.sign(claims), nonce });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, 'e2e@example.test');
  assertError(await real.call('POST', '/account/apple', { identityToken: provider.sign(claims), nonce: 'MOCK_wrong_nonce_value' }), 401, 'invalid_credentials');
  assertError(await real.call('POST', '/account/apple', { identityToken: provider.sign({ ...claims, aud: 'another.app' }), nonce }), 401, 'invalid_credentials');
});

// ---- small pure helpers ----

test('helpers: normaliseEmail, publicUser and stableStringify', () => {
  assert.equal(normaliseEmail(' A@Example.TEST '), 'a@example.test');
  assert.equal(normaliseEmail('a@b'), null);
  assert.equal(normaliseEmail({}), null);
  const shown = publicUser({ id: 'u1', email: null, displayName: undefined, providers: ['apple'], createdAt: 5, passwordHash: 'MOCK_HASH', appleSub: 'MOCK_SUB' });
  assert.deepEqual(shown, { id: 'u1', email: null, displayName: null, providers: ['apple'], createdAt: 5 });
  assert.equal(stableStringify({ b: 1, a: [{ d: 1, c: 2 }], e: undefined }), stableStringify({ a: [{ c: 2, d: 1 }], b: 1 }));
  assert.notEqual(stableStringify({ a: 1 }), stableStringify({ a: 2 }));
});

test('nothing sensitive is logged during register, login, refresh, forgot and reset', async () => {
  const lines = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const level of Object.keys(original)) console[level] = (...args) => lines.push(args.map(String).join(' '));
  let session;
  let mails;
  try {
    const app = await startAccountApp();
    session = await app.register();
    await app.call('POST', '/account/login', { email: EMAIL, password: 'MOCK-wrong-password' });
    const next = (await app.call('POST', '/account/refresh', { refreshToken: session.refreshToken })).body;
    await app.call('POST', '/account/refresh', { refreshToken: session.refreshToken }); // reuse -> a warning line
    await app.call('POST', '/account/forgot', { email: EMAIL });
    await new Promise((resolve) => setImmediate(resolve));
    mails = app.mails;
    await app.call('POST', '/account/reset', { token: mails[0].token, password: 'MOCK-brand-new-pass-7' });
    const fresh = (await app.call('POST', '/account/login', { email: EMAIL, password: 'MOCK-brand-new-pass-7' })).body;
    await app.call('DELETE', '/account/me', undefined, fresh.accessToken);
    void next;
  } finally {
    Object.assign(console, original);
  }
  const all = lines.join('\n');
  for (const secret of [EMAIL, MOCK_PASSWORD, 'MOCK-brand-new-pass-7', session.refreshToken, session.accessToken, mails[0].token, session.user.id]) {
    assert.equal(all.includes(secret), false);
  }
  assert.ok(all.includes('refresh token reuse detected'));
});

// ---- security review fixes ----

const VICTIM = 'victim@example.test';
const MOCK_RUN = (id, at) => ({ collection: 'runs', id, updatedAt: at, deleted: false, data: { name: id } });
const liveRefreshTokens = (app, userId) => Object.values(app.store.state.refreshTokens).filter((t) => t.userId === userId && !t.revoked && t.usedAt === null);

test('pre-hijack: an Apple sign-in with no verified email cannot park an account on a victim address', async () => {
  for (const tokenEmail of [null, VICTIM]) {
    // The token either has no email, or has one Apple does not vouch for; the body always claims the victim's.
    const app = await startAccountApp({
      verifyApple: async () => ({ sub: 'MOCK_ATTACKER_SUB', email: tokenEmail, emailVerified: false }),
      verifyGoogle: async () => ({ sub: 'MOCK_VICTIM_SUB', email: VICTIM, emailVerified: true }),
    });
    const attacker = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345', email: VICTIM });
    assert.equal(attacker.status, 200);
    assert.equal(attacker.body.user.email, null);
    assert.equal(await app.store.getUserByEmail(VICTIM), null);
    // The real owner arrives later, with an address Google vouches for: a separate, clean account.
    const victim = await app.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' });
    assert.equal(victim.status, 200);
    assert.notEqual(victim.body.user.id, attacker.body.user.id);
    assert.equal(victim.body.user.email, VICTIM);
    assert.deepEqual(victim.body.user.providers, ['google']);
    assert.equal((await app.store.getUserById(victim.body.user.id)).appleSub, null);
    // The attacker still only ever reaches their own, empty account.
    const again = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345', email: VICTIM });
    assert.equal(again.body.user.id, attacker.body.user.id);
    assert.equal((await app.call('GET', '/account/me', undefined, attacker.body.accessToken)).body.user.id, attacker.body.user.id);
  }
});

test('pre-hijack: a verified sign-in that joins an account with an unproven email wipes what the stranger held first', async () => {
  const app = await startAccountApp({
    verifyApple: async () => ({ sub: 'MOCK_ATTACKER_SUB', email: null, emailVerified: false }),
    verifyGoogle: async () => ({ sub: 'MOCK_VICTIM_SUB', email: VICTIM, emailVerified: true }),
  });
  // The state the old code could leave behind: a password account on the
  // victim's address (never proven) that ALSO has the attacker's Apple link.
  const squatter = await app.register(VICTIM);
  await app.store.updateUser(squatter.user.id, { appleSub: 'MOCK_ATTACKER_SUB', providers: ['email', 'apple'] });
  const viaApple = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.equal(viaApple.body.user.id, squatter.user.id);
  assert.equal((await app.call('POST', '/sync/push', { changes: [MOCK_RUN('planted', app.clock())] }, viaApple.body.accessToken)).status, 200);

  // No clock advance: the takeover must work even within the same millisecond.
  const victim = await app.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' });
  assert.equal(victim.status, 200);
  assert.equal(victim.body.user.id, squatter.user.id);
  assert.deepEqual(victim.body.user.providers, ['google']);
  const stored = await app.store.getUserById(squatter.user.id);
  assert.equal(stored.appleSub, null);
  assert.equal(stored.passwordHash, null);
  assert.equal(stored.emailVerified, true);
  assert.equal(stored.googleSub, 'MOCK_VICTIM_SUB');
  // Every way back in is closed...
  for (const old of [squatter, viaApple.body]) {
    assertError(await app.call('GET', '/account/me', undefined, old.accessToken), 401, 'invalid_credentials');
    assertError(await app.call('POST', '/account/refresh', { refreshToken: old.refreshToken }), 401, 'invalid_credentials');
    assertError(await app.call('POST', '/sync/push', { changes: [] }, old.accessToken), 401, 'invalid_credentials');
  }
  assertError(await app.call('POST', '/account/login', { email: VICTIM, password: MOCK_PASSWORD }), 401, 'invalid_credentials');
  // ...the planted data is gone, and the owner's own session works.
  assert.deepEqual((await app.call('GET', '/sync/changes', undefined, victim.body.accessToken)).body.changes, []);
  assert.deepEqual(await app.store.getUsage(squatter.user.id), { count: 0, bytes: 0 });
  assert.equal((await app.call('POST', '/account/refresh', { refreshToken: victim.body.refreshToken })).status, 200);
  // The attacker's Apple id now leads to a fresh account of its own, not the victim's.
  const attackerAgain = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.notEqual(attackerAgain.body.user.id, squatter.user.id);
  assert.equal(attackerAgain.body.user.email, null);
});

test('joining: an account whose email WAS verified keeps its sessions, its other sign-in link and its data', async () => {
  const app = await startAccountApp({
    verifyApple: async () => ({ sub: 'MOCK_APPLE_SUB', email: EMAIL, emailVerified: true }),
    verifyGoogle: async () => ({ sub: 'MOCK_GOOGLE_SUB', email: EMAIL, emailVerified: true }),
  });
  const apple = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  await app.call('POST', '/sync/push', { changes: [MOCK_RUN('mine', app.clock())] }, apple.body.accessToken);
  app.clock.advance(5000);
  const google = await app.call('POST', '/account/google', { idToken: 'MOCK_TOKEN' });
  assert.equal(google.body.user.id, apple.body.user.id);
  assert.deepEqual(google.body.user.providers, ['apple', 'google']);
  assert.equal((await app.store.getUserById(apple.body.user.id)).appleSub, 'MOCK_APPLE_SUB');
  assert.equal((await app.call('GET', '/account/me', undefined, apple.body.accessToken)).status, 200);
  assert.equal((await app.call('POST', '/account/refresh', { refreshToken: apple.body.refreshToken })).status, 200);
  assert.equal((await app.call('GET', '/sync/changes', undefined, google.body.accessToken)).body.changes.length, 1);
  // And signing in again with the SAME provider id never wipes anything, verified email or not.
  const unverified = await startAccountApp({ verifyApple: async () => ({ sub: 'MOCK_APPLE_SUB', email: null, emailVerified: false }) });
  const first = await unverified.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  await unverified.call('POST', '/sync/push', { changes: [MOCK_RUN('mine', unverified.clock())] }, first.body.accessToken);
  const second = await unverified.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.equal(second.body.user.id, first.body.user.id);
  assert.equal((await unverified.call('GET', '/account/me', undefined, first.body.accessToken)).status, 200);
  assert.equal((await unverified.call('GET', '/sync/changes', undefined, second.body.accessToken)).body.changes.length, 1);
});

test('reset: taking over an account with an unproven email clears the other sign-in links and synced data; a proven one keeps them', async () => {
  const app = await startAccountApp({ verifyApple: async () => ({ sub: 'MOCK_ATTACKER_SUB', email: null, emailVerified: false }) });
  const squatter = await app.register(VICTIM);
  await app.store.updateUser(squatter.user.id, { appleSub: 'MOCK_ATTACKER_SUB', providers: ['email', 'apple'] });
  await app.call('POST', '/sync/push', { changes: [MOCK_RUN('planted', app.clock())] }, squatter.accessToken);
  await app.call('POST', '/account/forgot', { email: VICTIM });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await app.call('POST', '/account/reset', { token: app.mails[0].token, password: 'MOCK-brand-new-pass-7' })).status, 204);
  const stored = await app.store.getUserById(squatter.user.id);
  assert.equal(stored.appleSub, null);
  assert.equal(stored.googleSub, null);
  assert.deepEqual(stored.providers, ['email']);
  assert.equal(stored.emailVerified, true);
  assert.deepEqual(await app.store.getUsage(squatter.user.id), { count: 0, bytes: 0 });
  const viaApple = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.notEqual(viaApple.body.user.id, squatter.user.id);

  // The same reset on an account whose email is already proven removes nothing but the old sessions.
  const proven = await startAccountApp({ verifyApple: async () => ({ sub: 'MOCK_APPLE_SUB', email: EMAIL, emailVerified: true }) });
  const owner = await proven.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  await proven.call('POST', '/sync/push', { changes: [MOCK_RUN('mine', proven.clock())] }, owner.body.accessToken);
  await proven.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await proven.call('POST', '/account/reset', { token: proven.mails[0].token, password: 'MOCK-brand-new-pass-7' })).status, 204);
  const kept = await proven.store.getUserById(owner.body.user.id);
  assert.equal(kept.appleSub, 'MOCK_APPLE_SUB');
  assert.deepEqual(kept.providers, ['apple', 'email']);
  assert.equal((await proven.store.getUsage(owner.body.user.id)).count, 1);
  assert.equal((await proven.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' })).body.user.id, owner.body.user.id);
});

test('provider sign-in: two first sign-ins at once with the same provider id end up in ONE account, not a 500', async () => {
  // The slower request looked before the faster one wrote: its lookup found nothing.
  class RacyStore extends MemoryStore {
    async getUserByProviderSub(provider, sub) {
      this.lookups = (this.lookups ?? 0) + 1;
      if (this.lookups === 2) return null;
      return super.getUserByProviderSub(provider, sub);
    }
  }
  const app = await startAccountApp({ store: new RacyStore() });
  const first = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  const second = await app.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.equal(second.status, 200);
  assert.equal(second.body.user.id, first.body.user.id);
  assert.equal(Object.keys(app.store.state.users).length, 1);
  assert.equal((await app.call('GET', '/account/me', undefined, second.body.accessToken)).status, 200);

  // Same race where the store only reports it at write time (Postgres: the UNIQUE rule on apple_sub).
  class LateStore extends MemoryStore {
    async createUser(user) {
      if (Object.keys(this.state.users).length === 0) {
        await super.createUser({ ...user, id: 'MOCK_WINNER' }); // the other request got there first
        throw new StoreError('provider_in_use');
      }
      return super.createUser(user);
    }
  }
  const late = await startAccountApp({ store: new LateStore() });
  const res = await late.call('POST', '/account/apple', { identityToken: 'MOCK_TOKEN', nonce: 'MOCK_NONCE_12345' });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.id, 'MOCK_WINNER');
  assert.deepEqual(Object.keys(late.store.state.users), ['MOCK_WINNER']);
});

test('reset: an access token made in the very same second (even millisecond) as the reset stops working', async () => {
  const app = await startAccountApp();
  const session = await app.register();
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  // The clock does not move at all between sign-in and reset.
  assert.equal((await app.call('POST', '/account/reset', { token: app.mails[0].token, password: 'MOCK-brand-new-pass-7' })).status, 204);
  assertError(await app.call('GET', '/account/me', undefined, session.accessToken), 401, 'invalid_credentials');
  // A sign-in after the reset, still in the same millisecond, is good.
  const login = await app.call('POST', '/account/login', { email: EMAIL, password: 'MOCK-brand-new-pass-7' });
  assert.equal((await app.call('GET', '/account/me', undefined, login.body.accessToken)).status, 200);
  // A second reset in that same millisecond still ends that session too.
  await app.call('POST', '/account/forgot', { email: EMAIL });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await app.call('POST', '/account/reset', { token: app.mails[1].token, password: 'MOCK-another-new-pass-8' })).status, 204);
  assertError(await app.call('GET', '/account/me', undefined, login.body.accessToken), 401, 'invalid_credentials');
  // A token with no "tnb" claim at all (hand-made with the real secret) is refused once a reset has happened.
  const bare = signJwt({ sub: session.user.id, typ: 'access', iss: 'adagio' }, MOCK_JWT_SECRET, { expiresInSec: 900, nowMs: app.clock() });
  assertError(await app.call('GET', '/account/me', undefined, bare), 401, 'invalid_credentials');
});

test('refresh racing a reset: the session the refresh was about to hand out does not survive', async () => {
  // The reset lands at the worst moments: (1) right after the refresh token
  // was used up, (2) right after the user was loaded, (3) while the new
  // refresh token is being saved.
  for (const moment of ['useRefreshToken', 'getUserById', 'insertRefreshToken']) {
    const app = await startAccountApp();
    const session = await app.register();
    const userId = session.user.id;
    app.clock.advance(60_000);
    const resetNow = async () => {
      // What /reset does to the store, in the same order.
      await app.store.updateUser(userId, { tokensNotBefore: app.clock() });
      await app.store.revokeAllRefreshTokens(userId);
    };
    const real = app.store[moment].bind(app.store);
    let armed = true;
    app.store[moment] = async (...args) => {
      if (!armed) return real(...args);
      armed = false;
      if (moment === 'insertRefreshToken') {
        await resetNow();
        return real(...args);
      }
      const result = await real(...args);
      await resetNow();
      return result;
    };
    const res = await app.call('POST', '/account/refresh', { refreshToken: session.refreshToken });
    assertError(res, 401, 'invalid_credentials');
    assert.deepEqual(liveRefreshTokens(app, userId), [], moment);
    assertError(await app.call('GET', '/account/me', undefined, session.accessToken), 401, 'invalid_credentials');
  }
});

test('rate limit key: IPv6 is counted per /64, IPv4-mapped IPv6 as plain IPv4', () => {
  assert.equal(rateLimitKey('203.0.113.7'), '203.0.113.7');
  assert.equal(rateLimitKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(rateLimitKey('::FFFF:CB00:7107'), '203.0.113.7');
  assert.equal(rateLimitKey('0:0:0:0:0:ffff:cb00:7107'), '203.0.113.7');
  assert.equal(rateLimitKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(rateLimitKey('2001:0DB8:0001:0002::1'), '2001:db8:1:2::/64');
  assert.equal(rateLimitKey('2001:db8:1:2::'), '2001:db8:1:2::/64');
  assert.equal(rateLimitKey('2001:db8:1:3::1'), '2001:db8:1:3::/64');
  assert.equal(rateLimitKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(rateLimitKey('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(rateLimitKey('::1'), '0:0:0:0::/64');
  assert.equal(rateLimitKey('64:ff9b::203.0.113.7'), '64:ff9b:0:0::/64'); // NAT64 is real IPv6, not "mapped"
  assert.equal(rateLimitKey(undefined), 'unknown');
  assert.equal(rateLimitKey(''), 'unknown');
  assert.equal(rateLimitKey('not an address'), 'not an address');
});

/** An app behind one pretend proxy, so a test can choose the client address with X-Forwarded-For. */
async function startProxiedApp(options) {
  const routers = createAccountRouters({ store: new MemoryStore(), getSecret: () => MOCK_JWT_SECRET, ...options });
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use('/account', routers.accountRouter);
  app.use('/sync', routers.syncRouter);
  const server = await serve(app);
  const call = async (path, body, from) => {
    const res = await fetch(`${server.url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(from ? { 'X-Forwarded-For': from } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { call, routers, close: server.close };
}

test('rate limit wiring: hopping between addresses inside one IPv6 /64 does not get a fresh allowance', async () => {
  const app = await startProxiedApp({ rateLimits: { forgot: 2 } });
  try {
    const forgot = (from) => app.call('/account/forgot', { email: EMAIL }, from);
    assert.equal((await forgot('2001:db8:1:2::1')).status, 202);
    assert.equal((await forgot('2001:db8:1:2:ffff:ffff:ffff:fffe')).status, 202);
    assertError(await forgot('2001:db8:1:2:1234::9'), 429, 'rate_limited');
    // A different /64 is a different client; so is an IPv4 address, however it is written.
    assert.equal((await forgot('2001:db8:1:3::1')).status, 202);
    assert.equal((await forgot('198.51.100.9')).status, 202);
    assert.equal((await forgot('::ffff:198.51.100.9')).status, 202);
    assertError(await forgot('::ffff:c633:6409'), 429, 'rate_limited');
  } finally {
    await app.close();
  }
});

test('housekeeping: expired tokens are purged on a timer once configured, and never while switched off', async () => {
  const purges = [];
  class CountingStore extends MemoryStore {
    async purgeExpired(at) {
      purges.push(at);
      return super.purgeExpired(at);
    }
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 40));

  // Switched off (no secret): requests arrive, but no timer is ever started.
  const off = await startProxiedApp({ store: new CountingStore(), getSecret: () => undefined, purgeIntervalMs: 5 });
  // No store at all: same.
  const noStore = await startProxiedApp({ store: undefined, getStore: async () => null, purgeIntervalMs: 5 });
  // Configured, but the timer turned off on purpose.
  const never = await startProxiedApp({ store: new CountingStore(), purgeIntervalMs: 0 });
  try {
    assertError(await off.call('/account/forgot', { email: EMAIL }), 503, 'not_configured');
    assertError(await noStore.call('/account/forgot', { email: EMAIL }), 503, 'not_configured');
    assert.equal((await never.call('/account/forgot', { email: EMAIL })).status, 202);
    await tick();
    assert.deepEqual(purges, []);
  } finally {
    await Promise.all([off.close(), noStore.close(), never.close()]);
  }

  // Configured: nothing before the first request, then the sweep runs with the routes' clock.
  const store = new CountingStore();
  await store.createUser({ id: 'u1', email: null, providers: [], createdAt: 1 });
  await store.insertRefreshToken({ hash: 'MOCK_OLD', userId: 'u1', familyId: 'f1', authTime: 1, createdAt: 1, expiresAt: 500 });
  await store.insertRefreshToken({ hash: 'MOCK_LIVE', userId: 'u1', familyId: 'f2', authTime: 1, createdAt: 1, expiresAt: 5000 });
  const on = await startProxiedApp({ store, now: () => 1000, purgeIntervalMs: 5 });
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.join(' '));
  try {
    await tick();
    assert.deepEqual(purges, []);
    assert.equal((await on.call('/account/forgot', { email: EMAIL })).status, 202);
    await tick();
    assert.ok(purges.length >= 1);
    assert.equal(purges[0], 1000);
    assert.deepEqual(Object.keys(store.state.refreshTokens), ['MOCK_LIVE']);
    // A sweep that fails is logged (kind only) and the next one still runs.
    store.purgeExpired = async () => {
      throw Object.assign(new Error('MOCK database down'), { code: 'ECONNREFUSED' });
    };
    await tick();
    assert.ok(lines.length >= 1);
    assert.equal(lines[0], '[account] purge error: Error ECONNREFUSED');
    on.routers.stopHousekeeping();
    await tick();
    const after = lines.length;
    await tick();
    assert.equal(lines.length, after);
  } finally {
    console.error = original;
    on.routers.stopHousekeeping();
    await on.close();
  }
});
