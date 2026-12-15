import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as FileSystem from 'expo-file-system';
import { generatePlan, type GeneratePlanResult, type PlanOptions } from './generators';
import { MIN_LINK_FRACTION, allSessions, findSessionForRun, localYmd, sessionSeconds, moveSession as movePlanSession, type MoveResult, type PlanAction, type PlanSession, type RunSummary, type TrainingPlan, type Ymd } from './model';
import { EMPTY_PLANS, applyPlanAction, endActivePlan, parsePlans, serialisePlans, startPlan, type PlanHistoryEntry, type PlansState } from './storage';

/**
 * The runner's training plan: one active plan at a time, plus a short
 * history of plans that were finished or abandoned.
 *
 * Saved as a JSON file in the app's documents folder, the same way the
 * workout library and the run history are. Nothing here needs an account
 * or the network.
 */
type PlansContextValue = {
  /** The plan being followed, or null. */
  activePlan: TrainingPlan | null;
  /** Finished and abandoned plans, newest first (summaries only). */
  history: PlanHistoryEntry[];
  isLoading: boolean;
  /** The saved plans couldn't be read. Nothing is saved this session, so the file is left untouched. */
  loadFailed: boolean;
  /** Today's local date, "YYYY-MM-DD". Refreshes when the app comes back to the front and around midnight. */
  today: Ymd;
  /**
   * Makes a plan from the picker's choices and starts it. Any plan that was
   * active is moved to the history. When the plan can't be made (for example
   * the runner's cadence is already high) nothing changes and the result says why.
   */
  createPlan: (options: Omit<PlanOptions, 'now'>) => Promise<GeneratePlanResult>;
  markDone: (sessionId: string, runId?: string) => Promise<void>;
  skipSession: (sessionId: string) => Promise<void>;
  /** Puts a done or skipped session back to "to do". */
  undoSession: (sessionId: string) => Promise<void>;
  /** Moves a session to another day (0-6) of the same week. The result may carry a warning to show. */
  moveSession: (sessionId: string, dayOffset: number) => Promise<MoveResult>;
  /** Stops the active plan and files it in the history as abandoned. */
  abandonPlan: () => Promise<void>;
  /** Files the active plan in the history as finished. */
  finishPlan: () => Promise<void>;
  /**
   * Call after a run is saved. If the run fits a session of the active plan
   * (same day, long enough), that session is marked done and linked to the
   * run. Returns the session, or null when nothing matched.
   */
  linkRun: (run: RunSummary) => Promise<PlanSession | null>;
  /**
   * A run that was STARTED from a plan session has been saved: mark that
   * session done and link the run, if the run lasted at least half the
   * planned time. Returns whether it was ticked.
   */
  completeSession: (sessionId: string, run: { id: string; durationSec: number }) => Promise<boolean>;
};

const PlansContext = createContext<PlansContextValue | undefined>(undefined);

const PLANS_FILE = `${FileSystem.documentDirectory}training-plans.json`;

async function readPlans(): Promise<PlansState> {
  try {
    const info = await FileSystem.getInfoAsync(PLANS_FILE);
    if (!info.exists) return EMPTY_PLANS;
    const parsed = parsePlans(await FileSystem.readAsStringAsync(PLANS_FILE));
    if (parsed.droppedActive) console.warn('[Plans] the saved plan could not be read and was left out');
    return { active: parsed.active, history: parsed.history };
  } catch (err) {
    console.error('[Plans] failed to read plans:', err);
    return EMPTY_PLANS;
  }
}

/**
 * Like readPlans, but anything that would lose a plan is an error, so the
 * file is left exactly as it is: it can't be read, it isn't valid, it holds a
 * plan this version can't understand, or it was written by a newer version.
 */
async function readPlansStrict(): Promise<PlansState> {
  let info = await FileSystem.getInfoAsync(PLANS_FILE);
  if (!info.exists) {
    // A save that was cut off between "remove the old file" and "move the
    // new one in": the finished new file is still there under its temporary name.
    const temp = `${PLANS_FILE}.tmp`;
    if ((await FileSystem.getInfoAsync(temp)).exists) {
      await FileSystem.moveAsync({ from: temp, to: PLANS_FILE });
      info = await FileSystem.getInfoAsync(PLANS_FILE);
    }
  }
  if (!info.exists) return EMPTY_PLANS;
  const text = await FileSystem.readAsStringAsync(PLANS_FILE);
  if (text.trim() === '') return EMPTY_PLANS;
  let isObject = false;
  try {
    const data: unknown = JSON.parse(text);
    isObject = typeof data === 'object' && data !== null && !Array.isArray(data);
  } catch {
    isObject = false;
  }
  if (!isObject) throw new Error('the saved plans are not valid');
  const parsed = parsePlans(text);
  if (parsed.droppedActive) throw new Error('the saved plan could not be understood');
  if (parsed.fromNewerVersion) throw new Error('the saved plans were written by a newer version');
  return { active: parsed.active, history: parsed.history };
}

