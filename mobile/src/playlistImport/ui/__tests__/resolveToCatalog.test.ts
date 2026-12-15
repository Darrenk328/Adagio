import { pickFromIsrcSongs, pickFromSearch, resolveMany, resolveToCatalog } from '../resolveToCatalog';
import { createMockCatalogResolver, MOCK_ID_PREFIX, mockCatalogResolver } from '../mockCatalogResolver';
import type { CatalogResolver, CatalogSong } from '../types';

function song(id: string, artist: string, title: string, extra: Partial<CatalogSong> = {}): CatalogSong {
  return { id, artist, title, albumArtUrl: null, ...extra };
}

/** A fake Apple Music: fixed answers, and it remembers what it was asked. */
function fakeResolver(options: {
  byIsrc?: Record<string, CatalogSong[]>;
  search?: (artist: string, title: string) => CatalogSong[];
  isrcThrows?: boolean;
  searchThrows?: boolean;
}) {
  const calls = { isrc: [] as string[], search: [] as string[] };
  const resolver: CatalogResolver = {
    async songsByIsrc(isrc) {
      calls.isrc.push(isrc);
      if (options.isrcThrows) throw new Error('MOCK offline');
      return options.byIsrc?.[isrc] ?? [];
    },
    async search(artist, title) {
      calls.search.push(`${artist}|${title}`);
      if (options.searchThrows) throw new Error('MOCK offline');
      return options.search?.(artist, title) ?? [];
    },
  };
  return { resolver, calls };
}

const QUEEN = { artist: 'Queen', title: "Don't Stop Me Now" };

describe('resolveToCatalog: ISRC first', () => {
  test('a song found by ISRC is matched and no search is made', async () => {
    const { resolver, calls } = fakeResolver({ byIsrc: { GBUM71029610: [song('a1', 'Queen', "Don't Stop Me Now")] } });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'GBUM71029610', backendStatus: 'matched' }, resolver);
    expect(r).toMatchObject({ status: 'matched', via: 'isrc', score: 1, reason: null, failed: false });
    expect(r.song?.id).toBe('a1');
    expect(calls.search).toEqual([]);
  });

  test('"Remastered" in the catalogue title still counts as the same song', async () => {
    const { resolver } = fakeResolver({ byIsrc: { X1: [song('a1', 'Queen', "Don't Stop Me Now - Remastered 2011")] } });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver);
    expect(r.status).toBe('matched');
  });

  test('an ISRC hit is trusted even when the names look nothing alike', async () => {
    const { resolver } = fakeResolver({ byIsrc: { X1: [song('a1', 'クイーン', 'ドント・ストップ・ミー・ナウ')] } });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1', backendStatus: 'matched' }, resolver);
    expect(r).toMatchObject({ status: 'matched', via: 'isrc' });
  });

  test('with several songs for one ISRC, the closest name wins', async () => {
    const { resolver } = fakeResolver({
      byIsrc: { X1: [song('compilation', 'Various Artists', 'Dont Stop Me Now (From "Some Film")'), song('album', 'Queen', "Don't Stop Me Now")] },
    });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver);
    expect(r.song?.id).toBe('album');
  });

  test('an ISRC that points at a live recording is flagged, not hidden', async () => {
    const { resolver } = fakeResolver({ byIsrc: { X1: [song('live', 'Queen', "Don't Stop Me Now (Live at Wembley)")] } });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1', backendStatus: 'matched' }, resolver);
    expect(r.status).toBe('fuzzy');
    expect(r.via).toBe('isrc');
    expect(r.reason).toMatch(/live/i);
  });

  test('asking for the live version and getting it by ISRC is a plain match', async () => {
    const { resolver } = fakeResolver({ byIsrc: { X1: [song('live', 'Queen', "Don't Stop Me Now (Live)")] } });
    const r = await resolveToCatalog({ artist: 'Queen', title: "Don't Stop Me Now (Live)", isrc: 'X1' }, resolver);
    expect(r.status).toBe('matched');
  });

  test('ISRC not in Apple Music falls back to search', async () => {
    const { resolver, calls } = fakeResolver({ search: () => [song('s1', 'Queen', "Don't Stop Me Now")] });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'NOPE', backendStatus: 'matched' }, resolver);
    expect(calls.isrc).toEqual(['NOPE']);
    expect(r).toMatchObject({ status: 'matched', via: 'search' });
    expect(r.song?.id).toBe('s1');
  });

  test('no ISRC at all goes straight to search', async () => {
    const { resolver, calls } = fakeResolver({ search: () => [song('s1', 'Queen', "Don't Stop Me Now")] });
    const r = await resolveToCatalog({ ...QUEEN, isrc: null }, resolver);
    expect(calls.isrc).toEqual([]);
    expect(r.via).toBe('search');
  });

  test('blank ISRC is treated as no ISRC', async () => {
    const { resolver, calls } = fakeResolver({});
    await resolveToCatalog({ ...QUEEN, isrc: '   ' }, resolver);
    expect(calls.isrc).toEqual([]);
  });
});

