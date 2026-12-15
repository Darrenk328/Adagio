import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { TITLE_MAX_SCALE } from '../theme/useTextSize';
import { formatDuration } from '../utils/duration';
import { useSettings } from '../settings/SettingsContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { usePulseSettings, beatIntervalMs } from '../pulse/PulseSettingsContext';
import { useWorkoutEngine } from '../workout/useWorkoutEngine';
import { CueBannerView, PulseZonePanel, zonePanelNumbers } from '../pulse/PulseVisuals';
import { RunStatsCard, LiveCadenceCard } from '../components/WorkoutCards';
import type { WorkoutStackParamList } from '../navigation/WorkoutStack';
import type { CueDevice } from '../pulse/usePulseFeedback';
import type { NotificationStatus } from '../../modules/pulse-feedback';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'Run'>;

const RUN_TITLE = 'Run without music';

/**
 * A run with no music: Pulse Mode's music-free path. Same engine as
 * NowPlaying (clock, intervals, GPS, watch, cues, saving); instead of the
 * music, the Pulse Mode colour state fills the screen.
 */
export default function RunScreen({ route, navigation }: Props) {
  const { segments, unit, targetCadence, tolerance, paceUnit, targetPaceSeconds } = route.params;
  const { cadenceSource } = useSettings();
  const { pulse } = usePulseSettings();
  const {
    connectionStatus,
    watchAppRunning,
    currentCadence,
    currentSteps,
    currentSpeedMps,
    currentDistanceMeters,
    deviceName,
  } = useLiveCadence();
  const isFocused = useIsFocused();
  const [isPaused, setIsPaused] = useState(false);
  const [isEnding, setIsEnding] = useState(false);

  const engine = useWorkoutEngine({
    title: RUN_TITLE,
    musicSource: 'none',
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
  const showZone = pulse.enabled && pulse.visuals && cadenceSource !== 'none';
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
    const summary = await engine.finish({ songs: [] });
    navigation.replace('WorkoutSummary', summary);
  };

  const confirmEnd = () => {
    Alert.alert('End run?', 'You’ll see your summary.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'End run', style: 'destructive', onPress: () => void finish() },
    ]);
  };

  return (
    <View style={styles.container}>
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

        {!pulse.enabled && (
          <Notice icon="pulse-outline">
            Pulse Mode is off, so cues are spoken. Turn it on in Settings to feel them as vibrations instead.
          </Notice>
        )}

        {pulse.enabled && cadenceSource !== 'none' && (
          <CueDeviceLine device={engine.cueDevice} notificationStatus={engine.notificationStatus} />
        )}

        {hasSegments && (
          <View style={styles.segmentCard}>
            {segmentsComplete ? (
              <Text style={styles.segmentComplete}>Intervals complete 🎉</Text>
            ) : (
              <>
                <Text style={styles.segmentLabel}>
                  Interval {segmentIndex + 1} of {segments!.length} · {currentSegment?.label}
                </Text>
                <Text style={styles.segmentCountdown}>{formatDuration(segmentRemainingSec)}</Text>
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
            targetCadence={activeTargetCadence}
            tolerance={tolerance}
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
        <View style={styles.elapsedBlock}>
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
  scrollContent: { padding: 20, paddingBottom: 12, flexGrow: 1 },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.surfaceMuted,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    marginTop: 4,
  },
  noticeText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  segmentCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 16,
    marginTop: 14,
    alignItems: 'center',
  },
  segmentLabel: { fontSize: 14, color: colors.textMuted, fontWeight: '600' },
  segmentCountdown: { fontSize: 40, fontWeight: '700', color: colors.text, marginTop: 4 },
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
