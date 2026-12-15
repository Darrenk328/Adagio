// Reads the list of videos in a public or unlisted YouTube playlist using
// the official YouTube Data API v3 (playlistItems.list) and an API key.
// No sign-in, no scraping.
//
// Rules we follow (YouTube API Services terms):
//   - Only the video title, the uploading channel's name and the position
//     are read. The `fields` filter means video ids never even reach us.
//   - Nothing here is saved or cached. The caller uses the titles for
//     matching and then lets them go.
//   - The app must show YouTube branding and link to YOUTUBE_TERMS_URL.
//
// The key comes from the YOUTUBE_API_KEY environment variable. Without it
// the feature reports "not configured" instead of failing.

const API_URL = 'https://www.googleapis.com/youtube/v3/playlistItems';
const PAGE_SIZE = 50; // the most the API gives per page

export const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms';
export const MAX_PLAYLIST_ITEMS = 500;

export class YouTubeError extends Error {
  /**
   * code: 'YOUTUBE_QUOTA' | 'PLAYLIST_NOT_FOUND' | 'YOUTUBE_KEY_REJECTED' | 'YOUTUBE_UNAVAILABLE'
   * status: the HTTP status our own API should answer with
   */
  constructor(code, message, status) {
    super(message);
    this.name = 'YouTubeError';
    this.code = code;
    this.status = status;
  }
}

/** True when a YouTube API key has been set. */
export function isYouTubeConfigured(apiKey = process.env.YOUTUBE_API_KEY) {
  return typeof apiKey === 'string' && apiKey.trim() !== '';
}

const QUOTA_REASONS = ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'];
const NOT_FOUND_REASONS = ['playlistNotFound', 'playlistItemsNotAccessible', 'notFound', 'playlistForbidden'];
const KEY_REASONS = ['keyInvalid', 'badRequest', 'accessNotConfigured', 'forbidden', 'ipRefererBlocked', 'API_KEY_INVALID', 'API_KEY_SERVICE_BLOCKED'];

// Turn a failed API answer into one of our own clear errors. The messages
// never include the request address, because the key is part of it.
function toError(status, body) {
  const reasons = [
    ...(Array.isArray(body?.error?.errors) ? body.error.errors.map((e) => e?.reason) : []),
    ...(Array.isArray(body?.error?.details) ? body.error.details.map((d) => d?.reason) : []),
  ].filter(Boolean);
  const has = (list) => reasons.some((r) => list.includes(r));

  if (status === 429 || has(QUOTA_REASONS)) {
    return new YouTubeError('YOUTUBE_QUOTA', "YouTube import has hit today's limit. Please try again tomorrow, or paste the song list instead.", 503);
  }
  if (status === 404 || has(NOT_FOUND_REASONS)) {
    return new YouTubeError('PLAYLIST_NOT_FOUND', "That playlist couldn't be found. Check the link, and make sure the playlist is Public or Unlisted (not Private).", 404);
  }
  if (status === 400 || status === 401 || status === 403 || has(KEY_REASONS)) {
    return new YouTubeError('YOUTUBE_KEY_REJECTED', "YouTube import isn't set up correctly on the server.", 503);
  }
  return new YouTubeError('YOUTUBE_UNAVAILABLE', "YouTube didn't answer. Please try again in a minute.", 502);
}

/**
 * Fetch a playlist's items, following `nextPageToken` until the end or
 * until `maxItems`.
 *
 * Returns { configured: false } when there is no API key, otherwise
 *   { configured: true, items: [{ title, channel, position }], skipped, truncated }
 * `skipped` counts private/deleted videos. Throws YouTubeError on API errors.
 */
export async function fetchPlaylistItems(
  playlistId,
  { apiKey = process.env.YOUTUBE_API_KEY, fetch: fetchImpl = globalThis.fetch, maxItems = MAX_PLAYLIST_ITEMS, timeoutMs = 10_000 } = {},
) {
  if (!isYouTubeConfigured(apiKey)) return { configured: false };

  const items = [];
  let skipped = 0;
  let truncated = false;
  let pageToken;
  // A playlist can't loop for ever: stop after enough pages for maxItems
  // even if every video on them was skipped.
  const maxPages = Math.ceil(maxItems / PAGE_SIZE) + 2;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      part: 'snippet',
      maxResults: String(PAGE_SIZE),
      playlistId,
      fields: 'nextPageToken,items(snippet(title,position,videoOwnerChannelTitle))',
      key: apiKey.trim(),
    });
    if (pageToken) params.set('pageToken', pageToken);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    let body;
    try {
      res = await fetchImpl(`${API_URL}?${params}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      body = await res.json().catch(() => null);
    } catch {
      throw new YouTubeError('YOUTUBE_UNAVAILABLE', "YouTube didn't answer. Please try again in a minute.", 502);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw toError(res.status, body);

    for (const item of body?.items ?? []) {
      const title = item?.snippet?.title;
      const channel = item?.snippet?.videoOwnerChannelTitle;
      // Removed videos show up as "Private video" / "Deleted video" with no channel.
      if (!title || !channel || title === 'Private video' || title === 'Deleted video') {
        skipped++;
        continue;
      }
      if (items.length >= maxItems) {
        truncated = true;
        break;
      }
      items.push({ title, channel, position: item.snippet.position ?? items.length });
    }

    pageToken = body?.nextPageToken;
    if (truncated || !pageToken) break;
    if (items.length >= maxItems) {
      truncated = true; // there is another page we are not going to read
      break;
    }
  }

  return { configured: true, items, skipped, truncated };
}
