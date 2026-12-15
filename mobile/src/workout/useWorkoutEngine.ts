import { SPORT_CONFIG } from '../sport/sport';
import { ACTIVITIES, activityOf, type ActivityId } from '../activity/activity';
import { capToCeiling, coachSettings, encouragementStep, initialEncouragement, sessionCoaching } from '../safety/safety';
import { initialSegmentClock, barProgress, resumeSegment, tickSegment, viewSegment } from './segmentProgress';
import { bikeCadenceReducer, initialBikeCadenceState } from '../sport/coastingAwareCadence';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSettings } from '../settings/SettingsContext';
import { useActivityProfile } from '../activity/ActivityProfileContext';
import { useWorkoutSession } from './WorkoutSessionContext';
import { useWorkoutHistory } from './WorkoutHistoryContext';
import { useRunTracking } from './useRunTracking';
import { useStrava } from '../strava/StravaContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import * as GarminCadence from '../../modules/garmin-cadence';
import { useCadenceNudges } from '../cadence/useCadenceNudges';
import {
  initialZoneState,
  zoneReading,
  MIN_RUNNING_CADENCE,
  PACE_TOLERANCE_SEC,
  type CadenceZone,
  type CoachCue,
  type CoachMetric,
} from '../cadence/cadenceCoach';
import { usePulseSettings } from '../pulse/PulseSettingsContext';
import { usePulseFeedback, type PulseCue } from '../pulse/usePulseFeedback';
import type { MusicSource } from '../auth/AuthContext';
import type { Segment } from '../types/workout';
import type { PaceUnit } from '../utils/paceToCadence';
import type { CadenceSample, PlayedSong, WorkoutSummaryParams } from '../navigation/WorkoutStack';
import { syncRun } from '../sync/runSync';

/** Auto-start rounds (~6 s apart) before the card tells the runner what to do. */
const WATCH_ATTEMPTS_BEFORE_ERROR = 3;
/** Garmin re-ask interval. Long on purpose: every attempt shows a prompt on the watch. */
const GARMIN_RETRY_MS = 30_000;
/** Garmin "Open Adagio?" prompts before the phone stops asking (~90 s). */
const GARMIN_MAX_PROMPTS = 3;
/** Gentle activities: spoken cues a little slower than normal speech (1 = normal). */
const GENTLE_VOICE_RATE = 0.9;
/** How long a cue stays in the on-screen banner. */
const CUE_BANNER_MS = 6_000;

const METERS_PER_UNIT: Record<PaceUnit, number> = { mi: 1609.344, km: 1000 };

