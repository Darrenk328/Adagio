// Deezer's public catalogue API (no key, no sign-in). Used by playlist
// import to turn "Artist - Title" into an ISRC (the worldwide id of one
// recording, which Apple Music can look up exactly) and, when Deezer has it,
// a BPM.
//
// Two calls per song:
//   /search?q=artist:"…" track:"…"   -> candidate tracks (id, title, artist)
//   /track/{id}                       -> the full track, with isrc and bpm
// (the search results don't include isrc or bpm). bpm is often 0 = unknown.
//
// `fetch` is passed in so tests can hand over a fake and never touch the
// network.

import { analyzeTitle, cleanArtist, cleanTitle, makeArtistKey, makeKey, splitArtists } from './importShared/normalize.js';
import { pickBestMatch } from './importShared/fuzzy.js';

const DEEZER_API = 'https://api.deezer.com';

export class DeezerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DeezerError';
    this.code = code; // 'DEEZER_QUOTA' | 'DEEZER_UNAVAILABLE' | 'DEEZER_BUSY'
  }
}

/**
 * Runs jobs a few at a time and never starts two closer together than
 * `minIntervalMs`. Deezer allows 50 requests per 5 seconds; the defaults
 * below stay under that.
 *
 * At most `maxQueue` jobs wait their turn. Past that, new work is refused
 * straight away (DEEZER_BUSY) instead of piling up without limit: a queue
 * that long would be answered far too late to be of use to anyone.
 */
function createLimiter(concurrency, minIntervalMs, maxQueue) {
  let active = 0;
  let lastStart = 0;
  const queue = [];

  function pump() {
    if (active >= concurrency || queue.length === 0) return;
    const wait = Math.max(0, lastStart + minIntervalMs - Date.now());
    if (wait > 0) {
      setTimeout(pump, wait);
      return;
    }
    const { job, resolve, reject } = queue.shift();
    active++;
    lastStart = Date.now();
    job()
      .then(resolve, reject)
      .finally(() => {
        active--;
        pump();
      });
    pump();
  }

  return (job) =>
    new Promise((resolve, reject) => {
      if (queue.length >= maxQueue) {
        reject(new DeezerError('DEEZER_BUSY', 'Too many songs are being matched right now. Please try again in a minute.'));
        return;
      }
      queue.push({ job, resolve, reject });
      pump();
    });
}

/**
 * Make a Deezer client.
 *   fetch           - the fetch function to use (default: Node's own)
 *   timeoutMs       - give up on one request after this long
 *   concurrency     - most requests in flight at once
 *   minIntervalMs   - smallest gap between request starts
 *   retryDelayMs    - wait this long before the one retry after "quota" errors
 *   maxCacheEntries - oldest answers are dropped past this many
 *   maxQueue        - most requests waiting their turn; more are refused (DEEZER_BUSY)
 */
