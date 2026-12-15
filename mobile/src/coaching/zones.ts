// Heart-rate zones and pace zones: plain arithmetic for sorting a reading
// into "below / in / above".
//
// IMPORTANT (wording): none of this is medical guidance. The age formula is
// a rough population average that can be 10 to 20 beats out for any one
// person. The app must always label it as an estimate and let people type in
// a measured maximum instead. Show HR_ZONES_NOTE next to any zone numbers.

import { PACE_TOLERANCE_SEC } from '../cadence/cadenceCoach';

export const HR_ZONES_NOTE =
  'Heart-rate zones here are rough guides worked out from a maximum heart rate. They are not medical advice. Listen to your body, and stop if you feel pain.';

export const AGE_ESTIMATE_LABEL = 'Rough estimate from age (220 − age). Enter a measured maximum if you know yours.';

/** Readings outside this are sensor glitches, not heartbeats. */
export const HR_PLAUSIBLE = { min: 30, max: 240 } as const;
/** A typed-in maximum outside this is almost certainly a typo. */
export const MAX_HR_RANGE = { min: 100, max: 230 } as const;
export const AGE_RANGE = { min: 10, max: 100 } as const;

export function isPlausibleHr(bpm: unknown): bpm is number {
  return typeof bpm === 'number' && Number.isFinite(bpm) && bpm >= HR_PLAUSIBLE.min && bpm <= HR_PLAUSIBLE.max;
}

/** The well-known rough rule: 220 minus age. null for an age we don't believe. */
export function estimateMaxHrFromAge(age: unknown): number | null {
  if (typeof age !== 'number' || !Number.isFinite(age)) return null;
  if (age < AGE_RANGE.min || age > AGE_RANGE.max) return null;
  return Math.round(220 - age);
}

export type MaxHr = {
  maxHr: number;
  /** 'measured' = the person typed it in. 'ageEstimate' = 220 − age. */
  source: 'measured' | 'ageEstimate';
  /** Text to show under the number so an estimate is never mistaken for a fact. */
  label: string;
};

/** A measured maximum always wins over the age estimate. null if neither is usable. */
export function resolveMaxHr(input: { age?: number | null; measuredMaxHr?: number | null }): MaxHr | null {
  const m = input.measuredMaxHr;
  if (typeof m === 'number' && Number.isFinite(m) && m >= MAX_HR_RANGE.min && m <= MAX_HR_RANGE.max) {
    return { maxHr: Math.round(m), source: 'measured', label: 'Your measured maximum' };
  }
  const est = estimateMaxHrFromAge(input.age);
  return est == null ? null : { maxHr: est, source: 'ageEstimate', label: AGE_ESTIMATE_LABEL };
}

export type HrZoneNumber = 1 | 2 | 3 | 4 | 5;

export type HrZone = {
  zone: HrZoneNumber;
  /** Effort words, not physiology words. */
  name: string;
  lowPct: number;
  highPct: number;
  /** First beat-per-minute value in the zone. */
  lowBpm: number;
  /** Last value in the zone (zone 5 ends at the maximum). */
  highBpm: number;
};

/** The common five-zone split, as percentages of maximum heart rate. */
export const HR_ZONE_PERCENTS: readonly { zone: HrZoneNumber; name: string; lowPct: number; highPct: number }[] = [
  { zone: 1, name: 'Very easy', lowPct: 50, highPct: 60 },
  { zone: 2, name: 'Easy', lowPct: 60, highPct: 70 },
  { zone: 3, name: 'Steady', lowPct: 70, highPct: 80 },
  { zone: 4, name: 'Hard', lowPct: 80, highPct: 90 },
  { zone: 5, name: 'Very hard', lowPct: 90, highPct: 100 },
];

/** Five zones for a maximum heart rate. Zones never overlap: each starts one beat after the last ends. */
export function hrZones(maxHr: number): HrZone[] {
  if (!Number.isFinite(maxHr) || maxHr <= 0) return [];
  const lows = HR_ZONE_PERCENTS.map((z) => Math.round((maxHr * z.lowPct) / 100));
  return HR_ZONE_PERCENTS.map((z, i) => ({
    ...z,
    lowBpm: lows[i],
    highBpm: i < lows.length - 1 ? lows[i + 1] - 1 : Math.round(maxHr),
  }));
}

