import { artistSimilarity, bigramDice, jaroWinkler, keySimilarity, pickBestMatch, scoreMatch } from '../fuzzy';

describe('string similarity', () => {
  test('jaroWinkler basics', () => {
    expect(jaroWinkler('abc', 'abc')).toBe(1);
    expect(jaroWinkler('', 'abc')).toBe(0);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
    expect(jaroWinkler('dixon', 'dicksonx')).toBeCloseTo(0.813, 2);
  });
  test('bigramDice basics', () => {
    expect(bigramDice('night', 'nacht')).toBeCloseTo(0.25, 2);
    expect(bigramDice('a', 'a')).toBe(1);
    expect(bigramDice('a', 'b')).toBe(0);
  });
  test('keySimilarity: typos are close, different songs are not', () => {
    expect(keySimilarity('bohemian rhapsody', 'bohemian rhapsody')).toBe(1);
    expect(keySimilarity('bohemian rhapsody', 'bohemian rapsody')).toBeGreaterThan(0.9);
    expect(keySimilarity('love', 'love story')).toBeLessThan(0.78);
    expect(keySimilarity('yellow', 'hello')).toBeLessThan(0.78);
    expect(keySimilarity('', 'hello')).toBe(0);
    expect(keySimilarity('me and you', 'you and me')).toBeGreaterThan(0.95);
  });
  test('artistSimilarity', () => {
    expect(artistSimilarity('The Beatles', 'Beatles')).toBe(1);
    expect(artistSimilarity('Beyoncé', 'Beyonce')).toBe(1);
    expect(artistSimilarity('Queen', 'Queen & David Bowie')).toBeGreaterThanOrEqual(0.9);
    expect(artistSimilarity('David Guetta, Sia', 'David Guetta')).toBeGreaterThanOrEqual(0.9);
    expect(artistSimilarity('Simon & Garfunkel', 'Simon and Garfunkel')).toBe(1);
    expect(artistSimilarity('Queen', 'Queens of the Stone Age')).toBeLessThan(0.8);
    expect(artistSimilarity('', 'Queen')).toBe(0);
  });
});

