// Shared types for playlist import (pasted text, CSV files, YouTube links).

/** One song read from pasted text or a CSV file, before any matching. */
export type ParsedSong = {
  artist: string;
  title: string;
  /** The original line (or CSV row joined with commas), for showing errors. */
  raw: string;
  /** 1-based line number in the pasted text / row number in the file. */
  line: number;
  album?: string;
  /** International Standard Recording Code, upper-case, no dashes. */
  isrc?: string;
  /** Tempo (BPM) that came with the file, if any. See notes: use with care. */
  tempo?: number;
};

export type ParseWarningCode =
  | 'noSeparator' // couldn't tell artist from title; kept as a title-only song
  | 'emptyTitle' // row had no song title; skipped
  | 'duplicate' // same song twice; second copy skipped
  | 'tooManySongs' // list was cut off at the limit
  | 'assumedArtistTitleOrder' // header-less CSV: guessed "Artist,Title"
  | 'noSongs'; // nothing usable found

export type ParseWarning = {
  code: ParseWarningCode;
  line: number;
  message: string;
};

export type ParseResult = {
  tracks: ParsedSong[];
  warnings: ParseWarning[];
};

/** Most songs we'll take from one paste/file/playlist. */
export const MAX_IMPORT_SONGS = 500;
