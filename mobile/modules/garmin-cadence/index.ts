import { requireNativeModule, EventEmitter, type Subscription } from 'expo-modules-core';

// Kept as a thin wrapper over the native module — no React here on
// purpose. See src/cadence/LiveCadenceContext.tsx for the
// React-facing hook that actually consumes this, matching where the
// rest of this app's contexts (auth/, settings/, workout/) live.

export type ConnectionStatus =
  | 'needsGCM'
  | 'opening'
  | 'found'
  | 'connected'
  | 'ready'
  | 'notConnected'
  | 'bluetoothNotReady'
  | 'notFound'
  | 'invalidDevice'
  | 'noDeviceReturned'
  | 'unknown';

export type ConnectionStatusEvent = { status: ConnectionStatus; deviceName?: string };
export type CadenceEvent = {
  /** Missing until the watch has a reading (Garmin reports none while standing). */
  cadence?: number;
  /** Current speed, m/s — from watch builds that send a full payload. */
  speedMps?: number;
  /** Distance so far this activity, metres. */
  distanceMeters?: number;
};

const nativeModule = requireNativeModule('GarminCadenceModule');
const emitter = new EventEmitter(nativeModule);

export type GarminWatchAppStatus = {
  /** Whether a watch has been picked (this launch or a previous one). */
  hasDevice: boolean;
  deviceName?: string;
  connected?: boolean;
  /** Whether the Adagio Connect IQ app is on the watch; null when it can't be checked (watch not connected). */
  installed?: boolean | null;
};

/**
 * Result of asking the watch to open the Adagio app:
 * - promptShown: the watch is showing "open Adagio?" — the runner taps once
 * - alreadyRunning: nothing to do, it's already open
 * - notInstalled / noDevice / notConnected / promptNotShown / failed: see LiveCadenceContext for the copy
 */
export type OpenWatchAppResult =
  | 'promptShown'
  | 'alreadyRunning'
  | 'notInstalled'
  | 'noDevice'
  | 'notConnected'
  | 'promptNotShown'
  | 'failed';

/** Whether a watch is remembered and whether Adagio is installed on it. Never rejects. */
export async function getWatchAppStatus(): Promise<GarminWatchAppStatus> {
  return nativeModule.getWatchAppStatus();
}

/**
 * Asks the watch to open the Adagio app, which starts its recording
 * session immediately. Garmin never launches an app silently — the watch
 * shows a one-tap confirmation prompt.
 */
export async function openWatchApp(): Promise<OpenWatchAppResult> {
  return nativeModule.openWatchApp();
}

/**
 * Sends the workout setup to the watch so it can show target, off-pace
 * delta and pace in the runner's unit. Pass a null target when the
 * workout ends. Re-sent automatically if the watch app opens later.
 */
export async function setTargetCadence(
  target: number | null,
  tolerance: number,
  paceUnit: 'mi' | 'km' | null,
  targetPaceSeconds: number | null,
): Promise<void> {
  return nativeModule.setTargetCadence(target, tolerance, paceUnit, targetPaceSeconds);
}

/** Pulse Mode settings the watch needs (re-sent with each target update). */
export type WatchPulseConfig = {
  enabled: boolean;
  metronome: 'off' | 'guide' | 'continuous';
  everyStep: boolean;
  visuals: boolean;
  backOnTarget: boolean;
};

export async function setPulseConfig(config: WatchPulseConfig): Promise<void> {
  return nativeModule.setPulseConfig(config);
}

/**
 * One Pulse Mode cue for the watch to play: 'faster' | 'slower' |
 * 'onTarget' | 'segment', or 'test:<pattern>' from the onboarding.
 */
export async function sendPulseCue(cue: string): Promise<void> {
  return nativeModule.sendPulseCue(cue);
}

/** Tells the watch app to save its recording and close. */
export async function stopWatchWorkout(): Promise<void> {
  return nativeModule.stopWatchWorkout();
}

/** Launches Garmin Connect Mobile's device picker. */
export function findDevice(): void {
  nativeModule.findDevice();
}

export function addConnectionStatusListener(
  listener: (event: ConnectionStatusEvent) => void,
): Subscription {
  return emitter.addListener('onConnectionStatusChanged', listener);
}

/** A run started or ended on the watch itself (see garmin-watch AdagioApp.mc). */
export type WatchEvent =
  | { event: 'started' }
  | {
      event: 'ended';
      saved: boolean | null;
      /** 'save' / 'discard' from the watch's End menu; 'short' = Back in the first minute. */
      reason: 'save' | 'discard' | 'short' | null;
    };

export function addWatchEventListener(listener: (event: WatchEvent) => void): Subscription {
  return emitter.addListener('onWatchEvent', listener);
}

export function addCadenceListener(listener: (event: CadenceEvent) => void): Subscription {
  return emitter.addListener('onCadenceReceived', listener);
}

/**
 * A pool swim finished on the Garmin (2.0). Numbers as the watch sent
 * them; null where it had none. `startedAtSec` is seconds since 1970 and
 * identifies the swim.
 */
export type GarminSwimSummary = {
  startedAtSec: number | null;
  durationSec: number | null;
  poolLengthMeters: number | null;
  laps: number | null;
  distanceMeters: number | null;
  strokes: number | null;
  avgStrokesPerMin: number | null;
  targetStrokesPerMin: number | null;
};

export function addSwimSummaryListener(listener: (summary: GarminSwimSummary) => void): Subscription {
  return emitter.addListener('onSwimSummary', listener);
}
