import type { CadenceSource } from '../settings/SettingsContext';
import type { PulseCue } from './usePulseFeedback';

// What each Pulse Mode cue feels like on each device — the single
// description the onboarding and Settings show. Must match:
//   Apple Watch: WorkoutMirroringManager / PulseHaptics.swift (WKHapticType)
//   Garmin:      garmin-watch/source/AdagioPulse.mc (Attention.vibrate)
//   iPhone:      modules/pulse-feedback (Core Haptics)

export type PulseDevice = 'appleWatch' | 'garmin' | 'iphone';

/** Drawn as a little timeline: dots are taps, bars are buzzes, ramps rise or fall. */
export type PatternMark = 'tap' | 'softTap' | 'long' | 'rise' | 'fall' | 'chime' | 'tick';

export type PatternInfo = {
  /** What it means, in big text. */
  meaning: string;
  /** What it feels like on this device. */
  feel: string;
  marks: PatternMark[];
};

export type PatternKey = PulseCue | 'beat';

export const PATTERN_ORDER: PatternKey[] = ['faster', 'slower', 'onTarget', 'segment', 'beat'];

const MEANING: Record<PatternKey, string> = {
  faster: 'Speed up',
  slower: 'Slow down',
  onTarget: 'Back on target',
  segment: 'New interval',
  beat: 'Metronome beat',
};

const PATTERNS: Record<PulseDevice, Record<PatternKey, Omit<PatternInfo, 'meaning'>>> = {
  appleWatch: {
    faster: { feel: 'Rising buzz (Apple’s “up” haptic)', marks: ['rise'] },
    slower: { feel: 'Falling buzz (Apple’s “down” haptic)', marks: ['fall'] },
    onTarget: { feel: 'Success chime tap', marks: ['chime'] },
    segment: { feel: 'Strong “start” tap', marks: ['tap', 'long'] },
    beat: { feel: 'Light click', marks: ['tick'] },
  },
  garmin: {
    faster: { feel: 'Two quick taps', marks: ['tap', 'tap'] },
    slower: { feel: 'One long buzz', marks: ['long'] },
    onTarget: { feel: 'One medium tap', marks: ['softTap'] },
    segment: { feel: 'Three quick taps', marks: ['tap', 'tap', 'tap'] },
    beat: { feel: 'Very short tap', marks: ['tick'] },
  },
  iphone: {
    faster: { feel: 'Two quick taps', marks: ['tap', 'tap'] },
    slower: { feel: 'One long buzz', marks: ['long'] },
    onTarget: { feel: 'One soft tap', marks: ['softTap'] },
    segment: { feel: 'Three quick taps', marks: ['tap', 'tap', 'tap'] },
    beat: { feel: 'Very short tap', marks: ['tick'] },
  },
};

export function patternFor(device: PulseDevice, key: PatternKey): PatternInfo {
  return { meaning: MEANING[key], ...PATTERNS[device][key] };
}

export function deviceForSource(source: CadenceSource): PulseDevice {
  if (source === 'appleWatch') return 'appleWatch';
  if (source === 'garmin') return 'garmin';
  return 'iphone';
}

export const DEVICE_LABEL: Record<PulseDevice, string> = {
  appleWatch: 'Apple Watch',
  garmin: 'Garmin',
  iphone: 'iPhone',
};
