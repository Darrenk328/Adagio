// Test helpers. Nothing here touches the network: `mockFetch` stands in for
// fetch and answers from the handler you give it.

/** handler(url: URL) -> { status?, body } ; records every call in .calls */
export function mockFetch(handler) {
  const fn = async (url) => {
    const parsed = new URL(url);
    fn.calls.push(parsed);
    const { status = 200, body } = await handler(parsed);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  fn.calls = [];
  return fn;
}

/** A made-up Deezer catalogue. tracks: [{ id, title, artist, isrc, bpm, duration }] */
export function fakeDeezer(tracks) {
  return mockFetch((url) => {
    const byIsrc = /^\/track\/isrc:(.+)$/.exec(decodeURIComponent(url.pathname));
    if (byIsrc) {
      const t = tracks.find((x) => x.isrc === byIsrc[1]);
      return { body: t ? full(t) : { error: { type: 'DataException', message: 'no data', code: 800 } } };
    }
    const byId = /^\/track\/(\d+)$/.exec(url.pathname);
    if (byId) {
      const t = tracks.find((x) => String(x.id) === byId[1]);
      return { body: t ? full(t) : { error: { type: 'DataException', message: 'no data', code: 800 } } };
    }
    if (url.pathname === '/search') {
      const query = url.searchParams.get('q').toLowerCase();
      const strict = /artist:"([^"]*)" track:"([^"]*)"/.exec(query);
      const hits = tracks.filter((t) => {
        const a = t.artist.toLowerCase();
        const ti = t.title.toLowerCase();
        if (strict) return a.includes(strict[1]) && ti.includes(strict[2]);
        return query.split(' ').every((w) => `${a} ${ti}`.includes(w));
      });
      // Like the real API: search results have no isrc and no bpm.
      return { body: { data: hits.map((t) => ({ id: t.id, title: t.title, duration: t.duration, artist: { name: t.artist } })) } };
    }
    return { status: 404, body: {} };
  });
}

function full(t) {
  return { id: t.id, title: t.title, isrc: t.isrc, bpm: t.bpm, duration: t.duration, artist: { name: t.artist } };
}

export const CATALOGUE = [
  { id: 101, title: 'Yellow (Live in Buenos Aires)', artist: 'Coldplay', isrc: 'GBAYE1800001', bpm: 170, duration: 290 },
  { id: 102, title: 'Yellow', artist: 'Coldplay', isrc: 'GBAYE0000267', bpm: 173.1, duration: 266 },
  { id: 103, title: "Don't Stop Me Now - Remastered 2011", artist: 'Queen', isrc: 'GBUM71029610', bpm: 0, duration: 209 },
  { id: 104, title: 'Titanium (feat. Sia)', artist: 'David Guetta', isrc: 'GB28K1100036', bpm: 126, duration: 245 },
  { id: 105, title: 'Fix You (Live)', artist: 'Coldplay', isrc: 'GBAYE1200999', bpm: 0, duration: 300 },
];

/** Start an express app on a free local port; returns { url, close }. */
export async function serve(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
