import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { primaryButton, radius, space, TOUCH_TARGET, type } from '../theme/design';

/** Small shared buttons for the plan screens, so all three look and behave the same. */

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function PrimaryButton({ text, label, onPress, disabled, grow }: { text: string; label?: string; onPress: () => void; disabled?: boolean; grow?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? text}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.primary, grow && styles.grow, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={styles.primaryText}>{text}</Text>
    </Pressable>
  );
}

export function SecondaryButton({
  text,
  label,
  icon,
  onPress,
  danger,
  disabled,
}: {
  text: string;
  label?: string;
  icon?: IconName;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  const tint = danger ? colors.danger : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? text}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.secondary, disabled && styles.disabled, pressed && styles.pressed]}
    >
      {icon && <Ionicons name={icon} size={18} color={tint} />}
      <Text style={[type.headline, { color: tint }]}>{text}</Text>
    </Pressable>
  );
}

/**
 * A row of either/or choices (VoiceOver: radio buttons). Side by side
 * normally; one under the other when `stack` is true (large text sizes).
 */
export function ChoiceRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
  stack,
}: {
  /** What is being chosen, e.g. "Days per week". Read with each option. */
  label: string;
  options: { value: T; text: string; hint?: string }[];
  value: T;
  onChange: (value: T) => void;
  stack: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.choices, stack && styles.choicesStacked]}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityLabel={`${label}: ${option.text}`}
            accessibilityHint={option.hint}
            accessibilityState={{ checked }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [styles.choice, !stack && styles.grow, checked && styles.choiceChecked, pressed && styles.pressed]}
          >
            {/* The tick means "chosen", so the choice never depends on colour alone. */}
            {checked && <Ionicons name="checkmark" size={16} color={colors.text} />}
            <Text style={[type.headline, styles.choiceText]}>{option.text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  primary: { ...primaryButton, minHeight: TOUCH_TARGET, paddingVertical: space.md },
  primaryText: { fontSize: 16, fontWeight: '700', color: colors.primaryText, textAlign: 'center' },
  secondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  grow: { flexGrow: 1 },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.6 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choicesStacked: { flexDirection: 'column', alignItems: 'stretch' },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
  },
  choiceChecked: { borderWidth: 2, borderColor: colors.text, backgroundColor: colors.accentSurface },
  choiceText: { textAlign: 'center', flexShrink: 1 },
});
