import { requireNativeModule } from 'expo-modules-core';

// Thin wrapper over AudioDuckingModule.swift — see its doc comment.

const nativeModule = requireNativeModule('AudioDucking');

/**
 * Configure + activate the audio session for a voice cue: other apps' music
 * is ducked and the cue plays even on silent. `otherAudioPlaying` is whether
 * any other app was playing audio on this phone just before.
 */
export async function beginDuck(): Promise<{ otherAudioPlaying: boolean }> {
  return nativeModule.beginDuck();
}

/**
 * Undo beginDuck. With `deactivate` (default), the session is released so
 * other apps' audio returns to full volume. Pass false while this app's own
 * music (Apple Music) is still playing. Never rejects.
 */
export async function endDuck(deactivate = true): Promise<void> {
  return nativeModule.endDuck(deactivate, keepMixing);
}

let keepMixing = false;

/**
 * Tell the ducking code that the metronome click is sounding through this
 * app's audio engine. While it is, the end of a spoken cue leaves the audio
 * session active and mixing (see AudioDuckingModule.swift) instead of
 * releasing it, which would cut the click.
 */
export function setClickSounding(on: boolean): void {
  keepMixing = on;
}

/** False in a build made before the voice-loudness setting existed. */
export function canSpeakAtVolume(): boolean {
  return typeof nativeModule.speak === 'function';
}

/**
 * Speaks one cue at its own loudness (0.05 to 1), independent of the music.
 * `rate` is in expo-speech's terms (1 = normal). Resolves when the cue has
 * finished or was stopped.
 */
export async function speak(text: string, rate: number, volume: number): Promise<void> {
  return nativeModule.speak(text, rate, volume);
}

export async function stopSpeaking(): Promise<void> {
  return nativeModule.stopSpeaking();
}
