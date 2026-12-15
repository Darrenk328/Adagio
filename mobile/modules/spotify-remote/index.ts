import { requireNativeModule, EventEmitter, type Subscription } from 'expo-modules-core';

// Thin wrapper over SpotifyRemoteModule.swift — see its doc comment for
// why this exists (waking a Spotify app that isn't running).

const nativeModule = requireNativeModule('SpotifyRemote');
const emitter = new EventEmitter(nativeModule);

/**
 * Opens Spotify, starts `uri` playing, and returns to Adagio. Resolves
 * true once iOS has been asked to open Spotify, false when Spotify isn't
 * installed. Playback becomes controllable via the Web API shortly after
 * Spotify bounces back (see addReturnListener).
 */
export async function wakeAndPlay(uri: string, clientId: string, redirectUri: string): Promise<boolean> {
  return nativeModule.wakeAndPlay(uri, clientId, redirectUri);
}

export function addReturnListener(listener: (event: { error: string | null }) => void): Subscription {
  return emitter.addListener('onReturnedFromSpotify', listener);
}
