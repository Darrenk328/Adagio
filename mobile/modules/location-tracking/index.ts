import { requireNativeModule, EventEmitter, type Subscription } from 'expo-modules-core';

// Thin wrapper over LocationTrackingModule.swift — see its doc comment.

export type LocationPermission = 'granted' | 'denied' | 'undetermined';

export type LocationEvent = {
  latitude: number;
  longitude: number;
  /** Unix ms. */
  timestamp: number;
  /** Horizontal accuracy, metres. */
  accuracy: number;
  /** GPS speed, m/s; absent when unknown. */
  speedMps?: number;
  /** Metres above sea level; absent when unknown. */
  altitude?: number;
  /** Filtered cumulative distance since start(), metres. */
  distanceMeters: number;
};

const nativeModule = requireNativeModule('LocationTracking');
const emitter = new EventEmitter(nativeModule);

/** Prompts for When In Use permission the first time; otherwise reports the current state. */
export async function requestPermission(): Promise<LocationPermission> {
  return nativeModule.requestPermission();
}

/** Starts tracking (resets distance). Keeps running with the phone locked. */
export async function start(): Promise<void> {
  return nativeModule.start();
}

export async function stop(): Promise<void> {
  return nativeModule.stop();
}

export function addLocationListener(listener: (event: LocationEvent) => void): Subscription {
  return emitter.addListener('onLocation', listener);
}