/**
 * Which zone a reading is in. 0 = under zone 1 (resting / warming up).
 * Anything over the maximum still counts as zone 5. null = not a believable reading.
 */
export function classifyHr(bpm: unknown, zones: readonly HrZone[]): 0 | HrZoneNumber | null {
  if (!isPlausibleHr(bpm) || zones.length === 0) return null;
  let found: 0 | HrZoneNumber = 0;
  for (const z of zones) if (bpm >= z.lowBpm) found = z.zone;
  return found;
}

export type Position = 'below' | 'in' | 'above';

/** Where a reading sits against a low–high range (both ends count as in). */
export function hrVsRange(bpm: unknown, range: { lowBpm: number; highBpm: number }): Position | null {
  if (!isPlausibleHr(bpm)) return null;
  if (bpm < range.lowBpm) return 'below';
  if (bpm > range.highBpm) return 'above';
  return 'in';
}

/** The low–high range for one target zone, ready for the live coach. null if there are no zones. */
export function hrTargetRange(zones: readonly HrZone[], target: HrZoneNumber): { lowBpm: number; highBpm: number } | null {
  const z = zones.find((x) => x.zone === target);
  return z ? { lowBpm: z.lowBpm, highBpm: z.highBpm } : null;
}

// ---------------------------------------------------------------------------
// Pace zones. Pace is seconds per mile or km, so a SMALLER number is FASTER.

export type PaceZoneId = 'muchSlower' | 'slower' | 'onPace' | 'faster' | 'muchFaster';

export type PaceZone = {
  id: PaceZoneId;
  name: string;
  /** Fastest pace in the zone, seconds per unit (null = no limit). */
  fastestSec: number | null;
  /** Slowest pace in the zone, seconds per unit (null = no limit). */
  slowestSec: number | null;
};

/** "Much" faster / slower starts this many tolerances away from the target. */
export const PACE_FAR_FACTOR = 3;

/**
 * Five bands around a target pace. "On pace" is target ± tolerance (15 s by
 * default, the same as live pace coaching); "much" starts at three times that.
 */
export function paceZones(targetSec: number, toleranceSec: number = PACE_TOLERANCE_SEC): PaceZone[] {
  if (!Number.isFinite(targetSec) || targetSec <= 0) return [];
  const tol = Number.isFinite(toleranceSec) && toleranceSec >= 0 ? toleranceSec : PACE_TOLERANCE_SEC;
  const far = tol * PACE_FAR_FACTOR;
  return [
    { id: 'muchFaster', name: 'Much faster', fastestSec: null, slowestSec: targetSec - far },
    { id: 'faster', name: 'Faster', fastestSec: targetSec - far, slowestSec: targetSec - tol },
    { id: 'onPace', name: 'On pace', fastestSec: targetSec - tol, slowestSec: targetSec + tol },
    { id: 'slower', name: 'Slower', fastestSec: targetSec + tol, slowestSec: targetSec + far },
    { id: 'muchSlower', name: 'Much slower', fastestSec: targetSec + far, slowestSec: null },
  ];
}

/** Which band a pace reading is in. Edges of "on pace" count as on pace. null = not a usable pace. */
export function classifyPace(paceSec: unknown, targetSec: number, toleranceSec: number = PACE_TOLERANCE_SEC): PaceZoneId | null {
  if (typeof paceSec !== 'number' || !Number.isFinite(paceSec) || paceSec <= 0) return null;
  if (!Number.isFinite(targetSec) || targetSec <= 0) return null;
  const diff = paceSec - targetSec; // positive = slower than target
  const far = toleranceSec * PACE_FAR_FACTOR;
  if (Math.abs(diff) <= toleranceSec) return 'onPace';
  if (diff > 0) return diff > far ? 'muchSlower' : 'slower';
  return -diff > far ? 'muchFaster' : 'faster';
}

/** Simple three-way answer for pace: are they slower than, on, or faster than target? */
export function paceVsTarget(paceSec: unknown, targetSec: number, toleranceSec: number = PACE_TOLERANCE_SEC): 'slower' | 'onPace' | 'faster' | null {
  const z = classifyPace(paceSec, targetSec, toleranceSec);
  if (z == null) return null;
  return z === 'onPace' ? 'onPace' : z === 'slower' || z === 'muchSlower' ? 'slower' : 'faster';
}
