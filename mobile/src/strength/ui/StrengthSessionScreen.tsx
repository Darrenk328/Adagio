import React, { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { AccessibilityInfo, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { speakCue, stopCue } from '../../cadence/cueVoice';
import type { WorkoutStackParamList, WorkoutSummaryParams } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { BigButton, useMoveType } from '../../components/ui/move';
import { formatDuration } from '../../utils/duration';
import { useActivityProfile } from '../../activity/ActivityProfileContext';
import { useWorkoutHistory } from '../../workout/WorkoutHistoryContext';
import * as PulseFeedback from '../../../modules/pulse-feedback';
import { PHASE_WORD, exercise, makeTempoPlan, positionWords, tempoCue, tempoLabel, tempoPosition, totalSeconds, type TempoPosition } from '../tempo';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'StrengthSession'>;

// Development only: start partway through, for simulator screenshots.
const DEMO_AT = __DEV__ && process.env.EXPO_PUBLIC_DEMO_STRENGTH_AT ? Number(process.env.EXPO_PUBLIC_DEMO_STRENGTH_AT) : 0;

/**
 * The strength count: one large word (Lower, Pause, Lift, Rest), the count
 * in seconds, and which repetition and set this is. A tap and a spoken
 * word mark each change. Pause and Stop are always on screen; stopping
 * saves what was done.
 */
export default function StrengthSessionScreen({ route, navigation }: Props) {
  const t = useMoveType();
  const { accessibility } = useTextSize();
  const { profile } = useActivityProfile();
  const { addWorkout } = useWorkoutHistory();
  const ex = exercise(route.params.exerciseId);
  const plan = useRef(makeTempoPlan(profile.strength)).current;
  const [elapsed, setElapsed] = useState(DEMO_AT);
  const [paused, setPaused] = useState(false);
  const startedAt = useRef(Date.now());
  const savedRef = useRef(false);
  const previous = useRef<TempoPosition | null>(null);
  const position = tempoPosition(plan, elapsed);
  const done = position.phase === 'done';

  // The clock: counted from real time, so a slow screen never stretches a second.
  useEffect(() => {
    if (paused || done) return;
    const base = Date.now() - elapsed * 1000;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - base) / 1000)), 200);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, done]);

  useEffect(() => {
    PulseFeedback.setKeepScreenOn(true).catch(() => {});
    return () => {
      PulseFeedback.setKeepScreenOn(false).catch(() => {});
      stopCue();
    };
  }, []);

  // One cue a second at most: a word when the phase changes, a light tap in between.
  useEffect(() => {
    if (paused) return;
    const cue = tempoCue(plan, previous.current, position);
    previous.current = position;
    if (cue.tap) PulseFeedback.play(cue.tap === 'strong' ? 'segment' : 'beat').catch(() => {});
    if (cue.say) {
      const text = cue.say;
      AccessibilityInfo.isScreenReaderEnabled()
        .catch(() => false)
        .then((voiceOver) => {
          // VoiceOver users hear it through VoiceOver, so the two voices never talk over each other.
          if (voiceOver) AccessibilityInfo.announceForAccessibility(text);
          else speakCue(text, { rate: 0.9, volume: profile.cueVolume });
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsed, paused]);

  const save = async (): Promise<WorkoutSummaryParams | null> => {
    if (savedRef.current) return null;
    savedRef.current = true;
    stopCue();
    const at = tempoPosition(plan, elapsed);
    const setsDone = at.phase === 'done' ? plan.sets : at.phase === 'rest' ? at.set : at.set - 1;
    const repsDone = at.phase === 'done' ? plan.sets * plan.reps : setsDone * plan.reps + (at.phase === 'rest' ? 0 : at.repsDone);
    const summary: WorkoutSummaryParams = {
      playlistName: ex.name,
      durationSec: Math.min(elapsed, totalSeconds(plan)),
      cadenceSource: 'none',
      unit: 'spm',
      activity: 'strength',
      tolerance: 0,
      paceUnit: 'mi',
      samples: [],
      songs: [],
      startedAtMs: startedAt.current,
      musicFree: true,
      strength: { exerciseId: ex.id, tempo: tempoLabel(plan.tempo), sets: plan.sets, reps: plan.reps, setsDone, repsDone },
    };
    const saved = await addWorkout(summary).catch(() => null);
    return saved ?? summary;
  };

  const finish = async () => {
    const summary = await save();
    if (summary) navigation.replace('MoveSummary', summary);
  };

  // The last repetition is done: save and show the summary.
  useEffect(() => {
    if (done) void finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const confirmStop = () =>
    Alert.alert('Finish now?', 'What you have done will be saved.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Finish', onPress: () => void finish() },
    ]);

  const working = position.phase === 'lower' || position.phase === 'pause' || position.phase === 'lift';
  const big = position.phase === 'rest' || position.phase === 'ready' ? String(Math.ceil(position.remainingSec)) : String(position.count);

  useLayoutEffect(() => {
    navigation.setOptions({ title: ex.name });
  }, [navigation, ex.name]);

  return (
    <View style={styles.container} onMagicTap={() => setPaused((p) => !p)}>
      {/* Scrolls, so nothing is ever hidden behind the buttons at the largest text sizes. */}
      <ScrollView style={styles.flex} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View
          style={[styles.hero, working && styles.heroOn]}
          accessible
          accessibilityLabel={`${paused ? 'Paused. ' : ''}${PHASE_WORD[position.phase]}. ${positionWords(plan, position)}`}
        >
          <Text style={[t.title, styles.phase]} maxFontSizeMultiplier={1.5} numberOfLines={1} adjustsFontSizeToFit>
            {paused ? 'Paused' : PHASE_WORD[position.phase]}
          </Text>
          <Text style={[t.title, styles.count]} maxFontSizeMultiplier={1.3}>
            {big}
          </Text>
          <Text style={t.small}>{position.phase === 'rest' || position.phase === 'ready' ? 'seconds to go' : `of ${position.phaseSec}`}</Text>
        </View>
        <View key={accessibility ? 'stacked' : 'side-by-side'} style={[styles.row, accessibility && styles.column]}>
          <View style={[styles.stat, accessibility && styles.noFlex]}>
            <Text style={[t.heading, styles.number]}>
              {working ? position.rep : position.repsDone} of {plan.reps}
            </Text>
            <Text style={t.small} maxFontSizeMultiplier={1.8}>repetitions</Text>
          </View>
          <View style={[styles.stat, accessibility && styles.noFlex]}>
            <Text style={[t.heading, styles.number]}>
              {position.set} of {plan.sets}
            </Text>
            <Text style={t.small} maxFontSizeMultiplier={1.8}>sets</Text>
          </View>
          {!t.simple && (
            <View style={[styles.stat, accessibility && styles.noFlex]}>
              <Text style={[t.heading, styles.number]}>{formatDuration(Math.max(0, totalSeconds(plan) - elapsed))}</Text>
              <Text style={t.small}>to go</Text>
            </View>
          )}
        </View>
      </ScrollView>
      <View key={accessibility ? 'stacked' : 'side-by-side'} style={[styles.footer, accessibility && styles.column]}>
        <BigButton kind="quiet" icon={paused ? 'play' : 'pause'} label={paused ? 'Resume' : 'Pause'} onPress={() => setPaused((p) => !p)} style={[styles.flex, accessibility && styles.noFlex]} />
        <BigButton kind="stop" icon="stop" label="Stop" spokenLabel="Stop and save" onPress={confirmStop} style={[styles.flex, accessibility && styles.noFlex]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  body: { flexGrow: 1, padding: space.lg, gap: space.md },
  flex: { flex: 1 },
  hero: { ...card, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: space.xs, paddingVertical: space.xl, flexGrow: 1, minHeight: 280 },
  heroOn: { borderColor: colors.text, borderWidth: 2 },
  phase: { fontSize: 48, lineHeight: 56 },
  count: { fontSize: 120, lineHeight: 128, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: space.md },
  column: { flexDirection: 'column' },
  // Stacked (largest text sizes): each item takes the height its own words need.
  noFlex: { flex: 0 },
  stat: { ...card, flex: 1, alignItems: 'center', paddingVertical: space.md },
  number: { fontVariant: ['tabular-nums'] },
  footer: { flexDirection: 'row', gap: space.md, padding: space.lg, paddingBottom: space.xl, borderTopWidth: 1, borderTopColor: colors.border },
});
