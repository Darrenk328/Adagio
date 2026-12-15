import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import type { RhythmChoice } from '../safety/safety';
import { DEFAULT_PROFILE, mergeProfile, parseProfile, PROFILE_KEY, withRhythm, type ActivityProfile, type RhythmKey } from './profile';

// Loads and saves the activity profile (see profile.ts for what is in it
// and the cleaning rules). One small JSON blob in SecureStore, like the
// Pulse Mode and sport settings. It never leaves the phone.

type ActivityProfileState = {
  profile: ActivityProfile;
  isLoading: boolean;
  updateProfile: (patch: Partial<ActivityProfile>) => Promise<void>;
  /** Saves the comfortable rhythm, nudge or ceiling for one activity. */
  updateRhythm: (key: RhythmKey, patch: Partial<RhythmChoice>) => Promise<void>;
};

const ActivityProfileContext = createContext<ActivityProfileState | undefined>(undefined);

/** Development only: start in Simple view (EXPO_PUBLIC_DEMO_SIMPLE=1), for simulator screenshots. */
const DEMO_SIMPLE = __DEV__ && process.env.EXPO_PUBLIC_DEMO_SIMPLE === '1';

export function ActivityProfileProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<ActivityProfile>(DEFAULT_PROFILE);
  const [isLoading, setIsLoading] = useState(true);
  // Latest value for back-to-back updates that land before a re-render.
  const latest = useRef(profile);

  useEffect(() => {
    SecureStore.getItemAsync(PROFILE_KEY)
      .then((stored) => {
        latest.current = parseProfile(stored);
        if (DEMO_SIMPLE) latest.current = { ...latest.current, simpleView: true };
        setProfile(latest.current);
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  const save = useCallback(async (next: ActivityProfile) => {
    latest.current = next;
    setProfile(next);
    await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(next)).catch((err) =>
      console.warn('[profile] could not save:', err),
    );
  }, []);

  const updateProfile = useCallback((patch: Partial<ActivityProfile>) => save(mergeProfile(latest.current, patch)), [save]);
  const updateRhythm = useCallback(
    (key: RhythmKey, patch: Partial<RhythmChoice>) => save(withRhythm(latest.current, key, patch)),
    [save],
  );

  return (
    <ActivityProfileContext.Provider value={{ profile, isLoading, updateProfile, updateRhythm }}>
      {children}
    </ActivityProfileContext.Provider>
  );
}

export function useActivityProfile() {
  const ctx = useContext(ActivityProfileContext);
  if (!ctx) throw new Error('useActivityProfile must be used within ActivityProfileProvider');
  return ctx;
}
