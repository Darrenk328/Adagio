import {
  applyCatalogLookup,
  bestCadenceFit,
  cadenceCandidates,
  ImportedTrackResult,
  statusFromConfidence,
  summarizeMatches,
} from '../matchReport';

function row(partial: Partial<ImportedTrackResult>): ImportedTrackResult {
  return {
    index: 0,
    artist: 'A',
    title: 'T',
    status: 'matched',
    isrc: 'GBUM71029604',
    bpm: 120,
    bpmSource: 'getsongbpm',
    confidence: 1,
    reason: null,
    matchedArtist: 'A',
    matchedTitle: 'T',
    durationSec: 200,
    ...partial,
  };
}

describe('summarizeMatches', () => {
  test('"38/45 found"', () => {
    const results = [
      ...Array.from({ length: 30 }, () => row({})),
      ...Array.from({ length: 8 }, () => row({ status: 'fuzzy', bpm: null, bpmSource: null })),
      ...Array.from({ length: 7 }, () => row({ status: 'notFound', isrc: null, bpm: null, bpmSource: null })),
    ];
    const s = summarizeMatches(results);
    expect(s.label).toBe('38/45 found');
    expect(s).toMatchObject({ total: 45, matched: 30, fuzzy: 8, notFound: 7, found: 38, withBpm: 30, withIsrc: 38, percentFound: 84 });
  });
  test('empty list', () => {
    expect(summarizeMatches([])).toMatchObject({ total: 0, found: 0, label: '0/0 found', percentFound: 0 });
  });
  test('a bpm of 0 does not count as having a BPM', () => {
    expect(summarizeMatches([row({ bpm: 0 })]).withBpm).toBe(0);
  });
});

describe('statusFromConfidence', () => {
  test('thresholds', () => {
    expect(statusFromConfidence(1)).toBe('matched');
    expect(statusFromConfidence(0.9)).toBe('matched');
    expect(statusFromConfidence(0.89)).toBe('fuzzy');
    expect(statusFromConfidence(0.55)).toBe('fuzzy');
    expect(statusFromConfidence(0.5)).toBe('notFound');
    expect(statusFromConfidence(0)).toBe('notFound');
  });
});

describe('applyCatalogLookup', () => {
  test('not in Apple Music -> notFound', () => {
    const r = applyCatalogLookup(row({}), { found: false, via: null });
    expect(r.status).toBe('notFound');
    expect(r.reason).toContain('Apple Music');
  });
  test('found by ISRC keeps matched, and rescues a notFound', () => {
    expect(applyCatalogLookup(row({}), { found: true, via: 'isrc' }).status).toBe('matched');
    expect(applyCatalogLookup(row({ status: 'fuzzy' }), { found: true, via: 'isrc' }).status).toBe('fuzzy');
    expect(applyCatalogLookup(row({ status: 'notFound' }), { found: true, via: 'isrc' }).status).toBe('matched');
  });
  test('found by search is fuzzy', () => {
    const r = applyCatalogLookup(row({}), { found: true, via: 'search' });
    expect(r.status).toBe('fuzzy');
    expect(r.reason).toBeTruthy();
  });
});

describe('cadence helpers', () => {
  test('candidates are bpm, half and double', () => {
    expect(cadenceCandidates(90)).toEqual([
      { bpm: 90, multiplier: 1 },
      { bpm: 45, multiplier: 0.5 },
      { bpm: 180, multiplier: 2 },
    ]);
    expect(cadenceCandidates(0)).toEqual([]);
    expect(cadenceCandidates(NaN)).toEqual([]);
  });
  test('90 BPM fits a 180 cadence at double time', () => {
    expect(bestCadenceFit(90, 180, 5)).toEqual({ effectiveBpm: 180, multiplier: 2, distance: 0 });
  });
  test('direct and half fits', () => {
    expect(bestCadenceFit(172, 170, 5)).toEqual({ effectiveBpm: 172, multiplier: 1, distance: 2 });
    expect(bestCadenceFit(340, 170, 5)).toEqual({ effectiveBpm: 170, multiplier: 0.5, distance: 0 });
  });
  test('nothing within tolerance, or no bpm', () => {
    expect(bestCadenceFit(120, 170, 5)).toBeNull();
    expect(bestCadenceFit(null, 170, 5)).toBeNull();
    expect(bestCadenceFit(undefined, 170, 5)).toBeNull();
    expect(bestCadenceFit(0, 170, 5)).toBeNull();
  });
  test('edge of tolerance counts', () => {
    expect(bestCadenceFit(175, 170, 5)?.distance).toBe(5);
    expect(bestCadenceFit(175.1, 170, 5)).toBeNull();
  });
});
