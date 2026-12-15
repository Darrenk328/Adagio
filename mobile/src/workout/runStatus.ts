/** "12 minutes 5 seconds" (what VoiceOver should say for 12:05). */
export function spokenDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [];
  if (h) parts.push(part(h, 'hour'));
  if (m) parts.push(part(m, 'minute'));
  if (s || parts.length === 0) parts.push(part(s, 'second'));
  return parts.join(' ');
}

const METERS = { mi: 1609.344, km: 1000 } as const;

/**
 * The whole run in one sentence, for VoiceOver's "Read status" action:
 * live numbers would chatter if they were announced as they change, so the
 * runner asks for them instead.
 */
export function runStatus(input: {
  elapsedSec: number;
  paused: boolean;
  cadence: number | null | undefined;
  target: number | null | undefined;
  unit: string;
  distanceMeters?: number | null;
  paceUnit: 'mi' | 'km';
}): string {
  const lower = input.unit.toLowerCase();
  const unit = lower === 'spm' ? 'steps per minute' : lower === 'rpm' ? 'revolutions per minute' : input.unit;
  const parts = [`${input.paused ? 'Paused at' : 'Elapsed'} ${spokenDuration(input.elapsedSec)}`];
  if (input.cadence != null) {
    let cadence = `Cadence ${input.cadence} ${unit}`;
    if (input.target) {
      const diff = input.cadence - input.target;
      cadence += `, target ${input.target}, ${diff === 0 ? 'on target' : `${Math.abs(diff)} ${diff > 0 ? 'over' : 'under'}`}`;
    }
    parts.push(cadence);
  } else if (input.target) {
    parts.push(`Target cadence ${input.target} ${unit}`);
  }
  if (input.distanceMeters != null && input.distanceMeters > 0) {
    const value = input.distanceMeters / METERS[input.paceUnit];
    parts.push(`Distance ${value.toFixed(2)} ${input.paceUnit === 'mi' ? 'miles' : 'kilometres'}`);
  }
  return parts.join('. ') + '.';
}
