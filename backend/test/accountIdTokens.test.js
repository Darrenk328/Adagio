import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync } from 'node:crypto';
import { APPLE_ISSUER, createAppleVerifier, createGoogleVerifier, IdTokenError } from '../src/account/idTokens.js';
import { fakeClock, MOCK_provider } from '../test-support/accountHelpers.js';

// One pretend provider for the whole file (making RSA keys is slow).
const provider = MOCK_provider();
const MOCK_BUNDLE = 'test.adagio.MOCK';
const MOCK_GOOGLE_CLIENT = 'MOCK-client-id.apps.googleusercontent.test';
const MOCK_NONCE = 'MOCK_raw_nonce_1234567890';
const nonceHash = createHash('sha256').update(MOCK_NONCE).digest('hex');
const clock = fakeClock();
const nowSec = () => Math.floor(clock() / 1000);

const apple = (overrides = {}) => createAppleVerifier({ fetch: provider.fetch, getAudience: () => MOCK_BUNDLE, now: clock, ...overrides });
const google = (overrides = {}) => createGoogleVerifier({ fetch: provider.fetch, getAudience: () => MOCK_GOOGLE_CLIENT, now: clock, ...overrides });
const appleClaims = (extra = {}) => ({
  iss: APPLE_ISSUER,
  aud: MOCK_BUNDLE,
  sub: 'MOCK_APPLE_SUB',
  iat: nowSec(),
  exp: nowSec() + 600,
  nonce: nonceHash,
  email: 'Runner@Example.test',
  email_verified: 'true',
  ...extra,
});
const googleClaims = (extra = {}) => ({
  iss: 'https://accounts.google.com',
  aud: MOCK_GOOGLE_CLIENT,
  sub: 'MOCK_GOOGLE_SUB',
  iat: nowSec(),
  exp: nowSec() + 600,
  email: 'runner@example.test',
  email_verified: true,
  ...extra,
});
const reason = async (promise) => {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof IdTokenError, `expected IdTokenError, got ${err}`);
    return `${err.code}:${err.reason}`;
  }
  return 'no error';
};

test('apple: a good token is accepted; email is lower-cased; "true" counts as verified', async () => {
  const result = await apple()(provider.sign(appleClaims()), MOCK_NONCE);
  assert.deepEqual(result, { sub: 'MOCK_APPLE_SUB', email: 'runner@example.test', emailVerified: true });
});

test('apple: no email in the token gives email null', async () => {
  const result = await apple()(provider.sign(appleClaims({ email: undefined, email_verified: undefined })), MOCK_NONCE);
  assert.deepEqual(result, { sub: 'MOCK_APPLE_SUB', email: null, emailVerified: false });
});

test('apple: wrong nonce, missing nonce, or the hash sent instead of the raw nonce are refused', async () => {
  const verify = apple();
  const token = provider.sign(appleClaims());
  assert.equal(await reason(verify(token, 'MOCK_some_other_nonce')), 'invalid:bad_nonce');
  assert.equal(await reason(verify(token, undefined)), 'invalid:bad_nonce');
  assert.equal(await reason(verify(token, nonceHash)), 'invalid:bad_nonce');
  assert.equal(await reason(verify(provider.sign(appleClaims({ nonce: undefined })), MOCK_NONCE)), 'invalid:bad_nonce');
});

test('apple: wrong audience (a token made for another app) is refused', async () => {
  assert.equal(await reason(apple()(provider.sign(appleClaims({ aud: 'com.someone.else' })), MOCK_NONCE)), 'invalid:bad_audience');
  assert.equal(await reason(apple()(provider.sign(appleClaims({ aud: [MOCK_BUNDLE, 'x'] })), MOCK_NONCE)), 'invalid:bad_audience');
});

test('apple: wrong issuer is refused (a Google-issued token cannot be used as an Apple one)', async () => {
  assert.equal(await reason(apple()(provider.sign(appleClaims({ iss: 'https://accounts.google.com' })), MOCK_NONCE)), 'invalid:bad_issuer');
});

test('apple: expired, future-dated and subject-less tokens are refused', async () => {
  assert.equal(await reason(apple()(provider.sign(appleClaims({ exp: nowSec() - 1 })), MOCK_NONCE)), 'invalid:expired');
  assert.equal(await reason(apple()(provider.sign(appleClaims({ exp: undefined })), MOCK_NONCE)), 'invalid:expired');
  assert.equal(await reason(apple()(provider.sign(appleClaims({ iat: nowSec() + 3600 })), MOCK_NONCE)), 'invalid:not_yet_valid');
  assert.equal(await reason(apple()(provider.sign(appleClaims({ sub: undefined })), MOCK_NONCE)), 'invalid:no_subject');
});

test('apple: a token signed by a different key (same kid) is refused', async () => {
  const attacker = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const forged = provider.sign(appleClaims(), { key: attacker });
  assert.equal(await reason(apple()(forged, MOCK_NONCE)), 'invalid:bad_signature');
});

test('apple: a tampered payload is refused', async () => {
  const [h, , s] = provider.sign(appleClaims()).split('.');
  const evil = Buffer.from(JSON.stringify(appleClaims({ sub: 'MOCK_VICTIM' }))).toString('base64url');
  assert.equal(await reason(apple()(`${h}.${evil}.${s}`, MOCK_NONCE)), 'invalid:bad_signature');
});

