// Calls to the backend's playlist-import routes (backend/src/routes/importPlaylist.js).

import { backend } from '../api/client';
import type { ImportedTrackResult, MatchSummary } from './matchReport';

export type ImportStatus = { youtubeConfigured: boolean };

export type ImportTrackInput = { artist: string; title: string; isrc?: string };

export type ImportMatchResponse = {
  results: ImportedTrackResult[];
  summary: MatchSummary;
};

export type ImportYouTubeResponse = ImportMatchResponse & {
  source: 'youtube';
  playlistId: string;
  /** Videos in the playlist that were read. */
  itemCount: number;
  /** Private/deleted videos that were left out. */
  skipped: number;
  /** true when the playlist was longer than the server's limit. */
  truncated: boolean;
  termsUrl: string;
};

/** Error codes the import routes send in `{ error, code }`. */
export type ImportErrorCode =
  | 'BAD_REQUEST'
  | 'BAD_LINK'
  | 'TOO_MANY_TRACKS'
  | 'YOUTUBE_NOT_CONFIGURED'
  | 'YOUTUBE_QUOTA'
  | 'YOUTUBE_KEY_REJECTED'
  | 'PLAYLIST_NOT_FOUND'
  | 'PLAYLIST_EMPTY'
  | 'YOUTUBE_UNAVAILABLE'
  | 'BUSY';

export class ImportError extends Error {
  code: ImportErrorCode | 'NETWORK';
  constructor(code: ImportErrorCode | 'NETWORK', message: string) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

/** Songs per /import/match request. Small, so each request finishes quickly. */
export const IMPORT_BATCH_SIZE = 40;
// Matching asks two outside services about every song, so it is slow.
const MATCH_TIMEOUT = { timeout: 120_000 };

function toImportError(err: any): Error {
  const data = err?.response?.data;
  if (data && typeof data.code === 'string') return new ImportError(data.code, data.error ?? 'Import failed');
  if (!err?.response) return new ImportError('NETWORK', "Couldn't reach the server. Check your connection and try again.");
  return err;
}

export async function getImportStatus(): Promise<ImportStatus> {
  const { data } = await backend.get<ImportStatus>('/import/status', { timeout: 15_000 });
  return data;
}

function addUp(parts: MatchSummary[]): MatchSummary {
  const sum = (pick: (s: MatchSummary) => number) => parts.reduce((n, s) => n + pick(s), 0);
  const total = sum((s) => s.total);
  const found = sum((s) => s.found);
  return {
    total,
    matched: sum((s) => s.matched),
    fuzzy: sum((s) => s.fuzzy),
    notFound: sum((s) => s.notFound),
    found,
    withBpm: sum((s) => s.withBpm),
    withIsrc: sum((s) => s.withIsrc),
    label: `${found}/${total} found`,
    percentFound: total === 0 ? 0 : Math.round((found / total) * 100),
  };
}

/**
 * Match a list of songs (from pasted text or a CSV). Sent in batches so a
 * long list can't time out; `onProgress` gets called after each batch.
 *
 * `noStore: true` tells the server to keep nothing about these songs in its
 * caches. Use it whenever the titles first came from YouTube, whose data
 * must not be kept.
 */
export async function matchImportedTracks(
  tracks: ImportTrackInput[],
  onProgress?: (done: number, total: number) => void,
  options: { noStore?: boolean } = {},
): Promise<ImportMatchResponse> {
  const results: ImportedTrackResult[] = [];
  const summaries: MatchSummary[] = [];
  try {
    for (let start = 0; start < tracks.length; start += IMPORT_BATCH_SIZE) {
      // Send only what matching needs.
      const batch = tracks.slice(start, start + IMPORT_BATCH_SIZE).map(({ artist, title, isrc }) => (isrc ? { artist, title, isrc } : { artist, title }));
      const { data } = await backend.post<ImportMatchResponse>('/import/match', options.noStore ? { tracks: batch, noStore: true } : { tracks: batch }, MATCH_TIMEOUT);
      // The server numbers each batch from 0; shift to the whole list.
      results.push(...data.results.map((r) => ({ ...r, index: r.index + start })));
      summaries.push(data.summary);
      onProgress?.(Math.min(start + IMPORT_BATCH_SIZE, tracks.length), tracks.length);
    }
  } catch (err) {
    throw toImportError(err);
  }
  return { results, summary: addUp(summaries) };
}

/** Read a public/unlisted YouTube playlist from its link and match its songs. */
export async function importYouTubePlaylist(url: string): Promise<ImportYouTubeResponse> {
  try {
    const { data } = await backend.post<ImportYouTubeResponse>('/import/youtube', { url }, { timeout: 180_000 });
    return data;
  } catch (err) {
    throw toImportError(err);
  }
}
