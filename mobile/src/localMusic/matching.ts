import type { LocalTrack } from '../../modules/local-music';

/** How far a song may be sped up or slowed down to hit the target (8%). */
export const DEFAULT_MAX_STRETCH = 0.08;

export type LocalMatch = {
  track: LocalTrack;
  /** The tempo the song is treated as: its BPM, or half or double it. */
  effectiveBpm: number;
  /** Which of those it was. */
  feel: 'as-is' | 'double' | 'half';
  /** Playback speed that makes the beat land exactly on the target cadence. */
  baseRate: number;
  /** How much the speed changes, as a fraction (0.03 = 3% faster, −0.03 = 3% slower). */
  stretch: number;
};

/**
 * Finds the best way to play one song at `targetCadence` steps per minute.
 *
 * A song's beat can be felt at half or double speed (an 85 BPM song works
 * for 170 spm: two steps per beat), so all three are tried and the one
 * needing the smallest speed change wins. Because Adagio controls the
 * speed of local files exactly, the result is a beat ON the target, not
 * just near it. Returns null when even the best option needs more than
 * `maxStretch`, or the song has no tempo yet.
 */
export function matchTrack(track: LocalTrack, targetCadence: number, maxStretch = DEFAULT_MAX_STRETCH): LocalMatch | null {
  if (!track.bpm || track.bpm <= 0 || !(targetCadence > 0)) return null;
  const options: { bpm: number; feel: LocalMatch['feel'] }[] = [
    { bpm: track.bpm, feel: 'as-is' },
    { bpm: track.bpm * 2, feel: 'double' },
    { bpm: track.bpm / 2, feel: 'half' },
  ];
  let best: LocalMatch | null = null;
  for (const option of options) {
    const baseRate = targetCadence / option.bpm;
    const stretch = baseRate - 1;
    if (Math.abs(stretch) > maxStretch + 1e-9) continue;
    if (!best || Math.abs(stretch) < Math.abs(best.stretch)) {
      best = { track, effectiveBpm: option.bpm, feel: option.feel, baseRate, stretch };
    }
  }
  return best;
}

/** Every song that can be played at the target, the ones needing the least change first. */
export function matchLibrary(tracks: LocalTrack[], targetCadence: number, maxStretch = DEFAULT_MAX_STRETCH): LocalMatch[] {
  return tracks
    .map((track) => matchTrack(track, targetCadence, maxStretch))
    .filter((m): m is LocalMatch => m != null)
    .sort((a, b) => Math.abs(a.stretch) - Math.abs(b.stretch) || a.track.title.localeCompare(b.track.title));
}

/** "3% faster", "1% slower", "original speed". */
export function describeStretch(stretch: number): string {
  const percent = Math.round(Math.abs(stretch) * 100);
  if (percent === 0) return 'original speed';
  return `${percent}% ${stretch > 0 ? 'faster' : 'slower'}`;
}

/** "128 BPM", or "85 BPM (two steps per beat)". */
export function describeTempo(match: LocalMatch): string {
  const bpm = Math.round(match.track.bpm ?? 0);
  if (match.feel === 'double') return `${bpm} BPM (two steps per beat)`;
  if (match.feel === 'half') return `${bpm} BPM (a step every other beat)`;
  return `${bpm} BPM`;
}

/** "12.4 MB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}
