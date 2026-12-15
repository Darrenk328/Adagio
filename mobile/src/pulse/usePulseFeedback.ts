import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { usePulseSettings, beatIntervalMs, GUIDE_BEATS } from './PulseSettingsContext';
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
};

/**
 * Delivers Pulse Mode cues to exactly one device: the watch when one is
 * connected and running the workout, otherwise the phone. On the phone,
 * vibration only works with the screen on (Apple's rule), so with the
 * phone locked the cue becomes a time-sensitive notification instead —
 * permission is asked for only when Pulse Mode is on and no watch is
 * connected. Also runs the phone's metronome and keep-screen-on.
 */
export function usePulseFeedback({ active, targetCadence }: Params) {
  const { pulse } = usePulseSettings();
  const { cadenceSource } = useSettings();
  const { watchAppRunning, sendPulseCue } = useLiveCadence();

  const usesWatch = cadenceSource === 'appleWatch' || cadenceSource === 'garmin';
  // The Adagio app must actually be running on the watch to get a cue (for
  // Garmin, a Bluetooth connection alone isn't enough).
  const watchReady = usesWatch && watchAppRunning;
  const cueDevice: CueDevice = !pulse.enabled ? 'off' : watchReady ? 'watch' : 'phone';

  const [notificationStatus, setNotificationStatus] = useState<NotificationStatus | null>(null);
  const guideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const deliver = useCallback(
    (cue: PulseCue, text: { title: string; body: string }) => {
      if (!pulse.enabled) return;
      if ((cue === 'faster' || cue === 'slower') && !pulse.offPaceCues) return;
      if (cue === 'onTarget' && !pulse.backOnTarget) return;

      if (watchReady) {
        // The watch plays its own guide beats after a cue (it knows the target).
        sendPulseCue(cue).catch(() => {});
        return;
      }

      if (AppState.currentState === 'active') {
        PulseFeedback.play(cue).catch(() => {});
        if (pulse.metronome === 'guide' && (cue === 'faster' || cue === 'slower') && targetCadence) {
          if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
          const interval = beatIntervalMs(targetCadence, pulse.metronomeEveryStep);
          guideTimerRef.current = setTimeout(() => {
            PulseFeedback.playBeats(GUIDE_BEATS, interval).catch(() => {});
          }, GUIDE_DELAY_MS);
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

  // Phone metronome (continuous mode, no watch). The native timer pauses
  // itself while the phone is locked — vibration can't play then anyway.
  const continuousInterval =
    pulse.enabled && pulse.metronome === 'continuous' && active && !watchReady && targetCadence
      ? beatIntervalMs(targetCadence, pulse.metronomeEveryStep)
      : null;
  useEffect(() => {
    if (continuousInterval == null) return;
    PulseFeedback.startMetronome(continuousInterval).catch(() => {});
    return () => {
      PulseFeedback.stopMetronome().catch(() => {});
    };
  }, [continuousInterval]);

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
    PulseFeedback.stopMetronome().catch(() => {});
    PulseFeedback.clearCueNotifications().catch(() => {});
  }, [active]);
  useEffect(
    () => () => {
      if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
      PulseFeedback.stopMetronome().catch(() => {});
      PulseFeedback.clearCueNotifications().catch(() => {});
    },
    [],
  );

  return { deliver, cueDevice, notificationStatus };
}