describe('resolveToCatalog: an ISRC the backend was unsure about', () => {
  test('is used, but flagged with the backend reason', async () => {
    const { resolver } = fakeResolver({ byIsrc: { X1: [song('a1', 'Queen', "Don't Stop Me Now")] } });
    const r = await resolveToCatalog(
      { artist: 'Qeen', title: 'Dont Stop Me Nw', isrc: 'X1', backendStatus: 'fuzzy', backendReason: 'Very similar title and artist.' },
      resolver,
    );
    expect(r).toMatchObject({ status: 'fuzzy', via: 'isrc', reason: 'Very similar title and artist.' });
  });

  test('an exact search hit beats the unsure ISRC (studio version instead of live)', async () => {
    const { resolver } = fakeResolver({
      byIsrc: { LIVE1: [song('live', 'Queen', "Don't Stop Me Now (Live)")] },
      search: () => [song('studio', 'Queen', "Don't Stop Me Now")],
    });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'LIVE1', backendStatus: 'fuzzy', backendReason: 'Only a live version was found.' }, resolver);
    expect(r).toMatchObject({ status: 'matched', via: 'search' });
    expect(r.song?.id).toBe('studio');
  });

  test('a fuzzy search hit does not beat the unsure ISRC', async () => {
    const { resolver } = fakeResolver({
      byIsrc: { X1: [song('isrc', 'Queen', "Don't Stop Me Now")] },
      search: () => [song('other', 'Queen', "Don't Stop Me Now (Live)")],
    });
    const r = await resolveToCatalog({ artist: 'Qeen', title: "Don't Stop Me Now", isrc: 'X1', backendStatus: 'fuzzy' }, resolver);
    expect(r.song?.id).toBe('isrc');
    expect(r.status).toBe('fuzzy');
  });
});

