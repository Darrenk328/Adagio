// Turns "a song the runner asked for" into "a song Adagio can actually play".
//
// The backend has already told us the song's ISRC (the worldwide id of one
// recording) and its BPM. This file decides which Apple Music song to use:
//
//   1. A file already on the phone wins (if the app gave us a local lookup).
//   2. Otherwise look the ISRC up in Apple Music. Same ISRC = same recording.
//   3. Otherwise search Apple Music by artist + title and score every result
//      with the same fuzzy matcher the backend uses.
//
// A live version or a remix is never picked when the runner asked for the
// normal song, unless it is the only thing Apple Music has. When that
// happens the row is marked "fuzzy" so the runner is asked to check it.
//
// Pure logic: no React, no native code. The two Apple Music calls come in
// through the `CatalogResolver` interface, so tests use a fake.

import { pickBestMatch, scoreMatch, type TrackRef } from '../fuzzy';
import type { MatchStatus } from '../matchReport';
import type { CatalogResolver, CatalogSong, LocalLibraryLookup, LocalTrack } from './types';

/** Search results scoring under this are ignored, however close they look. */
export const SEARCH_MIN_SCORE = 0.55;

export type ResolveInput = {
  artist: string;
  title: string;
  isrc?: string | null;
  /**
   * How the backend found the ISRC. 'fuzzy' means the backend itself was
   * unsure (close spelling, or only a live version existed), so the ISRC
   * can't be trusted blindly. Leave out when the ISRC came from the file.
   */
  backendStatus?: MatchStatus;
  /** The backend's note for a fuzzy match, e.g. "Only a live version was found." */
  backendReason?: string | null;
  /** The catalogue's own spelling from the backend, used for a second search. */
  matchedArtist?: string | null;
  matchedTitle?: string | null;
};

export type ResolveVia = 'local' | 'isrc' | 'search';

export type Resolution = {
  /** matched = use it; fuzzy = ask the runner to check; notFound = can't play it. */
  status: MatchStatus;
  via: ResolveVia | null;
  /** The Apple Music song, when one was picked. */
  song: CatalogSong | null;
  /** The file on the phone, when that won. */
  local: LocalTrack | null;
  /** 0..1, how sure we are. */
  score: number;
  /** Plain-English note for the report row. Null when there's nothing to say. */
  reason: string | null;
  /** True when Apple Music couldn't be reached (so "try again" makes sense). */
  failed: boolean;
};

export type ResolveOptions = {
  localLibrary?: LocalLibraryLookup;
  minScore?: number;
};

const NOT_FOUND: Resolution = {
  status: 'notFound',
  via: null,
  song: null,
  local: null,
  score: 0,
  reason: 'Not in the Apple Music catalogue.',
  failed: false,
};

function hasVersionDifference(wanted: TrackRef, song: CatalogSong): boolean {
  return scoreMatch(wanted, song).versionDifference.length > 0;
}

/**
 * Several catalogue songs can share one ISRC (the single, the album, a
 * compilation). They are all the same recording, so pick the one whose
 * name is closest to what was asked for. Ties keep Apple's order.
 */
export function pickFromIsrcSongs(wanted: TrackRef, songs: CatalogSong[]): CatalogSong | null {
  let best: CatalogSong | null = null;
  let bestScore = -Infinity;
  for (const song of songs) {
    const s = scoreMatch(wanted, song);
    // A same-version name beats a different-version name, whatever the spelling.
    const value = s.titleScore + s.artistScore - (s.versionDifference.length > 0 ? 10 : 0);
    if (value > bestScore) {
      best = song;
      bestScore = value;
    }
  }
  return best;
}

type SearchPick = { song: CatalogSong; status: 'matched' | 'fuzzy'; score: number; reason: string | null };

/** Score search results against what was asked for. Null when nothing is close enough. */
export function pickFromSearch(wanted: TrackRef, songs: CatalogSong[], minScore: number = SEARCH_MIN_SCORE): SearchPick | null {
  const best = pickBestMatch(wanted, songs);
  if (!best.candidate || best.verdict === 'none' || best.score < minScore) return null;
  if (best.verdict === 'exact') return { song: best.candidate, status: 'matched', score: best.score, reason: null };
  return { song: best.candidate, status: 'fuzzy', score: best.score, reason: best.detail };
}

async function safely<T>(call: () => Promise<T[]>): Promise<{ list: T[]; failed: boolean }> {
  try {
    const list = await call();
    return { list: Array.isArray(list) ? list : [], failed: false };
  } catch {
    return { list: [], failed: true };
  }
}

