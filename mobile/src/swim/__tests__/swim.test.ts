import { SWIM } from '../../safety/gentleDefaults';
import {
  alreadySaved,
  cleanStrokeRate,
  clockText,
  distanceText,
  fromAppleWatch,
  fromGarmin,
  pacePer100m,
  playlistText,
  poolLabel,
  strokesPerLength,
  strokesPerMinute,
  swimPlaylist,
  swimTitle,
} from '../swim';

describe('a swim from the Apple Watch', () => {
  const summary = {
    startedAtMs: 1_797_000_000_000,
    durationSec: 1260,
    swimmingSec: 900,
    location: 'pool',
    poolLengthMeters: 25,
    laps: 16,
    distanceMeters: 400,
    strokes: 420,
    avgStrokesPerMin: 28,
    targetStrokesPerMin: 30,
    lapDetails: [],
  };

  test('becomes a session with everything the summary needs', () => {
    expect(fromAppleWatch(summary)).toEqual({
      startedAtMs: 1_797_000_000_000,
      durationSec: 1260,
      swim: {
        source: 'appleWatch',
        location: 'pool',
        poolLengthMeters: 25,
        lengths: 16,
        distanceMeters: 400,
        strokes: 420,
        swimmingSec: 900,
        avgStrokesPerMin: 28,
        targetStrokesPerMin: 30,
      },
    });
  });

  test('open water, no target, and missing numbers are handled', () => {
    const open = fromAppleWatch({ ...summary, location: 'openWater', poolLengthMeters: null, laps: 0, distanceMeters: 812.4, targetStrokesPerMin: null, avgStrokesPerMin: null })!;
    expect(open.swim).toMatchObject({ location: 'openWater', poolLengthMeters: null, lengths: 0, distanceMeters: 812.4, targetStrokesPerMin: null, avgStrokesPerMin: null });
    expect(swimTitle(open.swim)).toBe('Open water swim');
  });

  test('a damaged summary is not saved', () => {
    expect(fromAppleWatch({})).toBeNull();
    expect(fromAppleWatch({ ...summary, startedAtMs: 'yesterday' })).toBeNull();
    expect(fromAppleWatch({ ...summary, durationSec: 0 })).toBeNull();
    expect(fromAppleWatch({ ...summary, durationSec: NaN })).toBeNull();
  });

  test('a stroke rate outside the believable range is dropped, not shown', () => {
    expect(fromAppleWatch({ ...summary, avgStrokesPerMin: 400 })!.swim.avgStrokesPerMin).toBeNull();
    expect(cleanStrokeRate(SWIM.range.min - 1)).toBeNull();
    expect(cleanStrokeRate(27.26)).toBe(27.3);
  });
});

describe('a swim from the Garmin', () => {
  const message = { startedAtSec: 1_797_000_000, durationSec: 1500, poolLengthMeters: 22.86, laps: 20, distanceMeters: 457.2, strokes: 380, avgStrokesPerMin: 24.5, targetStrokesPerMin: null };

  test('becomes a pool swim; the start time is turned into milliseconds', () => {
    const s = fromGarmin(message)!;
    expect(s.startedAtMs).toBe(1_797_000_000_000);
    expect(s.swim).toMatchObject({ source: 'garmin', location: 'pool', lengths: 20, strokes: 380, avgStrokesPerMin: 24.5, targetStrokesPerMin: null, swimmingSec: null });
    expect(poolLabel(s.swim.poolLengthMeters)).toBe('25 yards');
    expect(distanceText(s.swim.distanceMeters, s.swim.poolLengthMeters)).toBe('500 yd');
  });

  test('a watch that cannot count strokes still gives a swim', () => {
    const s = fromGarmin({ ...message, strokes: null, avgStrokesPerMin: null })!;
    expect(s.swim.strokes).toBeNull();
    expect(s.swim.lengths).toBe(20);
  });

  test('distance is worked out from lengths when the watch leaves it out', () => {
    expect(fromGarmin({ ...message, distanceMeters: null, poolLengthMeters: 25, laps: 8 })!.swim.distanceMeters).toBe(200);
  });

  test('a damaged message is not saved', () => {
    expect(fromGarmin({})).toBeNull();
    expect(fromGarmin({ ...message, startedAtSec: null })).toBeNull();
  });
});

