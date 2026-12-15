// The match report's state, as a pure reducer.
//
// One row per song. A row goes: queued -> resolving -> done.
//   queued    = waiting for the backend to say what the song is
//   resolving = backend answered; now asking Apple Music for a playable song
//   done      = finished (found, needs checking, or not found)
//
// All of this lives in memory only. Nothing here is written to disk, which
// matters for YouTube playlists: their titles must not be kept on the phone.
// When the screen closes the whole state object is thrown away.

import type { Track } from '../../api/client';
import { bestCadenceFit, type BpmSource, type ImportedTrackResult } from '../matchReport';
import type { Resolution, ResolveInput } from './resolveToCatalog';
import type { ImportedPlaylist } from './types';

export type RowStage = 'queued' | 'resolving' | 'done';
/** What the runner chose for a "check this" row. */
export type RowDecision = 'none' | 'kept' | 'removed';

export type ReportRow = {
  id: number;
  /** What the runner gave us. */
  artist: string;
  title: string;
  /** ISRC from a CSV file, if it had one. */
  isrc?: string;
  /** Tempo from a CSV file the runner made themselves (never from Exportify). */
  fileTempo?: number;
  stage: RowStage;
  backend: ImportedTrackResult | null;
  resolution: Resolution | null;
  decision: RowDecision;
  /** True while "Search again" is running for this row. */
  retrying: boolean;
};

export type ReportPhase = 'working' | 'done' | 'error';

export type ReportState = {
  rows: ReportRow[];
  phase: ReportPhase;
  /** Friendly message when a batch failed. */
  error: string | null;
};

export type SongInput = { artist: string; title: string; isrc?: string; tempo?: number };

export type ReportAction =
  /** Start from songs that still need the backend (paste / CSV). */
  | { type: 'startSongs'; songs: SongInput[] }
  /** Start from rows the backend already matched (YouTube). */
  | { type: 'startMatched'; results: ImportedTrackResult[] }
  /** The backend answered for some rows. `results[n].index` is the row id. */
  | { type: 'batchMatched'; results: ImportedTrackResult[] }
  | { type: 'rowResolved'; id: number; resolution: Resolution }
  | { type: 'failed'; message: string }
  | { type: 'retry' }
  | { type: 'finished' }
  | { type: 'keep'; id: number }
  | { type: 'remove'; id: number }
  | { type: 'restore'; id: number }
  | { type: 'searchAgainStarted'; id: number; artist: string; title: string }
  | { type: 'searchAgainFinished'; id: number; backend: ImportedTrackResult | null; resolution: Resolution }
  /** Throw everything away (cancel / back). */
  | { type: 'reset' };

export const EMPTY_REPORT: ReportState = { rows: [], phase: 'working', error: null };

function mapRow(state: ReportState, id: number, change: (row: ReportRow) => ReportRow): ReportState {
  let touched = false;
  const rows = state.rows.map((row) => {
    if (row.id !== id) return row;
    touched = true;
    return change(row);
  });
  return touched ? { ...state, rows } : state;
}

function allDone(rows: ReportRow[]): boolean {
  return rows.every((r) => r.stage === 'done');
}

export function reportReducer(state: ReportState, action: ReportAction): ReportState {
  switch (action.type) {
    case 'startSongs':
      return {
        phase: action.songs.length === 0 ? 'done' : 'working',
        error: null,
        rows: action.songs.map((song, id) => {
          const row: ReportRow = {
            id,
            artist: song.artist,
            title: song.title,
            stage: 'queued',
            backend: null,
            resolution: null,
            decision: 'none',
            retrying: false,
          };
          if (song.isrc) row.isrc = song.isrc;
          if (typeof song.tempo === 'number' && song.tempo > 0) row.fileTempo = song.tempo;
          return row;
        }),
      };
    case 'startMatched':
      return {
        phase: action.results.length === 0 ? 'done' : 'working',
        error: null,
        rows: action.results.map((result, id) => ({
          id,
          artist: result.artist,
          title: result.title,
          stage: 'resolving' as const,
          backend: { ...result, index: id },
          resolution: null,
          decision: 'none' as const,
          retrying: false,
        })),
      };
    case 'batchMatched': {
      const byId = new Map(action.results.map((r) => [r.index, r]));
      return {
        ...state,
        rows: state.rows.map((row) => {
          const backend = byId.get(row.id);
          return backend && row.stage === 'queued' ? { ...row, backend, stage: 'resolving' } : row;
        }),
      };
    }
    case 'rowResolved': {
      const next = mapRow(state, action.id, (row) => ({ ...row, resolution: action.resolution, stage: 'done' }));
      return next.phase === 'working' && next.rows.length > 0 && allDone(next.rows) ? { ...next, phase: 'done' } : next;
    }
    case 'failed':
      return { ...state, phase: 'error', error: action.message };
    case 'retry':
      return state.phase === 'error' ? { ...state, phase: 'working', error: null } : state;
    case 'finished':
      return state.phase === 'working' ? { ...state, phase: 'done' } : state;
    case 'keep':
      return mapRow(state, action.id, (row) => ({ ...row, decision: 'kept' }));
    case 'remove':
      return mapRow(state, action.id, (row) => ({ ...row, decision: 'removed' }));
    case 'restore':
      return mapRow(state, action.id, (row) => ({ ...row, decision: 'none' }));
    case 'searchAgainStarted':
      return mapRow(state, action.id, (row) => ({
        ...row,
        artist: action.artist,
        title: action.title,
        retrying: true,
        decision: 'none',
      }));
    case 'searchAgainFinished':
      return mapRow(state, action.id, (row) => ({
        ...row,
        backend: action.backend ? { ...action.backend, index: row.id } : null,
        resolution: action.resolution,
        stage: 'done',
        retrying: false,
      }));
    case 'reset':
      return EMPTY_REPORT;
    default:
      return state;
  }
}

