import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { b64url, isUsableSecret, JwtError, signJwt, verifyJwt } from '../src/account/jwt.js';

const MOCK_SECRET = 'MOCK_secret_for_jwt_tests_0123456789abcdef';
const NOW = 1_800_000_000_000;
const make = (claims = { sub: 'u1' }, opts = {}) => signJwt(claims, MOCK_SECRET, { expiresInSec: 900, nowMs: NOW, ...opts });
const code = (fn) => {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof JwtError, `expected JwtError, got ${err}`);
    return err.code;
  }
  return 'no error';
};
/** Sign any header + payload by hand, the way an attacker with the secret (or without) would. */
const forge = (header, payload, secret = MOCK_SECRET) => {
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
};
const goodPayload = { sub: 'u1', iat: NOW / 1000, exp: NOW / 1000 + 900 };

test('jwt: sign then verify gives the claims back, with iat and exp', () => {
  const claims = verifyJwt(make({ sub: 'u1', typ: 'access' }), MOCK_SECRET, { nowMs: NOW + 1000 });
  assert.equal(claims.sub, 'u1');
  assert.equal(claims.typ, 'access');
  assert.equal(claims.iat, NOW / 1000);
  assert.equal(claims.exp, NOW / 1000 + 900);
});

test('jwt: the caller cannot override iat or exp', () => {
  const claims = verifyJwt(make({ sub: 'u1', exp: 9_999_999_999, iat: 1 }), MOCK_SECRET, { nowMs: NOW });
  assert.equal(claims.exp, NOW / 1000 + 900);
  assert.equal(claims.iat, NOW / 1000);
});

test('jwt: expired tokens are refused (exactly at exp, and after)', () => {
  assert.equal(code(() => verifyJwt(make(), MOCK_SECRET, { nowMs: NOW + 900_000 })), 'expired');
  assert.equal(code(() => verifyJwt(make(), MOCK_SECRET, { nowMs: NOW + 5_000_000 })), 'expired');
  assert.equal(verifyJwt(make(), MOCK_SECRET, { nowMs: NOW + 899_000 }).sub, 'u1');
});

test('jwt: a token signed with a different secret is refused', () => {
  const other = signJwt({ sub: 'u1' }, 'MOCK_a_completely_different_secret_value_xyz', { expiresInSec: 900, nowMs: NOW });
  assert.equal(code(() => verifyJwt(other, MOCK_SECRET, { nowMs: NOW })), 'bad_signature');
});

test('jwt: a tampered payload is refused', () => {
  const [h, , s] = make({ sub: 'u1' }).split('.');
  const evil = b64url(JSON.stringify({ sub: 'someone-else', iat: NOW / 1000, exp: NOW / 1000 + 900 }));
  assert.equal(code(() => verifyJwt(`${h}.${evil}.${s}`, MOCK_SECRET, { nowMs: NOW })), 'bad_signature');
});

test('jwt: a tampered signature is refused', () => {
  const token = make();
  const flipped = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
  assert.equal(code(() => verifyJwt(flipped, MOCK_SECRET, { nowMs: NOW })), 'bad_signature');
});

test('jwt: alg "none" is refused, with or without a signature', () => {
  const body = `${b64url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64url(JSON.stringify(goodPayload))}`;
  assert.equal(code(() => verifyJwt(`${body}.`, MOCK_SECRET, { nowMs: NOW })), 'bad_algorithm');
  assert.equal(code(() => verifyJwt(body, MOCK_SECRET, { nowMs: NOW })), 'malformed');
  assert.equal(code(() => verifyJwt(forge({ alg: 'none', typ: 'JWT' }, goodPayload), MOCK_SECRET, { nowMs: NOW })), 'bad_algorithm');
  assert.equal(code(() => verifyJwt(forge({ alg: 'None', typ: 'JWT' }, goodPayload), MOCK_SECRET, { nowMs: NOW })), 'bad_algorithm');
});

