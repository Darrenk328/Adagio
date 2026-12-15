// Checking "Sign in with Apple" and "Sign in with Google" ID tokens.
//
// When someone signs in with Apple or Google, the phone gets a signed token
// from that company and sends it to us. Before believing it we must check:
//   1. it really was signed by Apple / Google (RS256, with their public key,
//      which we download from their "JWKS" address and cache)
//   2. it was made for OUR app ("aud" = our bundle id / client id)
//   3. it came from the right issuer ("iss")
//   4. it hasn't expired ("exp")
//   5. Apple only: the "nonce" inside matches the one our app made for this
//      sign-in, so a token stolen from somewhere else can't be replayed.
//
// Everything that touches the network (fetch) or the clock is passed in, so
// the tests run with a locally made key pair pretending to be the provider.

import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import { b64urlDecode } from './jwt.js';

export const APPLE_ISSUER = 'https://appleid.apple.com';
export const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

const MAX_ID_TOKEN_LENGTH = 8192;
const KEYS_CACHE_MS = 60 * 60 * 1000; // re-download the provider's keys hourly
const KEYS_MIN_REFETCH_MS = 60 * 1000; // ...but never more than once a minute
const CLOCK_LEEWAY_SEC = 60;

export class IdTokenError extends Error {
  /**
   * code: 'not_configured' (we have no audience set, so we can't check anything)
   *     | 'invalid'        (the token is wrong, expired, for another app, ...)
   *     | 'unavailable'    (couldn't download the provider's keys)
   * reason: a short machine word for logs and tests. Never contains the token.
   */
  constructor(code, reason) {
    super(reason);
    this.name = 'IdTokenError';
    this.code = code;
    this.reason = reason;
  }
}

function parseJsonPart(part) {
  const bytes = b64urlDecode(part);
  if (!bytes) return null;
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Downloads and caches a provider's public keys. */
export function createJwksCache({ url, fetch: fetchImpl = globalThis.fetch, now = Date.now }) {
  let keys = null; // Map kid -> KeyObject
  let fetchedAt = -Infinity;
  let inFlight = null;

  async function load() {
    let res;
    try {
      res = await fetchImpl(url);
    } catch {
      throw new IdTokenError('unavailable', 'jwks_fetch_failed');
    }
    if (!res || !res.ok) throw new IdTokenError('unavailable', 'jwks_fetch_failed');
    const body = await res.json().catch(() => null);
    if (!body || !Array.isArray(body.keys)) throw new IdTokenError('unavailable', 'jwks_bad_body');
    const next = new Map();
    for (const jwk of body.keys.slice(0, 20)) {
      // Only RSA signing keys; anything else is ignored.
      if (!jwk || jwk.kty !== 'RSA' || typeof jwk.kid !== 'string' || (jwk.use && jwk.use !== 'sig')) continue;
      if (jwk.alg && jwk.alg !== 'RS256') continue;
      try {
        const key = createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
        // Refuse weak keys outright.
        if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) continue;
        next.set(jwk.kid, key);
      } catch {
        // skip a key we can't read
      }
    }
    keys = next;
    fetchedAt = now();
  }

  function refresh() {
    if (!inFlight) inFlight = load().finally(() => (inFlight = null));
    return inFlight;
  }

  return {
    async get(kid) {
      const age = now() - fetchedAt;
      if (!keys || age > KEYS_CACHE_MS) await refresh();
      if (keys.has(kid)) return keys.get(kid);
      // An unknown key id usually means the provider rotated keys: look
      // again, but not more than once a minute (so junk tokens can't make us
      // hammer Apple / Google).
      if (now() - fetchedAt >= KEYS_MIN_REFETCH_MS) await refresh();
      return keys.get(kid) ?? null;
    },
  };
}

/**
 * The shared RS256 check. Returns the claims or throws IdTokenError('invalid').
 *   issuers   - allowed "iss" values
 *   audiences - allowed "aud" values (ours)
 */
