import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createImportRouter, MAX_TRACKS_PER_REQUEST } from '../src/routes/importPlaylist.js';
import { createDeezerClient, DeezerError } from '../src/services/deezer.js';
import { CATALOGUE, fakeDeezer, mockFetch, serve } from '../test-support/helpers.js';

const MOCK_KEY = 'MOCK_YOUTUBE_KEY';
const PLAYLIST = 'PLMOCKmockMOCKmockMOCKmockMOCKmock';
const LINK = `https://music.youtube.com/playlist?list=${PLAYLIST}&si=MOCKsi`;

/** Fake BPM lookup: knows a couple of songs, records how it was called. */
function fakeBpm(table = { 'queen|don\'t stop me now': 156, 'coldplay|yellow': 173 }) {
  const fn = async (artist, title, _id, options) => {
    fn.calls.push({ artist, title, options });
    const bpm = table[`${artist}|${title}`.toLowerCase()] ?? null;
    return { bpm, source: bpm ? 'getsongbpm' : null };
  };
  fn.calls = [];
  return fn;
}

/** Build an app the way server.js does, with every outside call faked. */
async function startApp({ youtubeItems = [], youtubeKey = MOCK_KEY, youtubeResponse, catalogue = CATALOGUE, deezerFetch } = {}) {
  const dzFetch = deezerFetch ?? fakeDeezer(catalogue);
  const deezer = createDeezerClient({ fetch: dzFetch, minIntervalMs: 0, retryDelayMs: 0 });
  const lookupBpm = fakeBpm();
  const ytFetch = mockFetch(() => youtubeResponse ?? { body: { items: youtubeItems } });
  const app = express();
  app.use(express.json());
  app.use('/import', createImportRouter({ deezer, lookupBpm, fetch: ytFetch, getYouTubeKey: () => youtubeKey }));
  const server = await serve(app);
  openServers.push(server.close);
  const call = async (method, path, body) => {
    // Requests to our own test server on 127.0.0.1 only.
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return { call, close: server.close, deezer, dzFetch, ytFetch, lookupBpm };
}

// Safety net: if a test fails before closing its server, close it here so
// the test run can still finish.
const openServers = [];
after(() => Promise.all(openServers.map((close) => close())));

const yt = (title, channel, position = 0) => ({ snippet: { title, videoOwnerChannelTitle: channel, position } });

test('GET /import/status says whether the YouTube key is set', async () => {
  const on = await startApp();
  assert.deepEqual((await on.call('GET', '/import/status')).body, { youtubeConfigured: true });
  await on.close();
  const off = await startApp({ youtubeKey: '' });
  assert.deepEqual((await off.call('GET', '/import/status')).body, { youtubeConfigured: false });
  await off.close();
});

test('POST /import/match: full report with ISRC, BPM, source and confidence', async () => {
  const app = await startApp();
  const { status, body } = await app.call('POST', '/import/match', {
    tracks: [
      { artist: 'Queen', title: "Don't Stop Me Now (Official Video)" },
      { artist: 'David Guetta', title: 'Titanium (feat. Sia)' },
      { artist: 'Coldplay', title: 'Fix You' },
      { artist: 'Nobody', title: 'Not A Real Song' },
    ],
  });
  await app.close();
  assert.equal(status, 200);
  assert.equal(body.results.length, 4);

  // GetSongBPM (the existing lookup) wins when it has an answer...
  assert.deepEqual(body.results[0], {
    index: 0,
    artist: 'Queen',
    title: "Don't Stop Me Now",
    status: 'matched',
    isrc: 'GBUM71029610',
    bpm: 156,
    bpmSource: 'getsongbpm',
    confidence: 1,
    reason: null,
    matchedArtist: 'Queen',
    matchedTitle: "Don't Stop Me Now - Remastered 2011",
    durationSec: 209,
  });
  // ...and Deezer's bpm is the fallback when the lookup finds nothing.
  assert.equal(body.results[1].bpm, 126);
  assert.equal(body.results[1].bpmSource, 'deezer');
  assert.equal(body.results[1].isrc, 'GB28K1100036');
  // Only a live version exists: fuzzy, says why, and Deezer bpm 0 -> no bpm.
  assert.equal(body.results[2].status, 'fuzzy');
  assert.match(body.results[2].reason, /live/);
  assert.equal(body.results[2].bpm, null);
  assert.equal(body.results[2].bpmSource, null);
  // Not found at all.
  assert.deepEqual(
    { status: body.results[3].status, isrc: body.results[3].isrc, bpm: body.results[3].bpm, confidence: body.results[3].confidence },
    { status: 'notFound', isrc: null, bpm: null, confidence: 0 },
  );
  assert.deepEqual(body.summary, { total: 4, matched: 2, fuzzy: 1, notFound: 1, found: 3, withBpm: 2, withIsrc: 3, label: '3/4 found', percentFound: 75 });
});

test('Deezer bpm 0 falls back to nothing, not to 0', async () => {
  const app = await startApp();
  const { body } = await app.call('POST', '/import/match', { tracks: [{ artist: 'Coldplay', title: 'Fix You (Live)' }] });
  await app.close();
  assert.equal(body.results[0].status, 'matched');
  assert.equal(body.results[0].bpm, null);
  assert.equal(body.results[0].bpmSource, null);
});

test('ISRC passthrough: the ISRC from the file is kept and used for the lookup', async () => {
  const app = await startApp();
  const { body } = await app.call('POST', '/import/match', {
    tracks: [
      { artist: 'David Guetta', title: 'Titanium', isrc: 'gb-28k-11-00036' }, // known to Deezer
      { artist: 'Obscure Band', title: 'Obscure Song', isrc: 'USXXX2500001' }, // not known to Deezer
      { artist: 'Coldplay', title: 'Yellow', isrc: 'not-an-isrc' }, // junk: ignored, name search instead
    ],
  });
  assert.equal(body.results[0].isrc, 'GB28K1100036');
  assert.equal(body.results[0].status, 'matched');
  assert.equal(body.results[0].bpm, 126);
  assert.equal(decodeURIComponent(app.dzFetch.calls[0].pathname).startsWith('/track/isrc:'), true);

  assert.equal(body.results[1].isrc, 'USXXX2500001');
  assert.equal(body.results[1].status, 'matched');
  assert.equal(body.results[1].confidence, 0.9);
  assert.match(body.results[1].reason, /ISRC from your file/);

  assert.equal(body.results[2].isrc, 'GBAYE0000267');
  await app.close();
});

test('cache hit: matching the same song again makes no Deezer requests', async () => {
  const app = await startApp();
  const tracks = [{ artist: 'Coldplay', title: 'Yellow' }];
  const first = await app.call('POST', '/import/match', { tracks });
  const calls = app.dzFetch.calls.length;
  assert.ok(calls > 0);
  const second = await app.call('POST', '/import/match', { tracks });
  assert.equal(app.dzFetch.calls.length, calls);
  assert.deepEqual(second.body, first.body);
  assert.equal(app.deezer.cacheSize(), 1);
  // Normal imports may use the BPM cache.
  assert.deepEqual(app.lookupBpm.calls[0].options, { store: true });
  await app.close();
});

test('Deezer being down does not fail the request', async () => {
  const app = await startApp({ deezerFetch: mockFetch(() => ({ status: 503, body: {} })) });
  const { status, body } = await app.call('POST', '/import/match', { tracks: [{ artist: 'Coldplay', title: 'Yellow' }] });
  await app.close();
  assert.equal(status, 200);
  assert.equal(body.results[0].status, 'notFound');
  assert.match(body.results[0].reason, /Couldn't reach/);
  assert.equal(body.results[0].bpm, 173); // BPM lookup still worked
  assert.equal(body.results[0].bpmSource, 'getsongbpm');
});

test('POST /import/match validates its input', async () => {
  const app = await startApp();
  const bad = [
    [{}, 'BAD_REQUEST'],
    [{ tracks: 'nope' }, 'BAD_REQUEST'],
    [{ tracks: [{ artist: 'A' }] }, 'BAD_REQUEST'],
    [{ tracks: [{ artist: 'A', title: '   ' }] }, 'BAD_REQUEST'],
    [{ tracks: [{ artist: 5, title: 'T' }] }, 'BAD_REQUEST'],
    [{ tracks: [{ artist: 'A', title: 'x'.repeat(301) }] }, 'BAD_REQUEST'],
    [{ tracks: Array.from({ length: MAX_TRACKS_PER_REQUEST + 1 }, () => ({ artist: 'A', title: 'T' })) }, 'TOO_MANY_TRACKS'],
  ];
  for (const [body, code] of bad) {
    const res = await app.call('POST', '/import/match', body);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, code);
    assert.equal(typeof res.body.error, 'string');
  }
  assert.equal(app.dzFetch.calls.length, 0);
  const empty = await app.call('POST', '/import/match', { tracks: [] });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.summary.label, '0/0 found');
  await app.close();
});

