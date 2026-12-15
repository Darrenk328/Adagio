import { EventEmitter, requireNativeModule } from 'expo-modules-core';

// Thin wrapper over PulseFeedbackModule.swift — see its doc comment for
// what the iPhone can and can't do (vibration is foreground-only; locked
// phones get time-sensitive notifications instead).

export type PulsePattern = 'faster' | 'slower' | 'onTarget' | 'segment' | 'beat';

export type NotificationStatus = {
  status: 'granted' | 'denied' | 'notDetermined' | 'provisional';
  /** Whether the runner left Time Sensitive on for Adagio in iOS Settings. */
  timeSensitive: 'enabled' | 'disabled' | 'notSupported';
};

const nativeModule = requireNativeModule('PulseFeedback');
const beatEmitter = new EventEmitter(nativeModule);

/** Writes a line to the device log (readable in Release builds). No tokens or personal data. */
export function log(message: string): void {
  try {
    nativeModule.log(message);
  } catch {
    // Older build without the function: ignore.
  }
}

export function supportsHaptics(): boolean {
  return nativeModule.supportsHaptics();
}

/** Plays one pattern on the phone. Foreground only; a no-op otherwise. */
export async function play(pattern: PulsePattern): Promise<void> {
  return nativeModule.play(pattern);
}

/** How the beat clock should play. All times are milliseconds. */
export type BeatOptions = {
  /** Exact time between beats (170 spm, every step = 352.94…, never rounded). */
  periodMs: number;
  /** Vibrate on each beat (iPhone, screen on only). Default true. */
  haptic?: boolean;
  /** Play a soft tick on each beat. Works with the phone locked. Default false. */
  click?: boolean;
  /** The runner's Timing nudge: positive = later, negative = earlier. */
  nudgeMs?: number;
  /** Host time of the first beat (see hostTimeMs()). Default: right away. */
  firstBeatAtMs?: number;
};

export type BeatClockState = {
  running: boolean;
  periodMs: number;
  /** Host time of the next beat, nudge included. */
  nextBeatAtMs: number;
  haptic: boolean;
  click: boolean;
  nudgeMs: number;
};

/**
 * Starts a continuous beat on the native beat clock (no JavaScript timers:
 * the grid can't drift, and each tap is placed on the haptic engine's own
 * clock). Runs until stopBeatClock(). Haptics pause in the background and
 * come back in phase.
 */
export async function startBeatClock(options: BeatOptions): Promise<void> {
  return nativeModule.startBeatClock(options);
}

/** `count` beats then stop (guide beats). Ignored while a continuous beat runs. */
export async function playBeats(count: number, options: BeatOptions): Promise<void> {
  return nativeModule.playBeats(count, options);
}

/** New tempo (from the next beat, with no jump) and/or a new nudge. */
export async function updateBeatClock(options: { periodMs?: number; nudgeMs?: number }): Promise<void> {
  return nativeModule.updateBeatClock(options);
}

/**
 * "Tap to the beat": moves the beat so it lands on the runner's taps.
 * `tapsMs` are touch-event timestamps (`event.nativeEvent.timestamp`, the
 * same clock as hostTimeMs()). Resolves with how consistent the taps were
 * (small `spreadMs` is good), or null if there were fewer than 4 taps or
 * no beat is running.
 */
export async function alignBeatClock(tapsMs: number[], maxSpreadMs?: number): Promise<{ spreadMs: number; count: number } | null> {
  return nativeModule.alignBeatClock(tapsMs, maxSpreadMs ?? null);
}

/**
 * Puts the running beat exactly on a known grid: a beat at `beatAtMs`
 * (hostTimeMs clock), then every `periodMs`. For local files, where the
 * song's real beat positions are known. No-op when no beat is running.
 */
export async function syncBeatClock(periodMs: number, beatAtMs: number): Promise<void> {
  return nativeModule.syncBeatClock(periodMs, beatAtMs);
}

export type BeatFootfallStatus = {
  state: 'waiting' | 'acquiring' | 'locked' | 'unlockable' | 'unavailable';
  locked: boolean;
  errorMs?: number;
  syncRate?: number;
};

/**
 * Experimental: nudges the beat (never the music) by up to 3% so taps and
 * ticks land on the runner's steps, using this iPhone's accelerometer.
 */
export async function setBeatFootfallSync(enabled: boolean): Promise<void> {
  return nativeModule.setBeatFootfallSync(enabled);
}

export function addBeatFootfallListener(listener: (status: BeatFootfallStatus) => void): { remove: () => void } {
  return beatEmitter.addListener('onBeatFootfall', listener);
}

export async function stopBeatClock(): Promise<void> {
  return nativeModule.stopBeatClock();
}

export function beatClockState(): BeatClockState {
  return nativeModule.beatClockState();
}

/** The clock the beat clock runs on, in ms. Touch timestamps use the same clock. */
export function hostTimeMs(): number {
  return nativeModule.hostTimeMs();
}

export async function setKeepScreenOn(on: boolean): Promise<void> {
  return nativeModule.setKeepScreenOn(on);
}

export function isDimFlashingLightsEnabled(): boolean {
  return nativeModule.isDimFlashingLightsEnabled();
}

export async function getNotificationStatus(): Promise<NotificationStatus> {
  return nativeModule.getNotificationStatus();
}

/** iOS's one-time prompt; later calls return the existing decision. */
export async function requestNotificationPermission(): Promise<NotificationStatus> {
  return nativeModule.requestNotificationPermission();
}

/** Time-sensitive Lock Screen cue; replaces the previous one. */
export async function notifyCue(title: string, body: string): Promise<void> {
  return nativeModule.notifyCue(title, body);
}

/** A one-off notification (not a cue). Same `id` replaces the previous one. Needs permission already granted. */
export async function notify(id: string, title: string, body: string): Promise<void> {
  return nativeModule.notify(id, title, body);
}

export async function clearCueNotifications(): Promise<void> {
  return nativeModule.clearCueNotifications();
}