export async function verifyRs256IdToken(token, { jwks, issuers, audiences, now = Date.now }) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_ID_TOKEN_LENGTH) {
    throw new IdTokenError('invalid', 'malformed');
  }
  const parts = token.split('.');
  if (parts.length !== 3) throw new IdTokenError('invalid', 'malformed');
  const header = parseJsonPart(parts[0]);
  // Algorithm pinned: RS256 only. "none", HS256 (using the public key as an
  // HMAC secret) and everything else are refused before any key is fetched.
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 200) {
    throw new IdTokenError('invalid', 'bad_header');
  }
  const signature = b64urlDecode(parts[2]);
  if (!signature) throw new IdTokenError('invalid', 'malformed');

  const key = await jwks.get(header.kid);
  if (!key) throw new IdTokenError('invalid', 'unknown_key');
  const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
  if (!cryptoVerify('RSA-SHA256', signed, key, signature)) throw new IdTokenError('invalid', 'bad_signature');

  // Only now is the payload trusted enough to read.
  const claims = parseJsonPart(parts[1]);
  if (!claims) throw new IdTokenError('invalid', 'malformed');
  if (!issuers.includes(claims.iss)) throw new IdTokenError('invalid', 'bad_issuer');
  // "aud" must be exactly one of ours. (A list is refused: neither Apple nor
  // Google sends one to a phone app, and accepting lists is a known foot-gun.)
  if (typeof claims.aud !== 'string' || !audiences.includes(claims.aud)) throw new IdTokenError('invalid', 'bad_audience');
  const nowSec = Math.floor(now() / 1000);
  if (!Number.isFinite(claims.exp) || nowSec >= claims.exp) throw new IdTokenError('invalid', 'expired');
  if (Number.isFinite(claims.iat) && claims.iat > nowSec + CLOCK_LEEWAY_SEC) throw new IdTokenError('invalid', 'not_yet_valid');
  if (typeof claims.sub !== 'string' || claims.sub === '' || claims.sub.length > 255) throw new IdTokenError('invalid', 'no_subject');
  return claims;
}

function audienceList(value) {
  return String(value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

const isTrue = (v) => v === true || v === 'true';

function cleanEmail(value) {
  return typeof value === 'string' && value.length <= 254 && value.includes('@') ? value.trim().toLowerCase() : null;
}

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Returns verifyAppleIdentityToken(token, nonce) ->
 *   { sub, email (or null), emailVerified }
 *
 * The nonce: the app makes a random string, sends its SHA-256 (hex) to
 * Apple, and sends the ORIGINAL string to us. Apple puts the hash in the
 * token; we hash what the app sent and the two must match.
 */
export function createAppleVerifier({
  fetch: fetchImpl = globalThis.fetch,
  getAudience = () => process.env.APPLE_BUNDLE_ID,
  now = Date.now,
  jwksUrl = APPLE_JWKS_URL,
} = {}) {
  const jwks = createJwksCache({ url: jwksUrl, fetch: fetchImpl, now });
  return async function verifyAppleIdentityToken(token, nonce) {
    const audiences = audienceList(getAudience());
    if (audiences.length === 0) throw new IdTokenError('not_configured', 'no_apple_audience');
    if (typeof nonce !== 'string' || nonce.length < 8 || nonce.length > 256) throw new IdTokenError('invalid', 'bad_nonce');
    const claims = await verifyRs256IdToken(token, { jwks, issuers: [APPLE_ISSUER], audiences, now });
    const expected = createHash('sha256').update(nonce).digest('hex');
    if (typeof claims.nonce !== 'string' || !sameText(claims.nonce, expected)) throw new IdTokenError('invalid', 'bad_nonce');
    return { sub: claims.sub, email: cleanEmail(claims.email), emailVerified: isTrue(claims.email_verified) };
  };
}

/** Returns verifyGoogleIdToken(token) -> { sub, email (or null), emailVerified } */
export function createGoogleVerifier({
  fetch: fetchImpl = globalThis.fetch,
  getAudience = () => process.env.GOOGLE_CLIENT_ID,
  now = Date.now,
  jwksUrl = GOOGLE_JWKS_URL,
} = {}) {
  const jwks = createJwksCache({ url: jwksUrl, fetch: fetchImpl, now });
  return async function verifyGoogleIdToken(token) {
    const audiences = audienceList(getAudience());
    if (audiences.length === 0) throw new IdTokenError('not_configured', 'no_google_audience');
    const claims = await verifyRs256IdToken(token, { jwks, issuers: GOOGLE_ISSUERS, audiences, now });
    return { sub: claims.sub, email: cleanEmail(claims.email), emailVerified: isTrue(claims.email_verified) };
  };
}
