import { useCallback, useEffect, useRef, useState } from 'react';
import * as AudioDucking from '../../modules/audio-ducking';
import { AppState } from 'react-native';
import { usePulseSettings, GUIDE_BEATS } from './PulseSettingsContext';
import { resolveBeat, type BeatSource } from './beat';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { useSettings } from '../settings/SettingsContext';
import * as PulseFeedback from '../../modules/pulse-feedback';
import type { NotificationStatus } from '../../modules/pulse-feedback';
import type { CoachCue } from '../cadence/cadenceCoach';

export type PulseCue = CoachCue | 'segment';

/** Where Pulse Mode cues are felt right now. */
export type CueDevice = 'watch' | 'phone' | 'off';

/** How long a watch source gets to connect before the phone asks for notification permission. */
const WATCH_GRACE_MS = 30_000;
/** Let the cue pattern finish before guide beats start. */
const GUIDE_DELAY_MS = 900;

type Params = {
  /** The workout is running (not paused, not finished). */
  active: boolean;
  targetCadence: number | undefined;
  /** Tempo of the song Adagio is playing right now, if known. */
  musicBpm?: number | null;
  /** Adagio is playing the runner's own files (their beat grid drives the beat clock). */
  localMusic?: boolean;
};

/** What the "Metronome on" indicator shows. Null when no beat is playing. */
export type MetronomeStatus = {
  mode: 'continuous' | 'guide';
  /** Beats per minute being played. */
  bpm: number;
  source: BeatSource;
  /** Where the beat is felt. */
  device: 'watch' | 'phone';
  /** "Tap to the beat" and the Timing nudge can move this beat (not on a Garmin, which keeps its own time). */
  adjustable: boolean;
} | null;

/**
 * Delivers Pulse Mode cues to exactly one device: the watch when one is
 * connected and running the workout, otherwise the phone. On the phone,
 * vibration only works with the screen on (Apple's rule), so with the
 * phone locked the cue becomes a time-sensitive notification instead —
 * permission is asked for only when Pulse Mode is on and no watch is
 * connected. Also runs the phone's metronome and keep-screen-on.
 */
/** A beat-clock restart within this long keeps the previous beat's timing. */
const CARRY_BEAT_MS = 2000;

