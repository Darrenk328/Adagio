import { EventEmitter, requireOptionalNativeModule, type Subscription } from 'expo-modules-core';

// Thin wrapper over LocalMusicModule.swift: your own audio files, analysed
// and played on the phone. See that file's doc comment.

export type LocalTrack = {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  /** Beats per minute; missing until analysis finishes. */
  bpm?: number;
  /** Seconds from the start of the file to the first beat. */
  firstBeatSec?: number;
  /** 0–1: how sure the beat detector is. */
  confidence?: number;
  /** Other tempos it might be (half, double). */
  alternatives: number[];
  /** The runner set the tempo by hand. */
  bpmIsManual: boolean;
  analysed: boolean;
};

export type LocalPlayback = {
  trackId?: string;
  isPlaying: boolean;
  queueIndex: number;
  queueLength: number;
  /** Current speed: baseRate × footfall sync's correction. */
  rate: number;
  baseRate: number;
  positionSec: number;
  /** Time between beats as heard right now, in ms. */
  beatPeriodMs?: number;
  /** Host time (PulseFeedback.hostTimeMs clock) of the next beat. */
  nextBeatAtHostMs?: number;
  /** That beat's number in the song (0 = its first beat). */
  nextBeatIndex?: number;
};

export type FootfallStatus = {
  state: 'waiting' | 'acquiring' | 'locked' | 'unlockable' | 'unavailable';
  locked: boolean;
  /** Foot minus beat, smoothed, in ms. */
  errorMs?: number;
  /** The ±3% speed correction in use (1 = none). */
  syncRate?: number;
  /** Cadence seen by the phone's accelerometer, steps per minute. */
  cadence?: number;
  stepsPerBeat?: number;
};

const nativeModule = requireOptionalNativeModule('LocalMusic');
const emitter = nativeModule ? new EventEmitter(nativeModule) : null;

/** False in a build made before this module existed (or on Android). */
export function isAvailable(): boolean {
  return nativeModule != null;
}

function need() {
  if (!nativeModule) throw new Error('Local music is not available in this build.');
  return nativeModule;
}

/** Opens the file picker and imports the chosen audio files. [] if cancelled. */
export async function pickAndImport(): Promise<LocalTrack[]> {
  return need().pickAndImport();
}

/** Opens the file picker for one CSV or text file. Null if cancelled. */
export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  return need().pickTextFile();
}

export async function listTracks(): Promise<LocalTrack[]> {
  return nativeModule ? nativeModule.listTracks() : [];
}

export async function removeTrack(id: string): Promise<void> {
  return need().removeTrack(id);
}

/** Sets a song's tempo by hand; null goes back to automatic analysis. */
export async function setManualBpm(id: string, bpm: number | null): Promise<LocalTrack | null> {
  return need().setManualBpm(id, bpm);
}

export async function analysePending(): Promise<void> {
  return nativeModule?.analysePending();
}

export async function storageBytes(): Promise<number> {
  return nativeModule ? nativeModule.storageBytes() : 0;
}

/** Plays tracks in order at `baseRate` (target cadence ÷ song tempo; limited to 0.85–1.15). */
export async function play(
  ids: string[],
  baseRate?: number,
  /** With these, each song starts at its own exact speed and its beat grid is at the matched tempo. */
  matched?: { effectiveBpms: number[]; targetCadence: number },
): Promise<void> {
  return need().play(ids, baseRate ?? null, matched?.effectiveBpms ?? null, matched?.targetCadence ?? null);
}
/** The cadence the songs are matched to changed (an interval step). */
export async function setTargetCadence(cadence: number | null): Promise<void> {
  return nativeModule?.setTargetCadence(cadence);
}
export async function pause(): Promise<void> {
  return nativeModule?.pause();
}
export async function resume(): Promise<void> {
  return nativeModule?.resume();
}
export async function skipToNext(): Promise<void> {
  return nativeModule?.skipToNext();
}
export async function stop(): Promise<void> {
  return nativeModule?.stop();
}
export async function setBaseRate(rate: number): Promise<void> {
  return nativeModule?.setBaseRate(rate);
}
/** 0–1. Lower the music under a spoken cue, then restore it. */
export async function setVolume(volume: number): Promise<void> {
  return nativeModule?.setVolume(volume);
}
/** Experimental: nudge the speed within ±3% so beats land on your steps. */
export async function setFootfallSync(enabled: boolean): Promise<void> {
  return nativeModule?.setFootfallSync(enabled);
}
export async function getPlayback(): Promise<LocalPlayback | null> {
  return nativeModule ? nativeModule.getPlayback() : null;
}

const none: Subscription = { remove() {} };

export function addTrackUpdatedListener(listener: (track: LocalTrack) => void): Subscription {
  return emitter ? emitter.addListener('onTrackUpdated', listener) : none;
}
export function addPlaybackListener(listener: (playback: LocalPlayback) => void): Subscription {
  return emitter ? emitter.addListener('onPlayback', listener) : none;
}
export function addQueueFinishedListener(listener: () => void): Subscription {
  return emitter ? emitter.addListener('onQueueFinished', listener) : none;
}
export function addFootfallListener(listener: (status: FootfallStatus) => void): Subscription {
  return emitter ? emitter.addListener('onFootfall', listener) : none;
}

/** One second of raw accelerometer readings (25 a second). `t` is in seconds; x, y, z are in g. */
export type MotionBatch = { t: number[]; x: number[]; y: number[]; z: number[] };

/**
 * Starts the accelerometer stream used by the phone-on-leg pedal estimate.
 * False when there is no accelerometer (the simulator) or the build is older.
 */
export async function startMotionSamples(): Promise<boolean> {
  if (!nativeModule?.startMotionSamples) return false;
  return (await nativeModule.startMotionSamples()) === true;
}
export async function stopMotionSamples(): Promise<void> {
  return nativeModule?.stopMotionSamples?.();
}
export function addMotionSamplesListener(listener: (batch: MotionBatch) => void): Subscription {
  return emitter ? emitter.addListener('onMotionSamples', listener) : none;
}
