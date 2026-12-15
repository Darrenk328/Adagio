import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../theme/colors';
import { KIND_COLOR, KIND_HEIGHT } from './kindStyle';
import { estimateStepSeconds, expandSteps, summariseShape, type DistanceUnits, type StructuredWorkout } from './model';

type Props = {
  workout: Pick<StructuredWorkout, 'steps'>;
  units: DistanceUnits;
  /** Height of the tallest block, in points. */
  height?: number;
  paceSecPerKm?: number;
  /**
   * Set when the same words are already shown as text right next to the
   * strip: VoiceOver then skips the picture instead of reading it twice.
   */
  decorative?: boolean;
};

/**
 * A small picture of a workout's shape: one block per step, as wide as the
 * step is long. Work blocks are tall, recoveries short, so the pattern is
 * clear without relying on colour. VoiceOver reads the shape as a sentence.
 */
export default function WorkoutStepStrip({ workout, units, height = 28, paceSecPerKm, decorative }: Props) {
  const steps = useMemo(() => expandSteps(workout), [workout]);
  const label = useMemo(() => `Workout shape: ${summariseShape(workout, units)}`, [workout, units]);
  return (
    <View
      style={[styles.strip, { height, gap: steps.length > 30 ? 1 : 2 }]}
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : 'image'}
      accessibilityLabel={decorative ? undefined : label}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'yes'}
    >
      {steps.map((step) => (
        <View
          key={step.id}
          style={{
            // +1 so a broken zero-length step still shows as a sliver.
            flexGrow: estimateStepSeconds(step, paceSecPerKm) + 1,
            flexBasis: 0,
            minWidth: 2,
            height: Math.round(height * KIND_HEIGHT[step.kind]),
            borderRadius: 3,
            backgroundColor: KIND_COLOR[step.kind],
          }}
        />
      ))}
      {steps.length === 0 && <View style={styles.empty} />}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'flex-end', alignSelf: 'stretch' },
  empty: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
});
