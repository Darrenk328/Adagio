import React, { useMemo, useState } from 'react';
import { usePlans } from '../plans';
import { View, Text, Pressable, StyleSheet, ScrollView, Alert, AccessibilityInfo } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { TITLE_MAX_SCALE } from '../theme/useTextSize';
import { formatDuration } from '../utils/duration';
import { useSettings } from '../settings/SettingsContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { usePulseSettings, beatIntervalMs } from '../pulse/PulseSettingsContext';
import MetronomeIndicator from '../pulse/MetronomeIndicator';
import CadenceHero from '../components/CadenceHero';
import * as Speech from 'expo-speech';
import { expandSteps, spokenStepCue, WorkoutProgressBar, type StructuredWorkout } from '../workouts';
import { initialProgressState } from '../workouts/progress';
import { useLocalPlayback } from '../localMusic/useLocalPlayback';
import LocalNowPlaying from '../localMusic/LocalNowPlaying';
import type { PlayedSong } from '../navigation/WorkoutStack';
import { runStatus, spokenDuration } from '../workout/runStatus';
import { card, mutedCard, radius, space, type } from '../theme/design';
import { useWorkoutEngine } from '../workout/useWorkoutEngine';
import { CueBannerView, PulseZonePanel, zonePanelNumbers } from '../pulse/PulseVisuals';
import { RunStatsCard, LiveCadenceCard } from '../components/WorkoutCards';
import type { WorkoutStackParamList } from '../navigation/WorkoutStack';
import type { CueDevice } from '../pulse/usePulseFeedback';
import type { NotificationStatus } from '../../modules/pulse-feedback';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'Run'>;

const RUN_TITLE = 'Run without music';
const EMPTY_WORKOUT: StructuredWorkout = { id: 'none', name: '', description: '', sport: 'run', steps: [], createdAt: 0, updatedAt: 0 };

/** Speaks a structured workout's step as it begins. VoiceOver users get it as an announcement instead. */
function speakStep(workout: StructuredWorkout, index: number, units: 'mi' | 'km') {
  const steps = expandSteps(workout);
  const step = steps[index];
  if (!step) return;
  const text = spokenStepCue(step, steps[index + 1] ?? null, { units, sport: workout.sport });
  AccessibilityInfo.isScreenReaderEnabled()
    .catch(() => false)
    .then((voiceOver) => (voiceOver ? AccessibilityInfo.announceForAccessibility(text) : Speech.speak(text)));
}
const LOCAL_RUN_TITLE = 'Run with my music';

/**
 * A run with no music: Pulse Mode's music-free path. Same engine as
 * NowPlaying (clock, intervals, GPS, watch, cues, saving); instead of the
 * music, the Pulse Mode colour state fills the screen.
 */
