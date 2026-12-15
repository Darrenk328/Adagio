import { beatIntervalMs, type PulseSettings } from './PulseSettingsContext';

/** What the metronome beat is following right now. */
export type BeatSource = 'cadence' | 'music';

export type Beat = {
  /** Exact time between beats, in ms. */
  periodMs: number;
  /** Beats per minute, for display. */
  bpm: number;
  source: BeatSource;
};

/**
 * The beat period to use when following a song. A song's beat can be felt
 * at half or double speed, so this takes the song's beat times a power of
 * two (…½, 1, 2…) that is closest to the beat the runner asked for.
 * Example: an 85 BPM song with "beat on every step" at 170 spm gives 170.
 * (Same maths as BeatMath.musicPeriod in the native AdagioCore module.)
 */
/** The shortest beat any output accepts when following music. */
export const MIN_MUSIC_PERIOD_MS = 300;

export function musicBeatPeriodMs(songBpm: number, wantedPeriodMs: number): number {
  if (!(songBpm > 0) || !(wantedPeriodMs > 0)) return wantedPeriodMs;
  const songPeriodMs = 60_000 / songBpm;
  const octaves = Math.round(Math.log2(wantedPeriodMs / songPeriodMs));
  let periodMs = songPeriodMs * 2 ** octaves;
  // Never faster than the outputs can play (the Apple Watch needs 300 ms
  // between taps): drop to the slower octave instead.
  while (periodMs < MIN_MUSIC_PERIOD_MS) periodMs *= 2;
  return periodMs;
}

/**
 * Decides the metronome beat: the target cadence, or the playing song's
 * tempo when "Beat follows the music" is on and the tempo is known.
 */
export function resolveBeat(
  pulse: Pick<PulseSettings, 'metronomeEveryStep' | 'beatFollowsMusic'>,
  targetCadence: number | undefined | null,
  musicBpm: number | undefined | null,
): Beat | null {
  if (!targetCadence || targetCadence <= 0) return null;
  const wanted = beatIntervalMs(targetCadence, pulse.metronomeEveryStep);
  if (pulse.beatFollowsMusic && musicBpm && musicBpm > 0) {
    const periodMs = musicBeatPeriodMs(musicBpm, wanted);
    return { periodMs, bpm: 60_000 / periodMs, source: 'music' };
  }
  return { periodMs: wanted, bpm: 60_000 / wanted, source: 'cadence' };
}
