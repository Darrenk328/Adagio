import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { FEATURES } from '../featureFlags';
import type { Sport } from './sport';
import {
  DEFAULT_SPORT_SETTINGS,
  effectiveSport,
  mergeSportSettings,
  parseSportSettings,
  SPORT_SETTINGS_KEY,
  type SportSettings,
} from './sportSettings';

// Remembers the sport picked last time and the bike choices ("Music
// follows", default RPM). Saved the same way as the Pulse Mode settings:
// one small JSON blob in SecureStore. The reading and cleaning of that blob
// is in sportSettings.ts (pure, tested).

type SportSettingsState = {
  sportSettings: SportSettings;
  /**
   * The sport to use right now. Always 'run' while FEATURES.cycling is off,
   * whatever was saved, so Bike can't sneak into a build that hides it.
   */
  sport: Sport;
  isLoading: boolean;
  updateSportSettings: (patch: Partial<SportSettings>) => Promise<void>;
  /** Shorthand for updateSportSettings({ lastSport }). */
  setSport: (sport: Sport) => Promise<void>;
};

const SportSettingsContext = createContext<SportSettingsState | undefined>(undefined);

export function SportSettingsProvider({ children }: { children: React.ReactNode }) {
  const [sportSettings, setSportSettings] = useState<SportSettings>(DEFAULT_SPORT_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  // Latest value for back-to-back updates that land before a re-render.
  const latest = useRef(sportSettings);

  useEffect(() => {
    SecureStore.getItemAsync(SPORT_SETTINGS_KEY)
      .then((stored) => {
        latest.current = parseSportSettings(stored);
        setSportSettings(latest.current);
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  const updateSportSettings = useCallback(async (patch: Partial<SportSettings>) => {
    const next = mergeSportSettings(latest.current, patch);
    latest.current = next;
    setSportSettings(next);
    await SecureStore.setItemAsync(SPORT_SETTINGS_KEY, JSON.stringify(next));
  }, []);

  const setSport = useCallback((sport: Sport) => updateSportSettings({ lastSport: sport }), [updateSportSettings]);

  return (
    <SportSettingsContext.Provider
      value={{
        sportSettings,
        sport: effectiveSport(sportSettings, FEATURES.cycling),
        isLoading,
        updateSportSettings,
        setSport,
      }}
    >
      {children}
    </SportSettingsContext.Provider>
  );
}

export function useSportSettings() {
  const ctx = useContext(SportSettingsContext);
  if (!ctx) throw new Error('useSportSettings must be used within SportSettingsProvider');
  return ctx;
}