function formatPace(totalSeconds: number): string {
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

/** What cues and the colour follow: pace for "By pace" runs, cadence otherwise. */
export type CoachMode = 'pace' | 'cadence';

const CUE_SYMBOL: Record<PulseCue, string> = { faster: '⬆', slower: '⬇', onTarget: '✓', segment: '⏱' };

/** The latest cue, as on-screen text — every cue is shown, spoken or not. */
export type CueBanner = { cue: PulseCue; title: string; body: string; id: number };

type Params = {
  /** Playlist name, or the music-free run's title. Banner + summary heading. */
  title: string;
  /** Which music is playing (for ducking spoken cues); 'none' for music-free runs. */
  musicSource: MusicSource;
  accessToken: string | null;
  segments?: Segment[];
  /** Single-target workouts; interval workouts take the current segment's. */
  targetCadence?: number;
  tolerance: number;
  unit?: string;
  /**
   * Which activity this is (2.0 "Move Your Way"). Left out = a run, or a
   * ride when the unit is RPM, exactly as before the Activity model.
   */
  activity?: ActivityId;
  /** Gentle coaching for an activity that has both styles (cycling). */
  gentle?: boolean;
  /** The ceiling the person set: no target is ever coached above it. */
  ceiling?: number | null;
  /**
   * False: no phone GPS for this session (an indoor ride, steps around the
   * house). Default true, as before.
   */
  trackRoute?: boolean;
  /**
   * A rhythm measured some other way than the chosen source (the
   * phone-on-leg pedal estimate). It stands in for the live readings:
   * coached, shown and saved the same way. `readings` goes up by one with
   * every new value.
   */
  rhythmOverride?: { value: number | null; readings: number; live: boolean } | null;
  paceUnit?: PaceUnit;
  targetPaceSeconds?: number;
  /** Tempo of the song Adagio is playing right now, if known (the metronome can follow it). */
  musicBpm?: number | null;
  /** The workout has actually begun (music started, or immediately for music-free runs). */
  started: boolean;
  /** Started and not paused. Drives the clock, samples and cues. */
  running: boolean;
  /** The workout screen is the one on screen (hides the "in progress" banner). */
  isFocused: boolean;
  /** A new interval segment began (not called for the first). NowPlaying re-matches songs here. */
  onSegmentChange?: (index: number) => void;
  /** The runner ended the run on their Garmin: reason 'save' (saved=true when
   * the watch kept it) or 'discard'. Not called for 'short' (Back in the
   * watch's first minute), which only closes the watch app. */
  onWatchEnded?: (saved: boolean, reason: 'save' | 'discard') => void;
};

/**
 * Everything a workout does that isn't music: the clock and interval
 * segments, live-cadence samples, phone GPS, watch auto-start and target
 * updates, coaching cues (spoken, Pulse Mode haptics, on-screen), the
 * "workout in progress" banner, and saving the finished run.
 *
 * Shared by NowPlayingScreen (music) and RunScreen (no music), so both
 * behave the same; each screen only adds its own controls.
 */
export function useWorkoutEngine({
  title,
  musicSource,
  accessToken,
  segments,
  targetCadence,
  tolerance,
  unit,
  activity: activityParam,
  gentle: gentleParam,
  ceiling,
  trackRoute = true,
  rhythmOverride,
  paceUnit,
  targetPaceSeconds,
  musicBpm,
  started,
  running,
  isFocused,
  onSegmentChange,
  onWatchEnded,
}: Params) {
  const { cadenceSource, smartCoaching, heartRateCeiling } = useSettings();
  const cueVolume = useActivityProfile().profile.cueVolume;
  // The activity decides the words, how far apart cues are, and whether the
  // coach ever asks for more (see activity/activity.ts and safety/safety.ts).
  const activityId: ActivityId = activityParam ?? activityOf({ unit });
  const coaching = sessionCoaching(activityId, { gentle: gentleParam });
  const gentleStyle = coaching.style === 'gentle';
  const { setSession, setWorkoutActive } = useWorkoutSession();
  const { pulse } = usePulseSettings();
  const { addWorkout } = useWorkoutHistory();
  const strava = useStrava();
  const {
    startTracking,
    stopTracking,
    setTargetCadence,
    endWorkout: endCadenceWorkout,
    startWatchWorkout,
    watchStatus,
    openGarminApp,
    connectionStatus,
    watchAppRunning,
    currentCadence: sourceCadence,
    cadenceReadings: sourceReadings,
    currentSteps,
    currentSpeedMps,
    currentDistanceMeters,
    currentHeartRate,
    heartRateReadings,
  } = useLiveCadence();
  const currentCadence = rhythmOverride ? rhythmOverride.value : sourceCadence;
  const cadenceReadings = rhythmOverride ? rhythmOverride.readings : sourceReadings;

  const [elapsedSec, setElapsedSec] = useState(0);
  // Where the workout is in its segments (see segmentProgress.ts: timed
  // segments end by the clock, distance segments by distance covered).
  const [segmentClock, setSegmentClock] = useState(() => initialSegmentClock());
  const segmentIndex = segmentClock.index;
  const segmentsComplete = segmentClock.complete;

  const currentSegment = segments?.[segmentIndex];
  const isSingleTarget = !segments || segments.length === 0;
  // Interval workouts take their target from the current segment;
  // single-target workouts carry it as a route param instead.
  // Safety: with a ceiling set, nothing (a plan step, a preset, a typing
  // mistake) can make the target higher than the person allowed.
  const activeTargetCadence = capToCeiling(currentSegment?.target ?? targetCadence, ceiling);
  // "Easy" segments have no target to coach against; a segment may also have its own tolerance.
  const cueTargetCadence = currentSegment?.easy ? undefined : activeTargetCadence;
  const activeTolerance = currentSegment?.tolerance ?? tolerance;
  const cuesActive = running && !segmentsComplete;

  // Phone GPS for the run (route, distance, pace) unless a Garmin is
  // recording its own. Also what keeps Adagio running with the phone locked
  // (the `location` background mode). Waits for the workout to actually
  // start, so a failed start (no Spotify, error screen) doesn't leave GPS running.
  const runTracking = useRunTracking(trackRoute && cadenceSource !== 'garmin' && started);

  // The run's distance so far, for distance-based segments: phone GPS, or
  // the Garmin's own distance. Null when neither is available.
  // GPS counts only once it has a first fix: until then its 0 means "don't know", not "hasn't moved".
  const distanceNow = runTracking.active
    ? (runTracking.fixes > 0 ? runTracking.distanceMeters : null)
    : (currentDistanceMeters ?? null);
  const distanceRef = useRef<number | null>(distanceNow);
  distanceRef.current = distanceNow;
  const segmentView = viewSegment(segments ?? [], segmentClock, distanceNow);

  // ---- Cues: one decision, three outputs (speech, Pulse Mode, on-screen) ----

  const pulseFeedback = usePulseFeedback({ active: cuesActive, targetCadence: currentSegment?.easy ? undefined : activeTargetCadence, musicBpm, localMusic: musicSource === 'local' });
  const [cueBanner, setCueBanner] = useState<CueBanner | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cueCountsRef = useRef({ faster: 0, slower: 0, onTarget: 0 });
  /** A coaching cue was given since the last reading (so no kind word lands on top of it). */
  const cueJustGivenRef = useRef(false);
  const pulseUsedRef = useRef(false);
  if (pulse.enabled && started) pulseUsedRef.current = true;

  const showCue = useCallback(
    (cue: PulseCue, title: string, body: string) => {
      setCueBanner({ cue, title, body, id: Date.now() });
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => setCueBanner(null), CUE_BANNER_MS);
      // Lock Screen notifications get a symbol too, since they have no colour.
      pulseFeedback.deliver(cue, { title: `${CUE_SYMBOL[cue]} ${title}`, body });
    },
    [pulseFeedback],
  );
  useEffect(() => () => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
  }, []);

  const unitLabel = (unit ?? 'spm').toLowerCase();
  const paceUnitLabel = paceUnit ?? 'mi';

  // What the cues and the screen colour follow:
  // - "By pace" single-target runs: PACE (the runner typed a pace; the
  //   cadence was only an estimate for song matching). Coaching cadence
  //   there told runners already well under their target pace to speed up.
  // - Everything else (By cadence, intervals): CADENCE.
  // Pace comes from the watch's speed (Garmin / Apple Watch) or phone GPS.
  const coachMode: CoachMode = isSingleTarget && targetPaceSeconds != null ? 'pace' : 'cadence';
  const liveSpeed = currentSpeedMps ?? (runTracking.active ? runTracking.speedMps : null);
  const livePaceSeconds =
    liveSpeed != null && liveSpeed > 0.5 ? Math.round(METERS_PER_UNIT[paceUnitLabel] / liveSpeed) : null;
  const sourceLive = rhythmOverride ? rhythmOverride.live : connectionStatus === 'ready';
  // A ride is a workout measured in RPM (set on the setup screen). Below
  // minActiveCadence the runner is standing or the rider is coasting: no cues.
  const sportConfig = SPORT_CONFIG[ACTIVITIES[activityId].engineSport];
  const words = coaching.words;
  const bikeStateRef = useRef(initialBikeCadenceState());
  const bikeReadingsRef = useRef(-1);
  if (sportConfig.sport === 'bike' && bikeReadingsRef.current !== cadenceReadings) {
    // One reducer step per new sensor reading (not per render).
    bikeReadingsRef.current = cadenceReadings;
    bikeStateRef.current = bikeCadenceReducer(bikeStateRef.current, { rpm: currentCadence ?? 0 }, Date.now());
  }
  const bikeCadence = bikeStateRef.current;
  let metric: CoachMetric | null = null;
  if (coachMode === 'pace') {
    if (livePaceSeconds != null && targetPaceSeconds != null) {
      metric = { value: -livePaceSeconds, target: -targetPaceSeconds, tolerance: PACE_TOLERANCE_SEC };
    }
  } else if (sportConfig.sport === 'bike') {
    // A ride: no cues while coasting or stopped, and none for the first few
    // seconds back on the pedals; the RPM is smoothed (median of 5).
    if (sourceLive && bikeCadence.cueRpm != null && cueTargetCadence != null) {
      metric = { value: bikeCadence.cueRpm, target: cueTargetCadence, tolerance: activeTolerance };
    }
  } else if (sourceLive && currentCadence != null && currentCadence >= coaching.minActive && cueTargetCadence != null) {
    metric = { value: currentCadence, target: cueTargetCadence, tolerance: activeTolerance };
  }
  // Every reading counts, even an unchanged value: cadence events, plus GPS
  // fixes when pace comes from the phone.
  const readingKey = `${cadenceReadings}:${coachMode === 'pace' ? runTracking.fixes : 0}`;

  const onCoachCue = (cue: CoachCue, detail?: { signal: 'heartRate' | 'cadence' | 'pace'; text: string }) => {
    cueCountsRef.current[cue] += 1;
    cueJustGivenRef.current = true;
    if (detail?.signal === 'heartRate') {
      // Heart rate over the ceiling the runner set (or back under it).
      const hrBody =
        currentHeartRate == null || heartRateCeiling == null
          ? ''
          : gentleStyle
            ? `${currentHeartRate} beats a minute. Your limit is ${heartRateCeiling}.`
            : `${currentHeartRate} bpm, ceiling ${heartRateCeiling}`;
      showCue(cue, detail.text, hrBody);
      return;
    }
    let numbers = '';
    let targetText = '';
    if (coachMode === 'pace' && targetPaceSeconds != null) {
      targetText = `${formatPace(targetPaceSeconds)} /${paceUnitLabel}`;
      if (livePaceSeconds != null) numbers = `${formatPace(livePaceSeconds)} → target ${targetText}`;
    } else if (activeTargetCadence != null) {
      if (gentleStyle) {
        // Plain words, no arrows or jargon.
        const shortUnit = ACTIVITIES[activityId].shortUnit;
        targetText = `Comfortable: ${activeTargetCadence} ${shortUnit}`;
        if (currentCadence != null) numbers = `You: ${currentCadence} ${shortUnit}. ${targetText}.`;
      } else {
        targetText = `${activeTargetCadence} ${unitLabel}`;
        if (currentCadence != null) numbers = `${currentCadence} → target ${targetText}`;
      }
    }
    if (cue === 'faster') showCue(cue, words.bannerTitles.faster, numbers);
    else if (cue === 'slower') showCue(cue, words.bannerTitles.slower, numbers);
    else showCue(cue, words.bannerTitles.onTarget, targetText);
  };

  const nudges = useCadenceNudges({
    metric,
    readingKey,
    active: cuesActive,
    musicSource,
    accessToken,
    // Pulse Mode is silent unless the runner turned spoken cues back on.
    speak: !pulse.enabled || pulse.spokenCues,
    spokenCues: words.spokenCues,
    // Gentle activities: the kind "Great rhythm" is said too, a little slower.
    speakOnTarget: gentleStyle,
    // Voice loudness (Settings) applies to every activity; at Full it is exactly the 1.x voice.
    voice: gentleStyle ? { rate: GENTLE_VOICE_RATE, volume: cueVolume } : cueVolume < 0.99 ? { volume: cueVolume } : undefined,
    onCue: onCoachCue,
    // Gentle activities always use the 2.0 coach (its spacing and no-nagging
    // rules are what make them gentle), whatever the Settings switch says.
    smart:
      smartCoaching || gentleStyle
        ? {
            mode: coachMode,
            sport: sportConfig.sport,
            heartRateCeiling,
            heartRate: currentHeartRate,
            heartRateKey: heartRateReadings,
            ...(gentleStyle ? { settings: coachSettings(coaching) } : {}),
          }
        : undefined,
  });

  // Gentle activities: a kind word now and then while the person is steady
  // in their comfortable range (never right after a cue, never when off it).
  const encouragementRef = useRef(initialEncouragement());
  useEffect(() => {
    if (!gentleStyle || !cuesActive) return;
    const inRange = metric != null && Math.abs(metric.value - metric.target) <= metric.tolerance;
    const cueJustGiven = cueJustGivenRef.current;
    cueJustGivenRef.current = false;
    const step = encouragementStep(encouragementRef.current, { inRange, nowMs: Date.now(), cueJustGiven }, coaching);
    encouragementRef.current = step.state;
    if (step.text) {
      showCue('onTarget', step.text, '');
      nudges.say(step.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingKey, gentleStyle, cuesActive]);

  // Screen colour: follows the latest readings (with a little hysteresis
  // in zoneReading), independent of the throttled cues.
  const zoneStateRef = useRef(initialZoneState());
  const [zone, setZone] = useState<CadenceZone>('none');
  useEffect(() => {
    if (metric == null) {
      zoneStateRef.current = initialZoneState();
      setZone('none');
      return;
    }
    setZone(zoneReading(zoneStateRef.current, metric.value, metric.target, metric.tolerance));
    // Every reading counts (see useCadenceNudges), not just changed values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingKey, metric == null, metric?.target, metric?.tolerance]);

  // ---- Samples for the summary ----

  const samplesRef = useRef<CadenceSample[]>([]);
  const elapsedRef = useRef(0);
  useEffect(() => {
    elapsedRef.current = elapsedSec;
  }, [elapsedSec]);

  // One sample per live-cadence update while the workout is actually
  // running (not paused, not before it started), stamped with the workout
  // clock. Watch extras ride along when present.
  useEffect(() => {
    if (currentCadence == null || !running) return;
    samplesRef.current.push({
      t: elapsedRef.current,
      cadence: currentCadence,
      ...(currentSpeedMps != null ? { speedMps: currentSpeedMps } : {}),
      ...(currentSteps != null ? { steps: currentSteps } : {}),
      ...(currentDistanceMeters != null ? { distanceMeters: currentDistanceMeters } : {}),
    });
    // cadenceReadings: a steady cadence (the same number again and again) is
    // still a reading; without it a perfectly even effort was saved as silence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCadence, currentSpeedMps, currentSteps, currentDistanceMeters, cadenceReadings]);

  // ---- "Workout in progress" banner on other tabs ----

  // Only while the workout is actually under way (not during the initial
  // device check/error states, and not once all segments have finished)
  // AND this screen itself isn't the one on screen. Cleared
  // unconditionally on unmount so navigating back via the header always
  // dismisses the banner, even before this effect re-runs.
  useEffect(() => {
    if (started && !segmentsComplete && !isFocused) {
      setSession({ playlistName: title, isPlaying: running, elapsedSec });
    } else {
      setSession(null);
    }
  }, [started, segmentsComplete, isFocused, running, elapsedSec, title, setSession]);

  useEffect(() => {
    return () => setSession(null);
  }, [setSession]);

  // "A workout is open on the phone" (from the moment the screen opens, even
  // while Spotify is still starting): watch messages then don't prompt for
  // a new one (see GarminWatchStart).
  useEffect(() => {
    setWorkoutActive(true);
    return () => setWorkoutActive(false);
  }, [setWorkoutActive]);

  // The watch's run is over (ended on the watch) / this workout is ending.
  // Either way: no more "Open Adagio?" prompts, and no "stop" sent to a
  // watch app that has already closed.
  const watchEndedRef = useRef(false);
  const endingRef = useRef(false);

  // Ended on the Garmin itself: end the phone workout the same way. "short"
  // (Back within the watch's first minute, usually an accidental open)
  // only closed the watch app: the phone run carries on.
  const onWatchEndedRef = useRef(onWatchEnded);
  onWatchEndedRef.current = onWatchEnded;
  useEffect(() => {
    if (cadenceSource !== 'garmin' || !started) return;
    const sub = GarminCadence.addWatchEventListener((e) => {
      if (e.event !== 'ended') return;
      watchEndedRef.current = true;
      if (e.reason === 'short') return;
      onWatchEndedRef.current?.(e.saved === true, e.reason === 'discard' ? 'discard' : 'save');
    });
    return () => sub.remove();
  }, [cadenceSource, started]);

  // ---- Cadence source lifecycle ----

  // HealthKit's HKWorkoutSession is workout-scoped (unlike Garmin's
  // ambient BLE connection, which the Settings screen manages on its
  // own) — start it exactly when this workout starts, stop it exactly
  // when the screen goes away, regardless of how that happens (finished
  // segments, navigating back, killing the app mid-run). No-ops when
  // cadenceSource isn't 'healthkit' — see LiveCadenceContext.
  useEffect(() => {
    if (cadenceSource !== 'healthkit') return;
    startTracking().catch((err) => console.error('[workout] startTracking failed:', err));
    return () => {
      stopTracking().catch((err) => console.error('[workout] stopTracking failed:', err));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadenceSource]);

  // Apple Watch: launch the Watch app into a workout from here so the
  // runner never has to start it on the wrist. startWatchWorkout resolves
  // when watchOS accepts the launch; the mirrored session then arrives as
  // connectionStatus 'ready'. Until it does, keep retrying — the Watch may
  // be asleep, out of range, or still authorizing — and after a few
  // failed rounds tell the user what to do about it.
  const [watchError, setWatchError] = useState<string | null>(null);
  // Garmin only: after GARMIN_MAX_PROMPTS unanswered prompts the phone stops
  // asking and offers "Try again" (bumping this restarts the loop).
  const [garminGaveUp, setGarminGaveUp] = useState(false);
  const [watchRetryNonce, setWatchRetryNonce] = useState(0);
  const watchAttemptsRef = useRef(0);
  // "Running on the watch", not just "connected": for Garmin a Bluetooth
  // connection alone used to count, so with the watch paired and nearby the
  // phone never asked it to open Adagio (real-run bug, 2026-10-18).
  const isWatchConnected = watchAppRunning;
  // The runner reopened Adagio on the watch after closing it: it's a live
  // watch run again (gets the phone's "stop" at the end, and so on).
  useEffect(() => {
    if (watchAppRunning) watchEndedRef.current = false;
  }, [watchAppRunning]);
  // Garmin: restart the attempts when its Bluetooth link comes up (a watch
  // that was out of range gets asked as soon as it's back).
  const garminLinkUp = cadenceSource === 'garmin' && connectionStatus === 'ready';
  useEffect(() => {
    if (cadenceSource !== 'appleWatch' && cadenceSource !== 'garmin') return;
    // The watch run was ended on the watch, or this workout is ending.
    if (watchEndedRef.current || endingRef.current) return;
    if (isWatchConnected) {
      setWatchError(null);
      setGarminGaveUp(false);
      watchAttemptsRef.current = 0;
      return;
    }
    watchAttemptsRef.current = 0;
    setGarminGaveUp(false);

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Apple: the phone launches the Watch app outright, so retrying is
    // free and silent. Garmin: each attempt puts a confirmation prompt on
    // the watch face, so retry far more slowly — spamming prompts at a
    // runner would be worse than useless.
    const isGarmin = cadenceSource === 'garmin';
    const attempt = async () => {
      if (cancelled || watchEndedRef.current || endingRef.current) return;
      watchAttemptsRef.current += 1;
      let problem: string | null = null;
      try {
        if (isGarmin) {
          const opened = await openGarminApp();
          problem = opened.problem;
          // No prompt could reach the watch (not connected / not set up):
          // don't count it toward the 3-prompt limit.
          if (opened.result === 'notConnected' || opened.result === 'noDevice') watchAttemptsRef.current -= 1;
          // Already open on the watch: nothing to confirm, data is on its way.
          if (opened.result === 'alreadyRunning') problem = 'Adagio is open on your watch. Waiting for its first update…';
        } else {
          await startWatchWorkout();
        }
      } catch (err) {
        console.warn('[workout] watch auto-start failed:', err);
      }
      if (cancelled) return;

      if (isGarmin) {
        // Garmin tells us exactly what went wrong on the first try, so
        // show it immediately rather than after N silent rounds.
        setWatchError(
          problem ??
            (watchAttemptsRef.current === 1
              ? 'Confirm the prompt on your Garmin watch to start tracking.'
              : 'Waiting for your Garmin watch — confirm the prompt, or open Adagio on the watch.'),
        );
      } else if (watchAttemptsRef.current >= WATCH_ATTEMPTS_BEFORE_ERROR) {
        setWatchError(
          watchStatus && !watchStatus.paired
            ? 'No Apple Watch is paired with this iPhone.'
            : watchStatus && !watchStatus.appInstalled
              ? 'Adagio isn’t installed on your Apple Watch. Install it from the Watch app on your iPhone.'
              : 'Couldn’t connect to your Apple Watch. Go to Settings and reconnect Apple Watch, or open Adagio on the Watch and tap Start.',
        );
      }

      // Garmin: stop prompting after GARMIN_MAX_PROMPTS. Each one interrupts
      // the watch face; if three went unanswered the runner isn't looking.
      // Opening Adagio on the watch by hand still connects (cadence starts
      // arriving, which flips isWatchConnected), and "Try again" restarts.
      if (isGarmin && watchAttemptsRef.current >= GARMIN_MAX_PROMPTS) {
        timer = setTimeout(() => {
          if (cancelled) return;
          setGarminGaveUp(true);
          setWatchError(problem ?? 'Your Garmin didn’t open Adagio. Open Adagio on the watch to start tracking.');
        }, GARMIN_RETRY_MS);
        return;
      }

      // Apple Watch: slow down once we've told them, but never stop trying
      // (it's silent) — it'll connect the moment the Watch is back in range.
      const delay = isGarmin
        ? GARMIN_RETRY_MS
        : watchAttemptsRef.current >= WATCH_ATTEMPTS_BEFORE_ERROR
          ? 15_000
          : 6_000;
      timer = setTimeout(attempt, delay);
    };
    void attempt();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadenceSource, isWatchConnected, watchRetryNonce, garminLinkUp]);

  // Keep the watch told what the target is so it can show live-vs-target
  // on the wrist: re-sent whenever the active target changes (segment
  // transitions included), cleared when the screen goes away. The target
  // pace only exists for single-target "By pace" setups; interval segments
  // are cadence-only, so the watch gets just the unit.
  useEffect(() => {
    if (cadenceSource !== 'appleWatch' && cadenceSource !== 'garmin') return;
    // An easy step has no target: the watch shows none either.
    setTargetCadence(cueTargetCadence ?? null, activeTolerance, {
      paceUnit,
      targetPaceSeconds: isSingleTarget ? targetPaceSeconds : undefined,
    }).catch((err) => console.error('[workout] setTargetCadence failed:', err));
    return () => {
      setTargetCadence(null, tolerance, { paceUnit }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadenceSource, cueTargetCadence, activeTolerance, tolerance, paceUnit, targetPaceSeconds, isSingleTarget]);

  // ---- Clock and interval segments ----

  // Single ticking clock driving both the overall elapsed counter and (if
  // this is an interval workout) the current segment's countdown. Only runs
  // while actually running — pausing freezes both, nothing resets, and
  // (since this effect is torn down whenever running goes false) the
  // segment never advances while paused either.
  const pausedDistanceRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!running) return;
    // Back from a pause: ground covered while paused doesn't count towards the step.
    if (pausedDistanceRef.current !== undefined) {
      const atPause = pausedDistanceRef.current;
      pausedDistanceRef.current = undefined;
      setSegmentClock((clock) => resumeSegment(clock, atPause, distanceRef.current));
    }

    const interval = setInterval(() => {
      setElapsedSec((s) => s + 1);

      if (segments && segments.length > 0) {
        setSegmentClock((clock) => tickSegment(segments, clock, distanceRef.current));
      }
    }, 1000);

    return () => {
      clearInterval(interval);
      pausedDistanceRef.current = distanceRef.current;
    };
  }, [running, segments]);

  // When segmentIndex advances, load that segment's duration into the
  // countdown, tell the runner (cue + banner), and let the screen react
  // (NowPlaying re-matches songs to the new target).
  const onSegmentChangeRef = useRef(onSegmentChange);
  onSegmentChangeRef.current = onSegmentChange;
  const prevSegmentIndex = useRef(segmentIndex);
  // When each segment really began (a distance step doesn't end on its estimate): saved for the analysis.
  const segmentStartsRef = useRef<number[]>([0]);
  const segmentsEndRef = useRef<number | null>(null);
  useEffect(() => {
    if (prevSegmentIndex.current !== segmentIndex && segments) {
      const seg = segments[segmentIndex];
      prevSegmentIndex.current = segmentIndex;
      segmentStartsRef.current[segmentIndex] = elapsedRef.current;
      showCue(
        'segment',
        `Interval ${segmentIndex + 1} of ${segments.length}`,
        seg.easy ? `${seg.label} · easy` : `${seg.label} · ${seg.target} ${unitLabel}`,
      );
      onSegmentChangeRef.current?.(segmentIndex);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segmentIndex, segments]);

  useEffect(() => {
    if (segmentsComplete) {
      segmentsEndRef.current = elapsedRef.current;
      showCue('segment', 'Intervals complete', 'Keep going or end the workout');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segmentsComplete]);

  // ---- Finishing ----

  /**
   * Ends the cadence source's workout, saves the run to history (and
   * auto-uploads it to Strava if that's on), and returns the summary for
   * the screen to navigate to. Stop any music before calling.
   */
  const finish = async ({ songs }: { songs: PlayedSong[] }): Promise<WorkoutSummaryParams> => {
    endingRef.current = true;
    // Ends the iPhone-owned HealthKit session or asks the watch to end its
    // own — no-op for none. Not awaited: the summary shouldn't wait on the
    // watch (it was the main delay on End).
    // A Garmin run already ended on the watch gets no "stop": its app has
    // closed, and Connect IQ would hold the message and close the NEXT run.
    if (!(cadenceSource === 'garmin' && watchEndedRef.current)) {
      void endCadenceWorkout().catch((err) => console.error('[workout] endWorkout failed:', err));
    }

    const summary: WorkoutSummaryParams = {
      playlistName: title,
      durationSec: elapsedRef.current,
      cadenceSource,
      unit: unit ?? 'spm',
      activity: activityId,
      ...(gentleParam ? { gentle: true } : {}),
      tolerance,
      targetCadence: capToCeiling(targetCadence, ceiling),
      segments: segments?.map((seg, i) =>
        segmentStartsRef.current[i] != null
          ? {
              ...seg,
              startedAtSec: segmentStartsRef.current[i],
              ...(i === segments.length - 1 && segmentsEndRef.current != null ? { endedAtSec: segmentsEndRef.current } : {}),
            }
          : seg,
      ),
      paceUnit: paceUnit ?? 'mi',
      targetPaceSeconds: isSingleTarget ? targetPaceSeconds : undefined,
      samples: samplesRef.current,
      songs,
      startedAtMs: Date.now() - elapsedRef.current * 1000,
      ...(musicSource === 'none' ? { musicFree: true } : {}),
      ...(pulseUsedRef.current ? { pulse: { ...cueCountsRef.current } } : {}),
      ...(runTracking.active ? { route: runTracking.getRoute(), gpsDistanceMeters: runTracking.distanceMeters } : {}),
    };
    // Saved first so it's on Home's Recent list even if the user backs
    // out of the summary immediately.
    const saved = await addWorkout(summary).catch((err) => {
      console.error('[workout] addWorkout failed:', err);
      return null;
    });

    // iCloud copy for the website's "My runs" page. Queued and retried in
    // the background; never blocks or fails the summary.
    if (saved) syncRun(saved);

    // Auto-upload (Settings, off by default). Fire and forget: progress is
    // saved on the workout record and shown on the summary.
    if (saved && strava.connected && strava.autoUpload && strava.eligibility(saved).ok) {
      void strava.uploadWorkout(saved.id, saved);
    }
    return saved ? { ...summary, id: saved.id } : summary;
  };

  /** Ends the workout without saving it (discarded on the watch). */
  const discard = async (): Promise<void> => {
    endingRef.current = true;
    if (!(cadenceSource === 'garmin' && watchEndedRef.current)) {
      void endCadenceWorkout().catch(() => {});
    }
  };

  return {
    elapsedSec,
    segmentIndex,
    segmentRemainingSec: segmentView.remainingSec,
    /** Metres left in a distance segment (when there is a distance to measure with), else null. */
    segmentRemainingMeters: segmentView.remainingMeters,
    /** Where the workout is, for the step progress bar (same clock the cues use). */
    segmentBar: barProgress(segments ?? [], segmentClock, segmentView),
    segmentsComplete,
    currentSegment,
    activeTargetCadence,
    isSingleTarget,
    runTracking,
    watchError,
    garminGaveUp,
    retryWatch: () => setWatchRetryNonce((n) => n + 1),
    zone,
    coachMode,
    livePaceSeconds,
    cueBanner,
    cueDevice: pulseFeedback.cueDevice,
    metronome: pulseFeedback.metronome,
    notificationStatus: pulseFeedback.notificationStatus,
    finish,
    discard,
  };
}
