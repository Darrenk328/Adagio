import {
  analyzeTitle,
  cleanArtist,
  cleanTitle,
  foldText,
  makeArtistKey,
  makeKey,
  normalizeTrack,
  splitArtists,
  splitYouTubeTitle,
} from '../normalize';

describe('foldText / makeKey', () => {
  test('removes accents and lower-cases', () => {
    expect(foldText('Beyoncé')).toBe('beyonce');
    expect(foldText('Sigur Rós')).toBe('sigur ros');
    expect(foldText('MØ')).toBe('mo');
    expect(foldText('Motörhead')).toBe('motorhead');
    expect(foldText('Straße')).toBe('strasse');
  });
  test('straightens curly quotes and fancy dashes', () => {
    expect(foldText('Don’t Stop “Believin’”')).toBe('don\'t stop "believin\'"');
    expect(foldText('A – B — C')).toBe('a - b - c');
  });
  test('collapses whitespace', () => {
    expect(foldText('  a \t b  c ')).toBe('a b c');
  });
  test('key drops punctuation and treats & as and', () => {
    expect(makeKey("Don't Stop Me Now!")).toBe('dont stop me now');
    expect(makeKey('Simon & Garfunkel')).toBe('simon and garfunkel');
    expect(makeKey('AC/DC')).toBe('ac dc');
    expect(makeKey('P!nk')).toBe('p nk');
    expect(makeKey('…Baby One More Time')).toBe('baby one more time');
  });
  test('key keeps non-Latin letters', () => {
    expect(makeKey('夜に駆ける')).toBe('夜に駆ける');
    expect(makeKey('Кино')).toBe('кино');
  });
  test('artist key ignores a leading "The"', () => {
    expect(makeArtistKey('The Beatles')).toBe('beatles');
    expect(makeArtistKey('Beatles')).toBe('beatles');
    expect(makeArtistKey('The The')).toBe('the');
  });
});

describe('cleanTitle', () => {
  const cases: [string, string][] = [
    ['Bohemian Rhapsody (Official Video)', 'Bohemian Rhapsody'],
    ['Bohemian Rhapsody [Official Audio]', 'Bohemian Rhapsody'],
    ['Bohemian Rhapsody (Official Music Video) [4K]', 'Bohemian Rhapsody'],
    ['Yellow (Lyrics)', 'Yellow'],
    ['Yellow (Lyric Video)', 'Yellow'],
    ['Yellow [HD]', 'Yellow'],
    ['Yellow (Official Video HD)', 'Yellow'],
    ['Titanium (feat. Sia)', 'Titanium'],
    ['Titanium [ft. Sia]', 'Titanium'],
    ['Titanium ft. Sia', 'Titanium'],
    ['Titanium feat. Sia (Official Video)', 'Titanium'],
    ['Under Pressure - Remastered 2011', 'Under Pressure'],
    ['Under Pressure - 2011 Remaster', 'Under Pressure'],
    ['Under Pressure (Remastered)', 'Under Pressure'],
    ['Heroes (2017 Remastered Version)', 'Heroes'],
    ['Blinding Lights (Radio Edit)', 'Blinding Lights'],
    ['Blinding Lights - Radio Edit', 'Blinding Lights'],
    ['Song 2 | Official Video', 'Song 2'],
    ['Song 2 (Official Video) #shorts #music', 'Song 2'],
    ['Song 2 Official Music Video', 'Song 2'],
    ['Levels (Original Mix)', 'Levels'],
    ['"Heroes"', 'Heroes'],
    ['Happy 🔥🔥 (Official Video)', 'Happy'],
    ['Happy (Official Video) (Explicit)', 'Happy'],
    ['Come Together - Remastered 2009', 'Come Together'],
    ['Stayin’ Alive   (Official   Video)', 'Stayin’ Alive'],
  ];
  test.each(cases)('%s -> %s', (input, expected) => {
    expect(cleanTitle(input)).toBe(expected);
  });

  test('keeps brackets that are part of the name', () => {
    expect(cleanTitle("(Don't Fear) The Reaper")).toBe("(Don't Fear) The Reaper");
    expect(cleanTitle('Song (Part 2)')).toBe('Song (Part 2)');
    expect(cleanTitle('I Would Do Anything for Love (But I Won\'t Do That)')).toBe("I Would Do Anything for Love (But I Won't Do That)");
  });
  test('keeps version words (they name a different recording)', () => {
    expect(cleanTitle('Yellow (Live at Glastonbury)')).toBe('Yellow (Live at Glastonbury)');
    expect(cleanTitle('Levels (Skrillex Remix) [Official Audio]')).toBe('Levels (Skrillex Remix)');
    expect(cleanTitle('Layla - Acoustic')).toBe('Layla - Acoustic');
  });
  test('never returns nothing', () => {
    expect(cleanTitle('Lyrics')).toBe('Lyrics');
    expect(cleanTitle('(Official Video)')).toBe('(Official Video)');
    expect(cleanTitle('HD')).toBe('HD');
  });
  test('does not eat ordinary words that look like noise', () => {
    expect(cleanTitle('Video Games')).toBe('Video Games');
    expect(cleanTitle('Radio')).toBe('Radio');
    expect(cleanTitle('Clean')).toBe('Clean');
  });
});