export function usePulseFeedback({ active, targetCadence, musicBpm, localMusic }: Params) {
  const { pulse } = usePulseSettings();
  const { cadenceSource } = useSettings();
  const { watchAppRunning, sendPulseCue, setPulseBeat } = useLiveCadence();

  const usesWatch = cadenceSource === 'appleWatch' || cadenceSource === 'garmin';
  // The Adagio app must actually be running on the watch to get a cue (for
  // Garmin, a Bluetooth connection alone isn't enough).
  const watchReady = usesWatch && watchAppRunning;
  const cueDevice: CueDevice = !pulse.enabled ? 'off' : watchReady ? 'watch' : 'phone';

  const [notificationStatus, setNotificationStatus] = useState<NotificationStatus | null>(null);
  const guideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guideClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A guide burst is playing (phone) or was just asked for (watch): for the indicator. */
  const [guideUntil, setGuideUntil] = useState(0);

  // The beat to play: the target cadence, or the song's tempo (see resolveBeat).
  // An Apple Watch follows the phone's beat grid (setPulseBeat below), so it
  // can follow the music too. A Garmin runs its own beat at the target
  // cadence: it has no clock precise enough to share a grid with the phone.
  const garminBeat = watchReady && cadenceSource === 'garmin';
  const appleWatchBeat = watchReady && cadenceSource === 'appleWatch';
  const beat = resolveBeat(pulse, targetCadence, garminBeat ? null : musicBpm);
  const beatOptions = beat && {
    periodMs: beat.periodMs,
    // With a watch connected the taps are on the wrist, not the phone.
    haptic: !watchReady,
    click: pulse.metronomeSound,
    nudgeMs: pulse.timingNudgeMs,
  };
  const beatOptionsRef = useRef(beatOptions);
  beatOptionsRef.current = beatOptions;

  const deliver = useCallback(
    (cue: PulseCue, text: { title: string; body: string }) => {
      if (!pulse.enabled) return;
      if ((cue === 'faster' || cue === 'slower') && !pulse.offPaceCues) return;
      if (cue === 'onTarget' && !pulse.backOnTarget) return;

      const guideWanted = pulse.metronome === 'guide' && (cue === 'faster' || cue === 'slower') && !!targetCadence;
      const guideMs = beatOptionsRef.current ? GUIDE_BEATS * beatOptionsRef.current.periodMs : 0;

      if (watchReady) {
        // The watch plays its own guide beats after a cue (it knows the target).
        sendPulseCue(cue).catch(() => {});
        if (guideWanted) setGuideUntil(Date.now() + GUIDE_DELAY_MS + guideMs);
        return;
      }

      if (AppState.currentState === 'active') {
        PulseFeedback.play(cue).catch(() => {});
        if (guideWanted) {
          if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
          // Only the wait for the cue pattern to finish is a JS timer; the
          // beats themselves are timed natively.
          guideTimerRef.current = setTimeout(() => {
            const options = beatOptionsRef.current;
            if (options) {
              // The guide beats' click must not have the audio session released
              // under it by the spoken cue that came just before.
              if (options.click) {
                AudioDucking.setClickSounding(true);
                // One timer at a time: a second burst soon after the first must
                // not have the flag switched off under it by the first one's timer.
                if (guideClickTimerRef.current) clearTimeout(guideClickTimerRef.current);
                guideClickTimerRef.current = setTimeout(() => AudioDucking.setClickSounding(continuousClickRef.current), guideMs + 500);
              }
              PulseFeedback.playBeats(GUIDE_BEATS, options).catch(() => {});
            }
          }, GUIDE_DELAY_MS);
          setGuideUntil(Date.now() + GUIDE_DELAY_MS + guideMs);
        }
        return;
      }

      // Locked / in the background: the Lock Screen notification is the cue.
      if (notificationStatus?.status === 'granted' || notificationStatus?.status === 'provisional') {
        PulseFeedback.notifyCue(text.title, text.body).catch(() => {});
      }
    },
    [pulse, watchReady, sendPulseCue, targetCadence, notificationStatus],
  );

  // Notification permission: only for Pulse Mode runs with no watch. A
  // watch source gets a grace period to connect first (Apple Watch
  // auto-start, the Garmin prompt), so its runners never see the prompt.
  useEffect(() => {
    // No cadence source = no cues, so nothing to ask permission for.
    if (!pulse.enabled || !active || watchReady || cadenceSource === 'none') return;
    let cancelled = false;
    const ask = () => {
      PulseFeedback.requestNotificationPermission()
        .then((status) => !cancelled && setNotificationStatus(status))
        .catch(() => {});
    };
    if (!usesWatch) {
      ask();
      return () => {
        cancelled = true;
      };
    }
    const timer = setTimeout(ask, WATCH_GRACE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pulse.enabled, active, watchReady, usesWatch, cadenceSource]);

  // Phone metronome (continuous mode, no watch). It starts once and is then
  // only *updated*: a new tempo (next song, next interval segment) takes
  // over at the next beat without restarting, so the beat never jumps.
  // With an Apple Watch the phone still keeps the grid (silently, unless the
  // sound is on) and the Watch follows it; with a Garmin the phone stays out of it.
  const continuousOnPhone =
    pulse.enabled && pulse.metronome === 'continuous' && active && !garminBeat && beat != null;
  const periodMs = beat?.periodMs;
  /** The continuous beat's click is sounding (so a guide burst's timer doesn't switch the flag off under it). */
  const continuousClickRef = useRef(false);
  const carryRef = useRef<{ beatAtMs: number; periodMs: number; savedAtMs: number } | null>(null);
  useEffect(() => {
    if (!continuousOnPhone) return;
    const options = beatOptionsRef.current;
    if (options) {
      // A restart only to add or remove an output keeps the old beat's
      // timing (and any tap-to-the-beat alignment): the new clock's first
      // beat is the old clock's next one.
      const carry = carryRef.current;
      carryRef.current = null;
      const now = PulseFeedback.hostTimeMs();
      let firstBeatAtMs: number | undefined;
      if (carry && now - carry.savedAtMs < CARRY_BEAT_MS && carry.periodMs > 0) {
        firstBeatAtMs = carry.beatAtMs;
        while (firstBeatAtMs < now + 50) firstBeatAtMs += carry.periodMs;
      }
      PulseFeedback.startBeatClock(firstBeatAtMs != null ? { ...options, firstBeatAtMs } : options).catch(() => {});
    }
    // While the click is sounding, a spoken cue must not release the audio session under it.
    AudioDucking.setClickSounding(pulse.metronomeSound);
    continuousClickRef.current = pulse.metronomeSound;
    return () => {
      continuousClickRef.current = false;
      const state = PulseFeedback.beatClockState();
      carryRef.current = state.running
        ? { beatAtMs: state.nextBeatAtMs - state.nudgeMs, periodMs: state.periodMs, savedAtMs: PulseFeedback.hostTimeMs() }
        : null;
      AudioDucking.setClickSounding(false);
      PulseFeedback.stopBeatClock().catch(() => {});
    };
    // Adding or removing an output (sound, or taps moving to the watch) needs a restart.
  }, [continuousOnPhone, pulse.metronomeSound, watchReady]);
  useEffect(() => {
    if (!continuousOnPhone || periodMs == null) return;
    PulseFeedback.updateBeatClock({ periodMs, nudgeMs: pulse.timingNudgeMs }).catch(() => {});
  }, [continuousOnPhone, periodMs, pulse.timingNudgeMs]);

  // Apple Watch: hand it the phone's grid on the wall clock both share.
  // Sent again every few seconds (it is tiny) so a tap-to-the-beat
  // re-alignment, or a Watch app that just started, picks it up.
  const followOnWatch = continuousOnPhone && appleWatchBeat;
  useEffect(() => {
    if (!followOnWatch) return;
    const send = () => {
      const state = PulseFeedback.beatClockState();
      if (!state.running) return;
      const anchorEpochMs = Date.now() + (state.nextBeatAtMs - state.nudgeMs - PulseFeedback.hostTimeMs());
      setPulseBeat({ periodMs: state.periodMs, anchorEpochMs, nudgeMs: state.nudgeMs }).catch(() => {});
    };
    const first = setTimeout(send, 300); // after the clock has started or retimed
    const repeat = setInterval(send, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(repeat);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followOnWatch, periodMs, pulse.timingNudgeMs]);
  // Hand the beat back to the Watch's own clock only when following really
  // ends, not on every tempo or nudge change (that made the Watch drop to
  // its own tempo for a moment each time).
  useEffect(() => {
    if (!followOnWatch) return;
    return () => {
      setPulseBeat(null).catch(() => {});
    };
  }, [followOnWatch]);

  // Experimental footfall sync for the beat (the phone's beat only; a local-music
  // run syncs the song itself instead, see useLocalPlayback).
  const beatFootfall = continuousOnPhone && pulse.beatFootfallSync && !localMusic;
  useEffect(() => {
    if (!beatFootfall) return;
    PulseFeedback.setBeatFootfallSync(true).catch(() => {});
    return () => {
      PulseFeedback.setBeatFootfallSync(false).catch(() => {});
    };
  }, [beatFootfall]);

  // The indicator's "Guide beats" state ends by itself.
  useEffect(() => {
    if (!guideUntil) return;
    const timer = setTimeout(() => setGuideUntil(0), Math.max(0, guideUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [guideUntil]);

  const continuousOn = pulse.enabled && pulse.metronome === 'continuous' && active && beat != null;
  const metronome: MetronomeStatus = !beat
    ? null
    : continuousOn
      ? { mode: 'continuous', bpm: beat.bpm, source: beat.source, device: watchReady ? 'watch' : 'phone', adjustable: !garminBeat }
      : guideUntil && active
        ? { mode: 'guide', bpm: beat.bpm, source: beat.source, device: watchReady ? 'watch' : 'phone', adjustable: !garminBeat }
        : null;

  // Keep the screen on (armband runners without a watch).
  const keepOn = pulse.enabled && pulse.keepScreenOn && active;
  useEffect(() => {
    if (!keepOn) return;
    PulseFeedback.setKeepScreenOn(true).catch(() => {});
    return () => {
      PulseFeedback.setKeepScreenOn(false).catch(() => {});
    };
  }, [keepOn]);

  // Workout paused/ended or screen gone: no stray guide beats, no stale
  // cue left on the Lock Screen.
  useEffect(() => {
    if (active) return;
    if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
    setGuideUntil(0);
    PulseFeedback.stopBeatClock().catch(() => {});
    PulseFeedback.clearCueNotifications().catch(() => {});
  }, [active]);
  useEffect(
    () => () => {
      if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
      PulseFeedback.stopBeatClock().catch(() => {});
      PulseFeedback.clearCueNotifications().catch(() => {});
    },
    [],
  );

  return { deliver, cueDevice, notificationStatus, metronome };
}
