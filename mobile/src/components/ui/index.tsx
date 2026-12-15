import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fixed } from '../../theme/colors';
import { card, primaryButton, primaryButtonText, radius, space, type } from '../../theme/design';
import { direction } from '../../theme/direction';
import { SINGLE_LINE_TITLE, useTextSize } from '../../theme/useTextSize';

type IconName = keyof typeof Ionicons.glyphMap;

/** Section heading inside a screen. Marked as a header so the VoiceOver rotor can jump to it. */
export function SectionHeader({ title, spokenTitle, action, onAction }: { title: string; /** What VoiceOver says, when the title has symbols such as "·". */ spokenTitle?: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" accessibilityLabel={spokenTitle} style={[type.overline, styles.flex]}>
        {title}
      </Text>
      {action && onAction && (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={10} style={styles.sectionAction}>
          <Text style={styles.sectionActionText}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** The main button on a screen. */
export function PrimaryButton({
  label,
  onPress,
  icon,
  busy,
  disabled,
  hint,
  style,
  onColour,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
  style?: StyleProp<ViewStyle>;
  /** The button sits on a block of colour (the energetic hero): draw it in ink so it stands out. */
  onColour?: boolean;
}) {
  const ink = onColour && direction.hero === 'colour';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [primaryButton, styles.buttonRow, ink && styles.inkButton, (disabled || busy) && styles.dim, pressed && styles.pressed, style]}
    >
      {busy ? (
        <ActivityIndicator color={ink ? fixed.white : colors.primaryText} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={20} color={ink ? fixed.white : fixed.ink} />}
          <Text style={[primaryButtonText, ink && styles.inkButtonText]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

/** A quieter button: outlined, for the second choice on a screen. */
export function SecondaryButton({ label, onPress, icon, style }: { label: string; onPress: () => void; icon?: IconName; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed, style]}
    >
      {icon && <Ionicons name={icon} size={18} color={colors.text} />}
      <Text style={[type.headline, styles.center]}>{label}</Text>
    </Pressable>
  );
}

/**
 * The block at the top of Home. Calm: a quiet surface. Energetic: a full
 * block of Adagio lime with ink text.
 */
export function Hero({ eyebrow, title, text, children }: { eyebrow?: string; title: string; text?: string; children?: React.ReactNode }) {
  const colour = direction.hero === 'colour';
  const ink = colour ? { color: fixed.ink } : null;
  return (
    <View style={[styles.hero, colour ? styles.heroColour : styles.heroQuiet]}>
      {eyebrow && <Text style={[type.overline, ink]}>{eyebrow}</Text>}
      <Text accessibilityRole="header" style={[type.display, ink]} {...SINGLE_LINE_TITLE}>
        {title}
      </Text>
      {text && <Text style={[type.body, colour ? ink : styles.muted]}>{text}</Text>}
      {children}
    </View>
  );
}

/** One number with a label ("3 runs", "171 avg cadence"). Tiles sit in a row and stack at large text. */
export function StatTile({ value, label, spoken }: { value: string; label: string; spoken?: string }) {
  return (
    <View style={styles.statTile} accessible accessibilityLabel={spoken ?? `${value} ${label}`}>
      <Text style={[type.number, styles.statValue]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.6}>
        {value}
      </Text>
      <Text style={type.caption}>{label}</Text>
    </View>
  );
}

export function StatRow({ children }: { children: React.ReactNode }) {
  const { accessibility } = useTextSize();
  return <View style={[styles.statRow, accessibility && styles.column]}>{children}</View>;
}

/** A tappable tile for the Home grid ("My music", "Workouts"…). */
export function ActionTile({ icon, title, text, onPress }: { icon: IconName; title: string; text: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${text}`}
      onPress={onPress}
      style={({ pressed }) => [styles.actionTile, pressed && styles.pressed]}
    >
      <View style={styles.actionIcon}>
        <Ionicons name={icon} size={22} color={direction.hero === 'colour' ? fixed.ink : colors.accentText} />
      </View>
      <Text style={type.headline}>{title}</Text>
      <Text style={type.caption}>{text}</Text>
    </Pressable>
  );
}

/** Two tiles a row; one a row at large text sizes. */
export function TileGrid({ children }: { children: React.ReactNode }) {
  const { large } = useTextSize();
  return (
    <View style={styles.tileGrid}>
      {React.Children.map(children, (child) => (child ? <View style={large ? styles.tileFull : styles.tileHalf}>{child}</View> : null))}
    </View>
  );
}

/** A row that opens something: icon, title, optional detail, chevron. */
export function LinkRow({ icon, title, detail, onPress }: { icon: IconName; title: string; detail?: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}. ${detail}` : title}
      onPress={onPress}
      style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={22} color={colors.accentText} />
      <View style={styles.flex}>
        <Text style={type.headline}>{title}</Text>
        {detail && <Text style={type.caption}>{detail}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  muted: { color: colors.textMuted },
  dim: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
  column: { flexDirection: 'column' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xl, marginBottom: space.sm },
  sectionAction: { minHeight: 44, justifyContent: 'center' },
  sectionActionText: { fontSize: 14, fontWeight: '700', color: colors.accentText },
  buttonRow: { flexDirection: 'row', gap: space.sm },
  inkButton: { backgroundColor: fixed.ink },
  inkButtonText: { color: fixed.white },
  secondaryButton: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: direction.buttonShape === 'pill' ? radius.pill : radius.md,
    borderWidth: direction.name === 'energetic' ? 2 : 1,
    borderColor: direction.name === 'energetic' ? colors.text : colors.border,
  },
  hero: { borderRadius: radius.lg, padding: space.xl, gap: space.sm },
  heroQuiet: { backgroundColor: colors.surfaceMuted },
  heroColour: { backgroundColor: fixed.pulseGreen },
  statRow: { flexDirection: 'row', gap: space.sm },
  statTile: { ...card, flex: 1, padding: space.md, gap: 2 },
  statValue: { fontSize: 26 },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
  tileHalf: { width: '50%', padding: space.xs },
  tileFull: { width: '100%', padding: space.xs },
  actionTile: { ...card, gap: space.xs, minHeight: 112 },
  actionIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xs,
    backgroundColor: direction.hero === 'colour' ? fixed.pulseGreen : colors.accentSurface,
  },
  linkRow: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 },
});
