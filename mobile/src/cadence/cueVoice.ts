import * as Speech from 'expo-speech';
import * as AudioDucking from '../../modules/audio-ducking';
import { usesOwnVoice } from './cueVolume';

export type CueVoiceOptions = {
  /** 1 = normal speed. */
  rate?: number;
  /** 0 to 1; undefined or 1 = full (the standard voice, as in 1.x). */
  volume?: number;
  /** Called once, however the cue ends (finished, stopped, or failed). */
  onEnd?: () => void;
};

/** Speaks one cue. Quieter-than-full cues use Adagio's own voice, which has a loudness. */
export function speakCue(message: string, { rate, volume, onEnd }: CueVoiceOptions = {}): void {
  let available = false;
  try {
    available = AudioDucking.canSpeakAtVolume();
  } catch {
    available = false;
  }
  if (usesOwnVoice(volume, available)) {
    const end = () => onEnd?.();
    AudioDucking.speak(message, rate ?? 1, volume as number).then(end, end);
    return;
  }
  Speech.speak(message, { rate, onDone: onEnd, onStopped: onEnd, onError: onEnd });
}

/** Stops whatever cue is being spoken, by either voice. */
export function stopCue(): void {
  Speech.stop();
  try {
    if (AudioDucking.canSpeakAtVolume()) AudioDucking.stopSpeaking().catch(() => {});
  } catch {
    // No own voice in this build.
  }
}
