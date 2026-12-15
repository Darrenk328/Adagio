import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { mutedCard, radius, space, TOUCH_TARGET } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { SPORT_CONFIG, SPORTS, type Sport } from './sport';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

type Props = {
  /** The sport that is picked now. */
  value: Sport;
  onChange: (sport: Sport) => void;
  /** True when a Bluetooth bike cadence sensor is paired (remembered). */
  hasBikeSensor: boolean;
  /** Opens the Sensors screen, from the hint under the picker. */
  onOpenSensors: () => void;
};

/**
 * Run / Bike choice for the start screen. Two radio buttons side by side
 * (stacked at the Accessibility text sizes). Bike carries a "beta" tag.
 * When Bike is picked and no crank sensor is paired, a hint explains what
 * is needed and offers to open Sensors.
 */
export default function SportPicker({ value, onChange, hasBikeSensor, onOpenSensors }: Props) {
  const { accessibility } = useTextSize();
  const needsSensor = value === 'bike' && !hasBikeSensor;

  return (
    <View>
      <View
        style={[styles.segmented, accessibility && styles.stacked]}
        accessibilityRole="radiogroup"
        accessibilityLabel="Sport"
      >
        {SPORTS.map((sport) => {
          const config = SPORT_CONFIG[sport];
          const checked = value === sport;
          return (
            <Pressable
              key={sport}
              style={({ pressed }) => [
                styles.segment,
                accessibility && styles.segmentStacked,
                checked && styles.segmentActive,
                pressed && !checked && styles.pressed,
              ]}
              onPress={() => onChange(sport)}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              accessibilityLabel={config.beta ? `${config.label}, beta` : config.label}
            >
              {/* Filled icon = picked, outline = not: the choice isn't shown by colour alone. */}
              <Ionicons
                name={(checked ? config.icon : config.iconOutline) as IconName}
                size={18}
                color={checked ? colors.text : colors.textMuted}
              />
              <Text style={[styles.segmentText, checked && styles.segmentTextActive]}>{config.label}</Text>
              {config.beta && (
                <View style={styles.betaTag}>
                  <Text style={styles.betaText}>beta</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      {needsSensor && (
        <View style={styles.hintCard}>
          <View style={styles.hintRow}>
            <Ionicons name="bluetooth" size={18} color={colors.text} style={styles.hintIcon} />
            <Text style={styles.hintText}>{SPORT_CONFIG.bike.sensorNeededCopy}</Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.hintButton, pressed && styles.pressed]}
            onPress={onOpenSensors}
            accessibilityRole="button"
            accessibilityHint="Opens Sensors, where you can pair a cadence sensor"
          >
            <Text style={styles.hintButtonText}>Set up a sensor</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  segmented: { flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.sm, padding: space.xs },
  // Larger Text (accessibility sizes): options stack so words wrap whole.
  stacked: { flexDirection: 'column' },
  segment: {
    flex: 1,
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm - 2,
  },
  // Stacked: size to the text; flex: 1 in a column collapsed to 0 height.
  segmentStacked: { flex: 0 },
  segmentActive: { backgroundColor: colors.selectedFill },
  pressed: { opacity: 0.6 },
  segmentText: { fontSize: 15, fontWeight: '600', color: colors.textMuted },
  segmentTextActive: { color: colors.text },
  betaTag: {
    borderWidth: 1,
    borderColor: colors.textMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  betaText: { fontSize: 11, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.4 },
  hintCard: { ...mutedCard, marginTop: space.md },
  hintRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  hintIcon: { marginTop: 1 },
  hintText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  hintButton: {
    marginTop: space.sm,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintButtonText: { fontSize: 15, fontWeight: '600', color: colors.text, textAlign: 'center' },
});