test('apple: alg none and HS256-with-the-public-key tricks are refused', async () => {
  const none = provider.sign(appleClaims(), { header: { alg: 'none' } });
  assert.equal(await reason(apple()(none, MOCK_NONCE)), 'invalid:bad_header');
  // Key-confusion attack: sign with HMAC using the PUBLIC key text as the secret.
  const head = Buffer.from(JSON.stringify({ alg: 'HS256', kid: provider.kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(appleClaims())).toString('base64url');
  const sig = createHmac('sha256', JSON.stringify(provider.jwks.keys[0])).update(`${head}.${body}`).digest('base64url');
  assert.equal(await reason(apple()(`${head}.${body}.${sig}`, MOCK_NONCE)), 'invalid:bad_header');
});

test('apple: unknown key id and junk tokens are refused', async () => {
  assert.equal(await reason(apple()(provider.sign(appleClaims(), { header: { kid: 'MOCK_OTHER_KID' } }), MOCK_NONCE)), 'invalid:unknown_key');
  for (const junk of ['', 'abc', 'a.b.c', 42, null, 'x'.repeat(9000)]) {
    assert.match(await reason(apple()(junk, MOCK_NONCE)), /^invalid:/);
  }
});

test('apple: no APPLE_BUNDLE_ID means not_configured, before anything is fetched', async () => {
  const before = provider.fetchCount;
  assert.equal(await reason(apple({ getAudience: () => '' })(provider.sign(appleClaims()), MOCK_NONCE)), 'not_configured:no_apple_audience');
  assert.equal(await reason(apple({ getAudience: () => undefined })(provider.sign(appleClaims()), MOCK_NONCE)), 'not_configured:no_apple_audience');
  assert.equal(provider.fetchCount, before);
});

test('keys: fetched once and cached; a failed download is "unavailable"', async () => {
  const verify = apple();
  const before = provider.fetchCount;
  await verify(provider.sign(appleClaims()), MOCK_NONCE);
  await verify(provider.sign(appleClaims()), MOCK_NONCE);
  assert.equal(provider.fetchCount, before + 1);

  const down = apple({ fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }) });
  assert.equal(await reason(down(provider.sign(appleClaims()), MOCK_NONCE)), 'unavailable:jwks_fetch_failed');
  const offline = apple({
    fetch: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(await reason(offline(provider.sign(appleClaims()), MOCK_NONCE)), 'unavailable:jwks_fetch_failed');
});

test('keys: after the provider rotates keys, the new key is picked up (at most one refetch a minute)', async () => {
  const rotating = MOCK_provider({ kid: 'MOCK_KID_OLD' });
  const local = fakeClock();
  const verify = createGoogleVerifier({ fetch: rotating.fetch, getAudience: () => MOCK_GOOGLE_CLIENT, now: local });
  const claims = () => ({ ...googleClaims(), iat: Math.floor(local() / 1000), exp: Math.floor(local() / 1000) + 600 });
  await verify(rotating.sign(claims()));
  // The provider publishes a new key.
  const next = MOCK_provider({ kid: 'MOCK_KID_NEW' });
  rotating.jwks = next.jwks;
  // Within a minute: no refetch, so the new key is unknown.
  assert.equal(await reason(verify(next.sign(claims()))), 'invalid:unknown_key');
  assert.equal(rotating.fetchCount, 1);
  local.advance(61_000);
  assert.equal((await verify(next.sign(claims()))).sub, 'MOCK_GOOGLE_SUB');
  assert.equal(rotating.fetchCount, 2);
});

test('keys: weak (1024-bit) provider keys are ignored', async () => {
  const weak = MOCK_provider({ kid: 'MOCK_WEAK', bits: 1024 });
  const verify = createGoogleVerifier({ fetch: weak.fetch, getAudience: () => MOCK_GOOGLE_CLIENT, now: clock });
  assert.equal(await reason(verify(weak.sign(googleClaims()))), 'invalid:unknown_key');
});

test('google: a good token is accepted, with either issuer spelling', async () => {
  assert.deepEqual(await google()(provider.sign(googleClaims())), { sub: 'MOCK_GOOGLE_SUB', email: 'runner@example.test', emailVerified: true });
  assert.equal((await google()(provider.sign(googleClaims({ iss: 'accounts.google.com' })))).sub, 'MOCK_GOOGLE_SUB');
});

test('google: several client ids may be listed; an unverified email is reported as such', async () => {
  const verify = google({ getAudience: () => `MOCK-other-id, ${MOCK_GOOGLE_CLIENT}` });
  const result = await verify(provider.sign(googleClaims({ email_verified: false })));
  assert.equal(result.emailVerified, false);
});

test('google: wrong audience, wrong issuer, expired, and missing config are refused', async () => {
  assert.equal(await reason(google()(provider.sign(googleClaims({ aud: 'MOCK-another-app' })))), 'invalid:bad_audience');
  assert.equal(await reason(google()(provider.sign(googleClaims({ iss: APPLE_ISSUER })))), 'invalid:bad_issuer');
  assert.equal(await reason(google()(provider.sign(googleClaims({ iss: 'https://accounts.google.com.evil.test' })))), 'invalid:bad_issuer');
  assert.equal(await reason(google()(provider.sign(googleClaims({ exp: nowSec() })))), 'invalid:expired');
  assert.equal(await reason(google({ getAudience: () => ' , ' })(provider.sign(googleClaims()))), 'not_configured:no_google_audience');
});