/** Songs per backend request (same as api.ts). Each batch is matched, then resolved. */
export const REPORT_BATCH_SIZE = 40;

/** Cut a list into batches, remembering where each one starts. */
export function batchesOf<T>(items: T[], size: number = REPORT_BATCH_SIZE, from = 0): { start: number; items: T[] }[] {
  const out: { start: number; items: T[] }[] = [];
  const step = Math.max(1, Math.floor(size));
  for (let start = Math.max(0, from); start < items.length; start += step) {
    out.push({ start, items: items.slice(start, start + step) });
  }
  return out;
}

/**
 * What to ask Apple Music for one song, given what the backend said.
 * An ISRC that came with the runner's own file is always trusted; one the
 * backend found by a fuzzy match is not.
 */
export function resolveInputFor(song: SongInput, backend: ImportedTrackResult | null): ResolveInput {
  const isrc = backend?.isrc ?? song.isrc ?? null;
  const fromFile = !!song.isrc && isrc === song.isrc;
  return {
    artist: song.artist,
    title: song.title,
    isrc,
    backendStatus: fromFile ? 'matched' : backend?.status,
    backendReason: backend?.reason ?? null,
    matchedArtist: backend?.matchedArtist ?? null,
    matchedTitle: backend?.matchedTitle ?? null,
  };
}

// ---------------------------------------------------------------------------
// Reading the state (all pure)

export type RowBucket = 'working' | 'matched' | 'check' | 'notFound' | 'removed';

/** Which section a row belongs in. */
export function bucketOf(row: ReportRow): RowBucket {
  if (row.decision === 'removed') return 'removed';
  if (row.stage !== 'done' || !row.resolution) return 'working';
  if (row.resolution.status === 'notFound') return 'notFound';
  if (row.resolution.status === 'fuzzy' && row.decision !== 'kept') return 'check';
  return 'matched';
}

export type ReportSections = Record<RowBucket, ReportRow[]>;

export function sectionsOf(state: ReportState): ReportSections {
  const out: ReportSections = { working: [], matched: [], check: [], notFound: [], removed: [] };
  for (const row of state.rows) out[bucketOf(row)].push(row);
  return out;
}

export type ReportProgress = {
  total: number;
  /** Rows completely finished. */
  done: number;
  /** 0..1 for the progress bar. Half the credit for the backend step, half for Apple Music. */
  fraction: number;
  message: string;
};

export function progressOf(state: ReportState): ReportProgress {
  const total = state.rows.length;
  const done = state.rows.filter((r) => r.stage === 'done').length;
  const answered = state.rows.filter((r) => r.stage !== 'queued').length;
  const fraction = total === 0 ? 1 : (answered + done) / (2 * total);
  const message =
    total === 0
      ? 'No songs to match.'
      : done === total
        ? `All ${total} ${total === 1 ? 'song' : 'songs'} checked.`
        : `Checked ${done} of ${total} songs…`;
  return { total, done, fraction, message };
}

/** A row counts as "found" when it will be (or could be) used: matched or waiting for a check. */
export function foundCount(state: ReportState): number {
  return state.rows.filter((r) => {
    const b = bucketOf(r);
    return b === 'matched' || b === 'check';
  }).length;
}

/** "38 of 45 found" */
export function headlineOf(state: ReportState): string {
  return `${foundCount(state)} of ${state.rows.length} found`;
}

/** The BPM to show and use for a row, and where it came from. */
export function bpmOf(row: ReportRow): { bpm: number | null; source: BpmSource | null } {
  const b = row.backend;
  if (b && typeof b.bpm === 'number' && b.bpm > 0) return { bpm: b.bpm, source: b.bpmSource };
  if (typeof row.fileTempo === 'number' && row.fileTempo > 0) return { bpm: Math.round(row.fileTempo), source: 'file' };
  return { bpm: null, source: null };
}

