/**
 * MOCK account backend. NOT a real account system.
 *
 * It behaves like a real one (sign up, sign in, refresh, sign out, edit,
 * delete) but everything lives on this phone, in the store you pass in
 * (the keychain in the app, memory in tests). Nothing is sent anywhere, no
 * email is ever sent, and an "account" made here does not exist on any other
 * device. It is here so the screens and the app flow can be built and tried
 * before a real backend is chosen.
 *
 * Even though it is a mock, it never stores a plain password: it stores a
 * random salt and a salted, repeated SHA-256 hash.
 *
 * Tokens all start with "MOCK_" so they can never be mistaken for real ones.
 */
import {
  accountError,
  type AccountBackend,
  type AccountProviderId,
  type AccountSession,
  type AccountUser,
  type AppleCredential,
  type GoogleCredential,
  type KeyValueStore,
} from './types';
import { sha256Hex } from './sha256';
import { assertValidSignUp, cleanDisplayName, displayNameProblem, emailProblem, normaliseEmail } from './validation';

export const MOCK_STORE_KEY = 'adagio_MOCK_account_users';
export const MOCK_TOKEN_LIFETIME_MS = 60 * 60 * 1000;
const HASH_ROUNDS = 500;
const MAX_REFRESH_TOKENS_PER_USER = 5;

type MockUserRecord = {
  user: AccountUser;
  /** Both null for accounts made with Apple / Google only. */
  salt: string | null;
  passwordHash: string | null;
  appleSub: string | null;
  googleSub: string | null;
  /** Refresh tokens that still work. Each is used once, then replaced. */
  refreshTokens: string[];
};

type MockDb = { version: 1; nextId: number; secret: string; users: MockUserRecord[] };

export type MockBackendOptions = {
  store: KeyValueStore;
  /** Clock, in epoch ms. Tests pass a fake one. */
  now?: () => number;
  /** Returns a fresh random hex string. Tests pass a counter so runs repeat exactly. */
  randomHex?: () => string;
  tokenLifetimeMs?: number;
  /** Pretend the network is slow, so loading states can be seen in the app. */
  latencyMs?: number;
};

export type MockBackend = AccountBackend & {
  readonly id: 'mock';
  /** Test/debug helpers. Not part of AccountBackend. */
  debug: {
    userCount(): Promise<number>;
    rawStore(): Promise<string | null>;
    /** Emails that "would have been sent" a reset link (existing accounts only). */
    resetEmailsSent(): string[];
    wipe(): Promise<void>;
  };
};

/** The mock's password hash: salted SHA-256, repeated. Exported for tests. */
export function mockPasswordHash(password: string, salt: string): string {
  let hash = sha256Hex(`${salt}:${password}`);
  for (let i = 1; i < HASH_ROUNDS; i++) hash = sha256Hex(`${salt}:${hash}`);
  return hash;
}