test('POST /import/youtube: reads the playlist, cleans titles, matches', async () => {
  const app = await startApp({
    youtubeItems: [
      yt('Queen – Don\'t Stop Me Now (Official Video)', 'Queen Official', 0),
      yt('Yellow', 'Coldplay - Topic', 1),
      yt('David Guetta ft. Sia - Titanium (Official Video) [4K]', 'David Guetta', 2),
      yt('Private video', undefined, 3),
      yt('Coldplay - Yellow (Official Video)', 'Coldplay', 4), // same song again
      yt('my cat doing a backflip', 'CatVideos', 5),
    ],
  });
  const { status, body } = await app.call('POST', '/import/youtube', { url: LINK });
  assert.equal(status, 200);
  assert.equal(body.source, 'youtube');
  assert.equal(body.playlistId, PLAYLIST);
  assert.equal(body.itemCount, 5);
  assert.equal(body.skipped, 1);
  assert.equal(body.truncated, false);
  assert.equal(body.termsUrl, 'https://www.youtube.com/t/terms');
  assert.deepEqual(
    body.results.map((r) => `${r.artist}|${r.title}|${r.status}`),
    ["Queen|Don't Stop Me Now|matched", 'Coldplay|Yellow|matched', 'David Guetta|Titanium|matched', 'CatVideos|my cat doing a backflip|notFound'],
  );
  assert.deepEqual(body.results.map((r) => r.isrc), ['GBUM71029610', 'GBAYE0000267', 'GB28K1100036', null]);
  assert.deepEqual(body.results.map((r) => r.bpmSource), ['getsongbpm', 'getsongbpm', 'deezer', null]);
  assert.equal(body.summary.label, '3/4 found');
  // The playlist id from the link went to the API.
  assert.equal(app.ytFetch.calls[0].searchParams.get('playlistId'), PLAYLIST);
  await app.close();
});

