/**
 * AccountProvider / useAccount: the one place the app asks "is someone signed
 * in?" and the one place that signs people in and out.
 *
 * (Not to be confused with src/auth/AuthContext, which is about which MUSIC
 * service is connected.)
 *
 * Four states:
 *   'loading'   reading the saved session at launch (show nothing / a spinner)
 *   'signedOut' nobody has chosen yet → show the Welcome screen
 *   'guest'     "Continue without an account" was chosen. Remembered, so the
 *               Welcome screen is not shown again. Every feature works.
 *   'signedIn'  there is an account session
 *
 * The provider never touches run history, settings or music: signing out or
 * a failed refresh only removes the saved session. Local data always stays.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { AppState } from 'react-native';
import { accountError, type AccountBackend, type AccountError, type AccountSession, type AccountUser, type KeyValueStore } from './types';
import {
  GUEST_STORE_KEY,
  REFRESH_RETRY_MS,
  SESSION_STORE_KEY,
  accountReducer,
  initialAccountState,
  msUntilRefresh,
  parseStoredSession,
  refreshFailureAction,
  serialiseSession,
  sessionIsExpired,
  sessionNeedsRefresh,
  type AccountBusy,
  type AccountStatus,
} from './sessionLogic';
import { DEFAULT_ERROR_MESSAGES, toAccountError } from './validation';
import { secureStoreKeyValue } from './secureStoreKeyValue';
import { getNativeSignInProvider, type NativeSignInProvider } from './nativeSignIn';

export type AccountContextValue = {
  status: AccountStatus;
  user: AccountUser | null;
  /** false → show "Accounts aren't set up yet"; only guest mode works. */
  backendConfigured: boolean;
  /** 'mock' means accounts only exist on this phone (shown as a notice). */
  backendId: AccountBackend['id'];
  /** Which action is running right now, or null. */
  busy: AccountBusy | null;
  lastError: AccountError | null;
  /** Why the app is signed out (see sessionLogic.ts). */
  signedOutBy: 'user' | 'expired' | null;
  /** Each action resolves true on success; on failure it sets `lastError` and resolves false. */
  signUp(email: string, password: string): Promise<boolean>;
  signIn(email: string, password: string): Promise<boolean>;
  signInWithApple(): Promise<boolean>;
  signInWithGoogle(): Promise<boolean>;
  sendPasswordReset(email: string): Promise<boolean>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<boolean>;
  updateProfile(patch: { displayName?: string | null }): Promise<boolean>;
  continueAsGuest(): Promise<void>;
  clearError(): void;
  /** For future sync code: a working access token, or null when signed out / offline-and-expired. */
  getAccessToken(): Promise<string | null>;
};

const AccountContext = createContext<AccountContextValue | undefined>(undefined);

export type AccountProviderProps = {
  backend: AccountBackend;
  /** Where the session is kept. Defaults to the iPhone keychain. */
  store?: KeyValueStore;
  /** Defaults to whatever was set with setNativeSignInProvider(). */
  nativeSignIn?: NativeSignInProvider;
  children: React.ReactNode;
};

const SIGNED_OUT_MESSAGE =
  "You've been signed out. Sign in again to keep syncing. Everything saved on this iPhone is still here.";

