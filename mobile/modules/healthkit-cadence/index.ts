import { requireNativeModule, EventEmitter, type Subscription } from 'expo-modules-core';

// Thin wrapper, matching modules/garmin-cadence/index.ts's style. See
// HealthKitCadenceModule.swift's doc comment for the important caveat:
// this is cadence ESTIMATED from the iPhone's own sensors via an
// HKWorkoutSession, not genuine Apple Watch telemetry.

export type TrackingStatus = 'idle' | 'tracking' | 'stopped' | 'error' | 'unavailable';

export type StatusEvent = { status: TrackingStatus; error?: string };
export type CadenceEvent = {
  cadence: number;
  /** Apple Watch only: cumulative steps this workout. */
  steps?: number;
  /** Apple Watch only: most recent running speed, m/s (convert to pace in the runner's unit). */
  speedMps?: number;
  /** Apple Watch only: cumulative distance this workout, metres. */
  distanceMeters?: number;
};

const nativeModule = requireNativeModule('HealthKitCadenceModule');
const emitter = new EventEmitter(nativeModule);

export function isHealthDataAvailable(): boolean {
  return nativeModule.isHealthDataAvailable();
}

/** Shows the system HealthKit permission prompt. Read-grant status is never revealed by the OS. */
export async function requestAuthorization(): Promise<void> {
  return nativeModule.requestAuthorization();
}

/** Starts an iPhone-owned running workout session and begins estimating cadence from it. */
export async function start(): Promise<void> {
  return nativeModule.start();
}

/** Ends the workout session. Safe to call when not tracking. */
export async function stop(): Promise<void> {
  return nativeModule.stop();
}

/**
 * Tells a mirrored Apple Watch session the current target (so the Watch can
 * show live-vs-target itself). Cheap; no-op when no Watch session is active.
 * Pass `null` when the workout ends.
 */
export type PaceUnit = 'mi' | 'km';

export type TargetPaceOptions = {
  /** Distance unit the runner chose for pace display. Defaults to miles on the Watch. */
  paceUnit?: PaceUnit;
  /** Their typed target pace, in seconds per paceUnit — only for "By pace" setups. */
  targetPaceSeconds?: number;
};

export async function setTargetCadence(
  target: number | null,
  tolerance: number,
  options: TargetPaceOptions = {},
): Promise<void> {
  return nativeModule.setTargetCadence(target, tolerance, options.paceUnit ?? null, options.targetPaceSeconds ?? null);
}

export type WatchStatus = {
  /** false on iPads etc. where WatchConnectivity doesn't exist. */
  supported: boolean;
  paired: boolean;
  /** Whether the Adagio Watch app is installed on the paired Watch. */
  appInstalled: boolean;
};

/** Whether an Apple Watch is paired and has the Adagio Watch app. Never rejects. */
export async function getWatchStatus(): Promise<WatchStatus> {
  return nativeModule.getWatchStatus();
}

/**
 * Launches the Adagio Watch app with a running-workout configuration so it
 * starts (and mirrors) a session without the runner touching the Watch.
 * Resolves once the launch is accepted; the session itself arrives via
 * onStatusChanged 'tracking' shortly after. Rejects if the Watch can't be
 * reached or doesn't have the app.
 */
export async function startWatchWorkout(): Promise<void> {
  return nativeModule.startWatchWorkout();
}

/** Re-arms mirrored-session observation and re-reports status; returns the Watch status. */
export async function reconnectWatch(): Promise<WatchStatus> {
  return nativeModule.reconnectWatch();
}

/** Pulse Mode settings the watch needs (re-sent with each target update). */
export type WatchPulseConfig = {
  enabled: boolean;
  metronome: 'off' | 'guide' | 'continuous';
  everyStep: boolean;
  visuals: boolean;
  backOnTarget: boolean;
  /** The phone's beat grid for the Watch's metronome to follow, or null/absent
   * for the Watch's own beat at the target cadence. Older Watch apps ignore it. */
  beat?: { periodMs: number; anchorEpochMs: number; nudgeMs: number } | null;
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

/** Asks a mirrored Apple Watch session to end. No-op when none is active. */
export async function endWatchWorkout(): Promise<void> {
  return nativeModule.endWatchWorkout();
}

/** One lap (one pool length) of a swim. */
export type SwimLapDetail = { durationSec: number; strokes: number };

/**
 * A swim finished on the Apple Watch. The swim runs on the Watch alone (the
 * phone can't come to the pool); the Watch sends this afterwards and it
 * arrives whenever the phone and Watch are next in reach of each other.
 * `startedAtMs` identifies the swim: use it to avoid saving one twice.
 */
export type SwimSummary = {
  /** Milliseconds since 1970. */
  startedAtMs: number;
  /** Workout time, not counting pauses. */
  durationSec: number;
  /** Time actually swimming (rests at the wall left out). */
  swimmingSec: number;
  location: 'pool' | 'openWater';
  /** null for open water. 25 yd pools arrive as 22.86. */
  poolLengthMeters: number | null;
  laps: number;
  /** Pool: laps x pool length. Open water: as measured by the Watch. */
  distanceMeters: number;
  /** Strokes of the arm wearing the Watch (how Apple Watch counts). */
  strokes: number;
  /** Average while swimming; null when there was too little swimming to say. */
  avgStrokesPerMin: number | null;
  /** null when the swimmer chose "no target, just count". */
  targetStrokesPerMin: number | null;
  lapDetails: SwimLapDetail[];
};

/**
 * Called with each swim summary as the Watch delivers it. Once the listener
 * has run without throwing, the summary is marked as taken, so
 * consumePendingSwimSummaries() won't return it again.
 */
export function addSwimSummaryListener(listener: (summary: SwimSummary) => void): Subscription {
  return emitter.addListener('onSwimSummary', (summary: SwimSummary) => {
    listener(summary);
    // Not reached if the listener throws: the summary then stays pending.
    Promise.resolve(nativeModule.acknowledgeSwimSummary(summary.startedAtMs)).catch(() => {});
  });
}

/**
 * Swim summaries that arrived while nothing was listening (the app was
 * closed or in the background, or no screen had subscribed yet). Returns
 * them oldest first and forgets them: call it once the app is ready to
 * save them. Subscribe with addSwimSummaryListener first, then call this,
 * and skip any startedAtMs already saved.
 */
export async function consumePendingSwimSummaries(): Promise<SwimSummary[]> {
  return nativeModule.consumePendingSwimSummaries();
}

export function addStatusListener(listener: (event: StatusEvent) => void): Subscription {
  return emitter.addListener('onStatusChanged', listener);
}

export function addCadenceListener(listener: (event: CadenceEvent) => void): Subscription {
  return emitter.addListener('onCadenceReceived', listener);
}
