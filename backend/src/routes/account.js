// Adagio's own accounts (mounted at /account) and data sync (mounted at /sync).
//
//   POST   /account/register {email,password}            -> 201 session
//   POST   /account/login    {email,password}            -> 200 session
//   POST   /account/apple    {identityToken,nonce}       -> 200 session (an `email` in the body is ignored)
//   POST   /account/google   {idToken}                   -> 200 session
//   POST   /account/refresh  {refreshToken}              -> 200 session (the old refresh token stops working)
//   POST   /account/logout   {refreshToken}              -> 204
//   POST   /account/forgot   {email}                     -> 202 always
//   POST   /account/reset    {token,password}            -> 204
//   GET    /account/me       (Bearer)                    -> 200 {user}
//   PATCH  /account/me       (Bearer) {displayName}      -> 200 {user}
//   DELETE /account/me       (Bearer)                    -> 204 (user, tokens and synced data all removed)
//
//   GET    /sync/changes?since=<cursor>&collections=runs,settings (Bearer)
//   POST   /sync/push {changes:[{collection,id,updatedAt,deleted,data}]} (Bearer)
//
//   session = { user, accessToken, refreshToken, expiresAt (Unix ms) }
//   user    = { id, email, displayName, providers, createdAt }
//   errors  = 4xx/5xx { error: { code, message } }
//
// SWITCHED OFF BY DEFAULT: until ACCOUNT_JWT_SECRET (32+ characters) and a
// store are configured, every route here answers 503 "not_configured".
//
// Privacy rules kept in this file: emails, passwords and tokens are never
// written to the log and never echoed back in an error message.
//
// THIS IS SIGN-IN CODE THAT NO HUMAN HAS REVIEWED YET. Read
// docs/overnight/notes/own-backend-and-sync.md before switching it on.
//
// BEFORE SWITCHING ON (every line needs a yes):
//   [ ] trust proxy. server.js says `app.set('trust proxy', 1)`: exactly one
//       proxy in front. Check that hop count ON THE REAL HOST (ask it what
//       req.ip is for a request from a known address). Too low and every
//       client shares one rate limit; too high and a client can fake its
//       address with X-Forwarded-For and dodge every per-IP limit here.
//   [ ] Body limit against batch size. server.js accepts 1 MB of JSON per
//       request, but one push may carry 200 changes of up to 512 KB each
//       (SYNC_LIMITS). A push bigger than 1 MB is refused before it reaches
//       this file, so either the app keeps its batches under 1 MB or the
//       two numbers are changed together, on purpose.
//   [ ] No password sign-up until a mail provider AND email verification
//       exist. Today /register takes any address without proof, /forgot
//       sends nothing (noMailProvider), and a password account whose email
//       was never proven is wiped (sessions, other sign-in links, synced
//       data) the first time its owner proves the address. Keep /register
//       unreachable from the app until then.
//   [ ] An adult security review of this file, account/*.js, the stores and
//       schema.sql is still required. Automated review found and fixed
//       problems here; that is not the same thing.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { isUsableSecret, JwtError, signJwt, verifyJwt } from '../account/jwt.js';
import { DEFAULT_COST, hashPassword, needsRehash, passwordProblem, verifyPassword } from '../account/passwords.js';
import { createAppleVerifier, createGoogleVerifier, IdTokenError } from '../account/idTokens.js';
import { createStoreFromEnv, StoreError } from '../account/stores/index.js';

// ---- Numbers worth knowing ----

export const ACCESS_TOKEN_SEC = 15 * 60; // access tokens live 15 minutes
export const REFRESH_TOKEN_MS = 60 * 24 * 60 * 60 * 1000; // refresh tokens live 60 days
export const RESET_TOKEN_MS = 30 * 60 * 1000; // reset links live 30 minutes
/** Deleting an account needs a sign-in (not just a refresh) this recent. */
export const RECENT_LOGIN_MS = 10 * 60 * 1000;
/** Wrong-password tries allowed per email per 15 minutes, from anywhere. */
export const MAX_FAILED_LOGINS = 10;

