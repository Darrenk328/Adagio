import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import * as SecureStore from 'expo-secure-store';

// The only thing any live-cadence consumer (voice nudges now, potentially
// the matching engine later) should ever branch on. Adding a future
// source means adding a case here and to LiveCadenceContext's internals —
// no existing consumer changes.
//
// 'healthkit' is cadence ESTIMATED from the iPhone's own sensors via an
// HKWorkoutSession (modules/healthkit-cadence) — NOT genuine Apple Watch
// telemetry. 'appleWatch' IS genuine Watch telemetry: a real HKWorkoutSession
// started on a paired Apple Watch (the "Adagio Watch Connection Watch App"
// target) and mirrored to the phone. Both flow through the same native
// module (they share its session/delegate machinery) but are kept as
// separate values so neither gets mistaken for the other in the UI.
// 'bleSensor' = a Bluetooth footpod (or bike crank sensor) paired on the Sensors screen.
export type CadenceSource = 'none' | 'garmin' | 'healthkit' | 'appleWatch' | 'bleSensor';

type SettingsState = {
  defaultTolerance: number;
  cadenceSource: CadenceSource;
  /**
   * 2.0 coaching: wait a minute before the first cue, say each cue at most
   * twice until you are back in range, and watch heart rate too. Off = the
   * 1.x behaviour (a cue every 25 s for as long as you are off target).
   */
  smartCoaching: boolean;
  /** "Ease off" above this heart rate (needs a Bluetooth strap). null = off. */
  heartRateCeiling: number | null;
  isLoading: boolean;
  setSmartCoaching: (value: boolean) => Promise<void>;
  setHeartRateCeiling: (value: number | null) => Promise<void>;
  setDefaultTolerance: (value: number) => Promise<void>;
  setCadenceSource: (value: CadenceSource) => Promise<void>;
};

const SettingsContext = createContext<SettingsState | undefined>(undefined);

const DEFAULT_TOLERANCE_KEY = 'adagio_default_tolerance';
const CADENCE_SOURCE_KEY = 'adagio_cadence_source';
const SMART_COACHING_KEY = 'adagio_smart_coaching';
const HR_CEILING_KEY = 'adagio_hr_ceiling';
/** Heart-rate ceilings outside this range are treated as typing mistakes. */
export const HR_CEILING_RANGE = { min: 100, max: 230 } as const;
const FALLBACK_TOLERANCE = 5;
const FALLBACK_CADENCE_SOURCE: CadenceSource = 'none';

function isCadenceSource(value: string): value is CadenceSource {
  return value === 'none' || value === 'garmin' || value === 'healthkit' || value === 'appleWatch' || value === 'bleSensor';
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [defaultTolerance, setDefaultToleranceState] = useState(FALLBACK_TOLERANCE);
  const [cadenceSource, setCadenceSourceState] = useState<CadenceSource>(FALLBACK_CADENCE_SOURCE);
  const [smartCoaching, setSmartCoachingState] = useState(true);
  const [heartRateCeiling, setHeartRateCeilingState] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const [storedTolerance, storedCadenceSource, storedSmart, storedCeiling] = await Promise.all([
        SecureStore.getItemAsync(DEFAULT_TOLERANCE_KEY),
        SecureStore.getItemAsync(CADENCE_SOURCE_KEY),
        SecureStore.getItemAsync(SMART_COACHING_KEY),
        SecureStore.getItemAsync(HR_CEILING_KEY),
      ]);
      if (storedSmart === '0') setSmartCoachingState(false);
      const ceiling = Number(storedCeiling);
      if (storedCeiling && ceiling >= HR_CEILING_RANGE.min && ceiling <= HR_CEILING_RANGE.max) setHeartRateCeilingState(ceiling);
      if (storedTolerance) setDefaultToleranceState(Number(storedTolerance));
      if (storedCadenceSource && isCadenceSource(storedCadenceSource)) {
        setCadenceSourceState(storedCadenceSource);
      }
      setIsLoading(false);
    })();
  }, []);

  const setDefaultTolerance = useCallback(async (value: number) => {
    setDefaultToleranceState(value);
    await SecureStore.setItemAsync(DEFAULT_TOLERANCE_KEY, String(value));
  }, []);

  const setSmartCoaching = useCallback(async (value: boolean) => {
    setSmartCoachingState(value);
    await SecureStore.setItemAsync(SMART_COACHING_KEY, value ? '1' : '0');
  }, []);

  const setHeartRateCeiling = useCallback(async (value: number | null) => {
    setHeartRateCeilingState(value);
    if (value == null) await SecureStore.deleteItemAsync(HR_CEILING_KEY);
    else await SecureStore.setItemAsync(HR_CEILING_KEY, String(value));
  }, []);

  const setCadenceSource = useCallback(async (value: CadenceSource) => {
    setCadenceSourceState(value);
    await SecureStore.setItemAsync(CADENCE_SOURCE_KEY, value);
  }, []);

  return (
    <SettingsContext.Provider
      value={{ defaultTolerance, cadenceSource, smartCoaching, heartRateCeiling, isLoading, setDefaultTolerance, setCadenceSource, setSmartCoaching, setHeartRateCeiling }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within SettingsProvider');
  return ctx;
}