describe('saving a swim once', () => {
  test('the same swim arriving again is recognised by its start time', () => {
    const records = [
      { activity: 'swim', startedAtMs: 1_797_000_000_000 },
      { activity: 'walk', startedAtMs: 1_797_000_500_000 },
    ];
    expect(alreadySaved(records, 1_797_000_000_000)).toBe(true);
    expect(alreadySaved(records, 1_797_000_001_500)).toBe(true);
    expect(alreadySaved(records, 1_797_000_010_000)).toBe(false);
    // A walk that started at the same moment is not a swim.
    expect(alreadySaved(records, 1_797_000_500_000)).toBe(false);
  });
});

describe('swim maths', () => {
  test('stroke rate is strokes over the time spent swimming', () => {
    expect(strokesPerMinute(420, 900)).toBe(28);
    expect(strokesPerMinute(55, 110)).toBe(30);
    // Too little to say.
    expect(strokesPerMinute(3, 600)).toBeNull();
    expect(strokesPerMinute(40, 10)).toBeNull();
    expect(strokesPerMinute(null, 600)).toBeNull();
    // Not believable (a watch glitch): not shown.
    expect(strokesPerMinute(5000, 60)).toBeNull();
  });

  test('strokes per length and pace per 100 metres', () => {
    expect(strokesPerLength(420, 16)).toBe(26.3);
    expect(strokesPerLength(420, 0)).toBeNull();
    expect(strokesPerLength(null, 16)).toBeNull();
    expect(pacePer100m(400, 900, 1260)).toBe(225);
    expect(pacePer100m(400, null, 1200)).toBe(300);
    expect(pacePer100m(10, 60, 60)).toBeNull();
    expect(clockText(225)).toBe('3:45');
    expect(clockText(59.6)).toBe('1:00');
  });

  test('distances and pools in words', () => {
    expect(distanceText(400, 25)).toBe('400 m');
    expect(distanceText(1500, 50)).toBe('1.5 km');
    expect(poolLabel(25)).toBe('25 metres');
    expect(poolLabel(null)).toBe('Open water');
  });
});

describe('a swim playlist from your own files', () => {
  const tracks = [
    { id: 'a', title: 'Slow one', artist: 'X', bpm: 60 },
    { id: 'b', title: 'Fits twice', artist: 'X', bpm: 61 },
    { id: 'c', title: 'Fits four', artist: 'Y', bpm: 120 },
    { id: 'd', title: 'Three', artist: 'Y', bpm: 92 },
    { id: 'e', title: 'Too far', artist: 'Z', bpm: 100 },
    { id: 'f', title: 'No tempo yet', artist: 'Z', bpm: null },
    { id: 'g', title: 'Every beat', artist: 'Z', bpm: 30.5 },
  ];

  test('lists songs whose beat fits the stroke rhythm, the closest first', () => {
    const songs = swimPlaylist(tracks, 30);
    expect(songs.map((s) => `${s.title}:${s.beatsPerStroke}`)).toEqual(['Fits four:4', 'Slow one:2', 'Every beat:1', 'Fits twice:2', 'Three:3']);
    for (const s of songs) expect(s.off).toBeLessThanOrEqual(0.05);
  });

  test('nothing without a stroke rhythm or matching songs', () => {
    expect(swimPlaylist(tracks, 0)).toEqual([]);
    expect(swimPlaylist([{ id: 'e', title: 'Too far', artist: 'Z', bpm: 100 }], 30)).toEqual([]);
  });

  test('as text to share', () => {
    const text = playlistText(swimPlaylist(tracks, 30).slice(0, 2), 30);
    expect(text.split('\n')).toEqual([
      'Swim playlist for 30 strokes a minute',
      '',
      '1. Fits four · Y (120 beats a minute, a stroke every 4 beats)',
      '2. Slow one · X (60 beats a minute, a stroke every 2 beats)',
    ]);
  });
});

describe('swim playlist notes', () => {
  // Reads the module directly so the existing import line above stays as it is.
  const { SWIM_PLAYLIST_APPLE_MUSIC, SWIM_PLAYLIST_HOW_TO } = jest.requireActual('../swim');

  it('says how the songs get onto headphones, and that Adagio does not do it', () => {
    expect(SWIM_PLAYLIST_HOW_TO).toMatch(/computer/);
    expect(SWIM_PLAYLIST_HOW_TO).toMatch(/can’t copy/);
  });

  it('says plainly that Apple Music songs cannot be copied', () => {
    expect(SWIM_PLAYLIST_APPLE_MUSIC).toMatch(/Apple Music/);
    expect(SWIM_PLAYLIST_APPLE_MUSIC).toMatch(/can’t be copied/);
  });
});
