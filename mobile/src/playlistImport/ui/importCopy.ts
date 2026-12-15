// The words the import screens show. Kept in one pure file so they can be
// tested and changed in one place.

import type { ImportError } from '../api';
import type { CsvFormat } from '../parseCsv';
import type { ParsedSong, ParseResult } from '../types';
import type { SongInput } from './reportReducer';

/** Backend text fields take at most 300 characters. */
export const MAX_FIELD_LENGTH = 300;

/** Friendly message for an error from the import routes. */
export function importErrorMessage(code: ImportError['code'] | string | undefined, fallback?: string): string {
  switch (code) {
    case 'YOUTUBE_NOT_CONFIGURED':
      return "YouTube import isn't set up yet. You can paste a song list or use a CSV file instead.";
    case 'YOUTUBE_QUOTA':
      return "YouTube import has hit today's limit. Try again tomorrow, or paste a song list instead.";
    case 'YOUTUBE_KEY_REJECTED':
      return "YouTube import isn't working right now. This is a problem on Adagio's side, not with your link.";
    case 'PLAYLIST_NOT_FOUND':
      return "That playlist couldn't be found. If it's Private, change it to Public or Unlisted in YouTube Music and try again.";
    case 'PLAYLIST_EMPTY':
      return 'That playlist has no songs that can be read.';
    case 'YOUTUBE_UNAVAILABLE':
      return "YouTube didn't answer. Try again in a minute.";
    case 'TOO_MANY_TRACKS':
      return 'That list is too long to match in one go. Try a shorter list.';
    case 'BAD_LINK':
      return fallback || "That link can't be used. Paste the playlist's Share link.";
    case 'BAD_REQUEST':
      return "Something was wrong with that request. Check the list and try again.";
    case 'NETWORK':
      return "Couldn't reach the server. Check your connection and try again.";
    default:
      return 'Something went wrong. Try again.';
  }
}

/** Message for anything thrown by the import API (ImportError or not). */
export function messageForError(err: unknown): string {
  const anyErr = err as { code?: string; message?: string; response?: { status?: number } } | null;
  if (anyErr?.response?.status === 429) return 'Too many imports in a short time. Wait a few minutes and try again.';
  return importErrorMessage(anyErr?.code, anyErr?.code === 'BAD_LINK' ? anyErr?.message : undefined);
}

/** "Lines 3, 7 and 12" / "Lines 3, 7, 12 and 4 more" / "Line 3". */
export function formatLineNumbers(lines: number[], max = 6, word = 'Line'): string {
  const sorted = Array.from(new Set(lines.filter((n) => n > 0))).sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  if (sorted.length === 1) return `${word} ${sorted[0]}`;
  if (sorted.length <= max) {
    return `${word}s ${sorted.slice(0, -1).join(', ')} and ${sorted[sorted.length - 1]}`;
  }
  return `${word}s ${sorted.slice(0, max).join(', ')} and ${sorted.length - max} more`;
}

export type ParseSummary = {
  songCount: number;
  /** Lines kept as title-only songs because the artist couldn't be told apart. */
  unclearLines: number[];
  duplicateLines: number[];
  /** Rows skipped because they had no title (CSV). */
  skippedLines: number[];
  truncated: boolean;
  /** Header-less CSV: we guessed "Artist, Title". */
  guessedColumns: boolean;
};

export function summarizeParse(result: ParseResult): ParseSummary {
  const linesFor = (code: string) => result.warnings.filter((w) => w.code === code).map((w) => w.line);
  return {
    songCount: result.tracks.length,
    unclearLines: linesFor('noSeparator'),
    duplicateLines: linesFor('duplicate'),
    skippedLines: linesFor('emptyTitle'),
    truncated: result.warnings.some((w) => w.code === 'tooManySongs'),
    guessedColumns: result.warnings.some((w) => w.code === 'assumedArtistTitleOrder'),
  };
}

export function songCountLabel(count: number): string {
  if (count === 0) return 'No songs recognised yet';
  return count === 1 ? '1 song recognised' : `${count} songs recognised`;
}

const FORMAT_NAMES: Record<CsvFormat, string> = {
  exportify: 'Exportify (Spotify export)',
  tunemymusic: 'TuneMyMusic export',
  soundiiz: 'Soundiiz export',
  generic: 'CSV with a header row',
  headerless: 'CSV with no header row',
};

export function csvFormatLabel(format: CsvFormat): string {
  return FORMAT_NAMES[format];
}

/** Which kinds of column the file had, worked out from the songs that were read. */
export function csvColumnsFound(tracks: ParsedSong[]): string[] {
  const out = ['Title'];
  if (tracks.some((t) => !!t.artist)) out.push('Artist');
  if (tracks.some((t) => !!t.album)) out.push('Album');
  if (tracks.some((t) => !!t.isrc)) out.push('ISRC');
  if (tracks.some((t) => typeof t.tempo === 'number')) out.push('Tempo');
  return out;
}

/** Swap artist and title on every song (for header-less files read the wrong way round). */
export function swapArtistTitle(tracks: ParsedSong[]): ParsedSong[] {
  return tracks.map((t) => ({ ...t, artist: t.title, title: t.artist }));
}

/**
 * Parsed songs -> what the report needs. Tempo is only carried when
 * `keepTempo` is true: an Exportify file's Tempo column comes from Spotify's
 * audio features, which Adagio must not use.
 */
export function toSongInputs(tracks: ParsedSong[], keepTempo = false): SongInput[] {
  const out: SongInput[] = [];
  for (const t of tracks) {
    const title = (t.title ?? '').trim().slice(0, MAX_FIELD_LENGTH);
    if (!title) continue;
    const song: SongInput = { artist: (t.artist ?? '').trim().slice(0, MAX_FIELD_LENGTH), title };
    if (t.isrc) song.isrc = t.isrc;
    if (keepTempo && typeof t.tempo === 'number' && t.tempo > 0) song.tempo = t.tempo;
    out.push(song);
  }
  return out;
}

/** "My Mix.csv" -> "My Mix". */
export function playlistNameFromFile(fileName: string | null | undefined): string {
  const base = (fileName ?? '').split(/[\\/]/).pop() ?? '';
  return base.replace(/\.(csv|tsv|txt)$/i, '').replace(/[_]+/g, ' ').trim();
}

// --- Amazon Music handoff -------------------------------------------------

export const SOUNDIIZ_URL = 'https://soundiiz.com';
export const TUNEMYMUSIC_URL = 'https://www.tunemymusic.com';

export const AMAZON_WHY =
  "Amazon Music doesn't let other apps read your playlists or play its songs, so Adagio can't open it directly.";

export const AMAZON_STEPS: string[] = [
  'Open Soundiiz or TuneMyMusic in your browser. These are third-party services, not part of Adagio, and some of their features are paid.',
  'Choose Amazon Music as the source and sign in there when the service asks.',
  'Pick the playlist you want to move.',
  'Choose Apple Music as the destination and start the transfer.',
  'When it finishes, the playlist shows up in your Apple Music library. Songs Apple Music doesn’t have are left out.',
  'Come back here and pick the playlist in Adagio.',
];

export const AMAZON_ALTERNATIVE =
  'Another way: in the same service, export the playlist as a CSV or text file instead, then use "CSV file" or "Paste a list" here. Adagio then looks for each song in Apple Music.';
