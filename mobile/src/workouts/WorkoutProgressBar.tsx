import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/colors';
import { radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { KIND_COLOR, KIND_HEIGHT } from './kindStyle';
import {
  describeStep,
  describeStepSpoken,
  estimateStepSeconds,
  formatClock,
  formatDistance,
  formatDistanceSpoken,
  formatDurationSpoken,
  stepLabel,
  type DistanceUnits,
  type ExpandedStep,
  type Sport,
} from './model';
import type { WorkoutProgress } from './progress';
import { useReduceMotion } from './useReduceMotion';

type Props = {
  /** The flat step list: expandSteps(workout). */
  steps: ExpandedStep[];
  /** From workoutProgress() / useWorkoutProgress(). */
  progress: WorkoutProgress<ExpandedStep>;
  units: DistanceUnits;
  sport?: Sport;
  /** Used to size distance steps in the bar (seconds per km). */
  paceSecPerKm?: number;
};

const BAR_HEIGHT = 22;

/**
 * The run screen's workout bar: one block per step (as wide as the step is
 * long), the current block filling up, the step's name, what is left of
 * it, and what comes next.
 *
 * VoiceOver gets ONE element for all of it: the label says the step and
 * what is next, the value says what is left. With Reduce Motion on, the
 * fill jumps instead of sliding.
 */
export default function WorkoutProgressBar({ steps, progress, units, sport = 'run', paceSecPerKm }: Props) {
  const { accessibility: stack } = useTextSize();
  const reduceMotion = useReduceMotion();

  // The current block's fill, 0..1. It slides between ticks (the engine
  // ticks once a second) unless Reduce Motion is on or the step changed.
  const fill = useRef(new Animated.Value(progress.stepFraction)).current;
  const lastIndex = useRef(progress.stepIndex);
  useEffect(() => {
    const stepChanged = lastIndex.current !== progress.stepIndex;
    lastIndex.current = progress.stepIndex;
    if (reduceMotion || stepChanged) {
      fill.stopAnimation();
      fill.setValue(progress.stepFraction);
      return;
    }
    const animation = Animated.timing(fill, {
      toValue: progress.stepFraction,
      duration: 900,
      easing: Easing.linear,
      useNativeDriver: false, // animating width
    });
    animation.start();
    return () => animation.stop();
  }, [progress.stepFraction, progress.stepIndex, reduceMotion, fill]);

  const { step, nextStep, finished } = progress;
  const title = finished || !step ? 'Workout complete' : stepLabel(step);
  const detail = step ? describeStep(step, units, sport) : 'All steps done. Keep going or end the workout.';
  const remaining = !step ? '' : progress.unit === 'seconds' ? formatClock(progress.stepRemaining) : formatDistance(progress.stepRemaining, units);
  const remainingSpoken = !step
    ? ''
    : progress.unit === 'seconds'
      ? formatDurationSpoken(Math.ceil(progress.stepRemaining))
      : formatDistanceSpoken(progress.stepRemaining, units);
  const nextText = finished ? '' : nextStep ? `Next: ${stepLabel(nextStep)} · ${describeStep(nextStep, units, sport)}` : 'Last step';
  const percent = Math.round(progress.overallFraction * 100);

  // Spoken in full words ("steps per minute", "minutes"): this is heard mid-run.
  const a11yLabel =
    finished || !step
      ? 'Workout progress. Workout complete.'
      : `Workout progress. ${title}, ${describeStepSpoken(step, units, sport)}. ${nextStep ? `Next: ${stepLabel(nextStep)}, ${describeStepSpoken(nextStep, units, sport)}` : 'This is the last step'}.`;
  const a11yValue = finished
    ? 'All steps done'
    : `${remainingSpoken} left in this step. Step ${progress.stepIndex + 1} of ${steps.length}, ${percent} percent of the workout done.`;

  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={a11yLabel}
      accessibilityValue={{ min: 0, max: 100, now: percent, text: a11yValue }}
    >
      <View style={[styles.headerRow, stack && styles.headerRowStacked]}>
        <View style={styles.titleBlock}>
          <Text style={type.headline}>{title}</Text>
          <Text style={type.caption}>{detail}</Text>
        </View>
        {!!remaining && (
          <View style={[styles.remainingBlock, stack && styles.remainingBlockStacked]}>
            <Text style={[type.number, styles.remaining]}>{remaining}</Text>
            <Text style={type.caption}>left</Text>
          </View>
        )}
      </View>

      <View style={[styles.bar, { gap: steps.length > 30 ? 1 : 2 }]}>
        {steps.map((s, i) => {
          const done = finished || i < progress.stepIndex;
          const current = !finished && i === progress.stepIndex;
          return (
            <View
              key={s.id}
              style={[
                styles.block,
                {
                  flexGrow: estimateStepSeconds(s, paceSecPerKm) + 1,
                  height: Math.round(BAR_HEIGHT * KIND_HEIGHT[s.kind]),
                },
                // The current block gets an outline as well as its fill, so
                // "you are here" doesn't depend on colour.
                current && styles.blockCurrent,
              ]}
            >
              {done && <View style={[StyleSheet.absoluteFill, { backgroundColor: KIND_COLOR[s.kind] }]} />}
              {current && (
                <Animated.View
                  style={[
                    styles.fill,
                    { backgroundColor: KIND_COLOR[s.kind], width: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) },
                  ]}
                />
              )}
            </View>
          );
        })}
      </View>

      {!!nextText && <Text style={[type.caption, styles.next]}>{nextText}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch', paddingVertical: space.sm },
  headerRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: space.md },
  headerRowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: space.xs },
  titleBlock: { flex: 1 },
  remainingBlock: { alignItems: 'flex-end' },
  remainingBlockStacked: { alignItems: 'flex-start' },
  remaining: { fontSize: 24 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', height: BAR_HEIGHT, marginTop: space.sm },
  block: { flexBasis: 0, minWidth: 2, borderRadius: radius.sm / 3, backgroundColor: colors.border, overflow: 'hidden' },
  blockCurrent: { borderWidth: 1, borderColor: colors.text },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  next: { marginTop: space.sm },
});