export function createDeezerClient({
  fetch: fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  concurrency = 4,
  minIntervalMs = 120,
  retryDelayMs = 1500,
  maxCacheEntries = 5000,
  maxQueue = 200,
} = {}) {
  // Key: "artistkey|titlekey" or "isrc:CODE". Value: a result object, or
  // null for "Deezer doesn't have it".
  const cache = new Map();
  const limit = createLimiter(concurrency, minIntervalMs, maxQueue);

  function remember(key, value) {
    if (cache.size >= maxCacheEntries) cache.delete(cache.keys().next().value);
    cache.set(key, value);
  }

  async function getJsonOnce(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${DEEZER_API}${path}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new DeezerError('DEEZER_UNAVAILABLE', `Deezer answered ${res.status}`);
      const body = await res.json();
      // Deezer reports problems inside a normal 200 answer.
      if (body?.error) {
        if (body.error.code === 4) throw new DeezerError('DEEZER_QUOTA', 'Deezer is rate-limiting us');
        if (body.error.code === 800) return null; // "no data": simply not found
        throw new DeezerError('DEEZER_UNAVAILABLE', `Deezer error ${body.error.code ?? ''}`.trim());
      }
      return body;
    } catch (err) {
      if (err instanceof DeezerError) throw err;
      throw new DeezerError('DEEZER_UNAVAILABLE', err?.name === 'AbortError' ? 'Deezer took too long' : 'Could not reach Deezer');
    } finally {
      clearTimeout(timer);
    }
  }

  function getJson(path) {
    return limit(async () => {
      try {
        return await getJsonOnce(path);
      } catch (err) {
        if (err.code !== 'DEEZER_QUOTA') throw err;
        await new Promise((r) => setTimeout(r, retryDelayMs));
        return getJsonOnce(path);
      }
    });
  }

  function fromTrack(track, extra) {
    return {
      deezerId: track.id,
      isrc: typeof track.isrc === 'string' && track.isrc ? track.isrc.toUpperCase() : null,
      bpm: typeof track.bpm === 'number' && track.bpm > 0 ? track.bpm : null,
      title: track.title ?? null,
      artist: track.artist?.name ?? null,
      durationSec: typeof track.duration === 'number' ? track.duration : null,
      ...extra,
    };
  }

  async function search(query) {
    const body = await getJson(`/search?q=${encodeURIComponent(query)}&limit=10`);
    return Array.isArray(body?.data) ? body.data : [];
  }

  // Deezer's search breaks on double quotes inside the quoted value.
  const q = (s) => s.replace(/"/g, ' ').replace(/\s+/g, ' ').trim();

  async function findBySearch(artist, title) {
    const wanted = { artist, title };
    const baseTitle = analyzeTitle(title).base;
    const firstArtist = splitArtists(artist)[0] ?? artist;
    // Strict first (best results), then looser and looser.
    const queries = [];
    if (artist) queries.push(`artist:"${q(artist)}" track:"${q(baseTitle)}"`);
    if (artist && makeKey(firstArtist) !== makeKey(artist)) queries.push(`artist:"${q(firstArtist)}" track:"${q(baseTitle)}"`);
    queries.push(q(`${firstArtist} ${baseTitle}`));

    for (const query of queries) {
      const hits = await search(query);
      const candidates = hits.map((h) => ({ id: h.id, title: h.title ?? '', artist: h.artist?.name ?? '' }));
      const best = pickBestMatch(wanted, candidates);
      if (best.verdict === 'none') continue;
      const track = await getJson(`/track/${best.candidate.id}`);
      if (!track?.id) continue;
      return fromTrack(track, {
        confidence: Math.round(best.score * 100) / 100,
        verdict: best.verdict,
        reason: best.verdict === 'exact' ? null : best.detail,
      });
    }
    return null;
  }

  /**
   * Find one song. Returns
   *   { isrc, bpm, deezerId, title, artist, durationSec, confidence, verdict, reason }
   * or null when Deezer doesn't have it. Throws DeezerError when Deezer
   * can't be reached (that is never cached).
   *
   * `store: false` means "use the cache if the answer is there, but don't
   * add to it" - used for songs that came from YouTube, whose data we are
   * not allowed to keep.
   */
  async function lookup({ artist = '', title = '', isrc } = {}, { store = true } = {}) {
    const cleanedArtist = cleanArtist(artist);
    const cleanedTitle = cleanTitle(title);

    if (isrc) {
      const isrcKey = `isrc:${isrc}`;
      if (cache.has(isrcKey)) return cache.get(isrcKey);
      const track = await getJson(`/track/isrc:${encodeURIComponent(isrc)}`);
      if (track?.id) {
        const found = fromTrack(track, { confidence: 1, verdict: 'exact', reason: null });
        if (store) remember(isrcKey, found);
        return found;
      }
      // Deezer doesn't know this ISRC: fall through to a name search.
    }

    if (!cleanedTitle) return null;
    const key = `${makeArtistKey(cleanedArtist)}|${makeKey(cleanedTitle)}`;
    if (cache.has(key)) return cache.get(key);
    const found = await findBySearch(cleanedArtist, cleanedTitle);
    if (store) remember(key, found);
    return found;
  }

  return {
    lookup,
    /** How many answers are cached (for tests). */
    cacheSize: () => cache.size,
    /** The cache keys (for tests that check nothing from YouTube was kept). */
    cacheKeys: () => Array.from(cache.keys()),
  };
}