test('jwt: any algorithm other than HS256 is refused even when correctly HMAC-signed', () => {
  for (const alg of ['HS512', 'RS256', 'ES256', 'hs256', '']) {
    assert.equal(code(() => verifyJwt(forge({ alg, typ: 'JWT' }, goodPayload), MOCK_SECRET, { nowMs: NOW })), 'bad_algorithm', alg);
  }
});

test('jwt: extra header fields (kid, jku, jwk) are refused', () => {
  for (const extra of [{ kid: 'x' }, { jku: 'https://evil.example' }, { jwk: {} }]) {
    assert.equal(code(() => verifyJwt(forge({ alg: 'HS256', typ: 'JWT', ...extra }, goodPayload), MOCK_SECRET, { nowMs: NOW })), 'bad_algorithm');
  }
});

test('jwt: tokens without exp or iat, or with non-numbers, are refused', () => {
  assert.equal(code(() => verifyJwt(forge({ alg: 'HS256', typ: 'JWT' }, { sub: 'u1', iat: NOW / 1000 }), MOCK_SECRET, { nowMs: NOW })), 'bad_claims');
  assert.equal(code(() => verifyJwt(forge({ alg: 'HS256', typ: 'JWT' }, { sub: 'u1', exp: NOW / 1000 + 9 }), MOCK_SECRET, { nowMs: NOW })), 'bad_claims');
  assert.equal(code(() => verifyJwt(forge({ alg: 'HS256', typ: 'JWT' }, { iat: NOW / 1000, exp: 'never' }), MOCK_SECRET, { nowMs: NOW })), 'bad_claims');
  assert.equal(code(() => verifyJwt(forge({ alg: 'HS256', typ: 'JWT' }, [1, 2]), MOCK_SECRET, { nowMs: NOW })), 'bad_claims');
});

test('jwt: a token "issued" in the future is refused', () => {
  const future = forge({ alg: 'HS256', typ: 'JWT' }, { sub: 'u1', iat: NOW / 1000 + 3600, exp: NOW / 1000 + 7200 });
  assert.equal(code(() => verifyJwt(future, MOCK_SECRET, { nowMs: NOW })), 'not_yet_valid');
});

test('jwt: junk input is refused without throwing anything odd', () => {
  for (const junk of ['', 'abc', 'a.b', 'a.b.c.d', '...', 'a..c', null, undefined, 42, {}, 'x'.repeat(5000), 'a b.c.d', '=.=.=']) {
    assert.notEqual(code(() => verifyJwt(junk, MOCK_SECRET, { nowMs: NOW })), 'no error');
  }
});

test('jwt: short or missing secrets are refused for signing and verifying', () => {
  assert.equal(isUsableSecret('short'), false);
  assert.equal(isUsableSecret(undefined), false);
  assert.equal(isUsableSecret(MOCK_SECRET), true);
  assert.equal(code(() => signJwt({ sub: 'u1' }, 'short', { expiresInSec: 900 })), 'bad_secret');
  assert.equal(code(() => verifyJwt(make(), '', { nowMs: NOW })), 'bad_secret');
  assert.equal(code(() => signJwt({ sub: 'u1' }, MOCK_SECRET, { expiresInSec: 0 })), 'bad_claims');
});

test('jwt: a long secret with hardly any different characters is refused (it must be 32+ random bytes)', () => {
  assert.equal(isUsableSecret('a'.repeat(64)), false);
  assert.equal(isUsableSecret('abababababababababababababababababababab'), false);
  assert.equal(isUsableSecret('1234567'.repeat(8)), false); // 7 different characters
  assert.equal(isUsableSecret('12345678'.repeat(4)), true); // 8: the least this check lets through
  assert.equal(code(() => signJwt({ sub: 'u1' }, 'x'.repeat(40), { expiresInSec: 900 })), 'bad_secret');
  assert.equal(code(() => verifyJwt(make(), 'x'.repeat(40), { nowMs: NOW })), 'bad_secret');
});