test('nothing that came from YouTube is written to any cache', async () => {
  const app = await startApp({
    youtubeItems: [yt('Queen - Don\'t Stop Me Now', 'Queen Official'), yt('Yellow', 'Coldplay - Topic'), yt('Unknown Thing', 'Unknown Channel')],
  });
  const first = await app.call('POST', '/import/youtube', { url: LINK });
  assert.equal(first.status, 200);
  // The Deezer cache is still empty...
  assert.equal(app.deezer.cacheSize(), 0);
  assert.deepEqual(app.deezer.cacheKeys(), []);
  // ...and every BPM lookup was told not to store.
  assert.equal(app.lookupBpm.calls.length, 3);
  assert.ok(app.lookupBpm.calls.every((c) => c.options.store === false));
  // Proof nothing was remembered: the same import asks Deezer all over again.
  const calls = app.dzFetch.calls.length;
  await app.call('POST', '/import/youtube', { url: LINK });
  assert.equal(app.dzFetch.calls.length, calls * 2);
  assert.equal(app.deezer.cacheSize(), 0);
  // A normal (non-YouTube) match afterwards does use the cache.
  await app.call('POST', '/import/match', { tracks: [{ artist: 'Coldplay', title: 'Yellow' }] });
  assert.equal(app.deezer.cacheSize(), 1);
  await app.close();
});

test('POST /import/youtube without a key: "not configured", no outside calls', async () => {
  for (const youtubeKey of [null, '', '  ']) {
    const app = await startApp({ youtubeKey });
    const { status, body } = await app.call('POST', '/import/youtube', { url: LINK });
    assert.equal(status, 503);
    assert.equal(body.code, 'YOUTUBE_NOT_CONFIGURED');
    assert.equal(app.ytFetch.calls.length, 0);
    assert.equal(app.dzFetch.calls.length, 0);
    await app.close();
  }
});