describe('resolveToCatalog: search fallback', () => {
  test('exact title and artist is matched', async () => {
    const { resolver } = fakeResolver({ search: () => [song('s1', 'Queen', "Don't Stop Me Now")] });
    const r = await resolveToCatalog(QUEEN, resolver);
    expect(r).toMatchObject({ status: 'matched', via: 'search', reason: null });
  });

  test('close spelling is fuzzy and says why', async () => {
    const { resolver } = fakeResolver({ search: () => [song('s1', 'The Killers', 'Mr. Brightside')] });
    const r = await resolveToCatalog({ artist: 'Killers', title: 'Mr Brightsde' }, resolver);
    expect(r.status).toBe('fuzzy');
    expect(r.reason).toBeTruthy();
    expect(r.score).toBeGreaterThan(0.55);
  });

  test('never picks the live version when the studio one is in the results', async () => {
    const { resolver } = fakeResolver({
      search: () => [song('live', 'Queen', "Don't Stop Me Now (Live at Wembley)"), song('remix', 'Queen', "Don't Stop Me Now - Club Remix"), song('studio', 'Queen', "Don't Stop Me Now")],
    });
    const r = await resolveToCatalog(QUEEN, resolver);
    expect(r.song?.id).toBe('studio');
    expect(r.status).toBe('matched');
  });

  test('picks the live version only when nothing else exists, and flags it', async () => {
    const { resolver } = fakeResolver({ search: () => [song('live', 'Queen', "Don't Stop Me Now (Live at Wembley)")] });
    const r = await resolveToCatalog(QUEEN, resolver);
    expect(r.song?.id).toBe('live');
    expect(r.status).toBe('fuzzy');
    expect(r.reason).toMatch(/different version/i);
  });

  test('picks a remix only when nothing else exists, and flags it', async () => {
    const { resolver } = fakeResolver({ search: () => [song('remix', 'Dua Lipa', 'Physical (Skrillex Remix)')] });
    const r = await resolveToCatalog({ artist: 'Dua Lipa', title: 'Physical' }, resolver);
    expect(r).toMatchObject({ status: 'fuzzy', via: 'search' });
    expect(r.reason).toMatch(/remix/i);
  });

  test('when the runner asks for the remix, the remix is a plain match', async () => {
    const { resolver } = fakeResolver({
      search: () => [song('studio', 'Dua Lipa', 'Physical'), song('remix', 'Dua Lipa', 'Physical (Skrillex Remix)')],
    });
    const r = await resolveToCatalog({ artist: 'Dua Lipa', title: 'Physical (Skrillex Remix)' }, resolver);
    expect(r.song?.id).toBe('remix');
    expect(r.status).toBe('matched');
  });

  test('a different song by the same artist is not found', async () => {
    const { resolver } = fakeResolver({ search: () => [song('x', 'Queen', 'Bohemian Rhapsody')] });
    const r = await resolveToCatalog(QUEEN, resolver);
    expect(r).toMatchObject({ status: 'notFound', song: null, via: null, failed: false });
  });

  test('the same title by a different artist is not found', async () => {
    const { resolver } = fakeResolver({ search: () => [song('x', 'Some Tribute Band', "Don't Stop Me Now")] });
    const r = await resolveToCatalog(QUEEN, resolver);
    expect(r.status).toBe('notFound');
  });

  test('no results is not found, with a reason', async () => {
    const { resolver } = fakeResolver({});
    const r = await resolveToCatalog(QUEEN, resolver);
    expect(r.status).toBe('notFound');
    expect(r.reason).toMatch(/Apple Music/);
  });

  test('a title with no artist can only ever be fuzzy', async () => {
    const { resolver } = fakeResolver({ search: () => [song('s1', 'Queen', 'Bohemian Rhapsody')] });
    const r = await resolveToCatalog({ artist: '', title: 'Bohemian Rhapsody' }, resolver);
    expect(r.status).toBe('fuzzy');
    expect(r.reason).toMatch(/title only/i);
  });

  test('a higher minScore turns a weak hit into not found', async () => {
    const { resolver } = fakeResolver({ search: () => [song('live', 'Queen', "Don't Stop Me Now (Live)")] });
    const r = await resolveToCatalog(QUEEN, resolver, { minScore: 0.95 });
    expect(r.status).toBe('notFound');
  });

  test('tries the backend spelling when the runner’s own words find nothing', async () => {
    const { resolver, calls } = fakeResolver({
      search: (artist, title) => (title === 'Mr. Brightside' ? [song('s1', 'The Killers', 'Mr. Brightside')] : []),
    });
    const r = await resolveToCatalog(
      { artist: 'Kilers', title: 'Mister Britside', backendStatus: 'fuzzy', backendReason: 'Very similar title and artist.', matchedArtist: 'The Killers', matchedTitle: 'Mr. Brightside' },
      resolver,
    );
    expect(calls.search).toHaveLength(2);
    expect(r.song?.id).toBe('s1');
    // Only as sure as the backend was.
    expect(r.status).toBe('fuzzy');
    expect(r.reason).toBe('Very similar title and artist.');
  });

  test('backend spelling hit stays matched when the backend was sure', async () => {
    const { resolver } = fakeResolver({
      search: (artist, title) => (title.includes('Remastered') ? [song('s1', 'Queen', "Don't Stop Me Now - Remastered 2011")] : []),
    });
    const r = await resolveToCatalog(
      { ...QUEEN, backendStatus: 'matched', matchedArtist: 'Queen', matchedTitle: "Don't Stop Me Now - Remastered 2011" },
      resolver,
    );
    expect(r.status).toBe('matched');
  });

  test('does not search twice when the backend spelling is the same', async () => {
    const { resolver, calls } = fakeResolver({});
    await resolveToCatalog({ ...QUEEN, matchedArtist: 'Queen', matchedTitle: "Don't Stop Me Now" }, resolver);
    expect(calls.search).toHaveLength(1);
  });

  test('an empty title never searches', async () => {
    const { resolver, calls } = fakeResolver({});
    const r = await resolveToCatalog({ artist: 'Queen', title: '  ' }, resolver);
    expect(calls.search).toEqual([]);
    expect(r.status).toBe('notFound');
  });
});

