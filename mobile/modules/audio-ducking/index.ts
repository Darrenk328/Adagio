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
  return nativeModule.endDuck(deactivate);
}
