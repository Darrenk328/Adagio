// Playlist import routes (mounted at /import in server.js).
//
//   GET  /import/status   -> { youtubeConfigured }
//   POST /import/match    -> match a list of songs (pasted text / CSV)
//   POST /import/youtube  -> read a YouTube playlist link, then match
//
// Errors are JSON: { error: "message for a person", code: "MACHINE_CODE" }.
//
// Privacy / YouTube rules: /import/youtube keeps nothing. Titles are used
// for matching inside the request and then dropped; they are not cached and
// not written to the log.

import { Router } from 'express';
import { createDeezerClient } from '../services/deezer.js';
import { lookupBpmDetailed } from '../services/bpmLookup.js';
import { matchImportTracks } from '../services/importMatcher.js';
import { fetchPlaylistItems, isYouTubeConfigured, YouTubeError, YOUTUBE_TERMS_URL } from '../services/youtubePlaylist.js';
import { parseYouTubePlaylistLink } from '../services/importShared/youtubeLink.js';
import { makeArtistKey, makeKey, splitYouTubeTitle } from '../services/importShared/normalize.js';

/** Most songs in one /import/match request. The app sends 40 at a time. */
export const MAX_TRACKS_PER_REQUEST = 100;
const MAX_TEXT_LENGTH = 300;

function fail(res, status, code, error, extra = {}) {
  return res.status(status).json({ error, code, ...extra });
}

/** The server has more matching queued than it can do in good time. */
function failBusy(res) {
  return fail(res, 503, 'BUSY', 'Adagio is busy matching songs right now. Please try again in a minute.');
}

/**
 * Build the router. Everything that talks to the outside world can be
 * swapped (tests pass fakes):
 *   deezer        - Deezer client
 *   lookupBpm     - BPM lookup function
 *   fetch         - fetch used for the YouTube API
 *   getYouTubeKey - returns the API key (default: YOUTUBE_API_KEY from the environment)
 */
export function createImportRouter({
  deezer = createDeezerClient(),
  lookupBpm = lookupBpmDetailed,
  fetch: fetchImpl = globalThis.fetch,
  getYouTubeKey = () => process.env.YOUTUBE_API_KEY,
} = {}) {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json({ youtubeConfigured: isYouTubeConfigured(getYouTubeKey()) });
  });

  // body: { tracks: [{ artist, title, isrc? }], noStore?: boolean }
  // noStore: true -> keep nothing about these songs in a cache. The app sends
  // it when the titles first came from YouTube (for example "search again"
  // on a YouTube import), whose data we are not allowed to keep.
  router.post('/match', async (req, res, next) => {
    try {
      const tracks = req.body?.tracks;
      if (!Array.isArray(tracks)) return fail(res, 400, 'BAD_REQUEST', '"tracks" must be an array');
      if (tracks.length > MAX_TRACKS_PER_REQUEST) {
        return fail(res, 400, 'TOO_MANY_TRACKS', `Send at most ${MAX_TRACKS_PER_REQUEST} songs at a time.`);
      }
      const ok = tracks.every(
        (t) =>
          t &&
          typeof t.title === 'string' &&
          t.title.trim() !== '' &&
          t.title.length <= MAX_TEXT_LENGTH &&
          (t.artist === undefined || (typeof t.artist === 'string' && t.artist.length <= MAX_TEXT_LENGTH)) &&
          (t.isrc === undefined || t.isrc === null || typeof t.isrc === 'string'),
      );
      if (!ok) return fail(res, 400, 'BAD_REQUEST', 'Every track needs a "title" (and may have "artist" and "isrc").');

      const noStore = req.body?.noStore;
      if (noStore !== undefined && typeof noStore !== 'boolean') return fail(res, 400, 'BAD_REQUEST', '"noStore" must be true or false');

      const report = await matchImportTracks(tracks, { deezer, lookupBpm, store: noStore !== true });
      console.log(`[import] match: ${report.summary.label}, ${report.summary.withBpm} with bpm`);
      res.json(report);
    } catch (err) {
      if (err?.code === 'DEEZER_BUSY') return failBusy(res);
      console.error('[import] match error:', err.message);
      next(err);
    }
  });

  // body: { url }
  router.post('/youtube', async (req, res, next) => {
    try {
      const url = req.body?.url;
      if (typeof url !== 'string') return fail(res, 400, 'BAD_REQUEST', '"url" must be a string');
      const link = parseYouTubePlaylistLink(url.slice(0, 2000));
      if (!link.ok) return fail(res, 400, 'BAD_LINK', link.message, { reason: link.reason });

      const playlist = await fetchPlaylistItems(link.playlistId, { apiKey: getYouTubeKey(), fetch: fetchImpl });
      if (!playlist.configured) {
        return fail(res, 503, 'YOUTUBE_NOT_CONFIGURED', "YouTube import isn't switched on yet. Paste a song list or import a CSV file instead.");
      }
      if (playlist.items.length === 0) {
        return fail(res, 404, 'PLAYLIST_EMPTY', 'That playlist has no videos we can read.');
      }

      // Video title + channel -> artist + title. The same song twice is kept once.
      const seen = new Set();
      const tracks = [];
      for (const item of playlist.items) {
        const { artist, title } = splitYouTubeTitle(item.title, item.channel);
        const key = `${makeArtistKey(artist)}|${makeKey(title)}`;
        if (!title || seen.has(key)) continue;
        seen.add(key);
        tracks.push({ artist, title });
      }

      // store: false -> nothing that came from YouTube goes into a cache.
      const report = await matchImportTracks(tracks, { deezer, lookupBpm, store: false });
      // Counts only: titles from YouTube are never logged.
      console.log(`[import] youtube: ${playlist.items.length} items, ${report.summary.label}`);
      res.json({
        source: 'youtube',
        playlistId: link.playlistId,
        itemCount: playlist.items.length,
        skipped: playlist.skipped,
        truncated: playlist.truncated,
        termsUrl: YOUTUBE_TERMS_URL,
        ...report,
      });
    } catch (err) {
      if (err instanceof YouTubeError) {
        console.error(`[import] youtube error: ${err.code}`);
        return fail(res, err.status, err.code, err.message);
      }
      if (err?.code === 'DEEZER_BUSY') return failBusy(res);
      console.error('[import] youtube error:', err.message);
      next(err);
    }
  });

  return router;
}

export default createImportRouter();
