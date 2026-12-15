// A tiny JSON Web Token helper for Adagio's own access tokens.
//
// Why write our own instead of using a library? The backend is allowed no
// new dependencies, and we only need ONE narrow thing: tokens signed with
// HMAC-SHA256 ("HS256") that we both make and check ourselves. Keeping it
// this narrow is what makes it safe:
//
//   - The algorithm is pinned. We never read the "alg" the token claims and
//     then act on it; the header must be exactly {"alg":"HS256","typ":"JWT"}.
//     That shuts the classic attacks ("alg":"none", or swapping to RS256).
//   - The signature is compared in constant time.
//   - "exp" (expiry) and "iat" (issued at) are required and checked.
//
// NOT for checking Apple / Google tokens: those are RS256 and live in
// idTokens.js.

import { createHmac, timingSafeEqual } from 'node:crypto';

/** Secrets shorter than this are refused (treated as "not configured"). */
export const MIN_SECRET_LENGTH = 32;
/** Secrets with fewer different characters than this are refused too ("aaaa...", "abababab..."). */
export const MIN_SECRET_DISTINCT_CHARS = 8;
/** Longest token we will even look at. Ours are about 300 characters. */
export const MAX_TOKEN_LENGTH = 2048;
/** How far in the future "iat" may be before we call the token bogus (clock drift). */
const IAT_LEEWAY_SEC = 60;

const HEADER = { alg: 'HS256', typ: 'JWT' };
const HEADER_B64 = b64url(JSON.stringify(HEADER));

export class JwtError extends Error {
  /** code: 'malformed' | 'bad_algorithm' | 'bad_signature' | 'expired' | 'not_yet_valid' | 'bad_claims' | 'bad_secret' */
  constructor(code, message = code) {
    super(message);
    this.name = 'JwtError';
    this.code = code;
  }
}

export function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

/** Strict base64url: only the URL-safe alphabet, no padding. Returns a Buffer or null. */
export function b64urlDecode(text) {
  if (typeof text !== 'string' || text === '' || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  return Buffer.from(text, 'base64url');
}

/**
 * The secret MUST be 32 or more RANDOM bytes (for example the output of
 * `openssl rand -base64 48`), not a word or a sentence: anyone who can guess
 * it can sign in as anybody. This check cannot measure randomness; it only
 * refuses the obviously useless: too short, or hardly any different
 * characters. Passing it does not make a secret good.
 */
export function isUsableSecret(secret) {
  return typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH && new Set(secret).size >= MIN_SECRET_DISTINCT_CHARS;
}

function hmac(secret, data) {
  return createHmac('sha256', secret).update(data).digest();
}

/**
 * Make a signed token.
 *   claims       - plain object (e.g. { sub: userId })
 *   secret       - the signing secret (32+ random bytes, see isUsableSecret)
 *   expiresInSec - lifetime in seconds
 *   nowMs        - current time (tests pass their own)
 */
export function signJwt(claims, secret, { expiresInSec, nowMs = Date.now() }) {
  if (!isUsableSecret(secret)) throw new JwtError('bad_secret');
  if (!Number.isInteger(expiresInSec) || expiresInSec <= 0) throw new JwtError('bad_claims');
  const iat = Math.floor(nowMs / 1000);
  // iat / exp go last so a caller can never override them by accident.
  const payload = { ...claims, iat, exp: iat + expiresInSec };
  const body = `${HEADER_B64}.${b64url(JSON.stringify(payload))}`;
  return `${body}.${hmac(secret, body).toString('base64url')}`;
}

/**
 * Check a token and return its claims. Throws JwtError when anything at all
 * is off. Order matters: the signature is checked BEFORE we trust or even
 * parse the payload.
 */
export function verifyJwt(token, secret, { nowMs = Date.now() } = {}) {
  if (!isUsableSecret(secret)) throw new JwtError('bad_secret');
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) throw new JwtError('malformed');
  const parts = token.split('.');
  if (parts.length !== 3) throw new JwtError('malformed');
  const [headerB64, payloadB64, signatureB64] = parts;

  // Pinned header. Parse it (rather than compare text) so a differently
  // ordered but otherwise identical header from our own future code still
  // works, but nothing except HS256 + JWT is accepted, and no extra fields.
  const headerBytes = b64urlDecode(headerB64);
  if (!headerBytes) throw new JwtError('malformed');
  let header;
  try {
    header = JSON.parse(headerBytes.toString('utf8'));
  } catch {
    throw new JwtError('malformed');
  }
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new JwtError('malformed');
  const keys = Object.keys(header).sort().join(',');
  if (header.alg !== 'HS256' || header.typ !== 'JWT' || keys !== 'alg,typ') throw new JwtError('bad_algorithm');

  const given = b64urlDecode(signatureB64);
  const expected = hmac(secret, `${headerB64}.${payloadB64}`);
  if (!given || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new JwtError('bad_signature');
  }

  const payloadBytes = b64urlDecode(payloadB64);
  if (!payloadBytes) throw new JwtError('malformed');
  let claims;
  try {
    claims = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    throw new JwtError('malformed');
  }
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new JwtError('bad_claims');
  if (!Number.isFinite(claims.exp) || !Number.isFinite(claims.iat)) throw new JwtError('bad_claims');
  const nowSec = Math.floor(nowMs / 1000);
  if (claims.iat > nowSec + IAT_LEEWAY_SEC) throw new JwtError('not_yet_valid');
  if (nowSec >= claims.exp) throw new JwtError('expired');
  return claims;
}
