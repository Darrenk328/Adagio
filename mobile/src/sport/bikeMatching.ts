// How a pedalling cadence (rpm) turns into a music tempo (BPM) and a
// metronome beat. Pure maths, no React.
//
// A crank turn has two pedal strokes: left foot down, right foot down. So
// there are two natural ways to line music up with pedalling:
//
//   '1x': one beat per full turn of the crank.  85 rpm -> 85 BPM.
//   '2x': one beat per pedal stroke (each foot). 85 rpm -> 170 BPM.
//
// '2x' is the same idea as running, where the cadence counts both feet.

export type BikeMatchMode = '1x' | '2x';

export const BIKE_MATCH_MODES: readonly BikeMatchMode[] = ['2x', '1x'];

export function isBikeMatchMode(value: unknown): value is BikeMatchMode {
  return value === '1x' || value === '2x';
}

/** Beats per crank turn: 1 or 2. */
export function beatsPerRevolution(mode: BikeMatchMode): 1 | 2 {
  return mode === '2x' ? 2 : 1;
}

/**
 * The music tempo to ask the matcher for.
 * 85 rpm -> 85 BPM ('1x') or 170 BPM ('2x'). Bad input gives 0.
 */
export function musicTempoForRpm(rpm: number, mode: BikeMatchMode): number {
  if (!Number.isFinite(rpm) || rpm <= 0) return 0;
  return rpm * beatsPerRevolution(mode);
}

/** The other way round: which rpm a requested tempo stands for. */
export function rpmForMusicTempo(bpm: number, mode: BikeMatchMode): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 0;
  return bpm / beatsPerRevolution(mode);
}

/**
 * The song tempos that count as a match for a requested tempo: half, same,
 * double. This is the same rule the backend uses for running
 * (backend/src/services/matching.js tests a song's bpm, bpm*2 and bpm/2
 * against the target), written from the target's side.
 *
 * Example: asking for 85 accepts songs at 42.5, 85 and 170. That is why
 * '1x' still finds songs even though few songs are written at 85: the
 * matcher also takes double-time songs at 170.
 */
export function tempoCandidates(bpm: number): { half: number; same: number; double: number } {
  return { half: bpm / 2, same: bpm, double: bpm * 2 };
}

/**
 * What to send to the backend's /match call (`matchTracks(tracks, cadence,
 * tolerance)` in api/client.ts) for a bike target.
 *
 * The tolerance is typed in rpm, so in '2x' it is doubled along with the
 * target: "plus or minus 5 rpm" must mean the same band of pedalling
 * speeds in both modes (85 +/- 5 rpm is 170 +/- 10 BPM).
 */
export function matchRequestForRpm(
  rpm: number,
  toleranceRpm: number,
  mode: BikeMatchMode,
): { cadence: number; tolerance: number } {
  const k = beatsPerRevolution(mode);
  return { cadence: musicTempoForRpm(rpm, mode), tolerance: Math.max(0, toleranceRpm) * k };
}

/**
 * The song-tempo windows a request really accepts, lowest first, e.g.
 * 85 rpm +/- 5 in either mode: 80-90 and 160-180 (plus an extreme window
 * no real song sits in). Handy for explaining a match and for tests.
 */
export function acceptedSongTempoRanges(
  rpm: number,
  toleranceRpm: number,
  mode: BikeMatchMode,
): { min: number; max: number }[] {
  const { cadence, tolerance } = matchRequestForRpm(rpm, toleranceRpm, mode);
  if (cadence <= 0) return [];
  // A song at tempo s matches when s, 2s or s/2 lands in [cadence - tol, cadence + tol].
  return [0.5, 1, 2].map((f) => ({ min: (cadence - tolerance) * f, max: (cadence + tolerance) * f }));
}

/**
 * Time between metronome / Pulse beats while riding, in ms.
 * '1x': one beat per crank turn (85 rpm -> 705.9 ms).
 * '2x': one beat per pedal stroke (85 rpm -> 352.9 ms).
 * Not rounded, for the same reason as beatIntervalMs in Pulse settings:
 * rounding makes the beat drift over a long session. Bad input gives null.
 */
export function bikeBeatPeriodMs(rpm: number, mode: BikeMatchMode): number | null {
  const bpm = musicTempoForRpm(rpm, mode);
  return bpm > 0 ? 60_000 / bpm : null;
}

/**
 * The beat period to use while a song with a known tempo plays: the song's
 * own beat, moved by whole halvings/doublings to sit closest to the beat
 * the rider asked for. Same maths as `musicBeatPeriodMs` in pulse/beat.ts
 * (copied here, four lines, because that file imports React Native and
 * can't be loaded in the plain-Node tests).
 *
 * Example: an 85 BPM song at 85 rpm in '2x' gives a 170 BPM beat.
 */
export function bikeMusicBeatPeriodMs(songBpm: number, rpm: number, mode: BikeMatchMode): number | null {
  const wanted = bikeBeatPeriodMs(rpm, mode);
  if (wanted == null) return null;
  if (!(songBpm > 0)) return wanted;
  const songPeriodMs = 60_000 / songBpm;
  const octaves = Math.round(Math.log2(wanted / songPeriodMs));
  return songPeriodMs * 2 ** octaves;
}

/** Short option labels for Settings. */
export const BIKE_MATCH_MODE_LABEL: Record<BikeMatchMode, string> = {
  '2x': 'Your pedal strokes (2×)',
  '1x': 'Your revolutions (1×)',
};

/**
 * One sentence for the UI that explains the mode with the rider's own
 * numbers. Pass the rider's target rpm (falls back to 85).
 */
export function explainBikeMatching(mode: BikeMatchMode, rpm: number = 85): string {
  const r = Number.isFinite(rpm) && rpm > 0 ? Math.round(rpm) : 85;
  if (mode === '2x') {
    return `One beat for each pedal stroke: at ${r} rpm Adagio looks for songs around ${r * 2} BPM, or ${r} BPM songs felt in double time.`;
  }
  return `One beat for each full turn of the pedals: at ${r} rpm Adagio looks for songs around ${r} BPM, or ${r * 2} BPM songs felt in half time.`;
}
