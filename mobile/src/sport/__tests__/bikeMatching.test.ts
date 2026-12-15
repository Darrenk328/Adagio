import {
  acceptedSongTempoRanges,
  beatsPerRevolution,
  bikeBeatPeriodMs,
  bikeMusicBeatPeriodMs,
  explainBikeMatching,
  isBikeMatchMode,
  matchRequestForRpm,
  musicTempoForRpm,
  rpmForMusicTempo,
  tempoCandidates,
} from '../bikeMatching';

/** The backend's rule (backend/src/services/matching.js), copied so the two can be checked against each other. */
function backendMatches(songBpm: number, cadence: number, tolerance: number): boolean {
  return [songBpm, songBpm * 2, songBpm / 2].some((c) => c >= cadence - tolerance && c <= cadence + tolerance);
}

describe('musicTempoForRpm', () => {
  it('1x is one beat per revolution', () => {
    expect(musicTempoForRpm(85, '1x')).toBe(85);
    expect(musicTempoForRpm(70, '1x')).toBe(70);
  });
  it('2x is one beat per pedal stroke', () => {
    expect(musicTempoForRpm(85, '2x')).toBe(170);
    expect(musicTempoForRpm(95, '2x')).toBe(190);
  });
  it('bad input gives 0', () => {
    expect(musicTempoForRpm(0, '2x')).toBe(0);
    expect(musicTempoForRpm(-5, '1x')).toBe(0);
    expect(musicTempoForRpm(NaN, '1x')).toBe(0);
  });
  it('round-trips', () => {
    for (const mode of ['1x', '2x'] as const) {
      expect(rpmForMusicTempo(musicTempoForRpm(88, mode), mode)).toBe(88);
    }
    expect(beatsPerRevolution('1x')).toBe(1);
    expect(beatsPerRevolution('2x')).toBe(2);
  });
});

describe('half / double candidates', () => {
  it('lists half, same, double', () => {
    expect(tempoCandidates(85)).toEqual({ half: 42.5, same: 85, double: 170 });
    expect(tempoCandidates(170)).toEqual({ half: 85, same: 170, double: 340 });
  });

  it('agrees with the backend rule: a song at any candidate tempo matches', () => {
    for (const target of [70, 85, 95, 140, 170, 190]) {
      const c = tempoCandidates(target);
      for (const song of [c.half, c.same, c.double]) expect(backendMatches(song, target, 0.001)).toBe(true);
    }
  });

  it('1x at 85 rpm accepts double-time songs at 170', () => {
    const { cadence, tolerance } = matchRequestForRpm(85, 5, '1x');
    expect(backendMatches(170, cadence, tolerance)).toBe(true);
    expect(backendMatches(85, cadence, tolerance)).toBe(true);
    expect(backendMatches(120, cadence, tolerance)).toBe(false);
  });
});

describe('matchRequestForRpm', () => {
  it('scales the tolerance with the tempo, so it stays "rpm"', () => {
    expect(matchRequestForRpm(85, 5, '1x')).toEqual({ cadence: 85, tolerance: 5 });
    expect(matchRequestForRpm(85, 5, '2x')).toEqual({ cadence: 170, tolerance: 10 });
    expect(matchRequestForRpm(85, -3, '2x').tolerance).toBe(0);
  });

  it('both modes accept the same real-world songs for the same rpm band', () => {
    for (const rpm of [70, 85, 95]) {
      const a = matchRequestForRpm(rpm, 5, '1x');
      const b = matchRequestForRpm(rpm, 5, '2x');
      // Every whole tempo a real song is likely to have. (Below 60 the two
      // differ a little: 1x also reaches down to very slow songs, e.g.
      // 45-50 BPM at 95 rpm; 2x reaches up past 240 instead.)
      for (let song = 60; song <= 220; song++) {
        expect(backendMatches(song, a.cadence, a.tolerance)).toBe(backendMatches(song, b.cadence, b.tolerance));
      }
    }
  });

  it('acceptedSongTempoRanges spells the windows out', () => {
    expect(acceptedSongTempoRanges(85, 5, '1x')).toEqual([
      { min: 40, max: 45 },
      { min: 80, max: 90 },
      { min: 160, max: 180 },
    ]);
    expect(acceptedSongTempoRanges(85, 5, '2x')).toEqual([
      { min: 80, max: 90 },
      { min: 160, max: 180 },
      { min: 320, max: 360 },
    ]);
    expect(acceptedSongTempoRanges(0, 5, '2x')).toEqual([]);
  });

  it('the ranges agree with the backend rule', () => {
    const { cadence, tolerance } = matchRequestForRpm(95, 5, '2x');
    const ranges = acceptedSongTempoRanges(95, 5, '2x');
    for (let song = 30; song <= 400; song += 0.5) {
      const inRange = ranges.some((r) => song >= r.min && song <= r.max);
      expect(inRange).toBe(backendMatches(song, cadence, tolerance));
    }
  });
});

