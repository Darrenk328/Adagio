import { cleanIsrc, cleanTempo, detectDelimiter, mapColumns, parseCsvRows, parseCsvSongs } from '../parseCsv';

describe('parseCsvRows', () => {
  test('plain rows', () => {
    expect(parseCsvRows('a,b,c\n1,2,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });
  test('quoted fields with commas, escaped quotes and line breaks', () => {
    const rows = parseCsvRows('title,artist\n"Harder, Better, Faster, Stronger","Daft Punk"\n"She said ""hi""","A\nB"');
    expect(rows[1]).toEqual(['Harder, Better, Faster, Stronger', 'Daft Punk']);
    expect(rows[2]).toEqual(['She said "hi"', 'A\nB']);
  });
  test('BOM, CRLF, blank lines and a missing final newline', () => {
    expect(parseCsvRows('﻿a,b\r\n\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsvRows('a,b\r\n1,2')).toHaveLength(2);
  });
  test('empty cells are kept', () => {
    expect(parseCsvRows('a,,c\n,,')).toEqual([['a', '', 'c']]);
    expect(parseCsvRows('a,b,\n')).toEqual([['a', 'b', '']]);
  });
  test('semicolon and tab delimiters are detected', () => {
    expect(detectDelimiter('Title;Artist\nA;B')).toBe(';');
    expect(detectDelimiter('Title\tArtist\nA\tB')).toBe('\t');
    expect(detectDelimiter('Title,Artist\nA;B,C')).toBe(',');
    expect(detectDelimiter('"a;b;c;d",x,y\n')).toBe(',');
    expect(parseCsvRows('Title;Artist\n"A;1";B')).toEqual([
      ['Title', 'Artist'],
      ['A;1', 'B'],
    ]);
  });
  test('spaces around unquoted cells are trimmed; inside quotes kept', () => {
    expect(parseCsvRows(' a , b \n" c ",d')).toEqual([
      ['a', 'b'],
      [' c ', 'd'],
    ]);
  });
});

describe('column helpers', () => {
  test('mapColumns finds known headers in any case', () => {
    expect(mapColumns(['Track Name', 'Artist Name(s)', 'Album Name', 'ISRC', 'Tempo'])).toEqual({ title: 0, artist: 1, album: 2, isrc: 3, tempo: 4 });
    expect(mapColumns(['ARTIST', 'TITLE'])).toEqual({ title: 1, artist: 0, album: -1, isrc: -1, tempo: -1 });
    expect(mapColumns(['Queen', 'Bohemian Rhapsody'])).toBeNull();
    expect(mapColumns(['Title'])).toBeNull();
  });
  test('cleanIsrc', () => {
    expect(cleanIsrc('gbum71029604')).toBe('GBUM71029604');
    expect(cleanIsrc('US-UM7-11-00001')).toBe('USUM71100001');
    expect(cleanIsrc('not an isrc')).toBeUndefined();
    expect(cleanIsrc('')).toBeUndefined();
  });
  test('cleanTempo', () => {
    expect(cleanTempo('117.948')).toBe(117.9);
    expect(cleanTempo('120,5')).toBe(120.5);
    expect(cleanTempo('0')).toBeUndefined();
    expect(cleanTempo('abc')).toBeUndefined();
    expect(cleanTempo('999')).toBeUndefined();
  });
});

describe('parseCsvSongs', () => {
  test('Exportify (Spotify) export', () => {
    const csv =
      '﻿"Track URI","Track Name","Album Name","Artist Name(s)","Release Date","Duration (ms)","Popularity","ISRC","Tempo"\r\n' +
      '"spotify:track:MOCK1","Don\'t Stop Me Now - Remastered 2011","Jazz","Queen","1978-11-10","209413","80","GBUM71029610","156.295"\r\n' +
      '"spotify:track:MOCK2","Titanium (feat. Sia)","Nothing but the Beat","David Guetta, Sia","2011-08-24","245040","79","GB28K1100036","126.04"\r\n';
    const r = parseCsvSongs(csv);
    expect(r.format).toBe('exportify');
    expect(r.delimiter).toBe(',');
    expect(r.warnings).toEqual([]);
    expect(r.tracks).toHaveLength(2);
    expect(r.tracks[0]).toMatchObject({ artist: 'Queen', title: "Don't Stop Me Now - Remastered 2011", album: 'Jazz', isrc: 'GBUM71029610', tempo: 156.3, line: 2 });
    expect(r.tracks[1]).toMatchObject({ artist: 'David Guetta, Sia', title: 'Titanium (feat. Sia)', isrc: 'GB28K1100036', tempo: 126 });
  });
  test('TuneMyMusic export', () => {
    const csv =
      'Track name,Artist name,Album,Playlist name,Type,ISRC\n' +
      'Mr. Brightside,The Killers,Hot Fuss,Running,Playlist,USIR20400274\n' +
      '"Harder, Better, Faster, Stronger",Daft Punk,Discovery,Running,Playlist,\n';
    const r = parseCsvSongs(csv);
    expect(r.format).toBe('tunemymusic');
    expect(r.tracks.map((t) => t.title)).toEqual(['Mr. Brightside', 'Harder, Better, Faster, Stronger']);
    expect(r.tracks[0].isrc).toBe('USIR20400274');
    expect(r.tracks[1].isrc).toBeUndefined();
    expect(r.tracks[1].tempo).toBeUndefined();
  });
  test('Soundiiz export (semicolons)', () => {
    const csv = 'title;artist;album;isrc\nHalo;Beyoncé;I Am... Sasha Fierce;USSM10804556\n';
    const r = parseCsvSongs(csv);
    expect(r.format).toBe('soundiiz');
    expect(r.delimiter).toBe(';');
    expect(r.tracks[0]).toMatchObject({ artist: 'Beyoncé', title: 'Halo', album: 'I Am... Sasha Fierce', isrc: 'USSM10804556' });
  });
  test('generic header, either column order', () => {
    expect(parseCsvSongs('Title,Artist\nYellow,Coldplay').tracks[0]).toMatchObject({ artist: 'Coldplay', title: 'Yellow' });
    const r = parseCsvSongs('Artist,Title,BPM\nColdplay,Yellow,173');
    expect(r.format).toBe('generic');
    expect(r.tracks[0]).toMatchObject({ artist: 'Coldplay', title: 'Yellow', tempo: 173 });
  });
  test('header-less, two columns: assumes Artist,Title and says so', () => {
    const r = parseCsvSongs('Coldplay,Yellow\nQueen,"Don\'t Stop Me Now",GBUM71029610\n');
    expect(r.format).toBe('headerless');
    expect(r.tracks.map((t) => `${t.artist}|${t.title}`)).toEqual(['Coldplay|Yellow', "Queen|Don't Stop Me Now"]);
    expect(r.tracks[1].isrc).toBe('GBUM71029610');
    expect(r.warnings.map((w) => w.code)).toEqual(['assumedArtistTitleOrder']);
  });
  test('header-less, one column: read like pasted lines', () => {
    const r = parseCsvSongs('Coldplay - Yellow\n2. Queen – Somebody to Love 4:56\n');
    expect(r.format).toBe('headerless');
    expect(r.tracks.map((t) => `${t.artist}|${t.title}`)).toEqual(['Coldplay|Yellow', 'Queen|Somebody to Love']);
    expect(r.warnings).toEqual([]);
  });
  test('header below a title line (Shazam style)', () => {
    const r = parseCsvSongs('Shazam Library\nIndex,TagTime,Title,Artist,URL\n1,2024-01-01,Yellow,Coldplay,https://example.invalid/x\n');
    expect(r.tracks).toHaveLength(1);
    expect(r.tracks[0]).toMatchObject({ artist: 'Coldplay', title: 'Yellow', line: 3 });
  });
  test('rows without a title are skipped with a warning; duplicates too', () => {
    const r = parseCsvSongs('Title,Artist,ISRC\n,Coldplay,\nYellow,Coldplay,GBAYE0000267\nYellow (Live),Coldplay,GBAYE0000267\nyellow,COLDPLAY,\n');
    expect(r.tracks).toHaveLength(2);
    expect(r.warnings.map((w) => w.code)).toEqual(['emptyTitle', 'duplicate']);
    expect(r.warnings[0].line).toBe(2);
  });
  test('empty file', () => {
    const r = parseCsvSongs('');
    expect(r.tracks).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(['noSongs']);
  });
  test('limit', () => {
    const rows = Array.from({ length: 8 }, (_, i) => `Song ${i},Artist ${i}`).join('\n');
    const r = parseCsvSongs(`Title,Artist\n${rows}`, 3);
    expect(r.tracks).toHaveLength(3);
    expect(r.warnings.map((w) => w.code)).toEqual(['tooManySongs']);
  });
});
