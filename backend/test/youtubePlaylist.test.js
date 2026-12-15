import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPlaylistItems, isYouTubeConfigured, YouTubeError, YOUTUBE_TERMS_URL } from '../src/services/youtubePlaylist.js';
import { mockFetch } from '../test-support/helpers.js';

const MOCK_KEY = 'MOCK_YOUTUBE_KEY';
const PLAYLIST = 'PLMOCKmockMOCKmockMOCKmockMOCKmock';

function item(n, extra = {}) {
  return { snippet: { title: `Artist ${n} - Song ${n} (Official Video)`, position: n, videoOwnerChannelTitle: `Artist ${n}`, ...extra } };
}

/** A fake playlist of `total` videos, served 50 per page like the real API. */
function pagedPlaylist(total) {
  return mockFetch((url) => {
    const start = Number(url.searchParams.get('pageToken')?.replace('MOCK_PAGE_', '') ?? 0);
    const size = Number(url.searchParams.get('maxResults'));
    const items = [];
    for (let n = start; n < Math.min(start + size, total); n++) items.push(item(n));
    const body = { items };
    if (start + size < total) body.nextPageToken = `MOCK_PAGE_${start + size}`;
    return { body };
  });
}

test('no key: reports not configured and makes no request', async () => {
  const fetch = mockFetch(() => ({ body: {} }));
  assert.deepEqual(await fetchPlaylistItems(PLAYLIST, { apiKey: '', fetch }), { configured: false });
  assert.deepEqual(await fetchPlaylistItems(PLAYLIST, { apiKey: '   ', fetch }), { configured: false });
  assert.deepEqual(await fetchPlaylistItems(PLAYLIST, { apiKey: undefined, fetch }), { configured: false });
  assert.equal(fetch.calls.length, 0);
  assert.equal(isYouTubeConfigured(''), false);
  assert.equal(isYouTubeConfigured(MOCK_KEY), true);
});

test('paging: follows nextPageToken until the end', async () => {
  const fetch = pagedPlaylist(120);
  const r = await fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch });
  assert.equal(r.configured, true);
  assert.equal(r.items.length, 120);
  assert.equal(r.truncated, false);
  assert.equal(r.skipped, 0);
  assert.equal(fetch.calls.length, 3);
  assert.deepEqual(
    fetch.calls.map((c) => c.searchParams.get('pageToken')),
    [null, 'MOCK_PAGE_50', 'MOCK_PAGE_100'],
  );
  assert.deepEqual(r.items[0], { title: 'Artist 0 - Song 0 (Official Video)', channel: 'Artist 0', position: 0 });
  assert.equal(r.items[119].position, 119);
});

test('the request is the official API with key, page size 50 and a fields filter', async () => {
  const fetch = pagedPlaylist(1);
  await fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch });
  const url = fetch.calls[0];
  assert.equal(url.origin + url.pathname, 'https://www.googleapis.com/youtube/v3/playlistItems');
  assert.equal(url.searchParams.get('playlistId'), PLAYLIST);
  assert.equal(url.searchParams.get('maxResults'), '50');
  assert.equal(url.searchParams.get('part'), 'snippet');
  assert.equal(url.searchParams.get('key'), MOCK_KEY);
  // Only titles, channel names and positions are asked for: no video ids.
  assert.ok(!url.searchParams.get('fields').includes('videoId'));
  assert.ok(!url.searchParams.get('fields').includes('resourceId'));
});

test('only title, channel and position are kept from each item', async () => {
  const fetch = mockFetch(() => ({
    body: { items: [{ id: 'MOCK_ITEM', snippet: { title: 'A - B', position: 0, videoOwnerChannelTitle: 'A', resourceId: { videoId: 'MOCK_VIDEO' }, description: 'x' } }] },
  }));
  const r = await fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch });
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['channel', 'position', 'title']);
  assert.ok(!JSON.stringify(r).includes('MOCK_VIDEO'));
});

test('cap: stops at maxItems and says the list was cut', async () => {
  const fetch = pagedPlaylist(1000);
  const r = await fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch, maxItems: 120 });
  assert.equal(r.items.length, 120);
  assert.equal(r.truncated, true);
  assert.equal(fetch.calls.length, 3);

  const exact = await fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch: pagedPlaylist(100), maxItems: 100 });
  assert.equal(exact.items.length, 100);
  assert.equal(exact.truncated, false);
});

test('private and deleted videos are skipped and counted', async () => {
  const fetch = mockFetch(() => ({
    body: { items: [item(0), { snippet: { title: 'Private video', position: 1 } }, { snippet: { title: 'Deleted video', position: 2 } }, item(3)] },
  }));
  const r = await fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch });
  assert.equal(r.items.length, 2);
  assert.equal(r.skipped, 2);
});

const errorCases = [
  ['quota used up', 403, { error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } }, 'YOUTUBE_QUOTA', 503],
  ['rate limited', 429, { error: { code: 429 } }, 'YOUTUBE_QUOTA', 503],
  ['playlist not found', 404, { error: { code: 404, errors: [{ reason: 'playlistNotFound' }] } }, 'PLAYLIST_NOT_FOUND', 404],
  ['private playlist', 403, { error: { code: 403, errors: [{ reason: 'playlistItemsNotAccessible' }] } }, 'PLAYLIST_NOT_FOUND', 404],
  ['bad key', 400, { error: { code: 400, errors: [{ reason: 'keyInvalid' }], details: [{ reason: 'API_KEY_INVALID' }] } }, 'YOUTUBE_KEY_REJECTED', 503],
  ['API not switched on', 403, { error: { code: 403, errors: [{ reason: 'accessNotConfigured' }] } }, 'YOUTUBE_KEY_REJECTED', 503],
  ['server trouble', 500, null, 'YOUTUBE_UNAVAILABLE', 502],
];
for (const [name, status, body, code, ourStatus] of errorCases) {
  test(`API error: ${name} -> ${code}`, async () => {
    const fetch = mockFetch(() => ({ status, body }));
    await assert.rejects(fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch }), (e) => {
      assert.ok(e instanceof YouTubeError);
      assert.equal(e.code, code);
      assert.equal(e.status, ourStatus);
      // The key must never leak into an error message.
      assert.ok(!e.message.includes(MOCK_KEY));
      assert.ok(!String(e.stack).includes(MOCK_KEY));
      return true;
    });
  });
}

test('quota error on a later page still fails clearly', async () => {
  let n = 0;
  const fetch = mockFetch(() => (++n === 1 ? { body: { items: [item(0)], nextPageToken: 'MOCK_PAGE_50' } } : { status: 403, body: { error: { errors: [{ reason: 'quotaExceeded' }] } } }));
  await assert.rejects(fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch }), (e) => e.code === 'YOUTUBE_QUOTA');
});

test('network failure -> YOUTUBE_UNAVAILABLE, without the key in the message', async () => {
  const fetch = async (url) => {
    throw new Error(`connect failed for ${url}`);
  };
  await assert.rejects(fetchPlaylistItems(PLAYLIST, { apiKey: MOCK_KEY, fetch }), (e) => e.code === 'YOUTUBE_UNAVAILABLE' && !e.message.includes(MOCK_KEY));
});

test('terms link constant', () => {
  assert.equal(YOUTUBE_TERMS_URL, 'https://www.youtube.com/t/terms');
});
