import { requireNativeModule } from 'expo-modules-core';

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

/** Continuous beat every `intervalMs` until stopMetronome(). Pauses itself in the background. */
export async function startMetronome(intervalMs: number): Promise<void> {
  return nativeModule.startMetronome(Math.round(intervalMs));
}

/** `count` beats then stop (guide beats). Ignored while a continuous metronome runs. */
export async function playBeats(count: number, intervalMs: number): Promise<void> {
  return nativeModule.playBeats(count, Math.round(intervalMs));
}

export async function stopMetronome(): Promise<void> {
  return nativeModule.stopMetronome();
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
