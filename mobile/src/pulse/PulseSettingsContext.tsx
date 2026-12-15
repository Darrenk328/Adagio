import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { useSettings } from '../settings/SettingsContext';

// Pulse Mode: cadence coaching you can feel and see, no sound needed —
// vibration cues on the watch (or phone) plus full-screen colour states.
// Built for Deaf and hard-of-hearing runners; works with or without music.
// See docs/pulse-mode.md for the design and the research behind it.

/**
 * 'guide': 8 beats at the target cadence right after each speed up / slow
 * down cue, to help lock back in (the recommended mode). 'continuous': a
 * beat the whole run (battery; on Apple Watch it also pauses heart-rate
 * readings while the motor runs).
 */
export type MetronomeMode = 'off' | 'guide' | 'continuous';

export type PulseSettings = {
  enabled: boolean;
  /** Speed up / slow down cues. */
  offPaceCues: boolean;
  /** One tap when you're back in range after a cue. */
  backOnTarget: boolean;
  metronome: MetronomeMode;
  /** Beat on every step instead of every other step (one foot). */
  metronomeEveryStep: boolean;
  /**
   * While Adagio plays a song with a known tempo, the beat follows the
   * song's tempo instead of the target cadence, so taps don't slide in and
   * out of time with the music.
   */
  beatFollowsMusic: boolean;
  /** A soft tick on each beat (iPhone). Unlike vibration, it works with the phone locked. */
  metronomeSound: boolean;
  /** Experimental: nudge the beat so it lands on the runner's steps (phone in a pocket). */
  beatFootfallSync: boolean;
  /** Timing nudge for every beat, in ms: positive = later, negative = earlier. */
  timingNudgeMs: number;
  /** Full-screen colour states on the phone and watch. */
  visuals: boolean;
  /** Spoken cues while Pulse Mode is on. With Pulse Mode off, cues are always spoken as before. */
  spokenCues: boolean;
  /** Keep the phone screen on during runs (phone-only runners in an armband). */
  keepScreenOn: boolean;
  /** The visual walkthrough has been shown once. */
  onboardingSeen: boolean;
  /** "Not now" on Home's Pulse Mode card. */
  homeCardDismissed: boolean;
};

export const DEFAULT_PULSE_SETTINGS: PulseSettings = {
  enabled: false,
  offPaceCues: true,
  backOnTarget: true,
  metronome: 'off',
  metronomeEveryStep: false,
  beatFollowsMusic: true,
  metronomeSound: false,
  beatFootfallSync: false,
  timingNudgeMs: 0,
  visuals: true,
  spokenCues: false,
  keepScreenOn: false,
  onboardingSeen: false,
  homeCardDismissed: false,
};

/** Beats in a guide burst. */
export const GUIDE_BEATS = 8;

/** Largest Timing nudge either way, in ms. */
export const NUDGE_LIMIT_MS = 150;

/**
 * Milliseconds between metronome beats at this cadence. Exact on purpose:
 * rounding 352.94 ms (170 spm) to 353 made the beat run 0.3 s late over a
 * 30-minute run.
 */
export function beatIntervalMs(targetSpm: number, everyStep: boolean): number {
  const beatsPerMinute = everyStep ? targetSpm : targetSpm / 2;
  return 60_000 / beatsPerMinute;
}

type PulseSettingsState = {
  pulse: PulseSettings;
  isLoading: boolean;
  updatePulse: (patch: Partial<PulseSettings>) => Promise<void>;
};

const PulseSettingsContext = createContext<PulseSettingsState | undefined>(undefined);

// One small JSON blob, same store as the other settings.
const PULSE_SETTINGS_KEY = 'adagio_pulse_settings';

function parse(stored: string | null): PulseSettings {
  if (!stored) return DEFAULT_PULSE_SETTINGS;
  try {
    const raw = JSON.parse(stored);
    const merged = { ...DEFAULT_PULSE_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!['off', 'guide', 'continuous'].includes(merged.metronome)) merged.metronome = 'off';
    const nudge = Number(merged.timingNudgeMs);
    merged.timingNudgeMs = Number.isFinite(nudge) ? Math.max(-NUDGE_LIMIT_MS, Math.min(NUDGE_LIMIT_MS, Math.round(nudge))) : 0;
    return merged;
  } catch {
    return DEFAULT_PULSE_SETTINGS;
  }
}

export function PulseSettingsProvider({ children }: { children: React.ReactNode }) {
  const [pulse, setPulse] = useState<PulseSettings>(DEFAULT_PULSE_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  // Latest value for back-to-back updates that land before a re-render.
  const latest = useRef(pulse);

  useEffect(() => {
    SecureStore.getItemAsync(PULSE_SETTINGS_KEY)
      .then((stored) => {
        latest.current = parse(stored);
        setPulse(latest.current);
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  // Keep the watch told (it vibrates and colours its own screen). The
  // native modules remember this and re-send it with each target update,
  // so a watch that connects later still gets it.
  const { setPulseConfig } = useLiveCadence();
  const { cadenceSource } = useSettings();
  useEffect(() => {
    if (isLoading) return;
    setPulseConfig({
      enabled: pulse.enabled,
      metronome: pulse.metronome,
      everyStep: pulse.metronomeEveryStep,
      visuals: pulse.visuals,
      backOnTarget: pulse.backOnTarget,
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, cadenceSource, pulse.enabled, pulse.metronome, pulse.metronomeEveryStep, pulse.visuals, pulse.backOnTarget]);

  const updatePulse = useCallback(async (patch: Partial<PulseSettings>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setPulse(next);
    await SecureStore.setItemAsync(PULSE_SETTINGS_KEY, JSON.stringify(next));
  }, []);

  return (
    <PulseSettingsContext.Provider value={{ pulse, isLoading, updatePulse }}>{children}</PulseSettingsContext.Provider>
  );
}

export function usePulseSettings() {
  const ctx = useContext(PulseSettingsContext);
  if (!ctx) throw new Error('usePulseSettings must be used within PulseSettingsProvider');
  return ctx;
}
