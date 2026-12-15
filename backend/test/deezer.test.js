import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeezerClient, DeezerError } from '../src/services/deezer.js';
import { CATALOGUE, fakeDeezer, mockFetch } from '../test-support/helpers.js';

const fast = { minIntervalMs: 0, retryDelayMs: 0 };

test('search then track lookup gives isrc, bpm and details', async () => {
  const fetch = fakeDeezer(CATALOGUE);
  const deezer = createDeezerClient({ fetch, ...fast });
  const r = await deezer.lookup({ artist: 'Coldplay', title: 'Yellow (Official Video)' });
  assert.deepEqual(r, {
    deezerId: 102,
    isrc: 'GBAYE0000267',
    bpm: 173.1,
    title: 'Yellow',
    artist: 'Coldplay',
    durationSec: 266,
    confidence: 1,
    verdict: 'exact',
    reason: null,
  });
  // The studio version was chosen even though the live one came first.
  assert.equal(fetch.calls.length, 2);
  assert.equal(fetch.calls[0].origin, 'https://api.deezer.com');
  assert.equal(fetch.calls[0].searchParams.get('q'), 'artist:"Coldplay" track:"Yellow"');
  assert.equal(fetch.calls[1].pathname, '/track/102');
});

test('bpm 0 from Deezer means unknown (null)', async () => {
  const deezer = createDeezerClient({ fetch: fakeDeezer(CATALOGUE), ...fast });
  const r = await deezer.lookup({ artist: 'Queen', title: "Don't Stop Me Now" });
  assert.equal(r.isrc, 'GBUM71029610');
  assert.equal(r.bpm, null);
  assert.equal(r.verdict, 'exact');
});

test('cache hit: the second lookup makes no requests, even with different spelling', async () => {
  const fetch = fakeDeezer(CATALOGUE);
  const deezer = createDeezerClient({ fetch, ...fast });
  const first = await deezer.lookup({ artist: 'Coldplay', title: 'Yellow' });
  const callsAfterFirst = fetch.calls.length;
  const second = await deezer.lookup({ artist: 'COLDPLAY', title: 'yellow [Official Audio]' });
  assert.equal(fetch.calls.length, callsAfterFirst);
  assert.deepEqual(second, first);
  assert.equal(deezer.cacheSize(), 1);
});

test('store:false reads the cache but never writes to it', async () => {
  const fetch = fakeDeezer(CATALOGUE);
  const deezer = createDeezerClient({ fetch, ...fast });
  await deezer.lookup({ artist: 'Coldplay', title: 'Yellow' }, { store: false });
  assert.equal(deezer.cacheSize(), 0);
  await deezer.lookup({ artist: 'Nobody', title: 'Nothing' }, { store: false });
  assert.equal(deezer.cacheSize(), 0);
  await deezer.lookup({ artist: 'Coldplay', title: 'Yellow' }); // normal call stores
  const calls = fetch.calls.length;
  await deezer.lookup({ artist: 'Coldplay', title: 'Yellow' }, { store: false }); // served from cache
  assert.equal(fetch.calls.length, calls);
  assert.equal(deezer.cacheSize(), 1);
});

test('lookup by ISRC goes straight to the track', async () => {
  const fetch = fakeDeezer(CATALOGUE);
  const deezer = createDeezerClient({ fetch, ...fast });
  const r = await deezer.lookup({ artist: 'whatever', title: 'whatever', isrc: 'GB28K1100036' });
  assert.equal(r.deezerId, 104);
  assert.equal(r.bpm, 126);
  assert.equal(r.confidence, 1);
  assert.equal(fetch.calls.length, 1);
  assert.equal(decodeURIComponent(fetch.calls[0].pathname), '/track/isrc:GB28K1100036');
  assert.deepEqual(deezer.cacheKeys(), ['isrc:GB28K1100036']);
});

test('unknown ISRC falls back to a name search', async () => {
  const deezer = createDeezerClient({ fetch: fakeDeezer(CATALOGUE), ...fast });
  const r = await deezer.lookup({ artist: 'Coldplay', title: 'Yellow', isrc: 'USXXX2500001' });
  assert.equal(r.deezerId, 102);
});

test('only a live version exists: fuzzy, with a reason', async () => {
  const deezer = createDeezerClient({ fetch: fakeDeezer(CATALOGUE), ...fast });
  const r = await deezer.lookup({ artist: 'Coldplay', title: 'Fix You' });
  assert.equal(r.deezerId, 105);
  assert.equal(r.verdict, 'fuzzy');
  assert.match(r.reason, /live/);
  assert.ok(r.confidence < 0.75);
});

test('multi-artist credit retries with the first artist', async () => {
  const fetch = fakeDeezer(CATALOGUE);
  const deezer = createDeezerClient({ fetch, ...fast });
  const r = await deezer.lookup({ artist: 'David Guetta, Sia', title: 'Titanium' });
  assert.equal(r.isrc, 'GB28K1100036');
  assert.equal(fetch.calls[1].searchParams.get('q'), 'artist:"David Guetta" track:"Titanium"');
});

