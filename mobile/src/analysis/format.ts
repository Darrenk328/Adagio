// Words and numbers for the analysis screens. Pure text helpers (no React)
// so the exact sentences VoiceOver reads can be tested.

import type { ChartSeries, RunAnalysis } from './runAnalysis';
import { mean } from './stats';

const SPOKEN_UNITS: Record<string, string> = {
  spm: 'steps per minute',
  rpm: 'revolutions per minute',
  bpm: 'beats per minute',
};

/**
 * "spm" becomes "steps per minute" (VoiceOver spells the short units out as
 * letters). Anything else is returned as it is. The words match `spokenUnit`
 * in the sport config.
 */
export function spokenUnitFor(unitLabel: string): string {
  return SPOKEN_UNITS[unitLabel.trim().toLowerCase()] ?? unitLabel;
}

/** Shown wherever the app gives training advice. */
export const BODY_NOTE = 'Listen to your body, and stop if you feel pain.';

/** Shown next to trends and insights so nobody reads them as health advice. */
export const NOT_MEDICAL_NOTE = 'These are simple patterns from your own runs, not medical or coaching advice.';

/** "5:07" or "1:02:09". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** "45 seconds", "32 minutes", "1 hour 5 minutes": how a person would say it. */
export function durationWords(totalSeconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  if (s < 60) return plural(s, 'second');
  const minutes = Math.round(s / 60);
  if (minutes < 60) return plural(minutes, 'minute');
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? plural(h, 'hour') : `${plural(h, 'hour')} ${plural(m, 'minute')}`;
}

/** "+3", "−3", "0": a real minus sign so VoiceOver says "minus". */
export function signed(value: number, places = 0): string {
  const f = Math.pow(10, places);
  const r = Math.round(value * f) / f;
  if (r === 0) return '0';
  const body = Math.abs(r).toFixed(places);
  return r > 0 ? `+${body}` : `−${body}`;
}

/** "9:30" pace from seconds per mile or km. */
export function formatPace(secondsPerUnit: number): string {
  return formatClock(secondsPerUnit);
}

/**
 * One or two sentences that say what the chart shows, for VoiceOver and for
 * anyone who finds the chart hard to read:
 * "Cadence over 32 minutes: mostly 168 to 174 steps per minute, target 170. In zone 71% of the time."
 * The unit is written out in full because this is read aloud, never shown.
 */
export function describeChart(analysis: RunAnalysis, unitLabel = 'spm'): string {
  if (!analysis.hasData) return 'No cadence readings were saved for this workout.';
  const parts: string[] = [];
  const low = Math.round(analysis.typicalLow as number);
  const high = Math.round(analysis.typicalHigh as number);
  const spokenUnit = spokenUnitFor(unitLabel);
  let first = `Cadence over ${durationWords(analysis.durationSec)}: `;
  first += low === high ? `mostly ${low} ${spokenUnit}` : `mostly ${low} to ${high} ${spokenUnit}`;
  if (analysis.target != null) first += `, target ${Math.round(analysis.target)}`;
  else if (analysis.segments.length > 0) first += `, ${plural(analysis.segments.length, 'interval')} with their own targets`;
  parts.push(`${first}.`);
  if (analysis.zone && analysis.zone.totalSec > 0) {
    parts.push(`In zone ${analysis.zone.inPct}% of the time, below ${analysis.zone.belowPct}%, above ${analysis.zone.abovePct}%.`);
  }
  if (analysis.stoppedSec >= 30) parts.push(`Stopped for ${durationWords(analysis.stoppedSec)}.`);
  if (analysis.noDataSec >= 30) parts.push(`No readings for ${durationWords(analysis.noDataSec)}.`);
  return parts.join(' ');
}

export type ChartTableRow = {
  key: string;
  /** "0:00 to 3:00" */
  time: string;
  /** "171 spm", "Stopped" or "No data". */
  cadence: string;
  /** "In zone", "Below zone", "Above zone", or "" when there is no target. */
  zone: string;
  /** Everything in one sentence, for VoiceOver, with the unit in full ("171 steps per minute"). */
  spoken: string;
};

const ZONE_WORDS = { in: 'In zone', below: 'Below zone', above: 'Above zone', none: '' } as const;

/**
 * The chart as a short table: the run cut into at most `maxRows` equal
 * rows, each with its average cadence and where that sat against the target.
 */
export function chartTableRows(series: ChartSeries, unitLabel = 'spm', maxRows = 12): ChartTableRow[] {
  const n = series.buckets.length;
  if (n === 0) return [];
  const rows = Math.min(maxRows, n);
  const out: ChartTableRow[] = [];
  for (let r = 0; r < rows; r++) {
    const from = Math.floor((r * n) / rows);
    const to = Math.floor(((r + 1) * n) / rows);
    const group = series.buckets.slice(from, Math.max(to, from + 1));
    const time = `${formatClock(group[0].tStart)} to ${formatClock(group[group.length - 1].tEnd)}`;
    const moving = group.filter((b) => b.cadence != null);
    let cadence: string;
    let spokenCadence: string;
    let zone = '';
    if (moving.length > 0) {
      const average = Math.round(mean(moving.map((b) => b.cadence as number)) as number);
      cadence = `${average} ${unitLabel}`;
      spokenCadence = `${average} ${spokenUnitFor(unitLabel)}`;
      // The zone most of the row's buckets were in.
      const counts = { in: 0, below: 0, above: 0, none: 0 };
      for (const b of moving) counts[b.zone] += 1;
      const top = (['in', 'below', 'above', 'none'] as const).reduce((a, b) => (counts[b] > counts[a] ? b : a));
      zone = ZONE_WORDS[top];
    } else if (group.some((b) => b.state === 'stopped')) {
      cadence = spokenCadence = 'Stopped';
    } else {
      cadence = spokenCadence = 'No data';
    }
    out.push({ key: String(r), time, cadence, zone, spoken: zone ? `${time}: ${spokenCadence}, ${zone.toLowerCase()}.` : `${time}: ${spokenCadence}.` });
  }
  return out;
}