const SOURCE_NAMES: Record<BpmSource, string> = {
  getsongbpm: 'GetSongBPM',
  theaudiodb: 'TheAudioDB',
  reccobeats: 'ReccoBeats',
  deezer: 'Deezer',
  file: 'your file',
};

/** "156 BPM · GetSongBPM" or "No tempo yet". */
export function bpmLabel(row: ReportRow): string {
  const { bpm, source } = bpmOf(row);
  if (bpm === null) return 'No tempo yet';
  return source ? `${Math.round(bpm)} BPM · ${SOURCE_NAMES[source]}` : `${Math.round(bpm)} BPM`;
}

/**
 * A short note when a song's beat fits running at half or double its BPM.
 * With a target cadence it says exactly how the song fits. Without one it
 * points out slow songs (run two steps a beat) and very fast ones.
 */
export function tempoNote(bpm: number | null, targetCadence?: number, tolerance = 10): string | null {
  if (typeof bpm !== 'number' || !(bpm > 0)) return null;
  if (typeof targetCadence === 'number' && targetCadence > 0) {
    const fit = bestCadenceFit(bpm, targetCadence, tolerance);
    if (!fit || fit.multiplier === 1) return null;
    return fit.multiplier === 2
      ? `Double time: two steps per beat feels like ${Math.round(fit.effectiveBpm)}`
      : `Half time: a step every other beat feels like ${Math.round(fit.effectiveBpm)}`;
  }
  if (bpm < 110) return `Double time: two steps per beat feels like ${Math.round(bpm * 2)}`;
  if (bpm > 210) return `Half time: a step every other beat feels like ${Math.round(bpm / 2)}`;
  return null;
}

/** What a row will play as (Apple Music's own title/artist, or the local file's). */
export function playableOf(row: ReportRow): { id: string; title: string; artist: string; albumArtUrl: string | null; local: boolean } | null {
  const r = row.resolution;
  if (!r) return null;
  if (r.local) return { id: r.local.id, title: r.local.title, artist: r.local.artist, albumArtUrl: r.local.albumArtUrl ?? null, local: true };
  if (r.song) return { id: r.song.id, title: r.song.title, artist: r.song.artist, albumArtUrl: r.song.albumArtUrl, local: false };
  return null;
}

/**
 * The songs "Use these N songs" will hand over: every matched row (and every
 * "check this" row the runner kept). Rows still waiting for a check are NOT
 * included: the runner has to say Keep first. The same song twice is one track.
 *
 * Only the playable song's own title and artist are copied. What the runner
 * typed (or what came from YouTube) is left behind on purpose.
 */
export function usableTracks(state: ReportState): { tracks: Track[]; localTrackIds: string[] } {
  const tracks: Track[] = [];
  const localTrackIds: string[] = [];
  const seen = new Set<string>();
  for (const row of state.rows) {
    if (bucketOf(row) !== 'matched') continue;
    const playable = playableOf(row);
    if (!playable || seen.has(playable.id)) continue;
    seen.add(playable.id);
    tracks.push({
      id: playable.id,
      title: playable.title,
      artist: playable.artist,
      artistId: null,
      albumArtUrl: playable.albumArtUrl,
      bpm: bpmOf(row).bpm,
    });
    if (playable.local) localTrackIds.push(playable.id);
  }
  return { tracks, localTrackIds };
}

export const DEFAULT_PLAYLIST_NAME = 'Imported playlist';

export function buildImportedPlaylist(state: ReportState, name: string): ImportedPlaylist {
  const { tracks, localTrackIds } = usableTracks(state);
  return { name: name.trim() || DEFAULT_PLAYLIST_NAME, tracks, localTrackIds };
}

/** One sentence that VoiceOver reads for a whole row. */
export function rowAccessibilityLabel(row: ReportRow, targetCadence?: number): string {
  const asked = row.artist ? `${row.title} by ${row.artist}` : row.title;
  const bucket = bucketOf(row);
  if (bucket === 'working') return `${asked}. Still checking.`;
  const playable = playableOf(row);
  const { bpm } = bpmOf(row);
  const tempo = bpm === null ? 'No tempo yet' : bpmLabel(row).replace(' · ', ', from ');
  const note = tempoNote(bpm, targetCadence);
  const parts: string[] = [];
  if (bucket === 'notFound') {
    parts.push(`${asked}. Not found.`);
    if (row.resolution?.reason) parts.push(row.resolution.reason);
    return parts.join(' ');
  }
  if (bucket === 'removed') return `${asked}. Removed.`;
  if (bucket === 'check' && playable) {
    parts.push(`You asked for ${asked}. Closest match: ${playable.title} by ${playable.artist}.`);
    if (row.resolution?.reason) parts.push(row.resolution.reason);
  } else if (playable) {
    parts.push(`${playable.title} by ${playable.artist}.`);
    if (playable.local) parts.push('On this iPhone.');
  }
  parts.push(`${tempo}.`);
  if (note) parts.push(`${note}.`);
  return parts.join(' ');
}
