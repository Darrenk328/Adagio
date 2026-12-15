// Password hashing with scrypt (built into Node; no dependency).
//
// A stored hash looks like:  scrypt$<N>$<r>$<p>$<salt>$<hash>
// The cost numbers are stored with every hash so they can be raised later
// without breaking old passwords (see needsRehash).
//
// Rules this file keeps:
//   - a fresh random salt per password
//   - the comparison is constant-time (timingSafeEqual)
//   - "no such user" costs the same time as "wrong password": the caller
//     passes null and we still do a full scrypt against a dummy hash

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Default cost. N = 2^15 uses about 32 MB of memory and takes roughly
 * 50-100 ms per hash on a small server: slow for an attacker guessing
 * billions of passwords, fine for one login.
 */
export const DEFAULT_COST = Object.freeze({ N: 2 ** 15, r: 8, p: 1 });
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
/** Passwords longer than this are refused before hashing (stops giant inputs wasting CPU). */
export const MAX_PASSWORD_LENGTH = 200;
export const MIN_PASSWORD_LENGTH = 8;

function derive(password, salt, { N, r, p }, keyLength = KEY_LENGTH) {
  return new Promise((resolve, reject) => {
    // maxmem: scrypt needs about 128 * N * r bytes; allow double that.
    scrypt(password.normalize('NFKC'), salt, keyLength, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashPassword(password, cost = DEFAULT_COST) {
  if (typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error('password not hashable');
  }
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, cost);
  return `scrypt$${cost.N}$${cost.r}$${cost.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

function parseHash(stored) {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  // Refuse silly cost values so a corrupted row can't make us burn memory.
  const powerOfTwo = Number.isInteger(N) && N >= 2 && N <= 2 ** 20 && (N & (N - 1)) === 0;
  if (!powerOfTwo || !Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 16) return null;
  const salt = Buffer.from(parts[4], 'base64url');
  const key = Buffer.from(parts[5], 'base64url');
  if (salt.length < 8 || key.length < 16) return null;
  return { cost: { N, r, p }, salt, key };
}

// One dummy hash per cost setting, made on first use, so a login for an
// email that doesn't exist still does the same amount of work.
const dummies = new Map();
function dummyHash(cost) {
  const id = `${cost.N}:${cost.r}:${cost.p}`;
  if (!dummies.has(id)) dummies.set(id, hashPassword(randomBytes(24).toString('base64url'), cost));
  return dummies.get(id);
}

/**
 * True only when `password` matches `stored`. Pass stored = null for "this
 * user doesn't exist / has no password": the answer is always false, but it
 * takes just as long.
 */
export async function verifyPassword(password, stored, cost = DEFAULT_COST) {
  const usable = typeof password === 'string' && password.length > 0 && password.length <= MAX_PASSWORD_LENGTH;
  const parsed = parseHash(stored);
  const target = parsed ?? parseHash(await dummyHash(cost));
  const key = await derive(usable ? password : 'x', target.salt, target.cost, target.key.length);
  const same = timingSafeEqual(key, target.key);
  return same && usable && parsed !== null;
}

/** True when a stored hash was made with weaker settings than today's (re-hash it at next login). */
export function needsRehash(stored, cost = DEFAULT_COST) {
  const parsed = parseHash(stored);
  if (!parsed) return true;
  return parsed.cost.N < cost.N || parsed.cost.r < cost.r || parsed.cost.p < cost.p;
}

// A very small list of the passwords attackers try first. Not a full
// dictionary: just enough to stop the worst choices.
const COMMON = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwertyuiop', 'qwerty123',
  'iloveyou', '11111111', '00000000', 'abc12345', 'letmein1', 'adagio123', 'running1', 'football',
]);

/** Returns null when the password is acceptable, or a short reason. */
export function passwordProblem(password, email = '') {
  if (typeof password !== 'string') return 'missing';
  if (password.length < MIN_PASSWORD_LENGTH) return 'too_short';
  if (password.length > MAX_PASSWORD_LENGTH) return 'too_long';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'too_common';
  if (new Set(password).size < 4) return 'too_simple';
  if (email && lower === String(email).toLowerCase()) return 'same_as_email';
  return null;
}
