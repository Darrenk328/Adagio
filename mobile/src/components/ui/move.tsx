import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fixed } from '../../theme/colors';
import { card, mutedCard, radius, space, type } from '../../theme/design';
import { HEADING_MAX_POINTS, HEADING_MAX_POINTS_SIMPLE, headingSize } from '../../theme/headingSize';
import { useActivityProfile } from '../../activity/ActivityProfileContext';

// The building blocks of the 2.0 "Move Your Way" screens. Older adults are
// a main audience, so every control here is large by default (buttons 60
// points or taller, everything else at least 44), says what it is in plain
// words, shows state with an icon or a tick as well as colour, and gets
// larger still in Simple view.

type IconName = keyof typeof Ionicons.glyphMap;

/** Smallest height of a main button (the direction asks for 60 pt or more). */
export const BIG_BUTTON_HEIGHT = 64;
/** Smallest tap target for anything else. */
export const MIN_TAP = 44;

/** True in Simple view: bigger type, fewer options. */
export function useSimpleView(): boolean {
  return useActivityProfile().profile.simpleView;
}

/**
 * Text sizes for the Move screens: larger than the app's base scale, larger again in Simple view.
 * All grow with Larger Text. Body text grows all the way; headings stop at a set size (theme/headingSize.ts),
 * so a heading can never fill the screen and push the buttons off it.
 */
export function useMoveType() {
  const simple = useSimpleView();
  const { fontScale } = useWindowDimensions();
  const max = simple ? HEADING_MAX_POINTS_SIMPLE : HEADING_MAX_POINTS;
  return {
    simple,
    title: { ...type.display, fontSize: headingSize(simple ? 34 : 28, fontScale, max) },
    heading: { ...type.title, fontSize: headingSize(simple ? 26 : 21, fontScale, max - 2) },
    body: { ...type.body, fontSize: simple ? 21 : 17, lineHeight: simple ? 30 : 25 },
    small: { ...type.caption, fontSize: simple ? 18 : 15, lineHeight: simple ? 26 : 21 },
    button: { fontSize: simple ? 24 : 20, fontWeight: '700' as const },
  };
}

const BUTTON_MAX_SCALE = 2;

/** The one main action on a screen: tall, full width, icon and words. */
export function BigButton({
  label,
  onPress,
  icon,
  kind = 'primary',
  hint,
  disabled,
  style,
  spokenLabel,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /** primary: the lime action. quiet: outlined. stop: red, for ending or stopping. */
  kind?: 'primary' | 'quiet' | 'stop';
  hint?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  spokenLabel?: string;
}) {
  const t = useMoveType();
  // The icon grows with Larger Text too (up to 1.8x), so it does not look lost beside very large words.
  const iconScale = Math.min(1.8, Math.max(1, useWindowDimensions().fontScale));
  const textColour = kind === 'primary' ? colors.primaryText : kind === 'stop' ? fixed.white : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bigButton,
        t.simple && styles.bigButtonSimple,
        kind === 'primary' && styles.bigPrimary,
        kind === 'quiet' && styles.bigQuiet,
        kind === 'stop' && styles.bigStop,
        disabled && styles.dim,
        pressed && styles.pressed,
        style,
      ]}
    >
      {icon && <Ionicons name={icon} size={Math.round((t.simple ? 32 : 26) * iconScale)} color={textColour} />}
      {/* Grows with Larger Text up to double (40 points, 48 in Simple view): beyond that two buttons no longer fit on a session screen. */}
      <Text style={[t.button, styles.center, { color: textColour }]} maxFontSizeMultiplier={BUTTON_MAX_SCALE}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A large tick box with its sentence. The whole row is the tap target. */
export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  const t = useMoveType();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => [styles.checkRow, pressed && styles.pressed]}
    >
      <View style={[styles.checkBox, checked && styles.checkBoxOn]}>
        {checked && <Ionicons name="checkmark" size={26} color={colors.primaryText} />}
      </View>
      <Text style={[t.body, styles.flex]}>{label}</Text>
    </Pressable>
  );
}

/**
 * A number with big minus and plus buttons. VoiceOver treats it as one
 * adjustable control (swipe up or down to change it).
 */
