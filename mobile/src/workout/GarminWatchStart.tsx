import { useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import * as GarminCadence from '../../modules/garmin-cadence';
import * as PulseFeedback from '../../modules/pulse-feedback';
import { useSettings } from '../settings/SettingsContext';
import { useAuth } from '../auth/AuthContext';
import { useWorkoutSession } from './WorkoutSessionContext';
import { navigationRef } from '../navigation/navigationRef';

/** No watch messages for this long = that watch run is over; the next one prompts again. */
const WATCH_RUN_GAP_MS = 2 * 60 * 1000;
const NOTIFICATION_ID = 'adagio.garmin.started';

/**
 * Runner started Adagio on their Garmin first, with no workout running on
 * the phone: ask them on the phone to set one up (their choice:
 * 2026-10-18, "ask me on the phone"). Adagio on screen: a prompt.
 * Backgrounded / locked: a notification, and the prompt when they come back.
 *
 * Triggers on the watch's {"event": "started"} message, or, if that was
 * missed, on its regular updates arriving while no workout is running.
 * The workout they then start sends its target to the already-recording
 * watch as usual. Renders nothing.
 */
export default function GarminWatchStart() {
  const { cadenceSource } = useSettings();
  const { musicSource } = useAuth();
  const { workoutActive } = useWorkoutSession();

  const workoutActiveRef = useRef(workoutActive);
  workoutActiveRef.current = workoutActive;
  // When a phone workout last ended: the watch's last update can trail in
  // just after (phone ended it, watch closing), which mustn't prompt.
  const lastActiveAtRef = useRef(0);
  useEffect(() => {
    if (!workoutActive) lastActiveAtRef.current = Date.now();
  }, [workoutActive]);
  const musicFreeRef = useRef(musicSource === 'none');
  musicFreeRef.current = musicSource === 'none';

  // One prompt per watch run.
  const promptedRef = useRef(false);
  const pendingRef = useRef(false);
  const pendingAtRef = useRef(0);
  const lastMessageAtRef = useRef(0);

  useEffect(() => {
    if (cadenceSource !== 'garmin') return;

    const showPrompt = () => {
      pendingRef.current = false;
      Alert.alert(
        'Garmin run started',
        'Your watch is already recording. Set up music and a target on your phone?',
        [
          { text: 'Not now', style: 'cancel' },
          {
            text: 'Set up',
            onPress: () => {
              if (!navigationRef.isReady()) return;
              // Already part-way through setting one up: just go back to it.
              const current = navigationRef.getCurrentRoute()?.name;
              if (current && ['PlaylistTracks', 'WorkoutSetup', 'Results'].includes(current)) return;
              // @ts-expect-error nested navigator params aren't typed on the untyped ref
              navigationRef.navigate('Workout', musicFreeRef.current
                ? { screen: 'WorkoutSetup', params: { musicSource: 'none' } }
                : { screen: 'PlaylistPicker' });
            },
          },
        ],
      );
    };

    const watchRunStarted = (fromRegularUpdate: boolean) => {
      if (workoutActiveRef.current || promptedRef.current) return;
      if (fromRegularUpdate && Date.now() - lastActiveAtRef.current < 15_000) return;
      promptedRef.current = true;
      if (AppState.currentState === 'active') {
        showPrompt();
        return;
      }
      pendingRef.current = true;
      pendingAtRef.current = Date.now();
      PulseFeedback.getNotificationStatus()
        .then((status) => {
          if (status.status === 'granted' || status.status === 'provisional') {
            return PulseFeedback.notify(
              NOTIFICATION_ID,
              'Garmin run started',
              'Tap to set up music and a target for this run.',
            );
          }
        })
        .catch(() => {});
    };

    const noteMessage = () => {
      const now = Date.now();
      // A long silence means the last watch run is over: allow a new prompt.
      if (now - lastMessageAtRef.current > WATCH_RUN_GAP_MS) promptedRef.current = false;
      lastMessageAtRef.current = now;
    };

    const eventSub = GarminCadence.addWatchEventListener((e) => {
      noteMessage();
      if (e.event === 'started') {
        promptedRef.current = false; // a fresh run on the watch
        watchRunStarted(false);
      } else if (e.event === 'ended') {
        promptedRef.current = false;
        pendingRef.current = false;
      }
    });
    // Fallback if the "started" message was missed: the watch's regular
    // updates (every few seconds while Adagio runs on it).
    const dataSub = GarminCadence.addCadenceListener(() => {
      noteMessage();
      watchRunStarted(true);
    });
    const appSub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !pendingRef.current) return;
      // Opened much later (or the watch run already ended): don't ask.
      if (workoutActiveRef.current || Date.now() - pendingAtRef.current > 5 * 60 * 1000) {
        pendingRef.current = false;
        return;
      }
      showPrompt();
    });

    return () => {
      eventSub.remove();
      dataSub.remove();
      appSub.remove();
    };
  }, [cadenceSource]);

  return null;
}
