import { AccessibilityInfo } from 'react-native';
import * as LocalMusic from '../../modules/local-music';
import { useEffect, useRef } from 'react';
import { speakCue, stopCue } from './cueVoice';
import { coachReading, initialCoachState, resetStreaks, type CoachCue, type CoachMetric } from './cadenceCoach';
import { coachStep, initialLiveCoachState, type LiveCoachConfig } from '../coaching/liveCoach';
import { getPlaybackState, setPlaybackVolume } from '../api/client';
import * as AudioDucking from '../../modules/audio-ducking';
import * as AppleMusic from '../../modules/apple-music';
import { FEATURES } from '../featureFlags';
import type { MusicSource } from '../auth/AuthContext';
import type { CoachSettings } from '../safety/safety';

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
  /** The words to say (the activity's own wording). */
  spokenCues?: { faster: string; slower: string; onTarget?: string };
  /** Also say the "back in range" cue out loud (gentle activities: it is the kind word). */
  speakOnTarget?: boolean;
  /** How the voice speaks. Gentle activities speak a little slower. */
  voice?: { rate?: number; volume?: number };
  /** Every cue, spoken or not: Pulse Mode haptics and the on-screen cue banner. */
  onCue?: (cue: CoachCue, detail?: { signal: 'heartRate' | 'cadence' | 'pace'; text: string }) => void;
  /**
   * 2.0 smart coaching (coaching/liveCoach.ts). When given, cues come from
   * `coachStep` instead: quiet first minute, each cue at most twice until
   * back in range, and an optional heart-rate ceiling. Leave out for the
   * 1.x behaviour.
   */
  smart?: {
    /** Which of `metric` this is. */
    mode: 'cadence' | 'pace';
    sport: 'run' | 'bike';
    /** "Ease off" above this many beats per minute. null = heart rate is ignored. */
    heartRateCeiling: number | null;
    /** Latest heart rate, null when there is no (fresh) reading. */
    heartRate: number | null;
    /** Changes with every heart-rate reading. */
    heartRateKey: number;
    /**
     * Gentle activities only (safety/safety.ts): cues further apart, a
     * longer quiet start, fewer repeats, and no "quicker" cue where the
     * activity never pushes. Left out = the coach's own defaults (running).
     */
    settings?: CoachSettings;
  };
};

/** How far under the ceiling still counts as "fine" for the heart-rate signal. */
const HR_BAND_BPM = 40;

