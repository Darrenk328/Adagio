// The matching pipeline for playlist import. For every "Artist - Title":
//
//   1. Deezer  -> which recording is it? (gives the ISRC, and sometimes a BPM)
//   2. BPM     -> the existing BPM lookup (GetSongBPM first), then Deezer's
//                 own bpm when the lookup finds nothing.
//
// The phone then takes each ISRC and finds the song in Apple Music.
//
// `store: false` is passed for songs that came from YouTube: nothing about
// them may be written to a cache.

import { cleanArtist, cleanTitle } from './importShared/normalize.js';

const ISRC_RE = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

/** Tidy an ISRC ("us-um7-11-00001" -> "USUM71100001"); null if not valid. */
export function cleanIsrc(value) {
  if (typeof value !== 'string') return null;
  const v = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ISRC_RE.test(v) ? v : null;
}

/** The headline numbers for a report ("38/45 found"). Same as the app's summarizeMatches. */
export function summarize(results) {
  const total = results.length;
  const matched = results.filter((r) => r.status === 'matched').length;
  const fuzzy = results.filter((r) => r.status === 'fuzzy').length;
  const found = matched + fuzzy;
  return {
    total,
    matched,
    fuzzy,
    notFound: total - found,
    found,
    withBpm: results.filter((r) => typeof r.bpm === 'number' && r.bpm > 0).length,
    withIsrc: results.filter((r) => !!r.isrc).length,
    label: `${found}/${total} found`,
    percentFound: total === 0 ? 0 : Math.round((found / total) * 100),
  };
}

async function matchOne(track, index, { deezer, lookupBpm, store }) {
  const artist = cleanArtist(String(track.artist ?? ''));
  const title = cleanTitle(String(track.title ?? ''));
  const givenIsrc = cleanIsrc(track.isrc);

  let dz = null;
  let deezerFailed = false;
  try {
    dz = await deezer.lookup({ artist, title, isrc: givenIsrc ?? undefined }, { store });
  } catch (err) {
    // Too much queued work: stop the whole request so the route can answer
    // "busy, try again" instead of reporting every song as not found.
    if (err?.code === 'DEEZER_BUSY') throw err;
    deezerFailed = true; // carry on: we may still get a BPM
  }

  let bpm = null;
  let bpmSource = null;
  try {
    const looked = await lookupBpm(artist, title, undefined, { store });
    if (looked && typeof looked.bpm === 'number' && looked.bpm > 0) {
      bpm = looked.bpm;
      bpmSource = looked.source ?? 'getsongbpm';
    }
  } catch {
    // unknown BPM is a normal outcome
  }
  if (bpm === null && dz?.bpm > 0) {
    bpm = dz.bpm;
    bpmSource = 'deezer';
  }

  // An ISRC from the runner's own file always wins: it names the exact
  // recording they had in their playlist.
  const isrc = givenIsrc ?? dz?.isrc ?? null;

  let status = 'notFound';
  let confidence = 0;
  let reason = deezerFailed ? "Couldn't reach the music catalogue for this song." : 'No match found in the music catalogue.';
  if (dz) {
    status = dz.verdict === 'exact' ? 'matched' : 'fuzzy';
    confidence = dz.confidence;
    reason = dz.reason;
  } else if (givenIsrc) {
    status = 'matched';
    confidence = 0.9;
    reason = 'Using the ISRC from your file.';
  }

  return {
    index,
    artist,
    title,
    status,
    isrc,
    bpm: bpm === null ? null : Math.round(bpm * 10) / 10,
    bpmSource,
    confidence,
    reason,
    matchedArtist: dz?.artist ?? null,
    matchedTitle: dz?.title ?? null,
    durationSec: dz?.durationSec ?? null,
  };
}

/**
 * Match a list of { artist, title, isrc? }. Results come back in the same
 * order, a few songs at a time to stay polite to the free APIs.
 *
 *   deezer     - a client from createDeezerClient()
 *   lookupBpm  - (artist, title, id, { store }) => { bpm, source }
 *   store      - false for YouTube-derived songs (write nothing to caches)
 */
export async function matchImportTracks(tracks, { deezer, lookupBpm, store = true, concurrency = 4 }) {
  const results = new Array(tracks.length);
  let next = 0;
  async function worker() {
    while (next < tracks.length) {
      const i = next++;
      results[i] = await matchOne(tracks[i], i, { deezer, lookupBpm, store });
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tracks.length) }, worker));
  return { results, summary: summarize(results) };
}
