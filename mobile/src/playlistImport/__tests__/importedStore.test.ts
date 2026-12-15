import { parseImports, withImport, type SavedImport } from '../importedStore';

jest.mock('expo-file-system', () => ({ documentDirectory: 'file:///docs/' }));

const playlist = (id: string): SavedImport => ({ id, name: id, createdAt: 1, tracks: [] });

describe('imported playlist store', () => {
  it('reads a saved list and ignores damaged entries', () => {
    const text = JSON.stringify([playlist('a'), { id: 5 }, null, { ...playlist('b'), tracks: 'x' }]);
    expect(parseImports(text).map((p) => p.id)).toEqual(['a']);
  });
  it('drops damaged songs but keeps the rest of the playlist', () => {
    const good = { id: 'am1', title: 'Yellow', artist: 'Coldplay', artistId: null, albumArtUrl: null, bpm: 173 };
    const noTempo = { ...good, id: 'am2', bpm: null };
    const tracks = [good, null, 'x', 7, [], { id: 'am3' }, { ...good, id: 5 }, { ...good, id: '' }, { ...good, title: null }, { ...good, bpm: '173' }, noTempo];
    const out = parseImports(JSON.stringify([{ ...playlist('a'), tracks }, { ...playlist('b'), tracks: [null] }]));
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
    expect(out[0].tracks).toEqual([good, noTempo]);
    expect(out[1].tracks).toEqual([]);
  });
  it('survives a damaged file', () => {
    expect(parseImports('not json')).toEqual([]);
    expect(parseImports('{"a":1}')).toEqual([]);
    expect(parseImports(null)).toEqual([]);
  });
  it('puts the newest first, replaces the same id, keeps 30', () => {
    let list: SavedImport[] = [];
    for (let i = 0; i < 35; i++) list = withImport(list, playlist(`p${i}`));
    expect(list).toHaveLength(30);
    expect(list[0].id).toBe('p34');
    expect(withImport(list, playlist('p20'))[0].id).toBe('p20');
    expect(withImport(list, playlist('p20'))).toHaveLength(30);
  });
});