describe('analyzeTitle', () => {
  test('finds version tags in brackets and dash suffixes', () => {
    expect(analyzeTitle('Yellow (Live at Glastonbury)').tags).toEqual(['live']);
    expect(analyzeTitle('Yellow - Live').tags).toEqual(['live']);
    expect(analyzeTitle('Levels (Skrillex Remix)').tags).toEqual(['remix']);
    expect(analyzeTitle("Mr. Brightside - Jacques Lu Cont's Thin White Duke Remix").tags).toEqual(['remix']);
    expect(analyzeTitle('Hallelujah (Cover)').tags).toEqual(['cover']);
    expect(analyzeTitle('Layla (Acoustic)').tags).toEqual(['acoustic']);
    expect(analyzeTitle('Sweater Weather (Sped Up)').tags).toEqual(['altered']);
    expect(analyzeTitle('Halo (Instrumental)').tags).toEqual(['instrumental']);
    expect(analyzeTitle('One (Extended Mix)').tags).toEqual(['remix']);
    expect(analyzeTitle('Creep (Acoustic) [Live]').tags).toEqual(['acoustic', 'live']);
  });
  test('"live" as a normal word in the title is not a tag', () => {
    expect(analyzeTitle('Live and Let Die').tags).toEqual([]);
    expect(analyzeTitle('Live Forever').tags).toEqual([]);
    expect(analyzeTitle('Remix to Ignition').tags).toEqual([]);
  });
  test('remaster and radio edit are not different versions', () => {
    expect(analyzeTitle('Heroes - 2017 Remaster').tags).toEqual([]);
    expect(analyzeTitle('Blinding Lights (Radio Edit)').tags).toEqual([]);
  });
  test('base and key drop the version part', () => {
    const info = analyzeTitle('Yellow (Live at Glastonbury) [Official Video]');
    expect(info.display).toBe('Yellow (Live at Glastonbury)');
    expect(info.base).toBe('Yellow');
    expect(info.key).toBe('yellow');
  });
});

describe('cleanArtist / splitArtists / normalizeTrack', () => {
  test('strips YouTube channel endings', () => {
    expect(cleanArtist('Queen - Topic')).toBe('Queen');
    expect(cleanArtist('QueenVEVO')).toBe('Queen');
    expect(cleanArtist('TaylorSwiftVEVO')).toBe('Taylor Swift');
    expect(cleanArtist('Daft Punk feat. Pharrell Williams')).toBe('Daft Punk');
    expect(cleanArtist('  Dua   Lipa ')).toBe('Dua Lipa');
  });
  test('splits credits', () => {
    expect(splitArtists('David Guetta, Sia')).toEqual(['David Guetta', 'Sia']);
    expect(splitArtists('Queen & David Bowie')).toEqual(['Queen', 'David Bowie']);
    expect(splitArtists('Calvin Harris feat. Rihanna')).toEqual(['Calvin Harris', 'Rihanna']);
    expect(splitArtists('Marshmello x Bastille')).toEqual(['Marshmello', 'Bastille']);
  });
  test('normalizeTrack gives display and key versions', () => {
    const n = normalizeTrack('Beyoncé', 'Halo (Official Video)');
    expect(n.display).toEqual({ artist: 'Beyoncé', title: 'Halo' });
    expect(n.key).toEqual({ artist: 'beyonce', title: 'halo', combined: 'beyonce|halo' });
    expect(n.tags).toEqual([]);
  });
  test('same key for different spellings of the same song', () => {
    const a = normalizeTrack('The Beatles', 'Come Together - Remastered 2009');
    const b = normalizeTrack('Beatles', 'Come Together (Official Video)');
    expect(a.key.combined).toBe(b.key.combined);
    const c = normalizeTrack('Guns N’ Roses', 'Sweet Child O’ Mine');
    const d = normalizeTrack("Guns N' Roses", "Sweet Child O' Mine [HD]");
    expect(c.key.combined).toBe(d.key.combined);
  });
});

