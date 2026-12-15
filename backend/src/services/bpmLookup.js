import axios from 'axios';

const GETSONGBPM_URL = 'https://api.getsong.co/search/';
const THEAUDIODB_URL = 'https://www.theaudiodb.com/api/v1/json/2/searchtrack.php';
// TheAudioDB's public test key ("2") — heavily rate-limited and meant for
// exactly this kind of evaluation. Swap for a real key (theaudiodb.com's
// Patreon-gated tier) if this starts throttling in real use.
const RECCOBEATS_URL = 'https://api.reccobeats.com/v1/track';

// In-memory cache keyed by "artist|title" (lowercased). Good enough for an
// MVP single-instance server; swap for Redis/SQLite if this needs to survive
// restarts or run across multiple instances.
//
// The keys come from whatever callers send, so the cache is capped: past
// MAX_BPM_CACHE_ENTRIES the entry that has gone longest without being used
// is dropped (a Map keeps insertion order, and a read moves its entry to
// the end). Very long keys are not cached at all.
export const MAX_BPM_CACHE_ENTRIES = 5000;
const MAX_CACHE_KEY_LENGTH = 400;
const cache = new Map();

/** Give up on one outside request after this long. */
export const BPM_REQUEST_TIMEOUT_MS = 8000;

function cacheKey(artist, title) {
  return `${artist}|${title}`.toLowerCase();
}

function cacheGet(key) {
  const value = cache.get(key);
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function cacheSet(key, value) {
  if (key.length > MAX_CACHE_KEY_LENGTH) return;
  cache.delete(key);
  while (cache.size >= MAX_BPM_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  cache.set(key, value);
}

// A failure that says nothing about the song: the service could not be
// reached, took too long, is rate-limiting us (429) or is broken (5xx).
// Only an answer from the service itself (for example a 404) counts as a
// real "we don't have it".
function isTransientFailure(err) {
  const status = err?.response?.status;
  if (typeof status !== 'number') return true; // network error or timeout: no answer at all
  return status === 429 || status >= 500;
}

// Apple Music library metadata (and some Spotify credits) carry noise these
// text-search APIs choke on: "(feat. X)"/"(with X)" annotations, "(From
// "Movie Title")" soundtrack tags, "(X Remix)" suffixes, and
// compilation-style artist credits like "Lena Raine & Minecraft" (not a
// real artist — an Apple Music library quirk for game OST tracks).
// Stripping this noise is a real, verified fix; it does NOT address
// genuinely uncovered genres (anime OSTs, ambient game soundtracks,
// underground rap) — none of these sources have that content regardless
// of query cleanliness.
function cleanTitle(title) {
  return title
    .replace(/\s*\((?:feat\.?|with|from)\b[^)]*\)/gi, '')
    .replace(/\s*\((?:[^)]*\bremix\b[^)]*)\)/gi, '')
    .trim();
}

function cleanArtist(artist) {
  // Keep only the first credited artist — "Lena Raine & Minecraft",
  // "YOSHIKI feat. HYDE", "Metro Boomin & James Blake" all fail search
  // as a single string but the primary artist alone often succeeds.
  return artist.split(/\s*(?:&|,|feat\.?|featuring)\s*/i)[0].trim();
}

// Spotify track ids are 22-char base62 strings. Apple Music's MusicKit ids
// (and GetSongBPM/TheAudioDB's own internal ids) don't look like this, so
// this is a reliable-enough heuristic for "is this actually usable as a
// Spotify id" without needing a real `source` field on Track (there isn't
// one — see src/api/client.ts).
function looksLikeSpotifyId(id) {
  return typeof id === 'string' && /^[0-9A-Za-z]{22}$/.test(id);
}

// One raw request to GetSongBPM. Returns { bpm, data } so callers can log
// the raw response on a miss without a second network round-trip.
async function querySongBpm(artist, title, http = axios) {
  const { data } = await http.get(GETSONGBPM_URL, {
    timeout: BPM_REQUEST_TIMEOUT_MS,
    params: {
      api_key: process.env.GETSONGBPM_API_KEY,
      type: 'both',
      lookup: `song:${title} artist:${artist}`,
    },
  });
  const match = data?.search?.[0];
  const bpm = match?.tempo ? Number(match.tempo) : null;
  return { bpm, data };
}

// One raw request to TheAudioDB. Verified live (curl) before writing this:
// the tempo field is `intTempo`, a numeric string, on searchtrack.php's
// first result.
async function queryTheAudioDb(artist, title, http = axios) {
  const { data } = await http.get(THEAUDIODB_URL, {
    timeout: BPM_REQUEST_TIMEOUT_MS,
    params: { s: artist, t: title },
  });
  const match = data?.track?.[0];
  const bpm = match?.intTempo ? Number(match.intTempo) : null;
  return { bpm, data };
}