export default function RunScreen({ route, navigation }: Props) {
  const { segments, unit, targetCadence, tolerance, paceUnit, targetPaceSeconds, local, workout, planSessionId } = route.params;
  const { completeSession } = usePlans();
  const settings = useSettings();
  const { pulse } = usePulseSettings();
  const live = useLiveCadence();
  const demoCadence = useDemoCadence(targetCadence);
  // Development only (EXPO_PUBLIC_DEMO_RUN=1): pretend an Apple Watch is
  // sending cadence, so the screen can be designed and screenshotted in
  // the simulator, which has no watch. Never active in a release build.
  const cadenceSource = demoCadence != null ? 'appleWatch' : settings.cadenceSource;
  const connectionStatus = demoCadence != null ? 'ready' : live.connectionStatus;
  const currentCadence = demoCadence ?? live.currentCadence;
  const { watchAppRunning, currentSteps, currentSpeedMps, currentDistanceMeters, deviceName } = live;
  const isFocused = useIsFocused();
  const [isPaused, setIsPaused] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const segmentTargetRef = React.useRef<number | undefined>(targetCadence);
  const playedRef = React.useRef<PlayedSong[]>([]);

  const engine = useWorkoutEngine({
    title: workout ? workout.name : local ? LOCAL_RUN_TITLE : RUN_TITLE,
    // Structured workouts: say each new step out loud ("Interval 2 of 6. 2 minutes at 178…").
    onSegmentChange: workout ? (index) => speakStep(workout, index, paceUnit ?? 'mi') : undefined,
    // 'local': spoken cues lower Adagio's own player instead of ducking other apps.
    musicSource: local ? 'local' : 'none',
    // Local songs are played at exactly the target, so the beat IS the music's beat.
    musicBpm: local && !isPaused ? (segmentTargetRef.current ?? targetCadence) : null,
    accessToken: null,
    segments,
    targetCadence,
    tolerance,
    unit,
    paceUnit,
    targetPaceSeconds,
    started: true,
    running: !isPaused && !isEnding,
    isFocused,
    // Save / Discard on the Garmin ends this run the same way.
    onWatchEnded: (_saved, reason) => void (reason === 'save' ? finish() : discard()),
  });
  const { elapsedSec, segmentIndex, segmentRemainingSec, segmentsComplete, currentSegment, activeTargetCadence } =
    engine;
  const hasSegments = !!segments && segments.length > 0;
  // The bar's steps, placed by the engine's own segment clock, so the bar and
  // the cues always agree which step this is (GPS, watch distance or time).
  const barSteps = useMemo(() => (workout ? expandSteps(workout) : []), [workout]);
  const bar = engine.segmentBar;
  const barMatches = barSteps.length > 0 && barSteps.length === (segments?.length ?? 0);
  const workoutProgress = {
    steps: barMatches ? barSteps : [],
    progress: {
      ...bar,
      step: barSteps[bar.stepIndex] ?? null,
      nextStep: barSteps[bar.stepIndex + 1] ?? null,
      state: initialProgressState(),
    },
  };
  segmentTargetRef.current = activeTargetCadence;

  // The engine only reports a step when the step changes, so the first one
  // would never be spoken. Say it once, when the workout first starts running
  // (not again after a pause, and not on later renders).
  const spokeFirstStepRef = React.useRef(false);
  const isRunning = !isPaused && !isEnding;
  React.useEffect(() => {
    if (!workout || !isRunning || spokeFirstStepRef.current) return;
    spokeFirstStepRef.current = true;
    speakStep(workout, 0, paceUnit ?? 'mi');
  }, [workout, isRunning, paceUnit]);

  // The runner's own files (when this run has them): each song plays at
  // exactly the current target cadence.
  const music = useLocalPlayback({
    queue: local?.queue,
    targetCadence: activeTargetCadence,
    running: !isPaused && !isEnding,
    footfallSync: !!local?.footfallSync,
  });
  const playingId = music.current?.id;
  React.useEffect(() => {
    const song = music.current;
    if (song && playedRef.current[playedRef.current.length - 1]?.id !== song.id) {
      playedRef.current.push({ id: song.id, title: song.title, artist: song.artist });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingId]);
  // The colour panel follows the real cadence pipeline, which the demo feed doesn't drive.
  const showZone = demoCadence == null && pulse.enabled && pulse.visuals && cadenceSource !== 'none';
  const beatMs =
    pulse.enabled && pulse.metronome === 'continuous' && activeTargetCadence
      ? beatIntervalMs(activeTargetCadence, pulse.metronomeEveryStep)
      : null;

  const endedRef = React.useRef(false);

  const discard = async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    setIsEnding(true);
    await engine.discard();
    Alert.alert('Run discarded', 'You discarded this run on your Garmin, so it wasn’t saved here either.');
    navigation.popToTop();
  };

  const finish = async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    setIsEnding(true);
    const summary = await engine.finish({ songs: playedRef.current });
    // Started from the plan: tick that session off (never some other session
    // that happens to be on today's date), if most of it was done.
    if (planSessionId && 'id' in summary && typeof summary.id === 'string') {
      void completeSession(planSessionId, { id: summary.id, durationSec: summary.durationSec }).catch(() => {});
    }
    navigation.replace('WorkoutSummary', summary);
  };

  const confirmEnd = () => {
    Alert.alert('End run?', 'You’ll see your summary.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'End run', style: 'destructive', onPress: () => void finish() },
    ]);
  };

  return (
    // Magic Tap (two-finger double-tap with VoiceOver) pauses or resumes from anywhere.
    <View style={styles.container} onMagicTap={() => !isEnding && setIsPaused((p) => !p)}>
      <CueBannerView banner={engine.cueBanner} />
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {cadenceSource === 'none' && (
          <Notice icon="information-circle-outline">
            No cadence source is selected, so there are no cues. Choose Apple Watch, Garmin or iPhone in Settings.
          </Notice>
        )}

        {showZone && (
          <PulseZonePanel
            zone={engine.zone}
            {...zonePanelNumbers({
              coachMode: engine.coachMode,
              livePaceSeconds: engine.livePaceSeconds,
              targetPaceSeconds,
              paceUnit: paceUnit ?? 'mi',
              currentCadence: connectionStatus === 'ready' ? currentCadence : null,
              targetCadence: activeTargetCadence,
              cadenceUnit: unit,
            })}
            size="large"
            beatIntervalMs={beatMs}
          />
        )}

        {cadenceSource !== 'none' && !showZone && (
          <CadenceHero
            currentCadence={connectionStatus === 'ready' ? currentCadence : null}
            targetCadence={currentSegment?.easy ? undefined : activeTargetCadence}
            tolerance={currentSegment?.tolerance ?? tolerance}
            easy={!!currentSegment?.easy}
            unit={unit}
            live={connectionStatus === 'ready'}
          />
        )}

        {!pulse.enabled && (
          <Notice icon="pulse-outline">
            Pulse Mode is off, so cues are spoken. Turn it on in Settings to feel them as vibrations instead.
          </Notice>
        )}

        {pulse.enabled && cadenceSource !== 'none' && (
          <CueDeviceLine device={engine.cueDevice} notificationStatus={engine.notificationStatus} />
        )}

        {music.active && (
          <LocalNowPlaying music={music} footfallOn={!!local?.footfallSync} />
        )}

        <MetronomeIndicator status={engine.metronome} />

        {workout && workoutProgress.steps.length > 0 && !segmentsComplete && (
          <WorkoutProgressBar steps={workoutProgress.steps} progress={workoutProgress.progress} units={paceUnit ?? 'mi'} />
        )}

        {hasSegments && !workout && (
          <View style={styles.segmentCard}>
            {segmentsComplete ? (
              <Text style={styles.segmentComplete}>Intervals complete 🎉</Text>
            ) : (
              <>
                <Text style={styles.segmentLabel}>
                  Interval {segmentIndex + 1} of {segments!.length} · {currentSegment?.label}
                </Text>
                <Text style={styles.segmentCountdown}>
                  {engine.segmentRemainingMeters != null ? `${Math.round(engine.segmentRemainingMeters)} m` : formatDuration(segmentRemainingSec)}
                </Text>
                <Text style={styles.segmentTarget}>
                  Target: {currentSegment?.target} {unit}
                </Text>
              </>
            )}
          </View>
        )}

        {engine.runTracking.permission != null && (
          <RunStatsCard
            active={engine.runTracking.active}
            permission={engine.runTracking.permission}
            distanceMeters={engine.runTracking.distanceMeters}
            speedMps={engine.runTracking.speedMps}
            paceUnit={paceUnit ?? 'mi'}
          />
        )}

        {cadenceSource !== 'none' && (
          <LiveCadenceCard
            cadenceSource={cadenceSource}
            deviceName={deviceName}
            connectionStatus={
              cadenceSource === 'garmin' && connectionStatus === 'ready' && !watchAppRunning ? 'appNotOpen' : connectionStatus
            }
            currentCadence={currentCadence}
            targetCadence={currentSegment?.easy ? undefined : activeTargetCadence}
            tolerance={currentSegment?.tolerance ?? tolerance}
            unit={unit}
            steps={currentSteps}
            speedMps={currentSpeedMps}
            paceUnit={paceUnit ?? 'mi'}
            targetPaceSeconds={engine.isSingleTarget ? targetPaceSeconds : undefined}
            errorMessage={engine.watchError}
            onRetry={engine.garminGaveUp ? engine.retryWatch : undefined}
            distanceMeters={cadenceSource === 'garmin' ? currentDistanceMeters : null}
          />
        )}
      </ScrollView>

      <View style={styles.footer}>
        {/* One VoiceOver item, with a "Read status" action that speaks the whole run in one go. */}
        <View
          style={styles.elapsedBlock}
          accessible
          accessibilityLabel={`${isPaused ? 'Paused' : 'Elapsed'} ${spokenDuration(elapsedSec)}`}
          accessibilityActions={[{ name: 'activate', label: 'Read status' }]}
          onAccessibilityAction={() =>
            AccessibilityInfo.announceForAccessibility(
              runStatus({
                elapsedSec,
                paused: isPaused,
                cadence: connectionStatus === 'ready' ? currentCadence : null,
                target: activeTargetCadence,
                unit,
                distanceMeters: engine.runTracking.active ? engine.runTracking.distanceMeters : currentDistanceMeters,
                paceUnit: paceUnit ?? 'mi',
              }),
            )
          }
        >
          <Text style={styles.elapsedLabel} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{isPaused ? 'Paused' : 'Elapsed'}</Text>
          <Text style={styles.elapsedTime} numberOfLines={1} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{formatDuration(elapsedSec)}</Text>
        </View>
        <View style={styles.controls}>
          <Pressable accessibilityRole="button"
            style={styles.pauseButton}
            onPress={() => setIsPaused((p) => !p)}
            disabled={isEnding}
            accessibilityLabel={isPaused ? 'Resume run' : 'Pause run'}
          >
            <Ionicons name={isPaused ? 'play' : 'pause'} size={30} color={colors.primaryText} />
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.endButton} onPress={confirmEnd} disabled={isEnding} accessibilityLabel="End run">
            <Ionicons name="stop" size={22} color={colors.danger} />
          </Pressable>
        </View>
        {/* The footer is pinned: its text grows at most 2x so the run's
            content above keeps most of the screen at Larger Text. */}
        <Text style={styles.endHint} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Stop ends the run and shows your summary</Text>
      </View>
    </View>
  );
}