export const COLLECTIONS = ['runs', 'settings', 'workouts', 'plans'];
export const SYNC_LIMITS = {
  maxChangesPerPush: 200,
  maxRecordBytes: 512 * 1024, // one record (a long run with a GPS route is roughly 150 KB)
  maxRecordsPerUser: 5000, // tombstones count too
  maxBytesPerUser: 50 * 1024 * 1024,
  pageSize: 200,
  pageBytes: 4 * 1024 * 1024,
  /** A phone's clock may run this far ahead; later timestamps are pulled back to this. */
  maxClockSkewMs: 5 * 60 * 1000,
};

/** Requests per client IP per 15 minutes. Tight where guessing would pay off. */
export const DEFAULT_RATE_LIMITS = {
  login: 10,
  register: 10,
  forgot: 5,
  reset: 10,
  provider: 20,
  refresh: 60,
  me: 120,
  sync: 240,
};
const RATE_WINDOW_MS = 15 * 60 * 1000;
/** How often expired refresh / reset tokens are swept out of the store. */
export const PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024; // /account bodies are tiny; an Apple token is ~1 KB

const MESSAGES = {
  invalid_credentials: 'That email and password do not match.',
  email_in_use: 'An account with that email already exists.',
  weak_password: 'Choose a stronger password: at least 8 characters, and not an easy one to guess.',
  invalid_email: 'That does not look like an email address.',
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.',
  requires_recent_login: 'Please sign in again to do this.',
  not_configured: 'Accounts are not switched on yet.',
  unknown: 'Something went wrong. Please try again.',
};

function fail(res, status, code, message = MESSAGES[code]) {
  return res.status(status).json({ error: { code, message } });
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const newToken = () => randomBytes(32).toString('base64url'); // 256 random bits

/** Lower-case, trimmed email, or null when it isn't one. Deliberately simple. */
export function normaliseEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) ? email : null;
}

/** JSON text with object keys sorted, so two equal objects always give equal text. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
    .join(',')}}`;
}

/** What the app is allowed to see of a user. Never the password hash or provider ids. */
export function publicUser(user) {
  return {
    id: user.id,
    // null when Apple hid the email and gave us nothing (the app's AccountUser type expects null, not '').
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    providers: [...(user.providers ?? [])],
    createdAt: user.createdAt,
  };
}

/** The default mailer: there is no mail provider yet, so nothing is sent. No address, no token in the log. */
export async function noMailProvider() {
  console.warn('[account] reset email not sent: no mail provider configured');
}

/**
 * What a client is counted under for the per-IP limits.
 *   IPv4                 -> the address
 *   IPv4 written as IPv6 ("::ffff:1.2.3.4") -> the same plain IPv4 address
 *   IPv6                 -> its /64. One home or phone line is handed a
 *                           whole /64 (18 million million million addresses),
 *                           so counting per full address would let one
 *                           person have a fresh allowance for every request.
 */
