// Turns pasted text into a list of songs. One song per line.
//
// Understood shapes:
//   Artist - Title        Artist – Title (en dash)      Artist — Title (em dash)
//   "Title" by Artist     1. Artist - Title             Artist - Title 3:45
//   Artist<TAB>Title      - Artist - Title (bullets)    [0:00] Artist - Title
// Blank lines and comment lines (starting with # or //) are skipped.
//
// "Title by Artist" is only read as title + artist when there is a clear
// sign that " by " is being used as the separator, because plenty of titles
// contain the word ("Stand by Me", "Side by Side"). The signs are:
//   1. the title is in quotes:          "Stand by Me" by Ben E. King
//   2. " by " appears more than once:   Stand by Me by Ben E. King
//      (the last one is the separator; a title holding two is very rare)
//   3. the whole list is written that way: it has at least 3 songs and at
//      least 4 in 5 of them contain " by " (see listUsesBy)
// With none of these, the whole line is kept as the title, and the runner is
// told the artist is missing, which is easier to put right than a wrong split.

import { makeKey } from './normalize';
import { MAX_IMPORT_SONGS, ParsedSong, ParseResult, ParseWarning } from './types';

const DURATION = String.raw`[(\[]?\d{1,2}:\d{2}(?::\d{2})?[)\]]?`;
const TRAILING_DURATION_RE = new RegExp(String.raw`\s*[-–—]?\s*${DURATION}\s*$`);
const LEADING_DURATION_RE = new RegExp(String.raw`^${DURATION}\s*[-–—:]?\s+`);
// "Artist - Title": a dash with spaces round it, or an en/em dash even without.
const DASH_SEP_RE = /\s+[-–—]+\s+|\s*[–—]\s*/;

type Split = { artist: string; title: string };
/** `weakBy`: split at " by " with no sign (1 or 2 above) that it is the separator. */
type Candidate = Split & { weakBy?: boolean };

const QUOTED_RE = /^["“”'‘’].+["“”'‘’]$/;
const BY_LIST_MIN_SONGS = 3;
const BY_LIST_SHARE = 0.8;

function stripQuotes(s: string): string {
  return s.trim().replace(/^["“”'‘’]+(.+?)["“”'‘’]+$/, '$1').trim();
}

/** Try to split one cleaned line into artist and title. */
function splitLine(text: string): Candidate | null {
  if (text.includes('\t')) {
    const [a, b] = text.split('\t').map((p) => p.trim()).filter(Boolean);
    if (a && b) return { artist: a, title: b };
  }
  const dash = DASH_SEP_RE.exec(text);
  if (dash) {
    const artist = text.slice(0, dash.index).trim();
    const title = text.slice(dash.index + dash[0].length).trim();
    if (artist && title) return { artist, title: stripQuotes(title) };
  }
  // "Title by Artist": split at the LAST " by " ("Stand by Me by Ben E. King").
  const by = text.toLowerCase().lastIndexOf(' by ');
  if (by > 0) {
    const title = text.slice(0, by).trim();
    const artist = text.slice(by + 4).trim();
    if (artist && title) {
      const clear = QUOTED_RE.test(title) || title.toLowerCase().includes(' by ');
      return { artist, title: stripQuotes(title), weakBy: !clear };
    }
  }
  return null;
}

/** Remove "1. ", "2) ", "03 - ", "- ", "• " from the start of a line. */
function stripListMarker(text: string): string {
  let t = text.replace(/^(?:[-*•·▪►>]+)\s+/, '');
  t = t.replace(/^#?\d{1,3}\s*[.)\]]\s+/, '');
  // "03 - Artist - Title": only a track number if a real separator remains.
  const numbered = /^\d{1,3}\s+[-–—]\s+(.*)$/.exec(t);
  if (numbered && DASH_SEP_RE.test(numbered[1])) t = numbered[1];
  return t;
}

function parseLine(rawLine: string): { candidate: Candidate | null; whole: string } | null {
  const line = rawLine.replace(/^﻿/, '').trim();
  if (!line || line.startsWith('#!') || /^(#\s|#$|\/\/)/.test(line)) return null;

  const marked = stripListMarker(line).replace(LEADING_DURATION_RE, '');
  // Try with the track length removed first ("Artist - Title 3:45"). If that
  // leaves nothing to split, the "time" was the title (JAY-Z - 4:44).
  const withoutDuration = marked.replace(TRAILING_DURATION_RE, '').trim();
  const candidate = (withoutDuration && splitLine(withoutDuration)) || splitLine(marked);
  return { candidate, whole: stripQuotes(withoutDuration || marked) };
}

/**
 * Parse one line. Returns null for blank lines and comments.
 * `artist` is '' when the line had no separator we recognise.
 *
 * `byIsSeparator: true` says the list this line comes from is written as
 * "Title by Artist", so a plain " by " may be split on (see the top of this file).
 */
export function parseSongLine(rawLine: string, { byIsSeparator = false }: { byIsSeparator?: boolean } = {}): Split | null {
  const parsed = parseLine(rawLine);
  if (!parsed) return null;
  const { candidate, whole } = parsed;
  if (candidate && (!candidate.weakBy || byIsSeparator)) return { artist: candidate.artist, title: candidate.title };
  return { artist: '', title: whole };
}

/**
 * True when a list is clearly written as "Title by Artist": at least 3 songs,
 * and at least 4 in 5 of them have " by " and no other separator.
 */
export function listUsesBy(lines: string[]): boolean {
  let songs = 0;
  let withBy = 0;
  for (const line of lines) {
    const parsed = parseLine(line);
    if (!parsed || !parsed.whole) continue;
    songs++;
    if (parsed.candidate?.weakBy !== undefined) withBy++;
  }
  return songs >= BY_LIST_MIN_SONGS && withBy >= songs * BY_LIST_SHARE;
}

/** Parse a whole pasted block of text. */
export function parseSongList(text: string, maxSongs: number = MAX_IMPORT_SONGS): ParseResult {
  const tracks: ParsedSong[] = [];
  const warnings: ParseWarning[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r\n|\r|\n/);
  const byIsSeparator = listUsesBy(lines);

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const parsed = parseSongLine(lines[i], { byIsSeparator });
    if (!parsed) continue;
    if (!parsed.title) continue;

    if (tracks.length >= maxSongs) {
      warnings.push({ code: 'tooManySongs', line: lineNo, message: `Only the first ${maxSongs} songs were imported.` });
      break;
    }
    const key = `${makeKey(parsed.artist)}|${makeKey(parsed.title)}`;
    if (seen.has(key)) {
      warnings.push({ code: 'duplicate', line: lineNo, message: `Line ${lineNo} is a repeat and was skipped.` });
      continue;
    }
    seen.add(key);
    if (!parsed.artist) {
      warnings.push({
        code: 'noSeparator',
        line: lineNo,
        message: `Line ${lineNo}: couldn't tell the artist from the title. Write it as "Artist - Title".`,
      });
    }
    tracks.push({ artist: parsed.artist, title: parsed.title, raw: lines[i].trim(), line: lineNo });
  }

  if (tracks.length === 0) {
    warnings.push({ code: 'noSongs', line: 0, message: 'No songs found. Put one song per line, like "Artist - Title".' });
  }
  return { tracks, warnings };
}
