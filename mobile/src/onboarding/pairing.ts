// Step-by-step setup for whatever will count the person's steps. One short
// instruction per step, in the order they are done, in plain words.

import type { CadenceSource } from '../settings/SettingsContext';

export type DeviceChoice = { source: CadenceSource; label: string; detail: string; icon: string };

export const DEVICE_CHOICES: readonly DeviceChoice[] = [
  { source: 'healthkit', label: 'This iPhone', detail: 'Keep it in a pocket while you walk', icon: 'phone-portrait-outline' },
  { source: 'appleWatch', label: 'Apple Watch', detail: 'Counts steps and taps your wrist', icon: 'watch-outline' },
  { source: 'garmin', label: 'Garmin watch', detail: 'With the Adagio app on the watch', icon: 'watch-outline' },
  { source: 'bleSensor', label: 'A Bluetooth sensor', detail: 'A shoe sensor, or a pedal sensor for cycling', icon: 'bluetooth-outline' },
  { source: 'none', label: 'Nothing for now', detail: 'Adagio keeps time and plays the beat', icon: 'time-outline' },
];

export const PAIRING_STEPS: Record<CadenceSource, readonly string[]> = {
  healthkit: [
    'When you start your first walk, Adagio asks to use Health. Tap Allow.',
    'Put your iPhone in a pocket or a bag you carry.',
    'Walk. Your steps a minute appear after a few seconds.',
  ],
  appleWatch: [
    'On this iPhone, open the Watch app.',
    'Scroll to Available Apps and tap Install next to Adagio.',
    'Start a walk in Adagio on this iPhone. Your Watch starts by itself.',
    'The first time, your Watch asks to use Health. Tap Allow.',
  ],
  garmin: [
    'Install the Garmin Connect app on this iPhone and pair your watch with it.',
    'Install Adagio on your watch from the Connect IQ Store.',
    'In Adagio, open Settings, then Garmin Watch, and tap Find Device.',
    'Start a walk in Adagio. Your watch asks “Open Adagio?”. Press the select button.',
  ],
  bleSensor: [
    'Wake the sensor: move the shoe, or turn the pedals once.',
    'In Adagio, open Settings, then Bluetooth sensor, and tap Find sensors.',
    'Tap your sensor in the list. Adagio remembers it.',
  ],
  none: ['Nothing to set up. You can choose a watch or this iPhone later in Settings.'],
};
