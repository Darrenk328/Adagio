import { CUE_VOLUME_CHOICES, cueVolumeChoice, usesOwnVoice } from '../cueVolume';
import { DEFAULT_PROFILE } from '../../activity/profile';

describe('voice loudness', () => {
  test('three plain choices, loudest last, and full is the default', () => {
    expect(CUE_VOLUME_CHOICES.map((c) => c.label)).toEqual(['Quiet', 'Medium', 'Full']);
    expect(DEFAULT_PROFILE.cueVolume).toBe(1);
    expect(cueVolumeChoice(DEFAULT_PROFILE.cueVolume).label).toBe('Full');
  });

  test('a saved value lands on the nearest choice', () => {
    expect(cueVolumeChoice(0.2).label).toBe('Quiet');
    expect(cueVolumeChoice(0.6).label).toBe('Medium');
    expect(cueVolumeChoice(0.9).label).toBe('Full');
  });

  test('at full loudness nothing changes from 1.x: the standard voice speaks', () => {
    expect(usesOwnVoice(1, true)).toBe(false);
    expect(usesOwnVoice(undefined, true)).toBe(false);
    expect(usesOwnVoice(NaN, true)).toBe(false);
  });

  test('quieter cues use the own voice, when the build has it', () => {
    expect(usesOwnVoice(0.7, true)).toBe(true);
    expect(usesOwnVoice(0.4, true)).toBe(true);
    expect(usesOwnVoice(0.4, false)).toBe(false);
  });
});