describe('resolveToCatalog: local library first', () => {
  const local = { id: 'local-1', artist: 'Queen', title: "Don't Stop Me Now" };

  test('a local file wins and Apple Music is never asked', async () => {
    const { resolver, calls } = fakeResolver({ byIsrc: { X1: [song('a1', 'Queen', "Don't Stop Me Now")] } });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver, { localLibrary: () => local });
    expect(r).toMatchObject({ status: 'matched', via: 'local', song: null });
    expect(r.local).toEqual(local);
    expect(calls.isrc).toEqual([]);
    expect(calls.search).toEqual([]);
  });

  test('the lookup gets the artist and title', async () => {
    const lookup = jest.fn().mockReturnValue(null);
    const { resolver } = fakeResolver({});
    await resolveToCatalog(QUEEN, resolver, { localLibrary: lookup });
    expect(lookup).toHaveBeenCalledWith('Queen', "Don't Stop Me Now");
  });

  test('no local file carries on to Apple Music', async () => {
    const { resolver } = fakeResolver({ byIsrc: { X1: [song('a1', 'Queen', "Don't Stop Me Now")] } });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver, { localLibrary: () => null });
    expect(r.via).toBe('isrc');
  });

  test('a local lookup that throws is ignored', async () => {
    const { resolver } = fakeResolver({ search: () => [song('s1', 'Queen', "Don't Stop Me Now")] });
    const r = await resolveToCatalog(QUEEN, resolver, {
      localLibrary: () => {
        throw new Error('MOCK broken index');
      },
    });
    expect(r.via).toBe('search');
  });
});

describe('resolveToCatalog: when Apple Music fails', () => {
  test('ISRC lookup failing still tries search', async () => {
    const { resolver } = fakeResolver({ isrcThrows: true, search: () => [song('s1', 'Queen', "Don't Stop Me Now")] });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver);
    expect(r).toMatchObject({ status: 'matched', via: 'search', failed: false });
  });

  test('everything failing is not found, marked as failed so the UI can offer a retry', async () => {
    const { resolver } = fakeResolver({ isrcThrows: true, searchThrows: true });
    const r = await resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver);
    expect(r).toMatchObject({ status: 'notFound', failed: true });
    expect(r.reason).toMatch(/Couldn't reach Apple Music/);
  });

  test('never throws, even if the resolver returns rubbish', async () => {
    const resolver = { songsByIsrc: async () => null, search: async () => undefined } as unknown as CatalogResolver;
    await expect(resolveToCatalog({ ...QUEEN, isrc: 'X1' }, resolver)).resolves.toMatchObject({ status: 'notFound' });
  });
});

