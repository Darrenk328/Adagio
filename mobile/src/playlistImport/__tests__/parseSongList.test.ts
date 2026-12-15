import { listUsesBy, parseSongLine, parseSongList } from '../parseSongList';

describe('parseSongLine', () => {
  const cases: [string, string, string][] = [
    ['Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['Queen – Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['Queen — Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['Queen–Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['"Bohemian Rhapsody" by Queen', 'Queen', 'Bohemian Rhapsody'],
    ['Stand by Me by Ben E. King', 'Ben E. King', 'Stand by Me'],
    ['1. Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['12) Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['03 - Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['- Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['• Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['Queen - Bohemian Rhapsody 5:55', 'Queen', 'Bohemian Rhapsody'],
    ['Queen - Bohemian Rhapsody (5:55)', 'Queen', 'Bohemian Rhapsody'],
    ['Queen - Bohemian Rhapsody - 05:55', 'Queen', 'Bohemian Rhapsody'],
    ['[0:00] Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['1:02:33 Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['Queen\tBohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    ['  Queen   -   Bohemian Rhapsody  ', 'Queen', 'Bohemian Rhapsody'],
    ['﻿Queen - Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody'],
    // Nasty real-world lines
    ['Jay-Z - 99 Problems', 'Jay-Z', '99 Problems'],
    ['JAY-Z - 4:44', 'JAY-Z', '4:44'],
    ['311 - Down', '311', 'Down'],
    ['50 Cent - In Da Club', '50 Cent', 'In Da Club'],
    ['1. 2Pac - Changes', '2Pac', 'Changes'],
    ['blink-182 - All the Small Things 2:48', 'blink-182', 'All the Small Things'],
    ['AC/DC - Thunderstruck', 'AC/DC', 'Thunderstruck'],
    ['Daft Punk - Harder, Better, Faster, Stronger', 'Daft Punk', 'Harder, Better, Faster, Stronger'],
    ['The Killers - Mr. Brightside - Remastered', 'The Killers', 'Mr. Brightside - Remastered'],
    ['Beyoncé – Crazy in Love (feat. JAY-Z)', 'Beyoncé', 'Crazy in Love (feat. JAY-Z)'],
    ['Sigur Rós — Hoppípolla', 'Sigur Rós', 'Hoppípolla'],
    ['7. Tyler, The Creator - EARFQUAKE', 'Tyler, The Creator', 'EARFQUAKE'],
    ['YOASOBI - 夜に駆ける', 'YOASOBI', '夜に駆ける'],
  ];
  test.each(cases)('%s', (line, artist, title) => {
    expect(parseSongLine(line)).toEqual({ artist, title });
  });

  test('blank lines and comments give null', () => {
    expect(parseSongLine('')).toBeNull();
    expect(parseSongLine('    ')).toBeNull();
    expect(parseSongLine('# my running mix')).toBeNull();
    expect(parseSongLine('// warm-up')).toBeNull();
  });
  test('a line with no separator is kept as a title with no artist', () => {
    expect(parseSongLine('Bohemian Rhapsody')).toEqual({ artist: '', title: 'Bohemian Rhapsody' });
    expect(parseSongLine('3. Bohemian Rhapsody 5:55')).toEqual({ artist: '', title: 'Bohemian Rhapsody' });
  });
  test('#1 at the start of a title is not a comment', () => {
    expect(parseSongLine('Nelly - #1')).toEqual({ artist: 'Nelly', title: '#1' });
  });
});

describe('parseSongList', () => {
  const text = [
    '# Tempo run',
    '',
    '1. Queen - Don\'t Stop Me Now 3:29',
    '2. The Killers – Mr. Brightside',
    '',
    '// second half',
    '3. Eye of the Tiger by Survivor',
    '4. queen - dont stop me now',
    'Just A Title',
  ].join('\r\n');

  test('parses a mixed list with Windows line endings', () => {
    const { tracks, warnings } = parseSongList(text);
    expect(tracks.map((t) => `${t.artist}|${t.title}`)).toEqual([
      "Queen|Don't Stop Me Now",
      'The Killers|Mr. Brightside',
      // One "by" line in a dash list is not enough to know "by" is a separator (think "Stand by Me").
      '|Eye of the Tiger by Survivor',
      '|Just A Title',
    ]);
    expect(tracks.map((t) => t.line)).toEqual([3, 4, 7, 9]);
    expect(tracks[0].raw).toBe("1. Queen - Don't Stop Me Now 3:29");
    expect(warnings.map((w) => [w.code, w.line])).toEqual([
      ['noSeparator', 7],
      ['duplicate', 8],
      ['noSeparator', 9],
    ]);
  });
  test('empty input warns', () => {
    const { tracks, warnings } = parseSongList('\n\n# nothing\n');
    expect(tracks).toEqual([]);
    expect(warnings.map((w) => w.code)).toEqual(['noSongs']);
  });
  test('cuts off at the limit', () => {
    const many = Array.from({ length: 10 }, (_, i) => `Artist ${i} - Song ${i}`).join('\n');
    const { tracks, warnings } = parseSongList(many, 4);
    expect(tracks).toHaveLength(4);
    expect(warnings.map((w) => w.code)).toEqual(['tooManySongs']);
  });
  test('old Mac line endings', () => {
    expect(parseSongList('A - B\rC - D').tracks).toHaveLength(2);
  });
});

describe('"Title by Artist"', () => {
  test('a title with "by" in it is not split', () => {
    expect(parseSongLine('Stand by Me')).toEqual({ artist: '', title: 'Stand by Me' });
    expect(parseSongLine('Side by Side')).toEqual({ artist: '', title: 'Side by Side' });
    expect(parseSongLine('3. Stand by Me 2:58')).toEqual({ artist: '', title: 'Stand by Me' });
    const { tracks, warnings } = parseSongList('Stand by Me');
    expect(tracks).toMatchObject([{ artist: '', title: 'Stand by Me' }]);
    expect(warnings.map((w) => w.code)).toEqual(['noSeparator']);
  });

  test('a second "by" or a quoted title is a clear sign', () => {
    expect(parseSongLine('Stand by Me by Ben E. King')).toEqual({ artist: 'Ben E. King', title: 'Stand by Me' });
    expect(parseSongLine('"Stand by Me" by Ben E. King')).toEqual({ artist: 'Ben E. King', title: 'Stand by Me' });
    expect(parseSongLine('“Yellow” by Coldplay')).toEqual({ artist: 'Coldplay', title: 'Yellow' });
    expect(parseSongList('Stand by Me by Ben E. King').tracks).toMatchObject([{ artist: 'Ben E. King', title: 'Stand by Me' }]);
  });

  test('a single "by" with no other sign keeps the whole line as the title', () => {
    expect(parseSongLine('Bohemian Rhapsody by Queen')).toEqual({ artist: '', title: 'Bohemian Rhapsody by Queen' });
    expect(parseSongLine('Bohemian Rhapsody by Queen', { byIsSeparator: true })).toEqual({ artist: 'Queen', title: 'Bohemian Rhapsody' });
  });

  test('a list where every line is "Title by Artist" is split', () => {
    const { tracks, warnings } = parseSongList('Bohemian Rhapsody by Queen\nYellow by Coldplay\nStand by Me by Ben E. King\n1. Hey Jude by The Beatles');
    expect(tracks.map((t) => [t.artist, t.title])).toEqual([
      ['Queen', 'Bohemian Rhapsody'],
      ['Coldplay', 'Yellow'],
      ['Ben E. King', 'Stand by Me'],
      ['The Beatles', 'Hey Jude'],
    ]);
    expect(warnings).toEqual([]);
  });

  test('a list of plain titles, or mostly "Artist - Title", does not split on "by"', () => {
    expect(parseSongList('Stand by Me\nYellow\nHey Jude\nSide by Side').tracks.map((t) => [t.artist, t.title])).toEqual([
      ['', 'Stand by Me'],
      ['', 'Yellow'],
      ['', 'Hey Jude'],
      ['', 'Side by Side'],
    ]);
    expect(parseSongList('Queen - Bohemian Rhapsody\nColdplay - Yellow\nStand by Me').tracks[2]).toMatchObject({ artist: '', title: 'Stand by Me' });
    expect(listUsesBy(['Stand by Me', 'Side by Side'])).toBe(false); // too short a list to call it a habit
    expect(listUsesBy(['A by B', 'C by D', 'E by F', 'G by H', 'Plain Title'])).toBe(true);
  });
});
