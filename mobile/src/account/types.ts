/**
 * Adagio accounts: the shapes every account backend shares.
 *
 * "Account" here means a PERSON's Adagio account (email + password, or an
 * Apple / Google identity). It has nothing to do with `src/auth/AuthContext`,
 * which only tracks which MUSIC service is connected.
 *
 * The app talks to accounts through one interface, `AccountBackend`. Tonight
 * the only backend is a local mock (mockBackend.ts). Supabase, Firebase and
 * Adagio's own server each get an adapter that implements the same interface,
 * so swapping one for another is a one-line change (see defaultBackend.ts).
 *
 * We deliberately collect as little as possible: an email (or an Apple /
 * Google identity) and an optional display name. No real names, birthdays or
 * marketing opt-ins. Some users are under 18.
 */

export type AccountProviderId = 'email' | 'apple' | 'google';

export type AccountUser = {
  id: string;
  /** Null when Apple hides the email and gives us nothing. */
  email: string | null;
  displayName: string | null;
  providers: AccountProviderId[];
  /** Epoch milliseconds. */
  createdAt: number;
};

export type AccountSession = {
  user: AccountUser;
  accessToken: string;
  refreshToken: string | null;
  /** Epoch milliseconds when `accessToken` stops working. */
  expiresAt: number;
};

export type AccountErrorCode =
  | 'invalid_credentials'
  | 'email_in_use'
  | 'weak_password'
  | 'invalid_email'
  | 'network'
  | 'not_configured'
  | 'cancelled'
  | 'rate_limited'
  | 'requires_recent_login'
  | 'unknown';

/** Every failure is thrown as one of these, with a plain-English message. */
export type AccountError = { code: AccountErrorCode; message: string };

/**
 * What Sign in with Apple hands back.
 * `nonce` is the RAW random nonce the app made (not its hash). See
 * nativeSignIn.ts for the full contract.
 */
export type AppleCredential = { identityToken: string; nonce: string; email?: string | null };

/** What Google sign-in hands back: an ID token (a signed JWT). */
export type GoogleCredential = { idToken: string };

export interface AccountBackend {
  readonly id: 'mock' | 'supabase' | 'firebase' | 'own' | 'none';
  /** false → the UI says "Accounts aren't set up yet" and only guest mode works. */
  readonly configured: boolean;
  signUpWithEmail(email: string, password: string): Promise<AccountSession>;
  signInWithEmail(email: string, password: string): Promise<AccountSession>;
  signInWithApple(credential: AppleCredential): Promise<AccountSession>;
  signInWithGoogle(credential: GoogleCredential): Promise<AccountSession>;
  /** Must resolve the same way whether or not the email has an account. */
  sendPasswordReset(email: string): Promise<void>;
  refresh(session: AccountSession): Promise<AccountSession>;
  signOut(session: AccountSession): Promise<void>;
  updateProfile(session: AccountSession, patch: { displayName?: string | null }): Promise<AccountUser>;
  /** Must really delete the server-side data (an App Store rule). */
  deleteAccount(session: AccountSession): Promise<void>;
}

const CODES: AccountErrorCode[] = [
  'invalid_credentials', 'email_in_use', 'weak_password', 'invalid_email', 'network',
  'not_configured', 'cancelled', 'rate_limited', 'requires_recent_login', 'unknown',
];

/** Build an AccountError. Backends `throw accountError(...)`. */
export function accountError(code: AccountErrorCode, message: string): AccountError {
  return { code, message };
}

export function isAccountErrorCode(value: unknown): value is AccountErrorCode {
  return typeof value === 'string' && (CODES as string[]).includes(value);
}

export function isAccountError(value: unknown): value is AccountError {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { code?: unknown; message?: unknown };
  return isAccountErrorCode(v.code) && typeof v.message === 'string';
}

/**
 * A tiny string store. The real one is the iPhone keychain
 * (secureStoreKeyValue.ts); tests use `createMemoryStore()`. Passing it in
 * keeps the logic testable without React Native.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function createMemoryStore(initial: Record<string, string> = {}): KeyValueStore & { dump(): Record<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    async getItem(key) { return data.has(key) ? (data.get(key) as string) : null; },
    async setItem(key, value) { data.set(key, value); },
    async removeItem(key) { data.delete(key); },
    dump() { return Object.fromEntries(data); },
  };
}