/** Today's local date, kept fresh: checked when the app returns to the front and once a minute. */
export function useToday(): Ymd {
  const [today, setToday] = useState<Ymd>(() => localYmd(new Date()));
  useEffect(() => {
    const refresh = () => setToday(localYmd(new Date()));
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const timer = setInterval(refresh, 60_000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, []);
  return today;
}

export function PlansProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PlansState>(EMPTY_PLANS);
  const [isLoading, setIsLoading] = useState(true);
  const today = useToday();
  // Mirror of `state` for the writers below, so back-to-back changes build on
  // the latest value without waiting for a re-render (same as the workout library).
  const latest = useRef<PlansState>(EMPTY_PLANS);
  latest.current = state;

  // Nothing is written until the saved plans have been read: a change made
  // in the first moments must not be replaced by the load, and a failed read
  // must not be followed by a save that wipes the plan on disk.
  const [loadFailed, setLoadFailed] = useState(false);
  const loaded = useRef<Promise<boolean> | null>(null);
  if (!loaded.current) {
    loaded.current = readPlansStrict().then(
      (plans) => {
        latest.current = plans;
        setState(plans);
        setIsLoading(false);
        return true;
      },
      (err) => {
        console.error('[Plans] not saving this session:', err);
        setLoadFailed(true);
        setIsLoading(false);
        return false; // keep the file as it is
      },
    );
  }

  // Writes happen one at a time, in order, each to a temporary file that
  // then replaces the real one, so a crash can't leave half a file.
  const writing = useRef<Promise<void>>(Promise.resolve());
  // `change` works out the next state from the latest one AFTER the wait
  // for the load, so two changes made in the same moment both count.
  const persist = useCallback(async (change: (current: PlansState) => PlansState) => {
    const readable = await loaded.current;
    const next = change(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setState(next);
    if (!readable) return;
    writing.current = writing.current.then(async () => {
      try {
        const temp = `${PLANS_FILE}.tmp`;
        await FileSystem.writeAsStringAsync(temp, serialisePlans(latest.current));
        await FileSystem.moveAsync({ from: temp, to: PLANS_FILE });
      } catch (err) {
        console.error('[Plans] failed to write plans:', err);
      }
    });
    await writing.current;
  }, []);

  const dispatch = useCallback((action: PlanAction) => persist((current) => applyPlanAction(current, action)), [persist]);

  const createPlan = useCallback(
    async (options: Omit<PlanOptions, 'now'>) => {
      const now = Date.now();
      const result = generatePlan({ ...options, now });
      if (result.ok) await persist((current) => startPlan(current, result.plan, now));
      return result;
    },
    [persist],
  );

  const markDone = useCallback((sessionId: string, runId?: string) => dispatch({ type: 'markDone', sessionId, runId }), [dispatch]);
  const skipSession = useCallback((sessionId: string) => dispatch({ type: 'markSkipped', sessionId }), [dispatch]);
  const undoSession = useCallback((sessionId: string) => dispatch({ type: 'undo', sessionId }), [dispatch]);

  const moveSession = useCallback(
    async (sessionId: string, dayOffset: number): Promise<MoveResult> => {
      const active = latest.current.active;
      if (!active) return { ok: false, reason: 'not-found', message: 'There is no active plan.' };
      const result = movePlanSession(active, sessionId, dayOffset);
      if (result.ok && result.plan !== active) await persist((current) => ({ ...current, active: result.plan }));
      return result;
    },
    [persist],
  );

  const abandonPlan = useCallback(() => persist((current) => endActivePlan(current, 'abandoned')), [persist]);
  const finishPlan = useCallback(() => persist((current) => endActivePlan(current, 'finished')), [persist]);

  const linkRun = useCallback(
    async (run: RunSummary) => {
      const active = latest.current.active;
      if (!active) return null;
      const match = findSessionForRun(active, run);
      if (!match) return null;
      await dispatch({ type: 'linkRun', run });
      return match.session;
    },
    [dispatch],
  );

  const completeSession = useCallback(
    async (sessionId: string, run: { id: string; durationSec: number }) => {
      const active = latest.current.active;
      const found = active ? allSessions(active).find((s) => s.session.id === sessionId) : undefined;
      if (!found || found.session.status === 'done') return false;
      if (!(run.durationSec >= sessionSeconds(found.session) * MIN_LINK_FRACTION)) return false;
      await dispatch({ type: 'markDone', sessionId, runId: run.id });
      return true;
    },
    [dispatch],
  );

  const value = useMemo<PlansContextValue>(
    () => ({
      activePlan: state.active,
      history: state.history,
      isLoading,
      loadFailed,
      today,
      createPlan,
      markDone,
      skipSession,
      undoSession,
      moveSession,
      abandonPlan,
      finishPlan,
      linkRun,
      completeSession,
    }),
    [state, isLoading, loadFailed, today, createPlan, markDone, skipSession, undoSession, moveSession, abandonPlan, finishPlan, linkRun, completeSession],
  );

  return <PlansContext.Provider value={value}>{children}</PlansContext.Provider>;
}

export function usePlans(): PlansContextValue {
  const ctx = useContext(PlansContext);
  if (!ctx) throw new Error('usePlans must be used inside a PlansProvider');
  return ctx;
}