export function AccountProvider({ backend, store = secureStoreKeyValue, nativeSignIn, children }: AccountProviderProps) {
  const [state, dispatch] = useReducer(accountReducer, initialAccountState);
  // The newest session, readable from callbacks without waiting for a render.
  const sessionRef = useRef<AccountSession | null>(null);
  const refreshing = useRef<Promise<AccountSession | null> | null>(null);

  // Launch: read what was saved last time.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let session: AccountSession | null = null;
      let guest = false;
      try {
        const [rawSession, rawGuest] = await Promise.all([store.getItem(SESSION_STORE_KEY), store.getItem(GUEST_STORE_KEY)]);
        session = parseStoredSession(rawSession);
        guest = rawGuest === '1';
      } catch {
        // Keychain unreadable: behave as signed out. Local data is untouched.
      }
      if (cancelled) return;
      sessionRef.current = session;
      dispatch({ type: 'restored', session, guest });
    })();
    return () => {
      cancelled = true;
    };
  }, [store]);

  const clearSavedSession = useCallback(async () => {
    sessionRef.current = null;
    try {
      await store.removeItem(SESSION_STORE_KEY);
    } catch {
      // Nothing useful to do; the in-memory session is already gone.
    }
  }, [store]);

  const adoptSession = useCallback(
    async (session: AccountSession) => {
      sessionRef.current = session;
      try {
        await store.setItem(SESSION_STORE_KEY, serialiseSession(session));
        await store.removeItem(GUEST_STORE_KEY);
      } catch {
        // Could not save: still signed in for now, just not remembered.
      }
      dispatch({ type: 'signedIn', session });
    },
    [store],
  );

  /**
   * Swap the access token for a fresh one. Only one refresh runs at a time.
   * Resolves the new session, or null if it could not be refreshed.
   */
  const refreshSession = useCallback((): Promise<AccountSession | null> => {
    if (refreshing.current) return refreshing.current;
    const before = sessionRef.current;
    if (!before) return Promise.resolve(null);
    const run = (async () => {
      try {
        const next = await backend.refresh(before);
        if (sessionRef.current !== before) return null; // signed out (or in again) meanwhile
        sessionRef.current = next;
        try {
          await store.setItem(SESSION_STORE_KEY, serialiseSession(next));
        } catch {
          // Not saved; we'll refresh again next launch.
        }
        dispatch({ type: 'refreshed', session: next });
        return next;
      } catch (thrown) {
        const error = toAccountError(thrown);
        if (refreshFailureAction(error) === 'signOut' && sessionRef.current === before) {
          await clearSavedSession();
          dispatch({ type: 'signedOut', by: 'expired', error: accountError('invalid_credentials', SIGNED_OUT_MESSAGE) });
        }
        return null;
      } finally {
        refreshing.current = null;
      }
    })();
    refreshing.current = run;
    return run;
  }, [backend, store, clearSavedSession]);

  // Refresh a little before the token runs out; retry later if we're offline.
  const session = state.session;
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => {
      timer = setTimeout(async () => {
        const next = await refreshSession();
        if (!cancelled && !next && sessionRef.current) schedule(REFRESH_RETRY_MS);
      }, delay);
    };
    schedule(msUntilRefresh(session, Date.now()));
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [session, refreshSession]);

  // Timers don't run while the app is in the background, so check on return.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      const current = sessionRef.current;
      if (next === 'active' && current && sessionNeedsRefresh(current, Date.now())) void refreshSession();
    });
    return () => subscription.remove();
  }, [refreshSession]);

  /** The session to use for a signed-in request, refreshed first if it is about to run out. */
  const freshSession = useCallback(async (): Promise<AccountSession | null> => {
    const current = sessionRef.current;
    if (!current) return null;
    if (!sessionNeedsRefresh(current, Date.now())) return current;
    const next = await refreshSession();
    if (next) return next;
    const still = sessionRef.current;
    return still && !sessionIsExpired(still, Date.now()) ? still : null;
  }, [refreshSession]);

  /** Run one sign-in style action with the shared busy / error handling. */
  const attempt = useCallback(
    async (busy: AccountBusy, work: () => Promise<void>): Promise<boolean> => {
      if (!backend.configured) {
        dispatch({ type: 'failed', error: accountError('not_configured', DEFAULT_ERROR_MESSAGES.not_configured) });
        return false;
      }
      dispatch({ type: 'started', busy });
      try {
        await work();
        dispatch({ type: 'finished' });
        return true;
      } catch (thrown) {
        dispatch({ type: 'failed', error: toAccountError(thrown) });
        return false;
      }
    },
    [backend],
  );

  const native = nativeSignIn;
  const value = useMemo<AccountContextValue>(() => {
    const needSession = async (): Promise<AccountSession> => {
      const current = await freshSession();
      if (!current) throw accountError('requires_recent_login', DEFAULT_ERROR_MESSAGES.requires_recent_login);
      return current;
    };
    return {
      status: state.status,
      user: state.session?.user ?? null,
      backendConfigured: backend.configured,
      backendId: backend.id,
      busy: state.busy,
      lastError: state.lastError,
      signedOutBy: state.signedOutBy,

      signUp: (email, password) => attempt('signUp', async () => adoptSession(await backend.signUpWithEmail(email, password))),
      signIn: (email, password) => attempt('signIn', async () => adoptSession(await backend.signInWithEmail(email, password))),
      signInWithApple: () =>
        attempt('apple', async () => {
          const credential = await (native ?? getNativeSignInProvider()).getAppleCredential();
          await adoptSession(await backend.signInWithApple(credential));
        }),
      signInWithGoogle: () =>
        attempt('google', async () => {
          const credential = await (native ?? getNativeSignInProvider()).getGoogleCredential();
          await adoptSession(await backend.signInWithGoogle(credential));
        }),
      sendPasswordReset: (email) => attempt('reset', () => backend.sendPasswordReset(email)),

      signOut: async () => {
        const current = sessionRef.current;
        dispatch({ type: 'started', busy: 'signOut' });
        // Sign out on this phone first, so it works with no signal too.
        await clearSavedSession();
        dispatch({ type: 'signedOut', by: 'user' });
        if (current && backend.configured) {
          try {
            await backend.signOut(current);
          } catch {
            // Best effort: the server-side session will simply expire.
          }
        }
      },

      deleteAccount: () =>
        attempt('delete', async () => {
          await backend.deleteAccount(await needSession());
          await clearSavedSession();
          dispatch({ type: 'signedOut', by: 'user' });
        }),

      updateProfile: (patch) =>
        attempt('profile', async () => {
          const user = await backend.updateProfile(await needSession(), patch);
          const current = sessionRef.current;
          if (current) {
            const next = { ...current, user };
            sessionRef.current = next;
            try {
              await store.setItem(SESSION_STORE_KEY, serialiseSession(next));
            } catch {
              // Shown now; re-read from the server next time.
            }
          }
          dispatch({ type: 'userUpdated', user });
        }),

      continueAsGuest: async () => {
        if (sessionRef.current) return; // already signed in: nothing to do
        try {
          await store.setItem(GUEST_STORE_KEY, '1');
        } catch {
          // Not remembered; the Welcome screen will simply show again next launch.
        }
        dispatch({ type: 'guest' });
      },

      clearError: () => dispatch({ type: 'clearError' }),
      getAccessToken: async () => (await freshSession())?.accessToken ?? null,
    };
  }, [state, backend, store, native, attempt, adoptSession, clearSavedSession, freshSession]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountContextValue {
  const context = useContext(AccountContext);
  if (!context) throw new Error('useAccount must be used inside <AccountProvider>');
  return context;
}
