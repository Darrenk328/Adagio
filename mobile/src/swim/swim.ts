// Swimming on the phone side (2.0 Move Your Way).
//
// The swim itself happens on the watch: the phone stays in the locker.
// The Apple Watch or Garmin counts strokes and lengths, taps the wrist to
// the stroke rhythm, and sends a summary when the phone is next in reach.
// This file turns that summary into a saved session, and holds the swim
// maths the phone needs (pace, strokes per length, song matching).
//
// Pure: no React, no phone.

import { SWIM } from '../safety/gentleDefaults';

/** What is kept with a saved swim. */
export type SwimDetails = {
  source: 'appleWatch' | 'garmin';
  location: 'pool' | 'openWater';
  poolLengthMeters: number | null;
  lengths: number;
  distanceMeters: number;
  strokes: number | null;
  /** Time actually swimming (rests left out), when the watch reports it. */
  swimmingSec: number | null;
  avgStrokesPerMin: number | null;
  targetStrokesPerMin: number | null;
};

export type SwimRecordInput = {
  startedAtMs: number;
  durationSec: number;
  swim: SwimDetails;
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n >= 0 ? Math.round(n) : null;
};

/** A stroke rate the app will show: inside the range in gentleDefaults, otherwise treated as "not known". */
export function cleanStrokeRate(v: unknown): number | null {
  const n = num(v);
  if (n == null || n < SWIM.range.min || n > SWIM.range.max) return null;
  return Math.round(n * 10) / 10;
}

/** From the Apple Watch (modules/healthkit-cadence SwimSummary). null when the summary is unusable. */
export function fromAppleWatch(s: {
  startedAtMs?: unknown;
  durationSec?: unknown;
  swimmingSec?: unknown;
  location?: unknown;
  poolLengthMeters?: unknown;
  laps?: unknown;
  distanceMeters?: unknown;
  strokes?: unknown;
  avgStrokesPerMin?: unknown;
  targetStrokesPerMin?: unknown;
}): SwimRecordInput | null {
  const startedAtMs = num(s.startedAtMs);
  const durationSec = num(s.durationSec);
  if (startedAtMs == null || startedAtMs <= 0 || durationSec == null || durationSec <= 0) return null;
  const pool = num(s.poolLengthMeters);
  const lengths = count(s.laps) ?? 0;
  return {
    startedAtMs,
    durationSec: Math.round(durationSec),
    swim: {
      source: 'appleWatch',
      location: s.location === 'openWater' ? 'openWater' : 'pool',
      poolLengthMeters: pool != null && pool > 0 ? pool : null,
      lengths,
      distanceMeters: Math.max(0, num(s.distanceMeters) ?? (pool != null ? lengths * pool : 0)),
      strokes: count(s.strokes),
      swimmingSec: num(s.swimmingSec) != null ? Math.round(num(s.swimmingSec) as number) : null,
      avgStrokesPerMin: cleanStrokeRate(s.avgStrokesPerMin),
      targetStrokesPerMin: cleanStrokeRate(s.targetStrokesPerMin),
    },
  };
}

/** From the Garmin (modules/garmin-cadence GarminSwimSummary). Pool swims only. */
export function fromGarmin(s: {
  startedAtSec?: unknown;
  durationSec?: unknown;
  poolLengthMeters?: unknown;
  laps?: unknown;
  distanceMeters?: unknown;
  strokes?: unknown;
  avgStrokesPerMin?: unknown;
  targetStrokesPerMin?: unknown;
}): SwimRecordInput | null {
  const startedAtSec = num(s.startedAtSec);
  const durationSec = num(s.durationSec);
  if (startedAtSec == null || startedAtSec <= 0 || durationSec == null || durationSec <= 0) return null;
  const pool = num(s.poolLengthMeters);
  const lengths = count(s.laps) ?? 0;
  return {
    startedAtMs: Math.round(startedAtSec * 1000),
    durationSec: Math.round(durationSec),
    swim: {
      source: 'garmin',
      location: 'pool',
      poolLengthMeters: pool != null && pool > 0 ? pool : null,
      lengths,
      distanceMeters: Math.max(0, num(s.distanceMeters) ?? (pool != null ? lengths * pool : 0)),
      strokes: count(s.strokes),
      swimmingSec: null,
      avgStrokesPerMin: cleanStrokeRate(s.avgStrokesPerMin),
      targetStrokesPerMin: cleanStrokeRate(s.targetStrokesPerMin),
    },
  };
}

/**
 * True when this swim is already in History. The same summary can arrive
 * more than once (the watch re-sends until it is acknowledged), and the
 * start time is what identifies a swim: two starts within 2 seconds are
 * the same swim.
 */