describe('beat period', () => {
  it('1x: one beat per revolution', () => {
    expect(bikeBeatPeriodMs(85, '1x')).toBeCloseTo(705.882, 3);
    expect(bikeBeatPeriodMs(60, '1x')).toBe(1000);
  });
  it('2x: one beat per stroke', () => {
    expect(bikeBeatPeriodMs(85, '2x')).toBeCloseTo(352.941, 3);
    expect(bikeBeatPeriodMs(60, '2x')).toBe(500);
  });
  it('is exact, not rounded (no drift over an hour)', () => {
    const period = bikeBeatPeriodMs(85, '2x')!;
    expect(period * 170 * 60).toBeCloseTo(3_600_000, 6);
  });
  it('no target, no beat', () => {
    expect(bikeBeatPeriodMs(0, '1x')).toBeNull();
    expect(bikeBeatPeriodMs(NaN, '2x')).toBeNull();
  });

  it('following a song: moves the song beat by octaves to the wanted beat', () => {
    // 85 BPM song, 2x at 85 rpm: beat at 170.
    expect(60_000 / bikeMusicBeatPeriodMs(85, 85, '2x')!).toBeCloseTo(170, 6);
    // 170 BPM song, 1x at 85 rpm: beat at 85.
    expect(60_000 / bikeMusicBeatPeriodMs(170, 85, '1x')!).toBeCloseTo(85, 6);
    // 172 BPM song, 2x at 85 rpm: stays on the song's own beat.
    expect(60_000 / bikeMusicBeatPeriodMs(172, 85, '2x')!).toBeCloseTo(172, 6);
    // Unknown song tempo: fall back to the rider's own beat.
    expect(bikeMusicBeatPeriodMs(0, 85, '2x')).toBeCloseTo(352.941, 3);
    expect(bikeMusicBeatPeriodMs(120, 0, '2x')).toBeNull();
  });
});

describe('explainBikeMatching', () => {
  it('is one sentence with the rider’s numbers', () => {
    const two = explainBikeMatching('2x', 85);
    const one = explainBikeMatching('1x', 85);
    expect(two).toContain('pedal stroke');
    expect(two).toContain('170 BPM');
    expect(one).toContain('full turn');
    expect(one).toContain('around 85 BPM');
    for (const s of [one, two]) {
      expect(s.endsWith('.')).toBe(true);
      expect(s.slice(0, -1)).not.toContain('. ');
    }
  });
  it('falls back to 85 rpm', () => {
    expect(explainBikeMatching('2x')).toBe(explainBikeMatching('2x', 85));
    expect(explainBikeMatching('1x', NaN)).toBe(explainBikeMatching('1x', 85));
  });
  it('isBikeMatchMode', () => {
    expect(isBikeMatchMode('1x')).toBe(true);
    expect(isBikeMatchMode('2x')).toBe(true);
    expect(isBikeMatchMode('3x')).toBe(false);
    expect(isBikeMatchMode(2)).toBe(false);
  });
});
