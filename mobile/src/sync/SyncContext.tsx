import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { BACKEND_URL } from '../config';
import { expoFilePersistence } from './expoPersistence';
import { createLocalStore, type LocalStore } from './localStore';
import type { SyncRecord } from './records';
import { ownSyncApi, type FetchLike, type SyncApi } from './syncApi';
import { SYNC_ENABLED } from './syncConfig';
import { createSyncEngine, type GetSession, type SyncEngine, type SyncRunResult, type SyncState } from './syncEngine';

// Sync for the whole app: a provider that owns the local sync store and the
// engine, and a hook (useSync) for screens.
//
// OFF BY DEFAULT. With SYNC_ENABLED = false (syncConfig.ts) this provider
// creates nothing and contacts nothing; useSync() reports status 'off' and
// syncNow() does nothing. It is safe to mount today.
//
// It also works with no provider at all: useSync() then reports 'off' too,
// so SyncStatusRow can be shown before anything is wired.

const OFF_STATE: SyncState = {
  status: 'off',
  offReason: 'disabled',
  lastSyncedAt: null,
  pending: 0,
  error: null,
  nextRetryAt: null,
  conflicts: 0,
  blocked: 0,
};

const NOTHING: SyncRunResult = { ok: false, reason: 'disabled', pushed: 0, pulled: 0, conflicts: [], rejected: [] };

export type SyncContextValue = {
  state: SyncState;
  /** Sync now. Does nothing (and never throws) while sync is off or nobody is signed in. */
  syncNow: () => Promise<SyncRunResult>;
  /** The local sync store, or null while sync is switched off. For wiring contexts in (see the notes). */
  store: LocalStore | null;
};

const OFF_VALUE: SyncContextValue = { state: OFF_STATE, syncNow: async () => NOTHING, store: null };

const SyncContext = createContext<SyncContextValue>(OFF_VALUE);

/** Wait this long after the last local change before syncing, so a burst of edits is one sync. */
const CHANGE_DEBOUNCE_MS = 5_000;

export type SyncProviderProps = {
  children: React.ReactNode;
  /**
   * Who is signed in, from the account layer: resolves to
   * { userId, accessToken } or null when signed out. Called with
   * { forceRefresh: true } when the server refused the token. Leave it out
   * and sync simply stays off.
   */
  getSession?: GetSession;
  /** Defaults to SYNC_ENABLED. Only pass this for development builds. */
  enabled?: boolean;
  /** Defaults to Adagio's own backend. */
  api?: SyncApi;
  /** Defaults to a JSON file in the app's documents folder. */
  store?: LocalStore;
  /** Called with records pulled from the server, so contexts can show them. */
  onRemoteChanges?: (records: SyncRecord[]) => void;
};

export function SyncProvider({ children, getSession, enabled = SYNC_ENABLED, api, store, onRemoteChanges }: SyncProviderProps) {
  const [state, setState] = useState<SyncState>(OFF_STATE);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const [activeStore, setActiveStore] = useState<LocalStore | null>(null);

  // Latest callbacks, without rebuilding the engine every render.
  const getSessionRef = useRef(getSession);
  getSessionRef.current = getSession;
  const onRemoteRef = useRef(onRemoteChanges);
  onRemoteRef.current = onRemoteChanges;

  useEffect(() => {
    if (!enabled) {
      setState(OFF_STATE);
      setEngine(null);
      setActiveStore(null);
      return undefined;
    }
    const localStore = store ?? createLocalStore(expoFilePersistence());
    const created = createSyncEngine({
      store: localStore,
      api: api ?? ownSyncApi(globalThis.fetch as unknown as FetchLike, BACKEND_URL),
      getSession: (options) => getSessionRef.current?.(options) ?? null,
      onRemoteChanges: (records) => onRemoteRef.current?.(records),
    });
    setState(created.getState());
    const unsubscribe = created.subscribe(setState);
    setEngine(created);
    setActiveStore(localStore);

    void created.syncNow(); // once at launch

    // Again whenever the app comes back to the front...
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void created.syncNow();
    });

    // ...and a few seconds after something changes on this phone.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stopWatching = localStore.subscribe(() => {
      if (localStore.dirtyCount() === 0) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void created.syncNow(), CHANGE_DEBOUNCE_MS);
    });

    return () => {
      if (timer) clearTimeout(timer);
      stopWatching();
      appState.remove();
      unsubscribe();
      created.stop();
    };
  }, [enabled, api, store]);

  const syncNow = useCallback(() => (engine ? engine.syncNow() : Promise.resolve(NOTHING)), [engine]);

  const value = useMemo<SyncContextValue>(() => ({ state, syncNow, store: activeStore }), [state, syncNow, activeStore]);

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

/** Sync state and a "sync now" action. Works (reporting 'off') even with no SyncProvider mounted. */
export function useSync(): SyncContextValue {
  return useContext(SyncContext);
}
