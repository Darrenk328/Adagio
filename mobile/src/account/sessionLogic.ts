/**
 * The pure "brain" behind AccountContext: when a session needs refreshing,
 * how a saved session is read back safely, and the reducer that moves the
 * app between loading / signedOut / guest / signedIn.
 *
 * No React and no storage in here, so all of it is unit-tested.
 */
import type { AccountError, AccountSession, AccountUser } from './types';

/** Keychain keys (letters, digits, "." "-" "_" only: a SecureStore rule). */
export const SESSION_STORE_KEY = 'adagio_account_session';
export const GUEST_STORE_KEY = 'adagio_account_guest';

/** Refresh this long before the access token runs out, never at the last second. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** If a refresh fails because we're offline, try again after this long. */
export const REFRESH_RETRY_MS = 60 * 1000;
/** setTimeout cannot wait longer than this (about 24.8 days). */
const MAX_TIMER_MS = 2147483647;

/** True when the access token has run out, or will within `marginMs`. */
export function sessionNeedsRefresh(session: AccountSession, now: number, marginMs: number = REFRESH_MARGIN_MS): boolean {
  if (!Number.isFinite(session.expiresAt)) return true;
  return session.expiresAt - now <= marginMs;
}

export function sessionIsExpired(session: AccountSession, now: number): boolean {
  return sessionNeedsRefresh(session, now, 0);
}

/** How long to wait before the next refresh. 0 means "now". */
export function msUntilRefresh(session: AccountSession, now: number, marginMs: number = REFRESH_MARGIN_MS): number {
  if (sessionNeedsRefresh(session, now, marginMs)) return 0;
  return Math.min(session.expiresAt - now - marginMs, MAX_TIMER_MS);
}

/**
 * What to do when a refresh fails.
 *  - 'signOut': the server said this sign-in is no longer valid.
 *  - 'keep': we just couldn't reach the server (offline on a run, server
 *    hiccup). Stay signed in and try again later; being offline must never
 *    sign anyone out.
 */
export function refreshFailureAction(error: AccountError): 'signOut' | 'keep' {
  return error.code === 'invalid_credentials' || error.code === 'requires_recent_login' ? 'signOut' : 'keep';
}

export function serialiseSession(session: AccountSession): string {
  return JSON.stringify({ v: 1, session });
}

function parseUser(value: unknown): AccountUser | null {
  if (typeof value !== 'object' || value === null) return null;
  const u = value as Record<string, unknown>;
  if (typeof u.id !== 'string' || u.id.length === 0) return null;
  if (u.email !== null && typeof u.email !== 'string') return null;
  if (u.displayName !== null && typeof u.displayName !== 'string') return null;
  if (!Array.isArray(u.providers)) return null;
  const providers = u.providers.filter((p): p is 'email' | 'apple' | 'google' => p === 'email' || p === 'apple' || p === 'google');
  if (typeof u.createdAt !== 'number' || !Number.isFinite(u.createdAt)) return null;
  return { id: u.id, email: u.email, displayName: u.displayName, providers, createdAt: u.createdAt };
}

/**
 * Read a saved session back. Returns null for anything that isn't exactly
 * what we saved (missing, damaged, from a different version), so bad stored
 * data can only ever mean "signed out", never a crash.
 */
export function parseStoredSession(raw: string | null | undefined): AccountSession | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const wrapper = parsed as { v?: unknown; session?: unknown };
  if (wrapper.v !== 1 || typeof wrapper.session !== 'object' || wrapper.session === null) return null;
  const s = wrapper.session as Record<string, unknown>;
  const user = parseUser(s.user);
  if (!user) return null;
  if (typeof s.accessToken !== 'string' || s.accessToken.length === 0) return null;
  if (s.refreshToken !== null && typeof s.refreshToken !== 'string') return null;
  if (typeof s.expiresAt !== 'number' || !Number.isFinite(s.expiresAt)) return null;
  return { user, accessToken: s.accessToken, refreshToken: s.refreshToken, expiresAt: s.expiresAt };
}

export type AccountStatus = 'loading' | 'signedOut' | 'guest' | 'signedIn';

/** Which button is busy right now (so only that one shows a spinner). */
export type AccountBusy = 'signIn' | 'signUp' | 'apple' | 'google' | 'reset' | 'signOut' | 'delete' | 'profile';

export type AccountState = {
  status: AccountStatus;
  session: AccountSession | null;
  lastError: AccountError | null;
  busy: AccountBusy | null;
  /**
   * Why we are signed out: the person chose to ('user'), or the server ended
   * the session ('expired'). The gate uses this so an expiry in the middle of
   * a run never throws the runner back to the welcome screen.
   */
  signedOutBy: 'user' | 'expired' | null;
};

export const initialAccountState: AccountState = {
  status: 'loading',
  session: null,
  lastError: null,
  busy: null,
  signedOutBy: null,
};

export type AccountAction =
  | { type: 'restored'; session: AccountSession | null; guest: boolean }
  | { type: 'started'; busy: AccountBusy }
  | { type: 'finished' }
  | { type: 'signedIn'; session: AccountSession }
  | { type: 'refreshed'; session: AccountSession }
  | { type: 'userUpdated'; user: AccountUser }
  | { type: 'signedOut'; by: 'user' | 'expired'; error?: AccountError }
  | { type: 'guest' }
  | { type: 'failed'; error: AccountError }
  | { type: 'clearError' };

export function accountReducer(state: AccountState, action: AccountAction): AccountState {
  switch (action.type) {
    case 'restored':
      if (action.session) return { ...state, status: 'signedIn', session: action.session, signedOutBy: null };
      return { ...state, status: action.guest ? 'guest' : 'signedOut', session: null };
    case 'started':
      return { ...state, busy: action.busy, lastError: null };
    case 'finished':
      return { ...state, busy: null };
    case 'signedIn':
      return { status: 'signedIn', session: action.session, lastError: null, busy: null, signedOutBy: null };
    case 'refreshed':
      // A refresh that lands after sign-out must not sign the person back in.
      if (state.status !== 'signedIn' || !state.session) return state;
      if (state.session.user.id !== action.session.user.id) return state;
      return { ...state, session: action.session };
    case 'userUpdated':
      if (state.status !== 'signedIn' || !state.session) return state;
      return { ...state, session: { ...state.session, user: action.user }, busy: null };
    case 'signedOut':
      return { status: 'signedOut', session: null, lastError: action.error ?? null, busy: null, signedOutBy: action.by };
    case 'guest':
      return { status: 'guest', session: null, lastError: null, busy: null, signedOutBy: null };
    case 'failed':
      return { ...state, lastError: action.error, busy: null };
    case 'clearError':
      return state.lastError ? { ...state, lastError: null } : state;
  }
}
