// Helpers for the account + sync tests. No network, no real keys: the
// "provider" below is an RSA key pair made on the spot, and every secret is
// labelled MOCK_.

import { createSign, generateKeyPairSync } from 'node:crypto';
import express from 'express';
import { createAccountRouters } from '../src/routes/account.js';
import { MemoryStore } from '../src/account/stores/index.js';
import { serve } from './helpers.js';

export const MOCK_JWT_SECRET = 'MOCK_jwt_secret_for_tests_only_0123456789abcdef';
/** scrypt at its cheapest, so hundreds of test logins stay fast. */
export const CHEAP_COST = { N: 16, r: 1, p: 1 };
export const MOCK_PASSWORD = 'MOCK-correct-horse-42';

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

/**
 * A pretend Apple / Google: an RSA key pair, the JWKS document a provider
 * would publish for it, and a way to sign ID tokens with it.
 */
export function MOCK_provider({ kid = 'MOCK_KID_1', bits = 2048 } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };
  const provider = {
    kid,
    jwks: { keys: [jwk] },
    fetchCount: 0,
    /** A fetch that only ever answers with this provider's keys. */
    fetch: async () => {
      provider.fetchCount += 1;
      return { ok: true, status: 200, json: async () => provider.jwks };
    },
    sign(claims, { header = {}, key = privateKey } = {}) {
      const head = b64({ alg: 'RS256', kid, typ: 'JWT', ...header });
      const body = b64(claims);
      const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key).toString('base64url');
      return `${head}.${body}.${signature}`;
    },
  };
  return provider;
}

/** A clock tests can move. */
export function fakeClock(start = 1_800_000_000_000) {
  const clock = () => clock.ms;
  clock.ms = start;
  clock.advance = (ms) => (clock.ms += ms);
  return clock;
}

const open = [];
/** Close every server a test file started (call from `after`). */
export const closeAll = () => Promise.all(open.splice(0).map((close) => close()));

/**
 * Builds an app like server.js does, with the account and sync routers and
 * everything outside faked. Returns { call, store, clock, mails, ... }.
 */
export async function startAccountApp(options = {}) {
  const clock = options.now ?? fakeClock();
  const store = 'store' in options ? options.store : new MemoryStore();
  const mails = [];
  const { accountRouter, syncRouter } = createAccountRouters({
    store,
    getStore: options.getStore,
    getSecret: () => ('secret' in options ? options.secret : MOCK_JWT_SECRET),
    verifyAppleIdentityToken: options.verifyApple ?? (async () => ({ sub: 'MOCK_APPLE_SUB', email: 'apple@example.test', emailVerified: true })),
    verifyGoogleIdToken: options.verifyGoogle ?? (async () => ({ sub: 'MOCK_GOOGLE_SUB', email: 'google@example.test', emailVerified: true })),
    sendMail: options.sendMail ?? (async (mail) => void mails.push(mail)),
    now: clock,
    passwordCost: CHEAP_COST,
    rateLimits: options.rateLimits,
    syncLimits: options.syncLimits,
  });
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/account', accountRouter);
  app.use('/sync', syncRouter);
  const server = await serve(app);
  open.push(server.close);

  /** Requests go to our own test server on 127.0.0.1 only. */
  const call = async (method, path, body, token) => {
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  /** Register a user and return their session. */
  const register = async (email = 'runner@example.test', password = MOCK_PASSWORD) => {
    const res = await call('POST', '/account/register', { email, password });
    if (res.status !== 201) throw new Error(`register failed: ${res.status}`);
    return res.body;
  };
  return { call, register, store, clock, mails, close: server.close };
}