test('not found is null, and is cached', async () => {
  const fetch = fakeDeezer(CATALOGUE);
  const deezer = createDeezerClient({ fetch, ...fast });
  assert.equal(await deezer.lookup({ artist: 'Nobody', title: 'Nothing At All' }), null);
  const calls = fetch.calls.length;
  assert.equal(await deezer.lookup({ artist: 'Nobody', title: 'Nothing At All' }), null);
  assert.equal(fetch.calls.length, calls);
});

test('a wrong-artist result is not accepted', async () => {
  const fetch = mockFetch((url) =>
    url.pathname === '/search' ? { body: { data: [{ id: 9, title: 'Hello', artist: { name: 'Lionel Richie' } }] } } : { status: 404, body: {} },
  );
  const deezer = createDeezerClient({ fetch, ...fast });
  assert.equal(await deezer.lookup({ artist: 'Adele', title: 'Hello' }), null);
  assert.ok(fetch.calls.every((c) => c.pathname === '/search'));
});

test('quota error is retried once, then works', async () => {
  let n = 0;
  const inner = fakeDeezer(CATALOGUE);
  const fetch = mockFetch(async (url) => {
    n++;
    if (n === 1) return { body: { error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } } };
    const res = await inner(url.toString());
    return { body: await res.json() };
  });
  const deezer = createDeezerClient({ fetch, ...fast });
  const r = await deezer.lookup({ artist: 'Coldplay', title: 'Yellow' });
  assert.equal(r.deezerId, 102);
  assert.equal(n, 3);
});

test('errors throw DeezerError and are not cached', async () => {
  const down = createDeezerClient({ fetch: mockFetch(() => ({ status: 500, body: {} })), ...fast });
  await assert.rejects(down.lookup({ artist: 'Coldplay', title: 'Yellow' }), (e) => e instanceof DeezerError && e.code === 'DEEZER_UNAVAILABLE');
  assert.equal(down.cacheSize(), 0);

  const quota = createDeezerClient({ fetch: mockFetch(() => ({ body: { error: { code: 4 } } })), ...fast });
  await assert.rejects(quota.lookup({ artist: 'Coldplay', title: 'Yellow' }), (e) => e.code === 'DEEZER_QUOTA');

  const broken = createDeezerClient({
    fetch: async () => {
      throw new Error('socket hang up');
    },
    ...fast,
  });
  await assert.rejects(broken.lookup({ artist: 'Coldplay', title: 'Yellow' }), (e) => e.code === 'DEEZER_UNAVAILABLE');
});

test('a slow request times out', async () => {
  const fetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  const deezer = createDeezerClient({ fetch, timeoutMs: 20, ...fast });
  await assert.rejects(deezer.lookup({ artist: 'Coldplay', title: 'Yellow' }), /too long/);
});

test('never more than `concurrency` requests at once', async () => {
  let active = 0;
  let peak = 0;
  const inner = fakeDeezer(CATALOGUE);
  const fetch = async (url) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return inner(url);
  };
  const deezer = createDeezerClient({ fetch, concurrency: 2, ...fast });
  await Promise.all(
    ['Yellow', 'Fix You', 'Nothing', 'Other', 'More', 'Songs'].map((title) => deezer.lookup({ artist: 'Coldplay', title })),
  );
  assert.ok(peak <= 2, `peak was ${peak}`);
  assert.ok(peak >= 1);
});

test('the cache drops its oldest entry when full', async () => {
  const deezer = createDeezerClient({ fetch: fakeDeezer(CATALOGUE), maxCacheEntries: 2, ...fast });
  await deezer.lookup({ artist: 'Coldplay', title: 'Yellow' });
  await deezer.lookup({ artist: 'Queen', title: "Don't Stop Me Now" });
  await deezer.lookup({ artist: 'David Guetta', title: 'Titanium' });
  assert.equal(deezer.cacheSize(), 2);
  assert.deepEqual(deezer.cacheKeys(), ['queen|dont stop me now', 'david guetta|titanium']);
});

test('a full queue refuses new work with DEEZER_BUSY instead of growing without limit', async () => {
  const release = [];
  // Every request hangs until released, so work piles up behind the first one.
  const fetch = () => new Promise((resolve) => release.push(() => resolve({ ok: true, status: 200, json: async () => ({ data: [] }) })));
  const deezer = createDeezerClient({ fetch, concurrency: 1, maxQueue: 2, ...fast });
  const running = deezer.lookup({ artist: 'A', title: 'One' }); // in flight
  const waiting = [deezer.lookup({ artist: 'B', title: 'Two' }), deezer.lookup({ artist: 'C', title: 'Three' })]; // queued
  await assert.rejects(deezer.lookup({ artist: 'D', title: 'Four' }), (e) => e instanceof DeezerError && e.code === 'DEEZER_BUSY');
  assert.equal(deezer.cacheSize(), 0); // "busy" is never remembered as "not found"
  // The work already accepted still finishes.
  const drain = setInterval(() => release.splice(0).forEach((go) => go()), 1);
  assert.deepEqual(await Promise.all([running, ...waiting]), [null, null, null]);
  clearInterval(drain);
});
