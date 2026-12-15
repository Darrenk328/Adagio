import { describeStretch, describeTempo, formatBytes, matchLibrary, matchTrack } from '../matching';
import type { LocalTrack } from '../../../modules/local-music';

const track = (id: string, bpm?: number): LocalTrack => ({
  id,
  title: id,
  artist: '',
  durationSec: 200,
  bpm,
  alternatives: [],
  bpmIsManual: false,
  analysed: bpm != null,
});

describe('matchTrack', () => {
  it('plays a song at exactly the target cadence', () => {
    const m = matchTrack(track('a', 164), 170)!;
    expect(m.feel).toBe('as-is');
    expect(m.baseRate).toBeCloseTo(170 / 164, 9);
    expect(m.effectiveBpm * m.baseRate).toBeCloseTo(170, 9);
  });

  it('uses double time for slow songs (two steps per beat)', () => {
    const m = matchTrack(track('a', 86), 170)!;
    expect(m.feel).toBe('double');
    expect(m.effectiveBpm).toBe(172);
    expect(m.stretch).toBeCloseTo(170 / 172 - 1, 9);
  });

  it('uses half time for very fast songs', () => {
    const m = matchTrack(track('a', 176), 90)!;
    expect(m.feel).toBe('half');
    expect(m.effectiveBpm).toBe(88);
  });

  it('refuses songs that would need too much stretching', () => {
    expect(matchTrack(track('a', 120), 170)).toBeNull(); // 120 → 42% off; 240 → 29% off
    expect(matchTrack(track('a', 150), 170, 0.08)).toBeNull(); // 13% off
    expect(matchTrack(track('a', 150), 170, 0.15)).not.toBeNull();
  });

  it('accepts a song right at the limit', () => {
    expect(matchTrack(track('a', 100), 108, 0.08)).not.toBeNull();
  });

  it('returns null without a tempo or a target', () => {
    expect(matchTrack(track('a'), 170)).toBeNull();
    expect(matchTrack(track('a', 0), 170)).toBeNull();
    expect(matchTrack(track('a', 170), 0)).toBeNull();
  });
});

describe('matchLibrary', () => {
  it('lists the closest songs first and drops the rest', () => {
    const result = matchLibrary([track('far', 160), track('exact', 170), track('no', 120), track('half', 86), track('unknown')], 170);
    expect(result.map((m) => m.track.id)).toEqual(['exact', 'half', 'far']);
  });
});

describe('wording', () => {
  it('describes speed changes', () => {
    expect(describeStretch(0.004)).toBe('original speed');
    expect(describeStretch(0.031)).toBe('3% faster');
    expect(describeStretch(-0.052)).toBe('5% slower');
  });
  it('describes tempo and feel', () => {
    expect(describeTempo(matchTrack(track('a', 86), 170)!)).toBe('86 BPM (two steps per beat)');
    expect(describeTempo(matchTrack(track('a', 168), 170)!)).toBe('168 BPM');
  });
  it('formats sizes', () => {
    expect(formatBytes(400)).toBe('1 KB');
    expect(formatBytes(12_400_000)).toBe('12.4 MB');
    expect(formatBytes(2_500_000_000)).toBe('2.50 GB');
  });
});
