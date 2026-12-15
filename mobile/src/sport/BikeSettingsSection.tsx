import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import { colors } from '../theme/colors';
import { radius, space, TOUCH_TARGET } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { BIKE_MATCH_MODE_LABEL, BIKE_MATCH_MODES, explainBikeMatching } from './bikeMatching';
import { clampTarget, SPORT_CONFIG } from './sport';
import { useSportSettings } from './SportSettingsContext';

const DONE_BAR_ID = 'bikeSettingsDoneBar';

/**
 * Settings › Bike: what the music follows (pedal strokes or
 * revolutions) and the RPM a ride starts on. Takes no props; reads and
 * saves through SportSettingsContext. Put it inside Settings' scroll view.
 */
export default function BikeSettingsSection() {
  const { sportSettings, updateSportSettings } = useSportSettings();
  const { accessibility } = useTextSize();
  const bike = SPORT_CONFIG.bike;
  const savedTarget = sportSettings.bikeDefaultTargetRpm;

  // The box holds what is being typed; it is saved (and tidied into
  // 50-130) when the keyboard closes.
  const [targetText, setTargetText] = useState(String(savedTarget));
  useEffect(() => setTargetText(String(savedTarget)), [savedTarget]);

  const commitTarget = () => {
    const next = clampTarget('bike', targetText);
    setTargetText(String(next));
    if (next !== savedTarget) void updateSportSettings({ bikeDefaultTargetRpm: next });
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.sectionLabel}>
        Bike
      </Text>
      <View style={styles.card}>
        <Text style={styles.rowLabel}>Music follows</Text>
        {/* The option labels are long, so they are always a list, never side by side. */}
        <View accessibilityRole="radiogroup" accessibilityLabel="Music follows">
          {BIKE_MATCH_MODES.map((mode) => {
            const checked = sportSettings.bikeMatchMode === mode;
            return (
              <Pressable
                key={mode}
                style={({ pressed }) => [styles.option, checked && styles.optionActive, pressed && !checked && styles.pressed]}
                onPress={() => updateSportSettings({ bikeMatchMode: mode })}
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                accessibilityLabel={BIKE_MATCH_MODE_LABEL[mode]}
                accessibilityHint={explainBikeMatching(mode, savedTarget)}
              >
                <Ionicons
                  name={checked ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={checked ? colors.text : colors.textMuted}
                />
                <Text style={[styles.optionText, checked && styles.optionTextActive]}>{BIKE_MATCH_MODE_LABEL[mode]}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.hint}>{explainBikeMatching(sportSettings.bikeMatchMode, savedTarget)}</Text>

        <View style={[styles.targetRow, accessibility && styles.targetRowStacked]}>
          <Text style={[styles.rowLabel, styles.targetLabel, accessibility && styles.targetLabelStacked]}>
            Default target ({bike.unitLabel})
          </Text>
          <TextInput
            style={styles.input}
            value={targetText}
            onChangeText={(t) => setTargetText(t.replace(/[^0-9]/g, '').slice(0, 3))}
            onBlur={commitTarget}
            onSubmitEditing={commitTarget}
            keyboardType="number-pad"
            inputAccessoryViewID={DONE_BAR_ID}
            selectTextOnFocus
            placeholder={String(bike.defaultTarget)}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={`Default bike target, in ${bike.spokenUnit}`}
            accessibilityHint={`Between ${bike.range.min} and ${bike.range.max}`}
          />
        </View>
        <Text style={styles.hint}>
          The RPM a new ride starts on ({bike.range.min}–{bike.range.max}). Most riders are comfortable around 80–95.
        </Text>

        <Text style={styles.hint}>
          <Ionicons name="bluetooth" size={12} /> {bike.sensorNeededCopy}
        </Text>
      </View>
      <KeyboardDoneBar nativeID={DONE_BAR_ID} />
    </>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: space.lg,
    marginBottom: space.sm,
  },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: space.lg },
  rowLabel: { fontSize: 15, fontWeight: '600', color: colors.text, marginBottom: space.sm },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: TOUCH_TARGET,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: 'transparent',
    marginBottom: space.xs,
  },
  optionActive: { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
  pressed: { opacity: 0.6 },
  optionText: { flex: 1, fontSize: 15, color: colors.textMuted },
  optionTextActive: { color: colors.text, fontWeight: '600' },
  hint: { fontSize: 12, lineHeight: 17, color: colors.textMuted, marginTop: space.xs },
  targetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, marginTop: space.lg },
  // Larger Text (accessibility sizes): the box goes under its label.
  targetRowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: space.sm },
  targetLabel: { flex: 1, marginBottom: 0 },
  targetLabelStacked: { flex: 0 },
  input: {
    minWidth: 84,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: 18,
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