test('POST /import/youtube: bad links are refused before any outside call', async () => {
  const app = await startApp();
  const cases = [
    ['https://open.spotify.com/playlist/abc', 'notYouTube'],
    ['https://music.youtube.com/playlist?list=LM', 'likedMusic'],
    ['https://www.youtube.com/watch?v=MOCKvideo01&list=RDMOCKvideo01', 'mix'],
    ['https://www.youtube.com/watch?v=MOCKvideo01', 'noPlaylist'],
    ['hello', 'notAUrl'],
  ];
  for (const [url, reason] of cases) {
    const { status, body } = await app.call('POST', '/import/youtube', { url });
    assert.equal(status, 400);
    assert.equal(body.code, 'BAD_LINK');
    assert.equal(body.reason, reason);
    assert.ok(body.error.length > 15);
  }
  assert.equal((await app.call('POST', '/import/youtube', {})).body.code, 'BAD_REQUEST');
  assert.equal(app.ytFetch.calls.length, 0);
  await app.close();
});

test('POST /import/youtube: quota, not-found and empty playlists give clear codes', async () => {
  const quota = await startApp({ youtubeResponse: { status: 403, body: { error: { errors: [{ reason: 'quotaExceeded' }] } } } });
  let r = await quota.call('POST', '/import/youtube', { url: LINK });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'YOUTUBE_QUOTA');
  assert.ok(!JSON.stringify(r.body).includes(MOCK_KEY));
  await quota.close();

  const missing = await startApp({ youtubeResponse: { status: 404, body: { error: { errors: [{ reason: 'playlistNotFound' }] } } } });
  r = await missing.call('POST', '/import/youtube', { url: LINK });
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 'PLAYLIST_NOT_FOUND');
  await missing.close();

  const empty = await startApp({ youtubeItems: [yt('Private video', undefined)] });
  r = await empty.call('POST', '/import/youtube', { url: LINK });
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 'PLAYLIST_EMPTY');
  await empty.close();
});

test('POST /import/match with noStore: nothing is written to any cache', async () => {
  const app = await startApp();
  const tracks = [{ artist: 'Coldplay', title: 'Yellow' }];
  const first = await app.call('POST', '/import/match', { tracks, noStore: true });
  assert.equal(first.status, 200);
  assert.equal(first.body.results[0].isrc, 'GBAYE0000267');
  assert.equal(app.deezer.cacheSize(), 0);
  assert.ok(app.lookupBpm.calls.every((c) => c.options.store === false));
  // Not remembered: asking again asks Deezer again.
  const calls = app.dzFetch.calls.length;
  await app.call('POST', '/import/match', { tracks, noStore: true });
  assert.equal(app.dzFetch.calls.length, calls * 2);
  assert.equal(app.deezer.cacheSize(), 0);
  // noStore must be a real true/false, and false means the usual caching.
  assert.equal((await app.call('POST', '/import/match', { tracks, noStore: 'yes' })).status, 400);
  await app.call('POST', '/import/match', { tracks, noStore: false });
  assert.equal(app.deezer.cacheSize(), 1);
  await app.close();
});

test('too much queued work: 503 with a plain "try again" message', async () => {
  const busy = {
    lookup: async () => {
      throw new DeezerError('DEEZER_BUSY', 'queue full');
    },
  };
  const app = express();
  app.use(express.json());
  app.use('/import', createImportRouter({ deezer: busy, lookupBpm: fakeBpm(), fetch: mockFetch(() => ({ body: { items: [yt('Queen - Bohemian Rhapsody', 'Queen Official')] } })), getYouTubeKey: () => MOCK_KEY }));
  const server = await serve(app);
  openServers.push(server.close);
  const post = async (path, body) => {
    const res = await fetch(`${server.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  for (const [path, body] of [['/import/match', { tracks: [{ artist: 'Coldplay', title: 'Yellow' }] }], ['/import/youtube', { url: LINK }]]) {
    const res = await post(path, body);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'BUSY');
    assert.match(res.body.error, /busy.*try again/i);
  }
  await server.close();
});
