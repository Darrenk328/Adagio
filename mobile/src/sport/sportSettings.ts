// The saved bike/run choices, and the pure helpers that read and change
// them. The React part (loading, saving) is SportSettingsContext.tsx; this
// file has no React so Jest can test it.

import { isBikeMatchMode, type BikeMatchMode } from './bikeMatching';
import { DEFAULT_BIKE_MATCH_MODE } from './defaultBikeMatchMode';
import { clampTarget, isSport, SPORT_CONFIG, type Sport } from './sport';

export type SportSettings = {
  /** The sport picked last time, so the start screen opens on it. */
  lastSport: Sport;
  /** "Music follows": pedal strokes ('2x') or revolutions ('1x'). */
  bikeMatchMode: BikeMatchMode;
  /** The rpm the target box starts on for a ride. */
  bikeDefaultTargetRpm: number;
};

export const DEFAULT_SPORT_SETTINGS: SportSettings = {
  lastSport: 'run',
  bikeMatchMode: DEFAULT_BIKE_MATCH_MODE,
  bikeDefaultTargetRpm: SPORT_CONFIG.bike.defaultTarget,
};

/** One small JSON blob, same store as the Pulse settings. */
export const SPORT_SETTINGS_KEY = 'adagio_sport_settings';

/** Makes any object safe: unknown values fall back to the defaults. */
function clean(raw: Record<string, unknown>): SportSettings {
  return {
    lastSport: isSport(raw.lastSport) ? raw.lastSport : DEFAULT_SPORT_SETTINGS.lastSport,
    bikeMatchMode: isBikeMatchMode(raw.bikeMatchMode) ? raw.bikeMatchMode : DEFAULT_SPORT_SETTINGS.bikeMatchMode,
    bikeDefaultTargetRpm:
      raw.bikeDefaultTargetRpm == null
        ? DEFAULT_SPORT_SETTINGS.bikeDefaultTargetRpm
        : clampTarget('bike', raw.bikeDefaultTargetRpm),
  };
}

/** Reads what was saved. Nothing saved, broken JSON or odd values all give safe settings. */
export function parseSportSettings(stored: string | null | undefined): SportSettings {
  if (!stored) return DEFAULT_SPORT_SETTINGS;
  try {
    const raw = JSON.parse(stored);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_SPORT_SETTINGS;
    return clean(raw as Record<string, unknown>);
  } catch {
    return DEFAULT_SPORT_SETTINGS;
  }
}

/** Applies a change and cleans the result (e.g. a target of 500 becomes 130). */
export function mergeSportSettings(current: SportSettings, patch: Partial<SportSettings>): SportSettings {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return clean({ ...current, ...defined });
}

/**
 * The sport to actually use. While the cycling feature switch is off, a
 * saved 'bike' (from a tester build) must not leak into a normal build.
 */
export function effectiveSport(settings: SportSettings, cyclingEnabled: boolean): Sport {
  return cyclingEnabled ? settings.lastSport : 'run';
}
