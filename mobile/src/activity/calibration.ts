// Comfortable-pace calibration: "Walk normally for 2 minutes." Adagio
// listens to the person's rhythm and takes the middle of it as their
// comfortable rhythm, which every gentle target then starts from.
//
// Pure functions: readings in, a result out. The screen (CalibrationScreen)
// only collects readings and shows the answer.

import { CALIBRATION } from '../safety/gentleDefaults';
import { sessionCoaching, type SessionCoaching } from '../safety/safety';
import type { ActivityId } from './activity';

export type CalibrationReading = {
  /** Seconds since the calibration started. */
  t: number;
  /** The rhythm at that moment (steps or pedal turns per minute). */
  value: number;
};

export type CalibrationResult =
  | { ok: true; comfortable: number; readings: number; /** Lowest and highest of the middle half, for "you were between…". */ low: number; high: number }
  | { ok: false; reason: 'tooFew' | 'outOfRange'; readings: number; message: string };

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The person's comfortable rhythm from a calibration's readings.
 *
 * - The first seconds are left out (people start slow and settle).
 * - Readings where the person had stopped are left out.
 * - The median is used, not the average, so a pause to cross a road or one
 *   wild reading does not move the answer.
 */
export function measureComfortable(
  readings: CalibrationReading[],
  activity: ActivityId,
  options: { gentle?: boolean; settleSec?: number; minReadings?: number } = {},
): CalibrationResult {
  const coaching: SessionCoaching = sessionCoaching(activity, { gentle: options.gentle });
  const settle = options.settleSec ?? CALIBRATION.settleSec;
  const needed = options.minReadings ?? CALIBRATION.minReadings;
  const usable = readings
    .filter((r) => Number.isFinite(r.value) && Number.isFinite(r.t) && r.t >= settle && r.value >= coaching.minActive)
    .map((r) => r.value)
    .sort((a, b) => a - b);
  if (usable.length < needed) {
    return {
      ok: false,
      reason: 'tooFew',
      readings: usable.length,
      message: 'Adagio could not measure enough of your movement. Check your watch or sensor is connected, then try again.',
    };
  }
  const comfortable = Math.round(median(usable));
  if (comfortable < coaching.range.min || comfortable > coaching.range.max) {
    return {
      ok: false,
      reason: 'outOfRange',
      readings: usable.length,
      message: 'That reading looks unusual. Try again, or set your rhythm yourself.',
    };
  }
  const low = Math.round(usable[Math.floor(usable.length * 0.25)]);
  const high = Math.round(usable[Math.min(usable.length - 1, Math.floor(usable.length * 0.75))]);
  return { ok: true, comfortable, readings: usable.length, low, high };
}

/** 0 to 1: how far through the calibration the clock is. */
export function calibrationProgress(elapsedSec: number, durationSec: number = CALIBRATION.durationSec): number {
  if (!(durationSec > 0)) return 1;
  return Math.max(0, Math.min(1, elapsedSec / durationSec));
}

/** "1 minute 20 seconds left", for the screen and VoiceOver. */
export function timeLeftText(elapsedSec: number, durationSec: number = CALIBRATION.durationSec): string {
  const left = Math.max(0, Math.ceil(durationSec - elapsedSec));
  if (left === 0) return 'Done';
  const minutes = Math.floor(left / 60);
  const seconds = left % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes} minute${minutes === 1 ? '' : 's'}`);
  if (seconds > 0) parts.push(`${seconds} second${seconds === 1 ? '' : 's'}`);
  return `${parts.join(' ')} left`;
}

/**
 * No watch or sensor: the person taps a button in time with their steps
 * (or pedal turns) and Adagio works the rhythm out from the taps.
 * `tapTimesMs` are the times of the taps. Returns null until there are
 * enough steady taps to trust.
 */
export function tempoFromTaps(tapTimesMs: number[], options: { minTaps?: number } = {}): number | null {
  const minTaps = options.minTaps ?? 8;
  if (tapTimesMs.length < minTaps) return null;
  const gaps: number[] = [];
  for (let i = 1; i < tapTimesMs.length; i += 1) {
    const gap = tapTimesMs[i] - tapTimesMs[i - 1];
    // A gap over 3 s is a pause, not a step; under 150 ms is a double tap.
    if (gap >= 150 && gap <= 3000) gaps.push(gap);
  }
  if (gaps.length < minTaps - 1) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  return Math.round(60_000 / median(sorted));
}