export function rateLimitKey(ip) {
  if (typeof ip !== 'string' || ip === '') return 'unknown';
  const address = ip.trim().toLowerCase().split('%')[0]; // "%eth0" style zone ids are not part of the address
  if (isIP(address) !== 6) return address;

  // Spell the address out as 8 numbers (16 bits each).
  let text = address;
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    // Dotted IPv4 at the end ("::ffff:1.2.3.4"): turn it into two groups.
    const [a, b, c, d] = tail.split('.').map(Number);
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest] = text.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = rest === undefined || rest === '' ? [] : rest.split(':');
  const zeros = rest === undefined ? [] : new Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  const groups = [...left, ...zeros, ...right].map((g) => parseInt(g, 16));
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g))) return address;

  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
  }
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(':')}::/64`;
}

/** A rate limiter that answers in this API's error shape. */
export function makeLimiter(limit, windowMs = RATE_WINDOW_MS) {
  return rateLimit({
    windowMs,
    limit,
    keyGenerator: (req) => rateLimitKey(req.ip),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: MESSAGES.rate_limited } },
  });
}

/**
 * Counts wrong-password tries per email (hashed, in memory), so one account
 * can't be guessed at from many IP addresses. Forgotten on restart.
 */
export function createFailedLoginCounter({ max = MAX_FAILED_LOGINS, windowMs = RATE_WINDOW_MS, maxEntries = 10_000 } = {}) {
  const entries = new Map(); // sha256(email) -> { count, resetAt }
  const live = (key, now) => {
    const entry = entries.get(key);
    if (entry && entry.resetAt <= now) entries.delete(key);
    return entries.get(key);
  };
  return {
    blocked: (email, now) => (live(sha256(email), now)?.count ?? 0) >= max,
    fail(email, now) {
      const key = sha256(email);
      const entry = live(key, now) ?? { count: 0, resetAt: now + windowMs };
      entry.count += 1;
      entries.delete(key);
      entries.set(key, entry);
      // Bounded: drop the oldest entry rather than grow without limit.
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    },
    clear: (email) => entries.delete(sha256(email)),
  };
}

/**
 * Builds both routers. Everything that touches the outside world can be
 * swapped (tests pass fakes):
 *   store / getStore   - an AccountStore, or an async function returning one (null = not configured)
 *   getSecret          - returns the JWT signing secret (default: ACCOUNT_JWT_SECRET)
 *   verifyAppleIdentityToken(token, nonce), verifyGoogleIdToken(token)
 *   sendMail({ to, token, expiresAt }) - sends the password reset email
 *   now                - clock, Unix ms
 *   passwordCost       - scrypt cost (tests use a cheap one to stay fast)
 *   rateLimits         - overrides for DEFAULT_RATE_LIMITS
 *   purgeIntervalMs    - how often expired tokens are swept (0 = never)
 */
export function createAccountRouters({
  store,
  getStore,
  getSecret = () => process.env.ACCOUNT_JWT_SECRET,
  verifyAppleIdentityToken = createAppleVerifier(),
  verifyGoogleIdToken = createGoogleVerifier(),
  sendMail = noMailProvider,
  now = Date.now,
  passwordCost = DEFAULT_COST,
  rateLimits = {},
  syncLimits = {},
  purgeIntervalMs = PURGE_INTERVAL_MS,
} = {}) {
  const limits = { ...DEFAULT_RATE_LIMITS, ...rateLimits };
  const sync = { ...SYNC_LIMITS, ...syncLimits };
  const failedLogins = createFailedLoginCounter();

  // The store is made on the first request, not at import time, so starting
  // the server with nothing configured does nothing new at all.
  let storePromise = null;
  const resolveStore = () => {
    if (store) return Promise.resolve(store);
    if (!storePromise) storePromise = Promise.resolve((getStore ?? createStoreFromEnv)()).catch(() => null);
    return storePromise;
  };

  // Housekeeping: expired refresh and reset tokens are swept out now and
  // then. The timer is only started by the first request that finds
  // everything configured (so: never while the feature is switched off), and
  // it is unref'd, so it never keeps the process (or a test run) alive.
  let purgeTimer = null;
  function startHousekeeping(s) {
    if (purgeTimer || !(purgeIntervalMs > 0) || typeof s.purgeExpired !== 'function') return;
    purgeTimer = setInterval(() => {
      Promise.resolve()
        .then(() => s.purgeExpired(now()))
        .catch((err) => console.error(`[account] purge error: ${err?.name ?? 'Error'} ${err?.code ?? ''}`.trim()));
    }, purgeIntervalMs);
    purgeTimer.unref?.();
  }
  function stopHousekeeping() {
    if (purgeTimer) clearInterval(purgeTimer);
    purgeTimer = null;
  }

  // ---- shared middleware ----

  /** 503 until a secret and a store exist. Runs first on every route. */
  async function requireConfigured(req, res, next) {
    if (!isUsableSecret(getSecret())) return fail(res, 503, 'not_configured');
    const s = await resolveStore();
    if (!s || !s.isConfigured()) return fail(res, 503, 'not_configured');
    req.accountStore = s;
    startHousekeeping(s);
    next();
  }

  /**
   * Every access token carries the user's `tokensNotBefore` as it was when
   * the token was made (claim "tnb", 0 = never set). A password reset or an
   * account takeover moves that value, so every token made before it stops
   * matching, however close in time the two were. (The token's own "iat" is
   * in whole seconds, which is too coarse to tell "just before the reset"
   * from "just after".)
   */
  const tokenEpoch = (user) => user.tokensNotBefore ?? 0;
  /** The next `tokensNotBefore`: now, but always different from the current one. */
  const nextTokensNotBefore = (user, nowMs) => Math.max(nowMs, tokenEpoch(user) + 1);

  function smallBody(req, res, next) {
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return fail(res, 413, 'unknown', 'That request is too large.');
    if (req.body !== undefined && (req.body === null || typeof req.body !== 'object' || Array.isArray(req.body))) {
      return fail(res, 400, 'unknown', 'Bad request.');
    }
    next();
  }

  /** Checks "Authorization: Bearer <access token>" and loads the user. */
  async function requireUser(req, res, next) {
    try {
      const header = req.headers.authorization;
      const match = typeof header === 'string' ? /^Bearer ([A-Za-z0-9._-]+)$/.exec(header) : null;
      if (!match) return fail(res, 401, 'invalid_credentials', 'Please sign in.');
      let claims;
      try {
        claims = verifyJwt(match[1], getSecret(), { nowMs: now() });
      } catch (err) {
        if (err instanceof JwtError) return fail(res, 401, 'invalid_credentials', 'Please sign in again.');
        throw err;
      }
      if (claims.typ !== 'access' || claims.iss !== 'adagio' || typeof claims.sub !== 'string') {
        return fail(res, 401, 'invalid_credentials', 'Please sign in again.');
      }
      const user = await req.accountStore.getUserById(claims.sub);
      // Deleted account, or tokens made before a password reset: no longer good.
      // The "tnb" test is the exact one; the time test stays as a second lock.
      if (!user || (claims.tnb ?? 0) !== tokenEpoch(user) || (claims.iat + 1) * 1000 <= tokenEpoch(user)) {
        return fail(res, 401, 'invalid_credentials', 'Please sign in again.');
      }
      req.user = user;
      req.authTime = Number.isFinite(claims.auth_time) ? claims.auth_time : 0;
      next();
    } catch (err) {
      oops(res, 'auth', err);
    }
  }

  /** Unexpected failure: log what kind (never the request), answer generically. */
  function oops(res, where, err) {
    console.error(`[account] ${where} error: ${err?.name ?? 'Error'} ${err?.code ?? ''}`.trim());
    if (!res.headersSent) fail(res, 500, 'unknown');
  }

  /** Wraps a handler so a thrown error becomes a tidy 500. */
  const route = (where, handler) => async (req, res) => {
    try {
      await handler(req, res, req.accountStore);
    } catch (err) {
      oops(res, where, err);
    }
  };

  /** Makes an access token + a refresh token for this user. */
  async function issueSession(s, user, { familyId = randomUUID(), authTime } = {}) {
    const nowMs = now();
    const loginAt = authTime ?? nowMs;
    const accessToken = signJwt({ sub: user.id, typ: 'access', iss: 'adagio', auth_time: loginAt, tnb: tokenEpoch(user) }, getSecret(), {
      expiresInSec: ACCESS_TOKEN_SEC,
      nowMs,
    });
    const refreshToken = newToken();
    await s.insertRefreshToken({
      hash: sha256(refreshToken),
      userId: user.id,
      familyId,
      authTime: loginAt,
      createdAt: nowMs,
      expiresAt: nowMs + REFRESH_TOKEN_MS,
    });
    return {
      user: publicUser(user),
      accessToken,
      refreshToken,
      expiresAt: (Math.floor(nowMs / 1000) + ACCESS_TOKEN_SEC) * 1000,
    };
  }

  // =====================================================================
  // /account
  // =====================================================================
  const account = Router();
  account.use(requireConfigured, smallBody);

  account.post(
    '/register',
    makeLimiter(limits.register),
    route('register', async (req, res, s) => {
      const email = normaliseEmail(req.body?.email);
      if (!email) return fail(res, 400, 'invalid_email');
      const password = req.body?.password;
      if (passwordProblem(password, email)) return fail(res, 400, 'weak_password');
      const passwordHash = await hashPassword(password, passwordCost);
      let user;
      try {
        user = await s.createUser({
          id: randomUUID(),
          email,
          passwordHash,
          displayName: null,
          providers: ['email'],
          appleSub: null,
          googleSub: null,
          // We have never sent this address an email, so we don't know it's theirs yet.
          emailVerified: false,
          tokensNotBefore: null,
          createdAt: now(),
        });
      } catch (err) {
        if (err instanceof StoreError && err.code === 'email_in_use') return fail(res, 409, 'email_in_use');
        throw err;
      }
      res.status(201).json(await issueSession(s, user));
    }),
  );

  account.post(
    '/login',
    makeLimiter(limits.login),
    route('login', async (req, res, s) => {
      const email = normaliseEmail(req.body?.email);
      const password = req.body?.password;
      const nowMs = now();
      if (email && failedLogins.blocked(email, nowMs)) return fail(res, 429, 'rate_limited');
      const user = email ? await s.getUserByEmail(email) : null;
      // Always do the full password check, even with no such user, so the
      // answer takes the same time and says the same thing either way.
      const ok = await verifyPassword(password, user?.passwordHash ?? null, passwordCost);
      if (!ok || !user) {
        if (email) failedLogins.fail(email, nowMs);
        return fail(res, 401, 'invalid_credentials');
      }
      failedLogins.clear(email);
      if (needsRehash(user.passwordHash, passwordCost)) {
        await s.updateUser(user.id, { passwordHash: await hashPassword(password, passwordCost) });
      }
      res.json(await issueSession(s, user));
    }),
  );

  /**
   * Shared by Apple and Google once the token has been checked.
   * `verified` = { sub, email, emailVerified }.
   */
  async function providerSignIn(s, provider, verified, attempt = 0) {
    const subField = provider === 'apple' ? 'appleSub' : 'googleSub';
    const user = await s.getUserByProviderSub(provider, verified.sub);
    if (user) return user;

    // The ONLY email this function ever stores or matches on is one the
    // checked token itself marks as verified. An email typed into the
    // request, or one the provider did not vouch for, is thrown away: kept,
    // it would let a stranger park an account on somebody else's address
    // and wait for the real owner to be joined into it.
    const provenEmail = verified.emailVerified && verified.email ? verified.email : null;
    try {
      const existing = provenEmail ? await s.getUserByEmail(provenEmail) : null;
      if (existing) {
        // Same email, and Apple/Google vouch that this person owns it: join the two.
        let base = existing;
        if (!existing.emailVerified) {
          // Nobody ever proved that address for the existing account, so
          // whoever made it may be a stranger. Before the real owner is let
          // in, everything the stranger could still hold is removed: the
          // password, the other sign-in links, every session, and the
          // synced records (which the owner never put there).
          base = await s.updateUser(existing.id, {
            passwordHash: null,
            appleSub: null,
            googleSub: null,
            providers: [],
            tokensNotBefore: nextTokensNotBefore(existing, now()),
          });
          await s.revokeAllRefreshTokens(existing.id);
          await s.deleteAllRecords(existing.id);
        }
        const joined =
          base &&
          (await s.updateUser(existing.id, {
            [subField]: verified.sub,
            emailVerified: true,
            providers: [...base.providers.filter((p) => p !== provider), provider],
          }));
        if (joined) return joined;
        // The account vanished while we worked (deleted on another device): start again.
        if (attempt < 2) return providerSignIn(s, provider, verified, attempt + 1);
        throw new Error('provider sign-in could not settle');
      }

      // A new person.
      return await s.createUser({
        id: randomUUID(),
        email: provenEmail,
        passwordHash: null,
        displayName: null,
        providers: [provider],
        appleSub: null,
        googleSub: null,
        emailVerified: Boolean(provenEmail),
        tokensNotBefore: null,
        createdAt: now(),
        [subField]: verified.sub,
      });
    } catch (err) {
      // Lost a race: another request (the same person tapping twice, or two
      // phones) made the account for this provider id, or took this email,
      // between our look and our write. Looking again finds what it made.
      const raced = err instanceof StoreError && (err.code === 'provider_in_use' || err.code === 'email_in_use');
      if (raced && attempt < 2) return providerSignIn(s, provider, verified, attempt + 1);
      throw err;
    }
  }

  /** Turns a token-check failure into the right answer. Returns true when it handled it. */
  function idTokenFailure(res, err) {
    if (!(err instanceof IdTokenError)) return false;
    if (err.code === 'not_configured') fail(res, 503, 'not_configured', 'This way of signing in is not switched on yet.');
    else if (err.code === 'unavailable') fail(res, 503, 'unknown', 'Could not reach the sign-in service. Please try again.');
    else fail(res, 401, 'invalid_credentials', 'That sign-in could not be checked. Please try again.');
    return true;
  }

  account.post(
    '/apple',
    makeLimiter(limits.provider),
    route('apple', async (req, res, s) => {
      // An `email` in the body (older app builds send one) is deliberately not read.
      const { identityToken, nonce } = req.body ?? {};
      if (typeof identityToken !== 'string' || typeof nonce !== 'string') return fail(res, 400, 'unknown', 'Bad request.');
      let verified;
      try {
        verified = await verifyAppleIdentityToken(identityToken, nonce);
      } catch (err) {
        if (idTokenFailure(res, err)) return;
        throw err;
      }
      const user = await providerSignIn(s, 'apple', verified);
      res.json(await issueSession(s, user));
    }),
  );

  account.post(
    '/google',
    makeLimiter(limits.provider),
    route('google', async (req, res, s) => {
      const { idToken } = req.body ?? {};
      if (typeof idToken !== 'string') return fail(res, 400, 'unknown', 'Bad request.');
      let verified;
      try {
        verified = await verifyGoogleIdToken(idToken);
      } catch (err) {
        if (idTokenFailure(res, err)) return;
        throw err;
      }
      const user = await providerSignIn(s, 'google', verified);
      res.json(await issueSession(s, user));
    }),
  );

  account.post(
    '/refresh',
    makeLimiter(limits.refresh),
    route('refresh', async (req, res, s) => {
      const token = req.body?.refreshToken;
      const denied = () => fail(res, 401, 'invalid_credentials', 'Please sign in again.');
      if (typeof token !== 'string' || token.length < 20 || token.length > 200) return denied();
      const hash = sha256(token);
      const row = await s.getRefreshToken(hash);
      const nowMs = now();
      if (!row || row.revoked || row.expiresAt <= nowMs) return denied();
      // Each refresh token works once. If one turns up a second time,
      // somebody has a copy they shouldn't: end the whole chain of tokens
      // from that sign-in, so both the thief and the real phone must sign in again.
      const first = await s.useRefreshToken(hash, nowMs);
      if (!first) {
        await s.revokeRefreshFamily(row.familyId);
        console.warn('[account] refresh token reuse detected: session family revoked');
        return denied();
      }
      const user = await s.getUserById(row.userId);
      if (!user) return denied();
      // A refresh token from before a password reset is dead even if the
      // reset has not got round to revoking it yet.
      if (row.createdAt < tokenEpoch(user)) {
        await s.revokeRefreshFamily(row.familyId);
        return denied();
      }
      const session = await issueSession(s, user, { familyId: row.familyId, authTime: row.authTime });
      // A reset can land while this request is half way through. Look once
      // more AFTER the new refresh token is saved: a reset moves
      // tokensNotBefore before it revokes, so either it revoked our new
      // token, or we see the move here and take the token back ourselves.
      const after = await s.getUserById(row.userId);
      if (!after || tokenEpoch(after) !== tokenEpoch(user)) {
        await s.revokeRefreshFamily(row.familyId);
        return denied();
      }
      res.json(session);
    }),
  );

  account.post(
    '/logout',
    makeLimiter(limits.refresh),
    route('logout', async (req, res, s) => {
      const token = req.body?.refreshToken;
      if (typeof token === 'string' && token.length <= 200) {
        const row = await s.getRefreshToken(sha256(token));
        if (row) await s.revokeRefreshFamily(row.familyId);
      }
      // Always 204: signing out can't fail from the app's point of view.
      res.status(204).end();
    }),
  );

  account.post(
    '/forgot',
    makeLimiter(limits.forgot),
    route('forgot', async (req, res, s) => {
      const email = normaliseEmail(req.body?.email);
      const user = email ? await s.getUserByEmail(email) : null;
      if (user) {
        const token = newToken();
        const expiresAt = now() + RESET_TOKEN_MS;
        await s.insertResetToken({ hash: sha256(token), userId: user.id, expiresAt });
        // Not awaited: the answer must not take longer (or fail) because an
        // account exists. The log line has no address in it.
        Promise.resolve()
          .then(() => sendMail({ to: user.email, token, expiresAt }))
          .catch(() => console.error('[account] reset email could not be sent'));
      }
      // The same answer whether or not the email has an account.
      res.status(202).json({});
    }),
  );

  account.post(
    '/reset',
    makeLimiter(limits.reset),
    route('reset', async (req, res, s) => {
      const { token, password } = req.body ?? {};
      const badToken = () => fail(res, 400, 'invalid_credentials', 'That reset link has expired or was already used. Ask for a new one.');
      if (typeof token !== 'string' || token.length < 20 || token.length > 200) return badToken();
      // Check the password BEFORE using up the token, so a too-weak password
      // doesn't cost the person their reset link.
      if (passwordProblem(password)) return fail(res, 400, 'weak_password');
      const nowMs = now();
      const userId = await s.consumeResetToken(sha256(token), nowMs);
      const user = userId ? await s.getUserById(userId) : null;
      if (!user) return badToken();
      if (passwordProblem(password, user.email)) return fail(res, 400, 'weak_password');
      // If this address was never proven before, the account may have been
      // set up by a stranger using it. The person holding the reset email is
      // the owner: the stranger's other sign-in links and synced records go.
      const takeover = !user.emailVerified;
      await s.updateUser(user.id, {
        passwordHash: await hashPassword(password, passwordCost),
        providers: takeover ? ['email'] : [...new Set([...user.providers, 'email'])],
        ...(takeover ? { appleSub: null, googleSub: null } : {}),
        emailVerified: true, // they received our email, so the address is theirs
        tokensNotBefore: nextTokensNotBefore(user, nowMs),
      });
      // A reset signs every device out.
      await s.revokeAllRefreshTokens(user.id);
      if (takeover) await s.deleteAllRecords(user.id);
      if (user.email) failedLogins.clear(user.email);
      res.status(204).end();
    }),
  );

  const meLimiter = makeLimiter(limits.me);

  account.get(
    '/me',
    meLimiter,
    requireUser,
    route('me', async (req, res) => {
      res.json({ user: publicUser(req.user) });
    }),
  );

  account.patch(
    '/me',
    meLimiter,
    requireUser,
    route('me', async (req, res, s) => {
      const raw = req.body?.displayName;
      if (typeof raw !== 'string' || raw.length > 200) return fail(res, 400, 'unknown', 'Bad request.');
      // Strip control characters, squeeze spaces. An empty name clears it.
      // eslint-disable-next-line no-control-regex
      const name = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
      if (name.length > 50) return fail(res, 400, 'unknown', 'That name is too long (50 characters at most).');
      const user = await s.updateUser(req.user.id, { displayName: name === '' ? null : name });
      res.json({ user: publicUser(user) });
    }),
  );

  account.delete(
    '/me',
    meLimiter,
    requireUser,
    route('delete', async (req, res, s) => {
      // Deleting is forever, so a stolen phone with an old session must not
      // be enough: the person has to have signed in within the last few minutes.
      if (now() - req.authTime > RECENT_LOGIN_MS) return fail(res, 403, 'requires_recent_login');
      await s.deleteUser(req.user.id);
      console.log('[account] account deleted'); // no id, no email
      res.status(204).end();
    }),
  );

  // =====================================================================
  // /sync
  // =====================================================================
  const syncRouter = Router();
  syncRouter.use(requireConfigured, makeLimiter(limits.sync), requireUser);

  const envelope = (row) => ({ collection: row.collection, id: row.id, updatedAt: row.updatedAt, deleted: row.deleted, data: row.data });

  /** The cursor is the server's write counter, sent as text. Returns null when it's not one. */
  function parseCursor(value) {
    if (value === undefined || value === '') return 0;
    if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) return null;
    return Number(value);
  }

  syncRouter.get(
    '/changes',
    route('sync changes', async (req, res, s) => {
      const since = parseCursor(req.query.since);
      if (since === null) return fail(res, 400, 'unknown', 'Bad cursor.');
      let collections = COLLECTIONS;
      if (req.query.collections !== undefined) {
        if (typeof req.query.collections !== 'string' || req.query.collections.length > 200) return fail(res, 400, 'unknown', 'Bad request.');
        collections = [...new Set(req.query.collections.split(',').map((c) => c.trim()).filter(Boolean))];
        if (collections.length === 0 || !collections.every((c) => COLLECTIONS.includes(c))) {
          return fail(res, 400, 'unknown', 'Unknown collection.');
        }
      }
      const { records, hasMore } = await s.listChanges(req.user.id, {
        since,
        collections,
        limit: sync.pageSize,
        maxBytes: sync.pageBytes,
      });
      // The cursor is the last record sent (or unchanged when there was nothing new).
      const cursor = records.length > 0 ? records[records.length - 1].seq : since;
      res.json({ changes: records.map(envelope), cursor: String(cursor), hasMore });
    }),
  );

  const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

  /**
   * True when any string (or object key) inside holds text a Postgres jsonb
   * column refuses: a NUL character, or half of a surrogate pair on its own.
   */
  function hasUnstorableText(value) {
    if (typeof value === 'string') return value.includes('\u0000') || !value.isWellFormed();
    if (value === null || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some(hasUnstorableText);
    return Object.entries(value).some(([key, inner]) => hasUnstorableText(key) || hasUnstorableText(inner));
  }

  syncRouter.post(
    '/push',
    route('sync push', async (req, res, s) => {
      const changes = req.body?.changes;
      if (!Array.isArray(changes)) return fail(res, 400, 'unknown', 'Bad request.');
      if (changes.length > sync.maxChangesPerPush) return fail(res, 413, 'unknown', 'Too many changes in one request.');

      const userId = req.user.id;
      const nowMs = now();
      const usage = await s.getUsage(userId);
      const accepted = [];
      const acceptedRecords = [];
      const rejected = [];

      for (const change of changes) {
        // Echo back only values that passed validation (never raw input).
        const id = typeof change?.id === 'string' && ID_PATTERN.test(change.id) ? change.id : null;
        const collection = COLLECTIONS.includes(change?.collection) ? change.collection : null;
        const reject = (reason, server) => rejected.push({ id, collection, reason, ...(server ? { server: envelope(server) } : {}) });

        const deleted = change?.deleted;
        const data = deleted === true ? null : change?.data;
        const shapeOk =
          id !== null &&
          collection !== null &&
          Number.isSafeInteger(change.updatedAt) &&
          change.updatedAt > 0 &&
          typeof deleted === 'boolean' &&
          (deleted || (data !== null && typeof data === 'object' && !Array.isArray(data)));
        if (!shapeOk || hasUnstorableText(data)) {
          reject('invalid');
          continue;
        }
        const text = data === null ? '' : stableStringify(data);
        const bytes = Buffer.byteLength(text);
        if (bytes > sync.maxRecordBytes) {
          reject('too_large');
          continue;
        }
        // Clock-skew guard: a phone whose clock is set to next year must not
        // win every argument until next year.
        const updatedAt = Math.min(change.updatedAt, nowMs + sync.maxClockSkewMs);

        // From here on the store is involved. If it fails for ONE record,
        // that record is reported as rejected ("error") and the rest of the
        // batch carries on: a 500 here would throw away the answer for the
        // changes already saved, and the app would send the lot again, for ever.
        try {
          const existing = await s.getRecord(userId, collection, id);
          if (existing) {
            const same = existing.deleted === deleted && (deleted || stableStringify(existing.data) === text);
            if (existing.updatedAt > updatedAt) {
              // Last writer wins, and the server's copy was written later.
              reject('stale', existing);
              continue;
            }
            if (existing.updatedAt === updatedAt) {
              if (same) {
                // Sent twice (a retry after a lost answer): fine, nothing to do.
                accepted.push(id);
                acceptedRecords.push({ collection, id, updatedAt });
                continue;
              }
              // Exact tie with different contents: a delete beats an edit,
              // otherwise the copy already on the server stays.
              if (!(deleted && !existing.deleted)) {
                reject('conflict', existing);
                continue;
              }
            }
          }
          const newCount = usage.count + (existing ? 0 : 1);
          const newBytes = usage.bytes - (existing?.bytes ?? 0) + bytes;
          // Changing or deleting a record that is already here never adds to
          // the count, and a delete never adds bytes. But a "delete" for an id
          // the server has never seen would store a brand-new tombstone, so it
          // counts like any other new record.
          const overCount = !existing && newCount > sync.maxRecordsPerUser;
          const overBytes = !deleted && newBytes > sync.maxBytesPerUser;
          if (overCount || overBytes) {
            reject('quota');
            continue;
          }
          await s.putRecord(userId, { collection, id, updatedAt, deleted, data, bytes });
          usage.count = newCount;
          usage.bytes = newBytes;
          accepted.push(id);
          acceptedRecords.push({ collection, id, updatedAt });
        } catch (err) {
          console.error(`[account] sync push record error: ${err?.name ?? 'Error'} ${err?.code ?? ''}`.trim());
          reject('error');
        }
      }

      res.json({ accepted, acceptedRecords, rejected, cursor: String(await s.getMaxSeq(userId)) });
    }),
  );

  return { accountRouter: account, syncRouter, stopHousekeeping };
}

// The routers server.js mounts. Built from the environment; inert (503)
// until ACCOUNT_JWT_SECRET and a store are configured.
const defaults = createAccountRouters();
export const accountRouter = defaults.accountRouter;
export const syncRouter = defaults.syncRouter;