describe('scoreMatch', () => {
  test('exact despite noise, accents and remaster tags', () => {
    const s = scoreMatch({ artist: 'Queen', title: "Don't Stop Me Now (Official Video)" }, { artist: 'Queen', title: 'Don’t Stop Me Now - Remastered 2011' });
    expect(s.verdict).toBe('exact');
    expect(s.reason).toBe('exact');
    expect(s.score).toBeGreaterThan(0.95);
    expect(scoreMatch({ artist: 'Beyonce', title: 'Deja Vu' }, { artist: 'Beyoncé', title: 'Déjà Vu (feat. JAY-Z)' }).verdict).toBe('exact');
  });
  test('small spelling difference is fuzzy', () => {
    const s = scoreMatch({ artist: 'Guns and Roses', title: 'Sweet Child of Mine' }, { artist: "Guns N' Roses", title: "Sweet Child O' Mine" });
    expect(s.verdict).toBe('fuzzy');
    expect(s.reason).toBe('closeSpelling');
  });
  test('wrong artist is rejected even with the same title', () => {
    const s = scoreMatch({ artist: 'Adele', title: 'Hello' }, { artist: 'Lionel Richie', title: 'Hello' });
    expect(s.verdict).toBe('none');
    expect(s.reason).toBe('tooDifferent');
  });
  test('different song by the same artist is rejected', () => {
    expect(scoreMatch({ artist: 'Taylor Swift', title: 'Love Story' }, { artist: 'Taylor Swift', title: 'Lover' }).verdict).toBe('none');
  });
  test('live / remix / cover / acoustic are flagged, never exact', () => {
    const live = scoreMatch({ artist: 'Coldplay', title: 'Yellow' }, { artist: 'Coldplay', title: 'Yellow (Live at Glastonbury)' });
    expect(live.verdict).toBe('fuzzy');
    expect(live.reason).toBe('versionFallback');
    expect(live.versionDifference).toEqual(['live']);
    expect(live.detail).toContain('live');
    const remix = scoreMatch({ artist: 'Avicii', title: 'Levels' }, { artist: 'Avicii', title: 'Levels - Skrillex Remix' });
    expect(remix.versionDifference).toEqual(['remix']);
    expect(remix.verdict).toBe('fuzzy');
    expect(scoreMatch({ artist: 'Eric Clapton', title: 'Layla' }, { artist: 'Eric Clapton', title: 'Layla (Acoustic)' }).reason).toBe('versionFallback');
    expect(scoreMatch({ artist: 'Lizzo', title: 'About Damn Time' }, { artist: 'Lizzo', title: 'About Damn Time (Sped Up)' }).reason).toBe('versionFallback');
  });
  test('asking for the live version matches the live version exactly', () => {
    const s = scoreMatch({ artist: 'Coldplay', title: 'Yellow (Live)' }, { artist: 'Coldplay', title: 'Yellow - Live' });
    expect(s.verdict).toBe('exact');
    expect(s.versionDifference).toEqual([]);
    // ...and the studio version is then the "different" one.
    expect(scoreMatch({ artist: 'Coldplay', title: 'Yellow (Live)' }, { artist: 'Coldplay', title: 'Yellow' }).reason).toBe('versionFallback');
  });
  test('"Live" inside a real title is not a version', () => {
    expect(scoreMatch({ artist: 'Wings', title: 'Live and Let Die' }, { artist: 'Wings', title: 'Live and Let Die' }).verdict).toBe('exact');
  });
  test('no artist given: title-only, never better than fuzzy', () => {
    const s = scoreMatch({ artist: '', title: 'Bohemian Rhapsody' }, { artist: 'Queen', title: 'Bohemian Rhapsody' });
    expect(s.verdict).toBe('fuzzy');
    expect(s.reason).toBe('titleOnly');
    expect(scoreMatch({ artist: '', title: 'Bohemian' }, { artist: 'Queen', title: 'Bohemian Rhapsody' }).verdict).toBe('none');
  });
});

describe('pickBestMatch', () => {
  const wanted = { artist: 'Coldplay', title: 'Yellow' };
  test('studio version beats live and remix even when listed later', () => {
    const best = pickBestMatch(wanted, [
      { artist: 'Coldplay', title: 'Yellow (Live in Buenos Aires)', id: 1 },
      { artist: 'Coldplay', title: 'Yellow - Remix', id: 2 },
      { artist: 'Coldplay', title: 'Yellow', id: 3 },
    ]);
    expect(best.index).toBe(2);
    expect(best.candidate?.id).toBe(3);
    expect(best.verdict).toBe('exact');
  });
  test('falls back to a live version only when nothing else exists, with a reason', () => {
    const best = pickBestMatch(wanted, [
      { artist: 'Someone Else', title: 'Green' },
      { artist: 'Coldplay', title: 'Yellow (Live in Buenos Aires)' },
    ]);
    expect(best.index).toBe(1);
    expect(best.verdict).toBe('fuzzy');
    expect(best.reason).toBe('versionFallback');
    expect(best.score).toBeLessThan(0.75);
  });
  test('a cover by another artist is not picked over nothing', () => {
    const best = pickBestMatch(wanted, [{ artist: 'Piano Tribute Players', title: 'Yellow (Cover)' }]);
    expect(best.verdict).toBe('none');
    expect(best.index).toBe(-1);
    expect(best.candidate).toBeNull();
    expect(best.reason).toBe('tooDifferent');
  });
  test('no candidates', () => {
    expect(pickBestMatch(wanted, []).reason).toBe('noCandidates');
  });
  test('prefers the closer spelling', () => {
    const best = pickBestMatch({ artist: 'Kanye West', title: 'Stronger' }, [
      { artist: 'Kanye West', title: 'Strongest' },
      { artist: 'Kanye West', title: 'Stronger' },
    ]);
    expect(best.index).toBe(1);
  });
});
