// Reads playlist export files (CSV).
//
// Two layers:
//   parseCsvRows  - a small CSV reader (quotes, "" escapes, commas and line
//                   breaks inside quotes, BOM, CRLF, "," / ";" / tab).
//   parseCsvSongs - finds the title/artist/ISRC/tempo columns for the export
//                   tools people really use: Exportify (Spotify),
//                   TuneMyMusic, Soundiiz, plus plain "Title,Artist" files
//                   and files with no header row at all.

import { makeKey } from './normalize';
import { parseSongLine } from './parseSongList';
import { MAX_IMPORT_SONGS, ParsedSong, ParseResult, ParseWarning } from './types';

export type CsvDelimiter = ',' | ';' | '\t';

/** Guess the delimiter from the first non-empty line (ignoring quoted text). */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts: Record<CsvDelimiter, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  let sawText = false;
  for (const ch of text.replace(/^﻿/, '')) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (sawText) break;
    } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch]++;
    if (ch.trim()) sawText = true;
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

/** CSV text -> rows of cells. Empty lines are dropped. */
export function parseCsvRows(text: string, delimiter: CsvDelimiter = detectDelimiter(text)): string[][] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let cellWasQuoted = false;

  const endCell = () => {
    row.push(cellWasQuoted ? cell : cell.trim());
    cell = '';
    cellWasQuoted = false;
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'; // "" inside quotes is one real quote mark
          i++;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell.trim() === '') {
      inQuotes = true;
      cellWasQuoted = true;
      cell = '';
    } else if (ch === delimiter) endCell();
    else if (ch === '\n') endRow();
    else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      endRow();
    } else if (!cellWasQuoted) cell += ch; // ignore stray text after a closing quote
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

export type CsvFormat = 'exportify' | 'tunemymusic' | 'soundiiz' | 'generic' | 'headerless';

export type CsvColumns = {
  title: number;
  artist: number;
  album: number;
  isrc: number;
  tempo: number;
};

const HEADER_NAMES: Record<keyof CsvColumns, string[]> = {
  title: ['trackname', 'title', 'name', 'song', 'songname', 'songtitle', 'track', 'tracktitle'],
  artist: ['artistnames', 'artistname', 'artist', 'artists'],
  album: ['albumname', 'album'],
  isrc: ['isrc'],
  tempo: ['tempo', 'bpm'],
};

function headerKey(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Which column holds what. -1 means "not in this file". Null if not a header row. */
export function mapColumns(headerRow: string[]): CsvColumns | null {
  const keys = headerRow.map(headerKey);
  const find = (names: string[]) => {
    for (const name of names) {
      const i = keys.indexOf(name);
      if (i >= 0) return i;
    }
    return -1;
  };
  const cols: CsvColumns = {
    title: find(HEADER_NAMES.title),
    artist: find(HEADER_NAMES.artist),
    album: find(HEADER_NAMES.album),
    isrc: find(HEADER_NAMES.isrc),
    tempo: find(HEADER_NAMES.tempo),
  };
  // A real header names the title column and at least one other known column.
  const known = Object.values(cols).filter((i) => i >= 0).length;
  return cols.title >= 0 && known >= 2 ? cols : null;
}

function detectFormat(headerRow: string[]): CsvFormat {
  const keys = new Set(headerRow.map(headerKey));
  if (keys.has('artistnames') && keys.has('trackname')) return 'exportify';
  if (keys.has('playlistname') || (keys.has('trackname') && keys.has('artistname') && keys.has('type'))) return 'tunemymusic';
  if (keys.has('title') && keys.has('artist') && keys.has('isrc')) return 'soundiiz';
  return 'generic';
}

const ISRC_RE = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

/** Tidy an ISRC ("us-um7-11-00001" -> "USUM71100001"); undefined if not valid. */
export function cleanIsrc(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const v = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ISRC_RE.test(v) ? v : undefined;
}

/** Tempo from a file cell: a number between 30 and 300, else undefined. */
export function cleanTempo(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) && n >= 30 && n <= 300 ? Math.round(n * 10) / 10 : undefined;
}

export type CsvParseResult = ParseResult & { format: CsvFormat; delimiter: CsvDelimiter };

/** Parse a whole CSV export into songs. */
export function parseCsvSongs(text: string, maxSongs: number = MAX_IMPORT_SONGS): CsvParseResult {
  const delimiter = detectDelimiter(text);
  const rows = parseCsvRows(text, delimiter);
  const tracks: ParsedSong[] = [];
  const warnings: ParseWarning[] = [];
  const seen = new Set<string>();

  // The header is usually row 1, but some exports (Shazam) put a title line
  // above it, so look at the first three rows.
  let headerIndex = -1;
  let cols: CsvColumns | null = null;
  for (let i = 0; i < Math.min(3, rows.length); i++) {
    cols = mapColumns(rows[i]);
    if (cols) {
      headerIndex = i;
      break;
    }
  }
  const format: CsvFormat = cols ? detectFormat(rows[headerIndex]) : 'headerless';
  const multiColumn = rows.some((r) => r.length >= 2);
  if (!cols && multiColumn && rows.length > 0) {
    warnings.push({
      code: 'assumedArtistTitleOrder',
      line: 1,
      message: 'This file has no header row, so the first column was read as the artist and the second as the title.',
    });
  }

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    const lineNo = i + 1;
    const cell = (index: number) => (index >= 0 && index < row.length ? row[index].trim() : '');
    let artist = '';
    let title = '';
    let album: string | undefined;
    let isrc: string | undefined;
    let tempo: number | undefined;

    if (cols) {
      title = cell(cols.title);
      artist = cell(cols.artist);
      album = cell(cols.album) || undefined;
      isrc = cleanIsrc(cell(cols.isrc));
      tempo = cleanTempo(cell(cols.tempo));
    } else if (row.length >= 2) {
      artist = cell(0);
      title = cell(1);
      isrc = row.map((c) => cleanIsrc(c)).find(Boolean);
    } else {
      // One column: treat it like a pasted line ("Artist - Title").
      const parsed = parseSongLine(cell(0));
      if (!parsed) continue;
      artist = parsed.artist;
      title = parsed.title;
    }

    if (!title) {
      warnings.push({ code: 'emptyTitle', line: lineNo, message: `Row ${lineNo} has no song title and was skipped.` });
      continue;
    }
    if (tracks.length >= maxSongs) {
      warnings.push({ code: 'tooManySongs', line: lineNo, message: `Only the first ${maxSongs} songs were imported.` });
      break;
    }
    const key = isrc ?? `${makeKey(artist)}|${makeKey(title)}`;
    if (seen.has(key)) {
      warnings.push({ code: 'duplicate', line: lineNo, message: `Row ${lineNo} is a repeat and was skipped.` });
      continue;
    }
    seen.add(key);
    if (!artist) {
      warnings.push({ code: 'noSeparator', line: lineNo, message: `Row ${lineNo} has no artist.` });
    }
    const song: ParsedSong = { artist, title, raw: row.join(delimiter === '\t' ? ' | ' : `${delimiter} `), line: lineNo };
    if (album) song.album = album;
    if (isrc) song.isrc = isrc;
    if (tempo !== undefined) song.tempo = tempo;
    tracks.push(song);
  }

  if (tracks.length === 0) {
    warnings.push({ code: 'noSongs', line: 0, message: 'No songs found in this file.' });
  }
  return { tracks, warnings, format, delimiter };
}