/** Find the playable song for one row. Never throws. */
export async function resolveToCatalog(
  input: ResolveInput,
  resolver: CatalogResolver,
  options: ResolveOptions = {},
): Promise<Resolution> {
  const wanted: TrackRef = { artist: input.artist ?? '', title: input.title ?? '' };
  const minScore = options.minScore ?? SEARCH_MIN_SCORE;

  // 1. A file on the phone always wins: it plays offline and needs no subscription.
  if (options.localLibrary) {
    let local: LocalTrack | null = null;
    try {
      local = options.localLibrary(wanted.artist, wanted.title);
    } catch {
      local = null;
    }
    if (local) {
      return { status: 'matched', via: 'local', song: null, local, score: 1, reason: 'On this iPhone.', failed: false };
    }
  }

  let failed = false;
  const isrcTrusted = input.backendStatus !== 'fuzzy';
  let isrcSong: CatalogSong | null = null;

  // 2. ISRC lookup.
  const isrc = (input.isrc ?? '').trim();
  if (isrc) {
    const byIsrc = await safely(() => resolver.songsByIsrc(isrc));
    failed = failed || byIsrc.failed;
    isrcSong = pickFromIsrcSongs(wanted, byIsrc.list);
    if (isrcSong && isrcTrusted) {
      // Same recording. But if that recording is a live take or a remix and
      // the runner asked for the plain song, say so instead of hiding it.
      if (hasVersionDifference(wanted, isrcSong)) {
        return {
          status: 'fuzzy',
          via: 'isrc',
          song: isrcSong,
          local: null,
          score: 0.7,
          reason: scoreMatch(wanted, isrcSong).detail,
          failed: false,
        };
      }
      return { status: 'matched', via: 'isrc', song: isrcSong, local: null, score: 1, reason: null, failed: false };
    }
  }

  // 3. Search by text. Try the runner's own words first, then the
  // catalogue's spelling from the backend (it fixes typos).
  const queries: TrackRef[] = [wanted];
  const backendRef: TrackRef | null =
    input.matchedTitle && (input.matchedTitle !== wanted.title || (input.matchedArtist ?? '') !== wanted.artist)
      ? { artist: input.matchedArtist ?? wanted.artist, title: input.matchedTitle }
      : null;
  if (backendRef) queries.push(backendRef);

  let pick: SearchPick | null = null;
  for (const query of queries) {
    if (!query.title.trim()) continue;
    const found = await safely(() => resolver.search(query.artist, query.title));
    failed = failed || found.failed;
    const candidate = pickFromSearch(query, found.list, minScore);
    if (!candidate) continue;
    // A hit for the backend's spelling is only as sure as the backend was.
    const viaBackendSpelling = query !== wanted;
    const adjusted: SearchPick =
      viaBackendSpelling && candidate.status === 'matched' && input.backendStatus !== 'matched'
        ? { ...candidate, status: 'fuzzy', reason: input.backendReason ?? 'Found under a slightly different name.' }
        : candidate;
    if (!pick || (adjusted.status === 'matched' && pick.status !== 'matched')) pick = adjusted;
    if (pick.status === 'matched') break;
  }

  // An unsure ISRC hit is still better than a fuzzy search hit, unless the
  // search found the exact song.
  if (isrcSong && (!pick || pick.status !== 'matched')) {
    return {
      status: 'fuzzy',
      via: 'isrc',
      song: isrcSong,
      local: null,
      score: 0.7,
      reason: input.backendReason ?? scoreMatch(wanted, isrcSong).detail,
      failed: false,
    };
  }

  if (pick) {
    return { status: pick.status, via: 'search', song: pick.song, local: null, score: pick.score, reason: pick.reason, failed: false };
  }

  if (failed) {
    return { ...NOT_FOUND, reason: "Couldn't reach Apple Music. Try again.", failed: true };
  }
  return NOT_FOUND;
}

/**
 * Resolve many rows, a few at a time (Apple Music limits how fast we may
 * ask). `onResolved` is called as each row finishes, in whatever order they
 * finish. `shouldStop` lets the screen abandon the work when it closes.
 */
export async function resolveMany<T extends ResolveInput>(
  inputs: T[],
  resolver: CatalogResolver,
  options: ResolveOptions & {
    concurrency?: number;
    onResolved?: (position: number, resolution: Resolution) => void;
    shouldStop?: () => boolean;
  } = {},
): Promise<(Resolution | null)[]> {
  const out: (Resolution | null)[] = inputs.map(() => null);
  const workers = Math.max(1, Math.min(options.concurrency ?? 4, inputs.length));
  let next = 0;
  async function work() {
    while (next < inputs.length) {
      if (options.shouldStop?.()) return;
      const position = next++;
      const resolution = await resolveToCatalog(inputs[position], resolver, options);
      if (options.shouldStop?.()) return;
      out[position] = resolution;
      options.onResolved?.(position, resolution);
    }
  }
  await Promise.all(Array.from({ length: workers }, work));
  return out;
}