// ReccoBeats (an unofficial, community-run mimic of Spotify's discontinued
// audio-features API) doesn't do reliable text search — verified live: a
// combined "title artist" search query returned a wrong-artist match. It
// only works well by Spotify track id: one call resolves the id to
// ReccoBeats' own internal id, a second fetches audio features from that.
// So this is Spotify-track-only — no help for Apple Music tracks, which
// don't have a Spotify id at all.
async function queryReccoBeats(spotifyId, http = axios) {
  const { data: searchData } = await http.get(RECCOBEATS_URL, { timeout: BPM_REQUEST_TIMEOUT_MS, params: { ids: spotifyId } });
  const recTrack = searchData?.content?.[0];
  if (!recTrack?.id) return { bpm: null, data: searchData };

  const { data: featuresData } = await http.get(`${RECCOBEATS_URL}/${recTrack.id}/audio-features`, { timeout: BPM_REQUEST_TIMEOUT_MS });
  const bpm = featuresData?.tempo ? Number(featuresData.tempo) : null;
  return { bpm, data: featuresData };
}

/**
 * Look up a track's BPM (tempo), cascading across sources: GetSongBPM,
 * then TheAudioDB (both by artist+title text search, each retried once
 * with noise-stripped title/artist), then ReccoBeats (only when `id`
 * looks like a real Spotify track id — see looksLikeSpotifyId). Returns
 * null if nothing finds a match — callers should treat that track as
 * "unknown tempo" rather than fail the whole request.
 */
export async function lookupBpm(artist, title, id) {
  return (await lookupBpmDetailed(artist, title, id)).bpm;
}

/**
 * Same lookup as lookupBpm, but also says which source the number came
 * from: { bpm, source } with source 'getsongbpm' | 'theaudiodb' |
 * 'reccobeats' | null.
 *
 * Options (used by playlist import):
 *   store: false - don't save the answer in the cache. YouTube's rules say
 *                  data that came from YouTube must not be kept, and the
 *                  cache key is the artist and title.
 *   http         - stand-in for axios, so tests never touch the network.
 */
export async function lookupBpmDetailed(artist, title, id, { store = true, http = axios } = {}) {
  const key = cacheKey(artist, title);
  if (cache.has(key)) return cacheGet(key);

  const cleanedTitle = cleanTitle(title);
  const cleanedArtist = cleanArtist(artist);
  const isCleaned = cleanedTitle !== title || cleanedArtist !== artist;

  const attempts = [
    ['getsongbpm', () => querySongBpm(artist, title, http)],
    isCleaned ? ['getsongbpm', () => querySongBpm(cleanedArtist, cleanedTitle, http)] : null,
    ['theaudiodb', () => queryTheAudioDb(artist, title, http)],
    isCleaned ? ['theaudiodb', () => queryTheAudioDb(cleanedArtist, cleanedTitle, http)] : null,
    looksLikeSpotifyId(id) ? ['reccobeats', () => queryReccoBeats(id, http)] : null,
  ].filter(Boolean);

  let result = { bpm: null, source: null };
  let sawTransientFailure = false;

  for (const [source, attempt] of attempts) {
    try {
      const { bpm } = await attempt();
      if (bpm !== null) {
        result = { bpm, source };
        break;
      }
    } catch (err) {
      // A source erroring (rate limit, no-result-as-error-payload, etc.)
      // just means "try the next one" — unknown BPM is a normal outcome.
      if (isTransientFailure(err)) sawTransientFailure = true;
    }
  }

  // "No BPM" is only remembered when every source really answered. If one
  // was unreachable, slow or rate-limiting, the song is asked about again
  // next time instead of being stuck as "unknown" until the server restarts.
  const settled = result.bpm !== null || !sawTransientFailure;
  if (store && settled) cacheSet(key, result);
  return result;
}

/** How many songs are in the BPM cache (for tests). */
export function bpmCacheSize() {
  return cache.size;
}

/**
 * Look up BPM for a batch of tracks. Runs lookups with limited concurrency
 * to stay polite to the (free-tier) APIs.
 */
export async function lookupBpmForTracks(tracks, concurrency = 5) {
  const results = new Array(tracks.length);
  let next = 0;

  async function worker() {
    while (next < tracks.length) {
      const i = next++;
      const track = tracks[i];
      results[i] = { ...track, bpm: await lookupBpm(track.artist, track.title, track.id) };
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  return results;
}