function smartConfig(metric: CoachMetric | null, smart: NonNullable<Params['smart']>): LiveCoachConfig {
  const config: LiveCoachConfig = { sport: smart.sport };
  if (smart.settings) {
    config.minGapMs = smart.settings.minGapMs;
    config.warmupMs = smart.settings.warmupMs;
    config.maxRepeats = smart.settings.maxRepeats;
    config.allowFaster = smart.settings.allowFaster;
    if (smart.settings.heartRateTexts) {
      config.texts = { 'hr.high': smart.settings.heartRateTexts.high, 'hr.inZone': smart.settings.heartRateTexts.inZone };
    }
  }
  if (metric) {
    // Pace metrics arrive negated (faster = bigger), see useWorkoutEngine.
    if (smart.mode === 'pace') config.pace = { targetSeconds: -metric.target, toleranceSeconds: metric.tolerance };
    else config.cadence = { target: metric.target, tolerance: metric.tolerance };
  }
  if (smart.heartRateCeiling != null) {
    config.heartRate = { lowBpm: smart.heartRateCeiling - HR_BAND_BPM, highBpm: smart.heartRateCeiling };
  }
  return config;
}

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
export function useCadenceNudges({ metric, readingKey, active, musicSource, accessToken, speak, spokenCues, speakOnTarget, voice, onCue, smart }: Params) {
  const liveRef = useRef(initialLiveCoachState());
  const smartOn = smart != null;
  const lastMetricRef = useRef<CoachMetric | null>(null);
  const spokenCuesRef = useRef(spokenCues);
  spokenCuesRef.current = spokenCues;
  const coachRef = useRef(initialCoachState());
  const speakingRef = useRef(false);
  // Latest callback without re-running the reading effect when it changes.
  const onCueRef = useRef(onCue);
  onCueRef.current = onCue;

  /** Smart coaching: one step with whatever is new, then show / speak the cue (if any). */
  const smartStep = (fresh: 'metric' | 'heartRate') => {
    if (!smart) return;
    // Nothing happens before the workout first runs: the quiet first minute
    // starts with the run, not when the screen opens.
    if (!active && liveRef.current.startedAtMs == null) return;
    // Remember the last target, so "no reading now" (stopped, an easy step)
    // is seen as the signal being lost and its streaks start again.
    if (metric) lastMetricRef.current = metric;
    const forConfig = metric ?? lastMetricRef.current;
    const reading =
      !active
        ? { paused: true }
        : fresh === 'heartRate'
          ? { heartRateBpm: smart.heartRateCeiling == null ? undefined : smart.heartRate }
          : smart.mode === 'pace'
            ? { paceSeconds: metric ? -metric.value : null }
            : { cadence: metric ? metric.value : null };
    const { state, cue } = coachStep(liveRef.current, reading, smartConfig(forConfig, smart), Date.now());
    liveRef.current = state;
    if (!cue) return;
    onCueRef.current?.(cue.kind, { signal: cue.signal, text: cue.text });
    const sayOnTarget = speakOnTarget === true && cue.kind === 'onTarget';
    if (speak && (cue.kind !== 'onTarget' || sayOnTarget) && !speakingRef.current) {
      // Cadence and pace keep the activity's own wording; heart rate has its own.
      const words = spokenCuesRef.current ?? { faster: 'Pick up the pace a bit.', slower: 'Ease off the pace a bit.' };
      const message =
        cue.signal === 'heartRate' ? cue.text : cue.kind === 'onTarget' ? (words.onTarget ?? cue.text) : cue.kind === 'faster' ? words.faster : words.slower;
      void speakNudge(message, musicSource, accessToken, speakingRef, voice?.rate, voice?.volume);
    }
  };

  useEffect(() => {
    if (smartOn) return smartStep('metric');
    if (!active || metric == null) {
      resetStreaks(coachRef.current);
      return;
    }

    const cue = coachReading(coachRef.current, metric.value, metric.target, metric.tolerance, Date.now());
    if (!cue) return;

    onCueRef.current?.(cue);
    if (speak && cue !== 'onTarget' && !speakingRef.current) {
      const words = spokenCuesRef.current ?? { faster: 'Pick up the pace a bit.', slower: 'Ease off the pace a bit.' };
      const message = cue === 'faster' ? words.faster : words.slower;
      void speakNudge(message, musicSource, accessToken, speakingRef, undefined, voice?.volume);
    }
    // Keyed on readingKey, not just the value: a runner holding a steady
    // off-target cadence sends the same number reading after reading, and
    // every one of those has to count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingKey, metric?.target, metric?.tolerance, metric == null, active, smartOn]);

  // Heart rate has its own readings (a strap sends about one a second).
  useEffect(() => {
    if (smartOn) smartStep('heartRate');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // Also when the reading goes stale (strap dropped): the coach must hear the loss.
  }, [smart?.heartRateKey, smart?.heartRate == null, smartOn]);

  // If the workout stops being active mid-cue (paused, ended, screen torn
  // down), cut the cue off rather than let it finish talking over a
  // workout the user has already paused. onStopped then un-ducks.
  useEffect(() => {
    if (!active) stopCue();
  }, [active]);

  return {
    /** Says one short line the same way a cue is said (quietening the music). Used for kind words in gentle sessions. */
    say: (message: string) => {
      if (!speak || !active || speakingRef.current) return;
      void speakNudge(message, musicSource, accessToken, speakingRef, voice?.rate, voice?.volume);
    },
  };
}

async function speakNudge(
  message: string,
  musicSource: MusicSource,
  accessToken: string | null,
  speakingRef: React.MutableRefObject<boolean>,
  rate?: number,
  volume?: number,
): Promise<void> {
  // With VoiceOver on, the cue banner is already announced by VoiceOver
  // (CueBannerView). Speaking it in our own voice as well said every cue twice.
  if (await AccessibilityInfo.isScreenReaderEnabled().catch(() => false)) return;
  speakingRef.current = true;

  // Our own files: Adagio is the music player, so it lowers its own volume
  // for the cue. (Asking iOS to "duck others" would reconfigure the audio
  // session under our player and interrupt the song.)
  if (musicSource === 'local') {
    await LocalMusic.setVolume(0.25).catch(() => {});
    const restoreLocal = () => {
      speakingRef.current = false;
      LocalMusic.setVolume(1).catch(() => {});
    };
    speakCue(message, { rate, volume, onEnd: restoreLocal });
    return;
  }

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

  speakCue(message, { rate, volume, onEnd: restore });
}