export function Stepper({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  format = (n) => String(n),
  spoken = (n) => String(n),
  note,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
  /** What is shown: "104 steps/min". */
  format?: (value: number) => string;
  /** What VoiceOver says: "104 steps per minute". */
  spoken?: (value: number) => string;
  note?: string;
}) {
  const t = useMoveType();
  const change = (delta: number) => onChange(Math.max(min, Math.min(max, value + delta)));
  return (
    <View style={styles.stepper}>
      <Text style={t.heading} accessible={false} importantForAccessibility="no">
        {label}
      </Text>
      <View
        style={styles.stepperRow}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: spoken(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => change(e.nativeEvent.actionName === 'increment' ? step : -step)}
      >
        <Pressable onPress={() => change(-step)} disabled={value <= min} style={({ pressed }) => [styles.stepButton, value <= min && styles.dim, pressed && styles.pressed]} accessible={false}>
          <Ionicons name="remove" size={30} color={colors.text} />
        </Pressable>
        <Text style={[t.title, styles.stepValue]} numberOfLines={1} adjustsFontSizeToFit>
          {format(value)}
        </Text>
        <Pressable onPress={() => change(step)} disabled={value >= max} style={({ pressed }) => [styles.stepButton, value >= max && styles.dim, pressed && styles.pressed]} accessible={false}>
          <Ionicons name="add" size={30} color={colors.text} />
        </Pressable>
      </View>
      {note && <Text style={t.small}>{note}</Text>}
    </View>
  );
}

export type Choice<T> = { value: T; label: string; detail?: string; icon?: IconName };

/** One choice out of a few, as a column of large rows. The picked row has a filled circle with a tick, not just a colour. */
export function ChoiceList<T extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly Choice<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  const t = useMoveType();
  return (
    <View style={styles.choiceGroup} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={t.heading} accessibilityRole="header">
        {label}
      </Text>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked }}
            accessibilityLabel={option.detail ? `${option.label}. ${option.detail}` : option.label}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [styles.choiceRow, checked && styles.choiceRowOn, pressed && styles.pressed]}
          >
            <View style={[styles.radio, checked && styles.radioOn]}>{checked && <Ionicons name="checkmark" size={20} color={colors.primaryText} />}</View>
            {option.icon && <Ionicons name={option.icon} size={26} color={colors.text} />}
            <View style={styles.flex}>
              <Text style={[t.body, styles.bold]}>{option.label}</Text>
              {option.detail && <Text style={t.small}>{option.detail}</Text>}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A quiet card for notes: the wellness line, a safety tip, a "sample content" label. */
export function NoteCard({ icon = 'information-circle-outline', title, text, tone = 'quiet' }: { icon?: IconName; title?: string; text: string; tone?: 'quiet' | 'caution' }) {
  const t = useMoveType();
  return (
    <View style={[styles.note, tone === 'caution' && styles.noteCaution]} accessible accessibilityLabel={title ? `${title}. ${text}` : text}>
      <Ionicons name={icon} size={24} color={colors.text} style={styles.noteIcon} />
      <View style={styles.flex}>
        {title && <Text style={[t.body, styles.bold]}>{title}</Text>}
        <Text style={t.small}>{text}</Text>
      </View>
    </View>
  );
}

/** A big tile for picking an activity: icon, name, one line. */
export function ActivityTile({
  icon,
  name,
  text,
  onPress,
  tag,
}: {
  icon: IconName;
  name: string;
  text: string;
  onPress: () => void;
  /** A small label such as "beta". */
  tag?: string;
}) {
  const t = useMoveType();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}${tag ? `, ${tag}` : ''}. ${text}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
    >
      <View style={styles.tileIcon}>
        <Ionicons name={icon} size={t.simple ? 34 : 28} color={colors.accentText} />
      </View>
      <View style={styles.flex}>
        <View style={styles.tileTitleRow}>
          <Text style={t.heading}>{name}</Text>
          {tag && (
            <View style={styles.tag}>
              <Text style={styles.tagText}>{tag}</Text>
            </View>
          )}
        </View>
        {!t.simple && <Text style={t.small}>{text}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  bold: { fontWeight: '700' },
  dim: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  bigButton: {
    minHeight: BIG_BUTTON_HEIGHT,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingVertical: space.lg,
    paddingHorizontal: space.xl,
    borderRadius: radius.md,
  },
  bigButtonSimple: { minHeight: 84, paddingVertical: space.xl },
  bigPrimary: { backgroundColor: colors.primary },
  bigQuiet: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.text },
  bigStop: { backgroundColor: fixed.dangerFill },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingVertical: space.sm },
  checkBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  checkBoxOn: { backgroundColor: colors.primary },
  stepper: { gap: space.sm },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stepButton: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 2,
    borderColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  stepValue: { flex: 1, textAlign: 'center', fontVariant: ['tabular-nums'] },
  choiceGroup: { gap: space.sm },
  choiceRow: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingVertical: space.md },
  choiceRowOn: { borderColor: colors.text, borderWidth: 2 },
  radio: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: colors.primary },
  note: { ...mutedCard, flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  noteCaution: { backgroundColor: colors.cautionSurface },
  noteIcon: { marginTop: 2 },
  tile: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 84 },
  tileIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSurface },
  tileTitleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  tag: { borderWidth: 1, borderColor: colors.textMuted, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  tagText: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
});
