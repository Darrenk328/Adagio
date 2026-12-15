import {
  BIKE_SENSOR_NEEDED,
  clampTarget,
  formatCadence,
  isSport,
  isTargetInRange,
  sourceWorksForSport,
  spokenCadence,
  SPORT_CONFIG,
  sportConfig,
  sportFromLegacyActivity,
  sportFromUnit,
  SPORTS,
} from '../sport';

describe('sport config', () => {
  it('has the agreed defaults', () => {
    expect(SPORT_CONFIG.run.defaultTarget).toBe(170);
    expect(SPORT_CONFIG.bike.defaultTarget).toBe(85);
    expect(SPORT_CONFIG.run.range).toEqual({ min: 120, max: 220 });
    expect(SPORT_CONFIG.bike.range).toEqual({ min: 50, max: 130 });
    expect(SPORT_CONFIG.run.defaultTolerance).toBe(5);
    expect(SPORT_CONFIG.bike.defaultTolerance).toBe(5);
    expect(SPORT_CONFIG.run.unitLabel).toBe('spm');
    expect(SPORT_CONFIG.bike.unitLabel).toBe('rpm');
  });

  it('keeps the running cue words exactly as they are spoken today', () => {
    expect(SPORT_CONFIG.run.spokenCues.faster).toBe('Pick up the pace a bit.');
    expect(SPORT_CONFIG.run.spokenCues.slower).toBe('Ease off the pace a bit.');
    expect(SPORT_CONFIG.run.zoneWords).toEqual({ onTarget: 'On target', tooSlow: 'Speed up', tooFast: 'Slow down' });
  });

  it('has bike cue words', () => {
    expect(SPORT_CONFIG.bike.spokenCues).toEqual({ faster: 'Spin faster.', slower: 'Ease off.', onTarget: 'Back on target' });
    expect(SPORT_CONFIG.bike.bannerTitles.faster).toBe('Spin faster');
    expect(SPORT_CONFIG.bike.bannerTitles.slower).toBe('Ease off');
  });

  it('every sport has sensible, self-consistent numbers', () => {
    for (const sport of SPORTS) {
      const c = sportConfig(sport);
      expect(c.sport).toBe(sport);
      expect(isTargetInRange(sport, c.defaultTarget)).toBe(true);
      expect(c.presets.length).toBeGreaterThan(0);
      for (const p of c.presets) expect(isTargetInRange(sport, p)).toBe(true);
      expect([...c.presets]).toEqual([...c.presets].sort((a, b) => a - b));
      expect(c.minActiveCadence).toBeLessThan(c.range.min);
    }
  });

  it('neither sport is beta any more (bike left beta in 2.0)', () => {
    expect(SPORT_CONFIG.run.beta).toBe(false);
    expect(SPORT_CONFIG.bike.beta).toBe(false);
  });

  it('bike works only with the Bluetooth sensor', () => {
    expect(sourceWorksForSport('bike', 'bleSensor')).toBe(true);
    for (const s of ['none', 'garmin', 'healthkit', 'appleWatch'] as const) {
      expect(sourceWorksForSport('bike', s)).toBe(false);
    }
    expect(sourceWorksForSport('run', 'garmin')).toBe(true);
    expect(sourceWorksForSport('run', 'bleSensor')).toBe(true);
    expect(sourceWorksForSport('run', 'none')).toBe(false);
    expect(SPORT_CONFIG.bike.sensorNeededCopy).toBe(BIKE_SENSOR_NEEDED);
    expect(BIKE_SENSOR_NEEDED).toBe('Bike mode needs a Bluetooth cadence sensor on your crank.');
  });

  it('maps to Strava and TCX sport names', () => {
    expect(SPORT_CONFIG.run.stravaSportType).toBe('Run');
    expect(SPORT_CONFIG.bike.stravaSportType).toBe('Ride');
    expect(SPORT_CONFIG.run.tcxSport).toBe('Running');
    expect(SPORT_CONFIG.bike.tcxSport).toBe('Biking');
  });
});

describe('sport helpers', () => {
  it('isSport', () => {
    expect(isSport('run')).toBe(true);
    expect(isSport('bike')).toBe(true);
    expect(isSport('cycling')).toBe(false);
    expect(isSport(undefined)).toBe(false);
  });

  it('clampTarget rounds, clamps and survives rubbish', () => {
    expect(clampTarget('bike', 85.4)).toBe(85);
    expect(clampTarget('bike', 10)).toBe(50);
    expect(clampTarget('bike', 500)).toBe(130);
    expect(clampTarget('bike', '92')).toBe(92);
    expect(clampTarget('bike', '')).toBe(85);
    expect(clampTarget('bike', 'abc')).toBe(85);
    expect(clampTarget('bike', null)).toBe(85);
    expect(clampTarget('run', NaN)).toBe(170);
    expect(clampTarget('run', 90)).toBe(120);
  });

  it('formats for eyes and for VoiceOver', () => {
    expect(formatCadence('bike', 84.6)).toBe('85 rpm');
    expect(formatCadence('run', 170)).toBe('170 spm');
    expect(spokenCadence('bike', 85)).toBe('85 revolutions per minute');
    expect(spokenCadence('run', 170)).toBe('170 steps per minute');
  });

  it('reads the sport from old unit strings and old activity names', () => {
    expect(sportFromUnit('RPM')).toBe('bike');
    expect(sportFromUnit('rpm')).toBe('bike');
    expect(sportFromUnit('SPM')).toBe('run');
    expect(sportFromUnit(undefined)).toBe('run');
    expect(sportFromLegacyActivity('cycling')).toBe('bike');
    expect(sportFromLegacyActivity('running')).toBe('run');
    expect(SPORT_CONFIG.bike.legacyActivity).toBe('cycling');
  });
});