describe('pickFromIsrcSongs / pickFromSearch', () => {
  test('pickFromIsrcSongs: empty list gives null', () => {
    expect(pickFromIsrcSongs(QUEEN, [])).toBeNull();
  });

  test('pickFromIsrcSongs: prefers the same-version name', () => {
    const picked = pickFromIsrcSongs(QUEEN, [song('a', 'Queen', "Don't Stop Me Now (Live)"), song('b', 'Queen', 'Dont Stop Me Now')]);
    expect(picked?.id).toBe('b');
  });

  test('pickFromIsrcSongs: ties keep the first one', () => {
    const picked = pickFromIsrcSongs(QUEEN, [song('a', 'Queen', "Don't Stop Me Now"), song('b', 'Queen', "Don't Stop Me Now")]);
    expect(picked?.id).toBe('a');
  });

  test('pickFromSearch: empty list gives null', () => {
    expect(pickFromSearch(QUEEN, [])).toBeNull();
  });

  test('pickFromSearch: exact hit has no reason', () => {
    expect(pickFromSearch(QUEEN, [song('a', 'Queen', "Don't Stop Me Now")])).toMatchObject({ status: 'matched', reason: null });
  });
});

describe('resolveMany', () => {
  test('resolves every row and reports each one', async () => {
    const { resolver } = fakeResolver({ search: (artist, title) => [song(`id-${title}`, artist, title)] });
    const inputs = Array.from({ length: 9 }, (_, i) => ({ artist: 'Band', title: `Song number ${i}` }));
    const seen: number[] = [];
    const out = await resolveMany(inputs, resolver, { concurrency: 3, onResolved: (position) => seen.push(position) });
    expect(out.map((r) => r?.song?.id)).toEqual(inputs.map((i) => `id-${i.title}`));
    expect(seen.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  test('never runs more lookups at once than the limit', async () => {
    let running = 0;
    let peak = 0;
    const resolver: CatalogResolver = {
      songsByIsrc: async () => [],
      async search(artist, title) {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 2));
        running -= 1;
        return [song(title, artist, title)];
      },
    };
    await resolveMany(Array.from({ length: 12 }, (_, i) => ({ artist: 'Band', title: `Tune ${i}` })), resolver, { concurrency: 3 });
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  test('stops quietly when told to', async () => {
    const { resolver, calls } = fakeResolver({});
    const seen: number[] = [];
    const out = await resolveMany([QUEEN, QUEEN, QUEEN], resolver, { concurrency: 1, shouldStop: () => true, onResolved: (p) => seen.push(p) });
    expect(seen).toEqual([]);
    expect(out).toEqual([null, null, null]);
    expect(calls.search).toEqual([]);
  });

  test('an empty list is fine', async () => {
    const { resolver } = fakeResolver({});
    await expect(resolveMany([], resolver)).resolves.toEqual([]);
  });
});

describe('mockCatalogResolver (MOCK)', () => {
  test('is deterministic', async () => {
    const a = await mockCatalogResolver.search('Queen', 'Radio Ga Ga');
    const b = await createMockCatalogResolver().search('Queen', 'Radio Ga Ga');
    expect(a).toEqual(b);
  });

  test('every id is clearly labelled as a mock', async () => {
    const found = [...(await mockCatalogResolver.songsByIsrc('GBUM71029611')), ...(await mockCatalogResolver.search('Queen', 'Radio Ga Ga'))];
    expect(found.length).toBe(2);
    for (const s of found) expect(s.id.startsWith(MOCK_ID_PREFIX)).toBe(true);
  });

  test('ISRCs ending in 0 are missing; "zzz" titles are never found; "live only" gives a live version', async () => {
    expect(await mockCatalogResolver.songsByIsrc('GBUM71029610')).toEqual([]);
    expect(await mockCatalogResolver.search('Anyone', 'zzz nothing')).toEqual([]);
    const r = await resolveToCatalog({ artist: 'Band', title: 'Live Only Song' }, mockCatalogResolver);
    expect(r.status).toBe('fuzzy');
  });

  test('works end to end with resolveToCatalog', async () => {
    const r = await resolveToCatalog({ artist: 'Queen', title: 'Radio Ga Ga', isrc: 'GBUM71029610' }, mockCatalogResolver);
    expect(r).toMatchObject({ status: 'matched', via: 'search' });
  });
});