function defaultRandomHex(): string {
  // Math.random is fine for a MOCK. A real backend must use a secure random source.
  let out = '';
  for (let i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

export function createMockBackend(options: MockBackendOptions): MockBackend {
  const { store } = options;
  const now = options.now ?? (() => Date.now());
  const randomHex = options.randomHex ?? defaultRandomHex;
  const lifetime = options.tokenLifetimeMs ?? MOCK_TOKEN_LIFETIME_MS;
  const latencyMs = options.latencyMs ?? 0;
  const resetEmails: string[] = [];

  // One operation at a time, so two calls can never overwrite each other's save.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.then(async () => {
      if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
      return work();
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function load(): Promise<MockDb> {
    const raw = await store.getItem(MOCK_STORE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as MockDb;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.users)) return parsed;
      } catch {
        // Unreadable mock data: start again. Nothing real is lost.
      }
    }
    return { version: 1, nextId: 1, secret: randomHex(), users: [] };
  }

  async function save(db: MockDb): Promise<void> {
    await store.setItem(MOCK_STORE_KEY, JSON.stringify(db));
  }

  function sign(db: MockDb, userId: string, expiresAt: number): string {
    return sha256Hex(`${db.secret}|${userId}|${expiresAt}`).slice(0, 24);
  }

  function issue(db: MockDb, record: MockUserRecord): AccountSession {
    const expiresAt = now() + lifetime;
    const refreshToken = `MOCK_refresh.${randomHex()}`;
    record.refreshTokens = [...record.refreshTokens, refreshToken].slice(-MAX_REFRESH_TOKENS_PER_USER);
    return {
      user: { ...record.user, providers: [...record.user.providers] },
      accessToken: `MOCK_access.${record.user.id}.${expiresAt}.${sign(db, record.user.id, expiresAt)}`,
      refreshToken,
      expiresAt,
    };
  }

  /** Find who an access token belongs to, or throw. Works like checking a real signed token. */
  function authorise(db: MockDb, session: AccountSession): MockUserRecord {
    const parts = session.accessToken.split('.');
    const expired = accountError('invalid_credentials', 'Your sign-in has expired. Please sign in again.');
    if (parts.length !== 4 || parts[0] !== 'MOCK_access') throw expired;
    const [, userId, expiresText, signature] = parts;
    const expiresAt = Number(expiresText);
    if (!Number.isFinite(expiresAt) || sign(db, userId, expiresAt) !== signature) throw expired;
    if (expiresAt <= now()) throw expired;
    const record = db.users.find((u) => u.user.id === userId);
    if (!record) throw accountError('invalid_credentials', 'This account no longer exists.');
    return record;
  }

  function newRecord(db: MockDb, email: string | null, provider: AccountProviderId): MockUserRecord {
    const record: MockUserRecord = {
      user: { id: `MOCK_user_${db.nextId}`, email, displayName: null, providers: [provider], createdAt: now() },
      salt: null,
      passwordHash: null,
      appleSub: null,
      googleSub: null,
      refreshTokens: [],
    };
    db.nextId += 1;
    db.users.push(record);
    return record;
  }

  function addProvider(record: MockUserRecord, provider: AccountProviderId): void {
    if (!record.user.providers.includes(provider)) record.user.providers.push(provider);
  }

  const byEmail = (db: MockDb, email: string | null) =>
    email ? db.users.find((u) => u.user.email !== null && u.user.email === email) : undefined;

  /**
   * Mock ID tokens look like "MOCK_apple_<id>" or "MOCK_google_<id>:<email>".
   * Anything else still works: we use a hash of the token as the id.
   */
  function parseMockIdToken(token: string, prefix: string): { sub: string; email: string | null } {
    if (token.startsWith(prefix)) {
      const rest = token.slice(prefix.length);
      const colon = rest.indexOf(':');
      const sub = colon === -1 ? rest : rest.slice(0, colon);
      const email = colon === -1 ? null : normaliseEmail(rest.slice(colon + 1));
      if (sub.length > 0) return { sub, email: email && email.length > 0 ? email : null };
    }
    return { sub: sha256Hex(token).slice(0, 16), email: null };
  }

  function signInWithIdentity(
    db: MockDb,
    provider: 'apple' | 'google',
    sub: string,
    email: string | null,
  ): MockUserRecord {
    const key = provider === 'apple' ? 'appleSub' : 'googleSub';
    let record = db.users.find((u) => u[key] === sub);
    if (!record) {
      // Same email as an existing account → attach this sign-in to it.
      record = byEmail(db, email) ?? newRecord(db, email, provider);
      record[key] = sub;
      addProvider(record, provider);
    }
    return record;
  }

  return {
    id: 'mock',
    configured: true,

    signUpWithEmail(email, password) {
      return serial(async () => {
        assertValidSignUp(email, password);
        const db = await load();
        const clean = normaliseEmail(email);
        if (byEmail(db, clean)) {
          throw accountError('email_in_use', 'That email already has an account. Try signing in instead.');
        }
        const record = newRecord(db, clean, 'email');
        record.salt = randomHex();
        record.passwordHash = mockPasswordHash(password, record.salt);
        const session = issue(db, record);
        await save(db);
        return session;
      });
    },

    signInWithEmail(email, password) {
      return serial(async () => {
        const problem = emailProblem(email);
        if (problem) throw accountError('invalid_email', problem);
        const db = await load();
        const record = byEmail(db, normaliseEmail(email));
        // The same message whether the email is unknown or the password is
        // wrong, so nobody can use this screen to find out who has an account.
        const wrong = accountError('invalid_credentials', "That email and password don't match. Check them and try again.");
        if (!record || !record.salt || !record.passwordHash) throw wrong;
        if (mockPasswordHash(password, record.salt) !== record.passwordHash) throw wrong;
        const session = issue(db, record);
        await save(db);
        return session;
      });
    },

    signInWithApple(credential: AppleCredential) {
      return serial(async () => {
        if (!credential.identityToken || !credential.nonce) {
          throw accountError('invalid_credentials', "Apple sign-in didn't complete. Please try again.");
        }
        const db = await load();
        const parsed = parseMockIdToken(credential.identityToken, 'MOCK_apple_');
        const email = credential.email ? normaliseEmail(credential.email) : parsed.email;
        const session = issue(db, signInWithIdentity(db, 'apple', parsed.sub, email));
        await save(db);
        return session;
      });
    },

    signInWithGoogle(credential: GoogleCredential) {
      return serial(async () => {
        if (!credential.idToken) {
          throw accountError('invalid_credentials', "Google sign-in didn't complete. Please try again.");
        }
        const db = await load();
        const parsed = parseMockIdToken(credential.idToken, 'MOCK_google_');
        const session = issue(db, signInWithIdentity(db, 'google', parsed.sub, parsed.email));
        await save(db);
        return session;
      });
    },

    sendPasswordReset(email) {
      return serial(async () => {
        const problem = emailProblem(email);
        if (problem) throw accountError('invalid_email', problem);
        const db = await load();
        // Resolves either way. The mock only notes it down; no email is sent.
        if (byEmail(db, normaliseEmail(email))) resetEmails.push(normaliseEmail(email));
      });
    },

    refresh(session) {
      return serial(async () => {
        const ended = accountError('invalid_credentials', 'Your sign-in has ended. Please sign in again.');
        if (!session.refreshToken) throw ended;
        const db = await load();
        const record = db.users.find((u) => u.refreshTokens.includes(session.refreshToken as string));
        if (!record) throw ended;
        // Rotate: the old refresh token stops working as soon as it is used.
        record.refreshTokens = record.refreshTokens.filter((t) => t !== session.refreshToken);
        const next = issue(db, record);
        await save(db);
        return next;
      });
    },

    signOut(session) {
      return serial(async () => {
        if (!session.refreshToken) return;
        const db = await load();
        for (const record of db.users) {
          record.refreshTokens = record.refreshTokens.filter((t) => t !== session.refreshToken);
        }
        await save(db);
      });
    },

    updateProfile(session, patch) {
      return serial(async () => {
        const db = await load();
        const record = authorise(db, session);
        if (patch.displayName !== undefined) {
          const problem = displayNameProblem(patch.displayName);
          if (problem) throw accountError('unknown', problem);
          record.user.displayName = cleanDisplayName(patch.displayName);
        }
        await save(db);
        return { ...record.user, providers: [...record.user.providers] };
      });
    },

    deleteAccount(session) {
      return serial(async () => {
        const db = await load();
        const record = authorise(db, session);
        // Remove the whole record: email, hash, identities and tokens.
        db.users = db.users.filter((u) => u !== record);
        await save(db);
      });
    },

    debug: {
      userCount: () => serial(async () => (await load()).users.length),
      rawStore: () => store.getItem(MOCK_STORE_KEY),
      resetEmailsSent: () => [...resetEmails],
      wipe: () => serial(async () => store.removeItem(MOCK_STORE_KEY)),
    },
  };
}
