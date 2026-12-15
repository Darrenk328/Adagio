import { DEFAULT_BIKE_MATCH_MODE } from '../defaultBikeMatchMode';
import { musicTempoForRpm } from '../bikeMatching';
import { DEFAULT_SPORT_SETTINGS } from '../sportSettings';

// This file and defaultBikeMatchMode.ts are the only two files that differ
// between alt/1.3/bike/rpm-1x and alt/1.3/bike/rpm-2x.
describe('default bike matching mode', () => {
  it('is 2x: one beat per pedal stroke', () => {
    expect(DEFAULT_BIKE_MATCH_MODE).toBe('2x');
    expect(DEFAULT_SPORT_SETTINGS.bikeMatchMode).toBe('2x');
  });

  it('so a new rider at 85 rpm is matched to 170 BPM', () => {
    expect(musicTempoForRpm(85, DEFAULT_BIKE_MATCH_MODE)).toBe(170);
  });
});
