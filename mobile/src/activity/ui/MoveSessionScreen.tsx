import React, { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { AccessibilityInfo, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { speakCue, stopCue } from '../../cadence/cueVoice';
import { useActivityProfile } from '../ActivityProfileContext';
import type { PlayedSong, WorkoutStackParamList, WorkoutSummaryParams } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { BigButton, NoteCard, useMoveType } from '../../components/ui/move';
import { formatDuration } from '../../utils/duration';
import { spokenDuration } from '../../workout/runStatus';
import { useSettings } from '../../settings/SettingsContext';
import { useLiveCadence } from '../../cadence/LiveCadenceContext';
import { useWorkoutEngine } from '../../workout/useWorkoutEngine';
import { useWorkoutHistory } from '../../workout/WorkoutHistoryContext';
import { isMood } from '../mood';
import { useDemoRhythm } from '../../workout/demoCadence';
import { useLocalPlayback } from '../../localMusic/useLocalPlayback';
import LocalNowPlaying from '../../localMusic/LocalNowPlaying';
import { CueBannerView } from '../../pulse/PulseVisuals';
import * as PulseFeedback from '../../../modules/pulse-feedback';
import { usePlans } from '../../plans';
import { UNWELL_BUTTON, UNWELL_MESSAGE } from '../../safety/copy';
import { sessionCoaching } from '../../safety/safety';
import { ACTIVITIES, spokenRhythm } from '../activity';
import { comfortStatus, minutesText, plannedTimeMessage, plannedTimeReached, sessionTitle } from '../session';
import { summaryScreenFor } from '../progress';
import { usePedalEstimate } from '../usePedalEstimate';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'MoveSession'>;
type IconName = keyof typeof Ionicons.glyphMap;

/**
 * A walk, a gentle ride or a recovery session while it is happening.
 *
 * One number (the rhythm), one line saying how it is going, the time, and
 * two large buttons: Pause and Stop. Stopping always saves the session.
 * Recovery sessions also have "Feeling unwell? Stop now", which ends the
 * session at once and shows what to do.
 *
 * The clock, the rhythm source, the cues and the saving are the same
 * workout engine a run uses (useWorkoutEngine), told which activity this is.
 */
export default function MoveSessionScreen({ route, navigation }: Props) {
  const preset = route.params;
  const { activity, gentle, targetCadence, tolerance, ceiling, plannedMinutes, planSessionId, local } = preset;
  const a = ACTIVITIES[activity];
  const coaching = sessionCoaching(activity, { gentle });
  const t = useMoveType();
  const { accessibility } = useTextSize();
  const settings = useSettings();
  const live = useLiveCadence();
  const { completeSession } = usePlans();
  const { updateWorkout } = useWorkoutHistory();
  const cueVolume = useActivityProfile().profile.cueVolume;
  const isFocused = useIsFocused();
  const [isPaused, setIsPaused] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [unwell, setUnwell] = useState(false);
  const [timeNote, setTimeNote] = useState<string | null>(null);
  const playedRef = useRef<PlayedSong[]>([]);
  const endedRef = useRef(false);
  const summaryRef = useRef<WorkoutSummaryParams | null>(null);
  const title = sessionTitle(preset);

  const running = !isPaused && !isEnding;
  const demo = useDemoRhythm(targetCadence);
  // No pedal sensor: the phone on the rider's leg estimates pedal speed.
  const estimating = !!preset.phoneEstimate && demo == null;
  const pedal = usePedalEstimate(estimating && running);
  const usingEstimate = estimating && pedal.available;
  const cadenceSource = demo != null || usingEstimate ? 'appleWatch' : settings.cadenceSource;
  const connected = demo != null || (usingEstimate ? pedal.live : live.connectionStatus === 'ready');
  const current = demo ?? (usingEstimate ? pedal.value : connected ? live.currentCadence : null);

  const engine = useWorkoutEngine({
    title,
    musicSource: local ? 'local' : 'none',
    musicBpm: local && running ? targetCadence : null,
    accessToken: null,
    activity,
    gentle,
    ceiling,
    targetCadence,
    tolerance,
    unit: a.storedUnit,
    started: true,
    running,
    isFocused,
    trackRoute: !preset.indoor,
    rhythmOverride: usingEstimate ? { value: pedal.value, readings: pedal.readings, live: pedal.live } : null,
    // Save / Discard on the Garmin ends this session the same way. A gentle session is always kept.
    onWatchEnded: () => void finish(),
  });
  const { elapsedSec } = engine;

  // The person's own files (when chosen): each song plays at exactly the target rhythm.
  // Footfall sync listens for steps, so it is only for walking.
  const footfallSync = !!local?.footfallSync && activity !== 'cycle';
  const music = useLocalPlayback({ queue: local?.queue, targetCadence, running, footfallSync });
  const playingId = music.current?.id;
  useEffect(() => {
    const song = music.current;
    if (song && playedRef.current[playedRef.current.length - 1]?.id !== song.id) {
      playedRef.current.push({ id: song.id, title: song.title, artist: song.artist });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingId]);

  // The screen stays on for the whole session: the buttons must always be one tap away.
  useEffect(() => {
    PulseFeedback.setKeepScreenOn(true).catch(() => {});
    return () => {
      PulseFeedback.setKeepScreenOn(false).catch(() => {});
    };
  }, []);

  // The planned time: said once, kindly. The session carries on until the person stops it.
  const toldRef = useRef(false);
  useEffect(() => {
    if (!plannedTimeReached(elapsedSec, plannedMinutes, toldRef.current)) return;
    toldRef.current = true;
    const text = plannedTimeMessage(plannedMinutes as number, a.noun);
    setTimeNote(text);
    AccessibilityInfo.isScreenReaderEnabled()
      .catch(() => false)
      .then((voiceOver) => (voiceOver ? AccessibilityInfo.announceForAccessibility(text) : speakCue(text, { rate: 0.9, volume: cueVolume })));
  }, [elapsedSec, plannedMinutes, a.noun]);

  async function finish() {
    if (endedRef.current) return;
    endedRef.current = true;
    setIsEnding(true);
    let summary = await engine.finish({ songs: playedRef.current });
    // The optional mood answer given before starting is kept with the session.
    if (isMood(preset.moodBefore)) {
      summary = { ...summary, mood: { before: preset.moodBefore } };
      if (typeof summary.id === 'string') void updateWorkout(summary.id, { mood: { before: preset.moodBefore } }).catch(() => {});
    }
    if (planSessionId && typeof summary.id === 'string') {
      void completeSession(planSessionId, { id: summary.id, durationSec: summary.durationSec }).catch(() => {});
    }
    return summary;
  }

  const stop = async () => {
    const summary = await finish();
    if (summary) navigation.replace(summaryScreenFor(summary), summary);
  };

  const confirmStop = () => {
    Alert.alert(`Finish your ${a.noun}?`, 'It will be saved.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Finish', onPress: () => void stop() },
    ]);
  };

  // "Feeling unwell? Stop now": no question asked. The session ends and is saved, and the screen says what to do.
  const stopUnwell = async () => {
    setUnwell(true);
    stopCue();
    AccessibilityInfo.announceForAccessibility(`Stopped. ${UNWELL_MESSAGE}`);
    const summary = await finish();
    if (summary) summaryRef.current = summary;
  };

  // The name of the session goes in the bar at the top, so the screen below starts with the rhythm.
  // (Every hook must stay above the "unwell" return below.)
  useLayoutEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

  if (unwell) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.unwell}>
        <Ionicons name="hand-left" size={56} color={colors.danger} accessible={false} />
        <Text accessibilityRole="header" style={t.title}>
          Stopped
        </Text>
        <Text style={[t.body, styles.unwellText]}>{UNWELL_MESSAGE}</Text>
        <Text style={t.small}>Your session has been saved. Sit down and rest.</Text>
        <BigButton
          kind="quiet"
          label="I’m okay. Close"
          onPress={() => (summaryRef.current ? navigation.replace('MoveSummary', { ...summaryRef.current, stoppedUnwell: true }) : navigation.popToTop())}
        />
      </ScrollView>
    );
  }

  const status = comfortStatus({ activity, gentle, current, target: targetCadence, tolerance, live: connected, noSource: cadenceSource === 'none', estimate: usingEstimate });
  const statusColour = status.state === 'comfortable' ? colors.success : status.state === 'above' ? colors.warning : colors.text;
  const left = plannedMinutes != null ? Math.max(0, plannedMinutes * 60 - elapsedSec) : null;
  const distance = engine.runTracking.active && engine.runTracking.distanceMeters > 20 ? engine.runTracking.distanceMeters : null;

  return (
    // Magic Tap (two-finger double-tap with VoiceOver) pauses or resumes from anywhere.
    <View style={styles.container} onMagicTap={() => !isEnding && setIsPaused((p) => !p)}>
      <CueBannerView banner={engine.cueBanner} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View
          style={styles.hero}
          accessible
          accessibilityLabel={current != null ? `${spokenRhythm(activity, current)}. ${status.text}.` : status.text}
        >
          <Text style={[t.title, styles.heroNumber]} maxFontSizeMultiplier={1.4} numberOfLines={1} adjustsFontSizeToFit>
            {current != null ? Math.round(current) : '–'}
          </Text>
          <Text style={t.body}>{usingEstimate ? `${a.rhythmUnit} (estimate)` : a.rhythmUnit}</Text>
          <View style={styles.statusRow}>
            <Ionicons name={status.icon as IconName} size={t.simple ? 34 : 28} color={statusColour} />
            <Text style={[t.heading, { color: statusColour }]}>{status.text}</Text>
          </View>
          {!t.simple && cadenceSource !== 'none' && (
            <Text style={t.small}>
              Your comfortable range: {targetCadence - tolerance} to {Math.min(targetCadence + tolerance, ceiling)}
            </Text>
          )}
        </View>

        <View key={accessibility ? 'stacked' : 'side-by-side'} style={[styles.row, accessibility && styles.column]}>
          <View style={[styles.stat, accessibility && styles.noFlex]} accessible accessibilityLabel={`${isPaused ? 'Paused at' : 'Time'} ${spokenDuration(elapsedSec)}`}>
            <Text style={[t.title, styles.statNumber]}>
              {formatDuration(elapsedSec)}
            </Text>
            <Text style={t.small}>{isPaused ? 'Paused' : 'Time'}</Text>
          </View>
          {left != null && left > 0 && (
            <View style={[styles.stat, accessibility && styles.noFlex]} accessible accessibilityLabel={`${spokenDuration(left)} to go`}>
              <Text style={[t.title, styles.statNumber]}>
                {formatDuration(left)}
              </Text>
              <Text style={t.small}>To go</Text>
            </View>
          )}
          {distance != null && !t.simple && (
            <View style={[styles.stat, accessibility && styles.noFlex]} accessible accessibilityLabel={`${(distance / 1609.344).toFixed(2)} miles`}>
              <Text style={[t.title, styles.statNumber]}>
                {(distance / 1609.344).toFixed(2)}
              </Text>
              <Text style={t.small}>Miles</Text>
            </View>
          )}
        </View>

        {timeNote && <NoteCard icon="flag-outline" text={timeNote} />}
        {engine.watchError && <NoteCard icon="watch-outline" text={engine.watchError} tone="caution" />}
        {estimating && !pedal.available && (
          <NoteCard icon="phone-portrait-outline" text="This iPhone can’t estimate pedal speed right now, so Adagio is keeping time only." tone="caution" />
        )}
        {cadenceSource === 'none' && !estimating && (
          <NoteCard icon="time-outline" text="Nothing is counting your steps, so Adagio is keeping time only. You can choose a watch or this iPhone in Settings." />
        )}
        {preset.uncalibrated && cadenceSource !== 'none' && !t.simple && (
          <NoteCard icon="timer-outline" text="This target is a cautious starting point. Measure your own comfortable rhythm from the setup screen to make it yours." />
        )}
        {music.active && <LocalNowPlaying music={music} footfallOn={footfallSync} />}
        {coaching.style === 'gentle' && !t.simple && <Text style={[t.small, styles.centre]}>Take a break whenever you like.</Text>}
      </ScrollView>

      <View style={styles.footer}>
        {coaching.safety.unwellButton && (
          <BigButton kind="stop" icon="hand-left" label={UNWELL_BUTTON} onPress={() => void stopUnwell()} hint="Ends the session now and shows what to do" />
        )}
        <View key={accessibility ? 'stacked' : 'side-by-side'} style={[styles.row, accessibility && styles.column]}>
          <BigButton
            kind="quiet"
            icon={isPaused ? 'play' : 'pause'}
            label={isPaused ? 'Resume' : 'Pause'}
            onPress={() => setIsPaused((p) => !p)}
            disabled={isEnding}
            style={[styles.flex, accessibility && styles.noFlex]}
          />
          <BigButton
            kind={coaching.safety.unwellButton ? 'quiet' : 'stop'}
            icon="stop"
            label="Stop"
            spokenLabel={`Stop and save your ${a.noun}`}
            onPress={confirmStop}
            disabled={isEnding}
            style={[styles.flex, accessibility && styles.noFlex]}
          />
        </View>
        {plannedMinutes != null && !t.simple && (
          <Text style={[t.small, styles.centre]} maxFontSizeMultiplier={1.5}>
            Planned: {minutesText(plannedMinutes)}. Stopping early still saves your {a.noun}.
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.md, flexGrow: 1 },
  hero: { ...card, borderRadius: radius.lg, alignItems: 'center', gap: space.xs, paddingVertical: space.xl },
  heroNumber: { fontSize: 96, lineHeight: 104, fontVariant: ['tabular-nums'] },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm, flexWrap: 'wrap', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: space.md },
  column: { flexDirection: 'column' },
  // Stacked (largest text sizes): each item takes the height its own words need.
  noFlex: { flex: 0 },
  stat: { ...card, flex: 1, alignItems: 'center', paddingVertical: space.md },
  statNumber: { fontVariant: ['tabular-nums'] },
  centre: { textAlign: 'center' },
  footer: { padding: space.lg, paddingBottom: space.xl, gap: space.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background },
  unwell: { padding: space.xl, gap: space.lg, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  unwellText: { textAlign: 'center', fontWeight: '700' },
});