const DEMO_RUN = __DEV__ && process.env.EXPO_PUBLIC_DEMO_RUN === '1';

/** Development only: a made-up cadence that wanders around the target. Null unless the demo is on. */
function useDemoCadence(target: number | undefined) {
  const [tick, setTick] = useState(0);
  React.useEffect(() => {
    if (!DEMO_RUN) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!DEMO_RUN) return null;
  const offset = process.env.EXPO_PUBLIC_DEMO_OFFSET != null ? Number(process.env.EXPO_PUBLIC_DEMO_OFFSET) : Math.round(7 * Math.sin(tick / 5));
  return (target ?? 170) + offset;
}

function Notice({ icon, children }: { icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode }) {
  return (
    <View style={styles.notice}>
      <Ionicons name={icon} size={18} color={colors.textMuted} />
      <Text style={styles.noticeText}>{children}</Text>
    </View>
  );
}

/** Where cues are being felt, and what to fix if the locked-phone fallback can't work. */
function CueDeviceLine({
  device,
  notificationStatus,
}: {
  device: CueDevice;
  notificationStatus: NotificationStatus | null;
}) {
  if (device === 'watch') {
    return <Notice icon="watch-outline">Cues vibrate on your watch.</Notice>;
  }
  if (notificationStatus?.status === 'denied') {
    return (
      <Notice icon="notifications-off-outline">
        Cues vibrate on this iPhone while the screen is on. Notifications are off, so there are no cues while it’s
        locked: turn them on in iPhone Settings › Adagio › Notifications.
      </Notice>
    );
  }
  return (
    <Notice icon="phone-portrait-outline">
      Cues vibrate on this iPhone while the screen is on, and arrive as notifications while it’s locked.
    </Notice>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: space.lg, paddingBottom: space.md, flexGrow: 1, gap: space.md },
  notice: { ...mutedCard, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  noticeText: { ...type.body, flex: 1 },
  segmentCard: { ...card, borderRadius: radius.lg, alignItems: 'center' },
  segmentLabel: { ...type.caption, fontWeight: '600' },
  segmentCountdown: { ...type.number, fontSize: 40, marginTop: space.xs },
  segmentTarget: { fontSize: 14, color: colors.text, fontWeight: '600', marginTop: 4 },
  segmentComplete: { fontSize: 17, fontWeight: '700', color: colors.text },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
  },
  elapsedBlock: { alignItems: 'center', marginBottom: 8 },
  elapsedLabel: { fontSize: 11, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  elapsedTime: { fontSize: 22, fontWeight: '600', color: colors.text, marginTop: 1, fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  pauseButton: {
    backgroundColor: colors.primary,
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endHint: { fontSize: 11, color: colors.textMuted, marginTop: 8, textAlign: 'center' },
});