describe('splitYouTubeTitle', () => {
  test('Artist - Title with noise', () => {
    expect(splitYouTubeTitle('Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official')).toEqual({
      artist: 'Queen',
      title: 'Bohemian Rhapsody',
      confident: true,
    });
    expect(splitYouTubeTitle('Dua Lipa - Levitating (Official Lyrics Video)', 'Dua Lipa')).toEqual({
      artist: 'Dua Lipa',
      title: 'Levitating',
      confident: true,
    });
  });
  test('Topic channels: the title is the whole song title', () => {
    expect(splitYouTubeTitle('Bohemian Rhapsody', 'Queen - Topic')).toEqual({ artist: 'Queen', title: 'Bohemian Rhapsody', confident: true });
    expect(splitYouTubeTitle('Under Pressure - Remastered 2011', 'Queen - Topic')).toEqual({ artist: 'Queen', title: 'Under Pressure', confident: true });
    expect(splitYouTubeTitle('Yellow - Live', 'Coldplay - Topic')).toEqual({ artist: 'Coldplay', title: 'Yellow - Live', confident: true });
  });
  test('VEVO channel, no separator', () => {
    expect(splitYouTubeTitle('Shake It Off', 'TaylorSwiftVEVO')).toEqual({ artist: 'Taylor Swift', title: 'Shake It Off', confident: true });
  });
  test('Title - Artist when the channel is the artist', () => {
    expect(splitYouTubeTitle('Yellow - Coldplay (Lyrics)', 'Coldplay')).toEqual({ artist: 'Coldplay', title: 'Yellow', confident: true });
  });
  test('feat. in the artist side is dropped', () => {
    expect(splitYouTubeTitle('David Guetta ft. Sia - Titanium (Official Video)', 'David Guetta')).toEqual({
      artist: 'David Guetta',
      title: 'Titanium',
      confident: true,
    });
  });
  test('pipes, hashtags, 4K', () => {
    expect(splitYouTubeTitle('The Weeknd - Blinding Lights (Official Audio) | 4K #theweeknd', 'TheWeekndVEVO')).toEqual({
      artist: 'The Weeknd',
      title: 'Blinding Lights',
      confident: true,
    });
  });
  test('keeps live/remix info in the title', () => {
    const s = splitYouTubeTitle('Coldplay - Fix You (Live In São Paulo)', 'Coldplay');
    expect(s.artist).toBe('Coldplay');
    expect(s.title).toBe('Fix You (Live In São Paulo)');
  });
  test('quoted title', () => {
    expect(splitYouTubeTitle('Nirvana "Smells Like Teen Spirit" (Official Music Video)', 'Nirvana')).toEqual({
      artist: 'Nirvana',
      title: 'Smells Like Teen Spirit',
      confident: true,
    });
  });
  test('no separator and a random uploader: a guess, not confident', () => {
    const s = splitYouTubeTitle('Best running song ever', 'xXLyricsChannelXx');
    expect(s.confident).toBe(false);
    expect(s.title).toBe('Best running song ever');
  });
  // Keep these cases the same as backend/test/normalize.test.js.
  test.each(['Clean', 'Video', 'Lyrics', 'Audio', 'Mono', 'Stereo'])('a song really called "%s" keeps its title', (word) => {
    expect(cleanTitle(`Taylor Swift - ${word}`, false)).toBe(`Taylor Swift - ${word}`);
    expect(splitYouTubeTitle(`Taylor Swift - ${word}`, 'TaylorSwiftVEVO')).toEqual({ artist: 'Taylor Swift', title: word, confident: true });
    expect(splitYouTubeTitle(`Taylor Swift - ${word} (Official Video)`, 'Some Uploader')).toEqual({ artist: 'Taylor Swift', title: word, confident: true });
  });
  test('noise after the real separator is still removed', () => {
    expect(splitYouTubeTitle('Taylor Swift - Style - Lyrics', 'Some Uploader')).toEqual({ artist: 'Taylor Swift', title: 'Style', confident: true });
    expect(splitYouTubeTitle('Taylor Swift - Style - Clean', 'TaylorSwiftVEVO')).toEqual({ artist: 'Taylor Swift', title: 'Style', confident: true });
    expect(splitYouTubeTitle('Queen - Under Pressure - Remastered 2011', 'Queen Official')).toEqual({ artist: 'Queen', title: 'Under Pressure', confident: true });
    // On its own (not a whole video title), "- Clean" is still just a label.
    expect(cleanTitle('Bad Blood - Clean')).toBe('Bad Blood');
    expect(cleanTitle('Under Pressure - Remastered 2011', false)).toBe('Under Pressure');
  });
  test('hyphenated names are not split', () => {
    expect(splitYouTubeTitle('Jay-Z - Run This Town', 'JayZVEVO')).toEqual({ artist: 'Jay-Z', title: 'Run This Town', confident: true });
  });
});
