import {
  DEFAULT_SPORT_SETTINGS,
  effectiveSport,
  mergeSportSettings,
  parseSportSettings,
  SPORT_SETTINGS_KEY,
} from '../sportSettings';
import { DEFAULT_BIKE_MATCH_MODE } from '../defaultBikeMatchMode';

describe('parseSportSettings', () => {
  it('nothing saved gives the defaults', () => {
    expect(parseSportSettings(null)).toEqual(DEFAULT_SPORT_SETTINGS);
    expect(parseSportSettings(undefined)).toEqual(DEFAULT_SPORT_SETTINGS);
    expect(parseSportSettings('')).toEqual(DEFAULT_SPORT_SETTINGS);
  });

  it('defaults: run, 85 rpm, the default matching mode', () => {
    expect(DEFAULT_SPORT_SETTINGS).toEqual({
      lastSport: 'run',
      bikeMatchMode: DEFAULT_BIKE_MATCH_MODE,
      bikeDefaultTargetRpm: 85,
    });
  });

  it('broken JSON or the wrong shape gives the defaults', () => {
    expect(parseSportSettings('{not json')).toEqual(DEFAULT_SPORT_SETTINGS);
    expect(parseSportSettings('42')).toEqual(DEFAULT_SPORT_SETTINGS);
    expect(parseSportSettings('null')).toEqual(DEFAULT_SPORT_SETTINGS);
    expect(parseSportSettings('[1,2]')).toEqual(DEFAULT_SPORT_SETTINGS);
  });

  it('reads good values back', () => {
    const saved = JSON.stringify({ lastSport: 'bike', bikeMatchMode: '1x', bikeDefaultTargetRpm: 92 });
    expect(parseSportSettings(saved)).toEqual({ lastSport: 'bike', bikeMatchMode: '1x', bikeDefaultTargetRpm: 92 });
  });

  it('fills in fields an older build did not save', () => {
    expect(parseSportSettings(JSON.stringify({ lastSport: 'bike' }))).toEqual({
      ...DEFAULT_SPORT_SETTINGS,
      lastSport: 'bike',
    });
  });

  it('replaces odd values one by one and drops unknown fields', () => {
    const saved = JSON.stringify({ lastSport: 'swim', bikeMatchMode: '3x', bikeDefaultTargetRpm: 'fast', extra: 1 });
    expect(parseSportSettings(saved)).toEqual(DEFAULT_SPORT_SETTINGS);
  });

  it('clamps the target into 50-130 and rounds it', () => {
    expect(parseSportSettings(JSON.stringify({ bikeDefaultTargetRpm: 300 })).bikeDefaultTargetRpm).toBe(130);
    expect(parseSportSettings(JSON.stringify({ bikeDefaultTargetRpm: 5 })).bikeDefaultTargetRpm).toBe(50);
    expect(parseSportSettings(JSON.stringify({ bikeDefaultTargetRpm: 87.6 })).bikeDefaultTargetRpm).toBe(88);
  });

  it('round-trips through JSON', () => {
    const s = mergeSportSettings(DEFAULT_SPORT_SETTINGS, { lastSport: 'bike', bikeDefaultTargetRpm: 95 });
    expect(parseSportSettings(JSON.stringify(s))).toEqual(s);
  });
});

describe('mergeSportSettings', () => {
  it('changes only what the patch names', () => {
    const next = mergeSportSettings(DEFAULT_SPORT_SETTINGS, { bikeMatchMode: '1x' });
    expect(next).toEqual({ ...DEFAULT_SPORT_SETTINGS, bikeMatchMode: '1x' });
    expect(DEFAULT_SPORT_SETTINGS.bikeMatchMode).toBe(DEFAULT_BIKE_MATCH_MODE); // not mutated
  });

  it('ignores undefined and cleans bad values', () => {
    const current = { lastSport: 'bike' as const, bikeMatchMode: '1x' as const, bikeDefaultTargetRpm: 90 };
    expect(mergeSportSettings(current, { lastSport: undefined })).toEqual(current);
    expect(mergeSportSettings(current, { bikeDefaultTargetRpm: 999 }).bikeDefaultTargetRpm).toBe(130);
    expect(mergeSportSettings(current, { bikeMatchMode: 'nope' as never }).bikeMatchMode).toBe(DEFAULT_BIKE_MATCH_MODE);
  });
});

describe('effectiveSport', () => {
  it('is always run while the cycling switch is off', () => {
    const bike = { ...DEFAULT_SPORT_SETTINGS, lastSport: 'bike' as const };
    expect(effectiveSport(bike, false)).toBe('run');
    expect(effectiveSport(bike, true)).toBe('bike');
    expect(effectiveSport(DEFAULT_SPORT_SETTINGS, true)).toBe('run');
  });
});

it('uses its own storage key', () => {
  expect(SPORT_SETTINGS_KEY).toBe('adagio_sport_settings');
});
