import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useWorkoutHistory } from '../workout/WorkoutHistoryContext';
import { MOVE_PLAN_KEY, answerStepUp, makeEasier, parseMovePlan, rollForward, startMovePlan, viewMovePlan, type MovePlanState, type MovePlanView } from './movePlans';

type MovePlanContextValue = {
  isLoading: boolean;
  /** The gentle plan being followed, ready to show. null when there is none. */
  view: MovePlanView | null;
  start: (templateId: string) => Promise<void>;
  /** Stops following the plan. Saved sessions are not touched. */
  stop: () => Promise<void>;
  /** The answer to "add a little next week?". */
  answer: (yes: boolean) => Promise<void>;
  easier: () => Promise<void>;
};

const MovePlanContext = createContext<MovePlanContextValue | null>(null);

/** The gentle plan (walking, cycling, recovery, Mix it up). Kept on this iPhone only. Needs WorkoutHistoryProvider above it. */
export function MovePlanProvider({ children }: { children: React.ReactNode }) {
  const { workouts } = useWorkoutHistory();
  const [state, setState] = useState<MovePlanState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // Changes when the app comes back to the front, so a new week is noticed.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    SecureStore.getItemAsync(MOVE_PLAN_KEY)
      .then((raw) => setState(parseMovePlan(raw)))
      .catch(() => {})
      .finally(() => setIsLoading(false));
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setTick((n) => n + 1));
    return () => sub.remove();
  }, []);

  const save = useCallback(async (next: MovePlanState | null) => {
    setState(next);
    if (next) await SecureStore.setItemAsync(MOVE_PLAN_KEY, JSON.stringify(next)).catch(() => {});
    else await SecureStore.deleteItemAsync(MOVE_PLAN_KEY).catch(() => {});
  }, []);

  // A new week has begun: move the plan on (and save that).
  const current = useMemo(() => (state ? rollForward(state, new Date()) : null), [state, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (current && current !== state) void save(current);
  }, [current, state, save]);

  const view = useMemo(() => (current ? viewMovePlan(current, workouts) : null), [current, workouts]);

  const value = useMemo<MovePlanContextValue>(
    () => ({
      isLoading,
      view,
      start: (templateId) => save(startMovePlan(templateId, new Date())),
      stop: () => save(null),
      answer: async (yes) => {
        if (current) await save(answerStepUp(current, yes));
      },
      easier: async () => {
        if (current) await save(makeEasier(current));
      },
    }),
    [isLoading, view, current, save],
  );

  return <MovePlanContext.Provider value={value}>{children}</MovePlanContext.Provider>;
}

export function useMovePlan(): MovePlanContextValue {
  const ctx = useContext(MovePlanContext);
  if (!ctx) throw new Error('useMovePlan must be used within MovePlanProvider');
  return ctx;
}
