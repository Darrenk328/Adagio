import test from 'node:test';
import assert from 'node:assert/strict';
import { BPM_REQUEST_TIMEOUT_MS, MAX_BPM_CACHE_ENTRIES, bpmCacheSize, lookupBpm, lookupBpmDetailed } from '../src/services/bpmLookup.js';

/** Fake axios: answers by which service the address belongs to. */
function fakeHttp({ getsong = null, audiodb = null } = {}) {
  const http = {
    calls: [],
    async get(url) {
      http.calls.push(url);
      if (url.includes('getsong')) return { data: getsong ? { search: [{ tempo: String(getsong) }] } : { search: { error: 'no result' } } };
      if (url.includes('theaudiodb')) return { data: { track: audiodb ? [{ intTempo: String(audiodb) }] : null } };
      throw new Error('unexpected request');
    },
  };
  return http;
}

test('GetSongBPM answer comes back with its source', async () => {
  const http = fakeHttp({ getsong: 156 });
  const r = await lookupBpmDetailed('Mock Artist One', 'Mock Song One', undefined, { http });
  assert.deepEqual(r, { bpm: 156, source: 'getsongbpm' });
  assert.equal(http.calls.length, 1);
});

test('falls through to TheAudioDB when GetSongBPM has nothing', async () => {
  const r = await lookupBpmDetailed('Mock Artist Two', 'Mock Song Two', undefined, { http: fakeHttp({ audiodb: 128 }) });
  assert.deepEqual(r, { bpm: 128, source: 'theaudiodb' });
});

test('nothing anywhere -> bpm null', async () => {
  const r = await lookupBpmDetailed('Mock Artist Three', 'Mock Song Three', undefined, { http: fakeHttp() });
  assert.deepEqual(r, { bpm: null, source: null });
});

test('results are cached; lookupBpm still returns just the number', async () => {
  const http = fakeHttp({ getsong: 99 });
  await lookupBpmDetailed('Mock Artist Four', 'Mock Song Four', undefined, { http });
  const before = http.calls.length;
  const again = await lookupBpmDetailed('MOCK ARTIST FOUR', 'mock song four', undefined, { http });
  assert.equal(http.calls.length, before);
  assert.equal(again.bpm, 99);
  assert.equal(await lookupBpm('Mock Artist Four', 'Mock Song Four'), 99); // served from the cache: no network
});

test('store:false writes nothing to the cache', async () => {
  const http = fakeHttp({ getsong: 140 });
  const size = bpmCacheSize();
  const r = await lookupBpmDetailed('Mock YouTube Artist', 'Mock YouTube Song', undefined, { store: false, http });
  assert.equal(r.bpm, 140);
  assert.equal(bpmCacheSize(), size);
  // Asking again really does ask again (it was not remembered).
  const calls = http.calls.length;
  await lookupBpmDetailed('Mock YouTube Artist', 'Mock YouTube Song', undefined, { store: false, http });
  assert.ok(http.calls.length > calls);
  assert.equal(bpmCacheSize(), size);
});

/** Fake axios whose every request fails the same way. */
function failingHttp(error) {
  const http = {
    calls: [],
    async get(url, config) {
      http.calls.push({ url, config });
      throw error;
    },
  };
  return http;
}

test('every outside request has a timeout', async () => {
  const http = failingHttp(new Error('unused'));
  // A 22-character id, so the Spotify-only source is asked as well.
  await lookupBpmDetailed('Mock Timeout Artist', 'Mock Timeout Song', '0123456789abcdefghijkl', { store: false, http });
  assert.ok(http.calls.length >= 3);
  assert.ok(http.calls.every((c) => c.config?.timeout === BPM_REQUEST_TIMEOUT_MS));
  assert.ok(BPM_REQUEST_TIMEOUT_MS > 0 && BPM_REQUEST_TIMEOUT_MS <= 10000);
});

test('temporary failures are not remembered as "no BPM"', async () => {
  const failures = [
    Object.assign(new Error('timeout of 8000ms exceeded'), { code: 'ECONNABORTED' }),
    Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
    Object.assign(new Error('Request failed with status code 503'), { response: { status: 503 } }),
    Object.assign(new Error('Request failed with status code 429'), { response: { status: 429 } }),
  ];
  for (const [i, error] of failures.entries()) {
    const size = bpmCacheSize();
    const r = await lookupBpmDetailed('Mock Flaky Artist', `Mock Flaky Song ${i}`, undefined, { http: failingHttp(error) });
    assert.deepEqual(r, { bpm: null, source: null });
    assert.equal(bpmCacheSize(), size);
    // Once the service is back, the same song gets its BPM.
    const again = await lookupBpmDetailed('Mock Flaky Artist', `Mock Flaky Song ${i}`, undefined, { http: fakeHttp({ getsong: 150 }) });
    assert.equal(again.bpm, 150);
  }
});

test('one source down and the other with no answer: still not remembered', async () => {
  const http = {
    async get(url) {
      if (url.includes('getsong')) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      return { data: { track: null } };
    },
  };
  const size = bpmCacheSize();
  await lookupBpmDetailed('Mock Half Artist', 'Mock Half Song', undefined, { http });
  assert.equal(bpmCacheSize(), size);
});

test('a real "not found" answer (404) is remembered', async () => {
  const http = failingHttp(Object.assign(new Error('Request failed with status code 404'), { response: { status: 404 } }));
  const size = bpmCacheSize();
  await lookupBpmDetailed('Mock Missing Artist', 'Mock Missing Song', undefined, { http });
  assert.equal(bpmCacheSize(), size + 1);
  const calls = http.calls.length;
  await lookupBpmDetailed('Mock Missing Artist', 'Mock Missing Song', undefined, { http });
  assert.equal(http.calls.length, calls); // served from the cache
});

test('the cache is capped and drops the entry unused for longest', async () => {
  const http = fakeHttp({ getsong: 120 });
  await lookupBpmDetailed('Mock Cap Artist', 'Oldest', undefined, { http });
  await lookupBpmDetailed('Mock Cap Artist', 'Kept', undefined, { http });
  for (let i = 0; i < MAX_BPM_CACHE_ENTRIES; i++) {
    // Reading "Kept" now and then keeps it fresh.
    if (i % 1000 === 0) await lookupBpmDetailed('Mock Cap Artist', 'Kept', undefined, { http });
    await lookupBpmDetailed('Mock Cap Artist', `Filler ${i}`, undefined, { http });
  }
  assert.equal(bpmCacheSize(), MAX_BPM_CACHE_ENTRIES);
  let calls = http.calls.length;
  await lookupBpmDetailed('Mock Cap Artist', 'Kept', undefined, { http });
  assert.equal(http.calls.length, calls); // still cached
  await lookupBpmDetailed('Mock Cap Artist', 'Oldest', undefined, { http });
  assert.ok(http.calls.length > calls); // was dropped, so it is asked again
  assert.equal(bpmCacheSize(), MAX_BPM_CACHE_ENTRIES);
});

test('very long names are not cached', async () => {
  const size = bpmCacheSize();
  await lookupBpmDetailed('Mock Long Artist', 'x'.repeat(1000), undefined, { http: fakeHttp({ getsong: 100 }) });
  assert.equal(bpmCacheSize(), size);
});