export function alreadySaved(records: { activity?: string; startedAtMs?: number }[], startedAtMs: number): boolean {
  return records.some((r) => r.activity === 'swim' && r.startedAtMs != null && Math.abs(r.startedAtMs - startedAtMs) <= 2000);
}

// ---- Maths for the summary ----

/** Strokes a minute over the time spent swimming. null when there is too little to say. */
export function strokesPerMinute(strokes: number | null, swimmingSec: number | null): number | null {
  if (strokes == null || swimmingSec == null || strokes < 4 || swimmingSec < 20) return null;
  return cleanStrokeRate((strokes / swimmingSec) * 60);
}

/** Average strokes for one length of the pool. */
export function strokesPerLength(strokes: number | null, lengths: number): number | null {
  if (strokes == null || lengths <= 0) return null;
  return Math.round((strokes / lengths) * 10) / 10;
}

/** Seconds for 100 metres, over the time spent swimming (or the whole session when that is not known). */
export function pacePer100m(distanceMeters: number, swimmingSec: number | null, durationSec: number): number | null {
  const sec = swimmingSec ?? durationSec;
  if (distanceMeters < 25 || sec <= 0) return null;
  return Math.round((sec / distanceMeters) * 100);
}

/** "2:35" */
export function clockText(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "400 m", "1.2 km", or yards for a yard pool. */
export function distanceText(distanceMeters: number, poolLengthMeters: number | null): string {
  if (poolLengthMeters != null && Math.abs(poolLengthMeters - 22.86) < 0.01) return `${Math.round(distanceMeters / 0.9144)} yd`;
  return distanceMeters >= 1000 ? `${(distanceMeters / 1000).toFixed(1)} km` : `${Math.round(distanceMeters)} m`;
}

export function poolLabel(poolLengthMeters: number | null): string {
  return SWIM.poolLengths.find((p) => Math.abs(p.meters - (poolLengthMeters ?? -1)) < 0.01)?.label ?? 'Open water';
}

/** The title a swim is saved under. */
export function swimTitle(swim: Pick<SwimDetails, 'location'>): string {
  return swim.location === 'openWater' ? 'Open water swim' : 'Pool swim';
}

// ---- A swim playlist from the person's own files ----

export type SwimSong = {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  /** Beats of the song for each stroke: 2 means every second beat is a stroke. */
  beatsPerStroke: number;
  /** How far the song's tempo is from a perfect fit, as a fraction (0.02 = 2%). */
  off: number;
};

export const SWIM_SONG_TOLERANCE = 0.05;

/**
 * Songs whose beat fits a stroke rhythm: a stroke on every beat, or every
 * second, third or fourth beat. Waterproof headphones play files at their
 * own speed (Adagio can't change it in the water), so only songs that
 * already fit within 5% are listed, the closest first.
 */
export function swimPlaylist(tracks: { id: string; title: string; artist: string; bpm?: number | null }[], strokesPerMin: number): SwimSong[] {
  if (!(strokesPerMin > 0)) return [];
  const out: SwimSong[] = [];
  for (const t of tracks) {
    if (!t.bpm || t.bpm <= 0) continue;
    let best: SwimSong | null = null;
    for (const beatsPerStroke of [1, 2, 3, 4]) {
      const off = Math.abs(t.bpm / (strokesPerMin * beatsPerStroke) - 1);
      if (off <= SWIM_SONG_TOLERANCE && (!best || off < best.off)) best = { id: t.id, title: t.title, artist: t.artist, bpm: t.bpm, beatsPerStroke, off };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.off - b.off || a.title.localeCompare(b.title));
}

/** The list as plain text, to share or copy to another device. */
export function playlistText(songs: SwimSong[], strokesPerMin: number): string {
  const lines = [`Swim playlist for ${strokesPerMin} strokes a minute`, ''];
  songs.forEach((s, i) => lines.push(`${i + 1}. ${s.title} · ${s.artist} (${Math.round(s.bpm)} beats a minute, ${s.beatsPerStroke === 1 ? 'a stroke on every beat' : `a stroke every ${s.beatsPerStroke} beats`})`));
  return lines.join('\n');
}

/** Under the swim playlist: how the songs get onto waterproof headphones, said plainly. */
export const SWIM_PLAYLIST_HOW_TO =
  'To use the list: connect your headphones to a computer and copy these songs’ files onto them. Adagio can’t copy them for you.';
/** Apple Music songs are rented, not owned, so they cannot be copied anywhere. */
export const SWIM_PLAYLIST_APPLE_MUSIC = 'Songs from Apple Music can’t be copied to headphones, so only music files you own are listed here.';
