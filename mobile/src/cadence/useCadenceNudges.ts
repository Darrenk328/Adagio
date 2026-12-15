import { useEffect, useRef } from 'react';
import * as Speech from 'expo-speech';
import { coachReading, initialCoachState, resetStreaks, type CoachCue, type CoachMetric } from './cadenceCoach';
import { getPlaybackState, setPlaybackVolume } from '../api/client';
import * as AudioDucking from '../../modules/audio-ducking';
import * as AppleMusic from '../../modules/apple-music';
import { FEATURES } from '../featureFlags';
import type { MusicSource } from '../auth/AuthContext';

const DUCK_VOLUME_PERCENT = 25;

type Params = {
  /** The latest reading against its target: cadence, or pace for "By pace"
   * workouts (see useWorkoutEngine). null = no usable reading right now
   * (no data, standing still, no target), which resets the streaks. */
  metric: CoachMetric | null;
  /** Changes with every new reading, so a steady unchanged value still counts. */
  readingKey: number | string;
  /** Running, source ready, and the workout isn't already finished — the
   * single gate that must be false to guarantee a cue never fires while
   * paused. */
  active: boolean;
  musicSource: MusicSource;
  /** Spotify only; used for the remote-device volume fallback. */
  accessToken: string | null;
  /** Speak speed up / slow down cues. False in Pulse Mode unless the runner turned spoken cues on. */
  speak: boolean;
  /** Every cue, spoken or not: Pulse Mode haptics and the on-screen cue banner. */
  onCue?: (cue: CoachCue) => void;
};

/**
 * Coaching cues when live cadence (or pace, for "By pace" workouts) drifts outside the target ± tolerance
 * range for several consecutive readings while a workout is actively
 * running, and a "back on target" cue once the runner returns. The
 * decisions come from cadenceCoach.ts; this hook feeds it readings and
 * hands each cue to `onCue`, and (when `speak`) says "pick up / ease off
 * the pace" out loud. Works with any cadence source and music source,
 * including none.
 *
 * Spoken cues quieten the music (see speakNudge for how, per source):
 * - Spotify on this phone, or Apple Music: the app's audio session ducks it.
 * - Spotify on another device: Spotify Connect volume, since the phone
 *   can't duck audio it isn't playing.
 * - Apple Music with FEATURES.appleMusicNudgeDucking === 'pause': paused
 *   for the cue instead.
 * Ducking is best-effort: if it fails, the cue still speaks.
 */
export function useCadenceNudges({ metric, readingKey, active, musicSource, accessToken, speak, onCue }: Params) {
  const coachRef = useRef(initialCoachState());
  const speakingRef = useRef(false);
  // Latest callback without re-running the reading effect when it changes.
  const onCueRef = useRef(onCue);
  onCueRef.current = onCue;

  useEffect(() => {
    if (!active || metric == null) {
      resetStreaks(coachRef.current);
      return;
    }

    const cue = coachReading(coachRef.current, metric.value, metric.target, metric.tolerance, Date.now());
    if (!cue) return;

    onCueRef.current?.(cue);
    if (speak && cue !== 'onTarget' && !speakingRef.current) {
      const message = cue === 'faster' ? 'Pick up the pace a bit.' : 'Ease off the pace a bit.';
      void speakNudge(message, musicSource, accessToken, speakingRef);
    }
    // Keyed on readingKey, not just the value: a runner holding a steady
    // off-target cadence sends the same number reading after reading, and
    // every one of those has to count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingKey, metric?.target, metric?.tolerance, metric == null, active]);

  // If the workout stops being active mid-cue (paused, ended, screen torn
  // down), cut the cue off rather than let it finish talking over a
  // workout the user has already paused. onStopped then un-ducks.
  useEffect(() => {
    if (!active) Speech.stop();
  }, [active]);
}

async function speakNudge(
  message: string,
  musicSource: MusicSource,
  accessToken: string | null,
  speakingRef: React.MutableRefObject<boolean>,
): Promise<void> {
  speakingRef.current = true;

  // 1. Audio session: ducks other apps' audio and lets the cue play on
  //    silent. Also tells us whether the music is coming out of this phone.
  let otherAudioPlaying = false;
  let sessionActive = false;
  try {
    ({ otherAudioPlaying } = await AudioDucking.beginDuck());
    sessionActive = true;
  } catch (err) {
    console.warn('[nudges] beginDuck failed:', err);
  }

  // 2. Source-specific extras.
  let restoreVolumeTo: number | null = null;
  let pausedAppleMusic = false;
  if (musicSource === 'spotify' && !otherAudioPlaying && accessToken) {
    // Nothing is playing on the phone, so Spotify (if playing) is on
    // another device: lower it there via Spotify Connect.
    try {
      const state = await getPlaybackState(accessToken);
      if (state?.isPlaying && state.device?.volumePercent != null) {
        restoreVolumeTo = state.device.volumePercent;
        await setPlaybackVolume(accessToken, DUCK_VOLUME_PERCENT);
      }
    } catch {
      // Best-effort; the cue still speaks.
    }
  } else if (musicSource === 'appleMusic' && FEATURES.appleMusicNudgeDucking === 'pause') {
    try {
      AppleMusic.pause();
      pausedAppleMusic = true;
    } catch {
      // Best-effort.
    }
  }

  // 3. Undo everything once the cue ends, however it ends.
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    speakingRef.current = false;
    if (restoreVolumeTo != null && accessToken) {
      setPlaybackVolume(accessToken, restoreVolumeTo).catch(() => {});
    }
    if (pausedAppleMusic) {
      AppleMusic.resume().catch((err) => console.warn('[nudges] Apple Music resume failed:', err));
    }
    if (sessionActive) {
      // Small delay: the synthesizer can still be holding audio I/O right
      // at onDone, and deactivating then fails (endDuck retries once too).
      // Apple Music still playing (duckOthers mode) is this app's own audio,
      // so the session must stay active under it.
      const ownMusicPlaying = musicSource === 'appleMusic' && !pausedAppleMusic;
      setTimeout(() => void AudioDucking.endDuck(!ownMusicPlaying), 250);
    }
  };

  Speech.speak(message, {
    onDone: restore,
    onStopped: restore,
    onError: restore,
  });
}
