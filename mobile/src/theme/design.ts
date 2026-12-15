import { StyleSheet, type TextStyle, type ViewStyle } from 'react-native';
import { colors } from './colors';
import { direction } from './direction';

/**
 * Adagio's design system: the spacing, corner, type and card values every
 * screen shares. Colours (light and dark) live in colors.ts; the overall
 * look (calm or energetic) is chosen in direction.ts and flows through the
 * names exported here, so screens never need to know which is active.
 */

const s = (n: number) => Math.round(n * direction.spaceScale);

/** Spacing steps, in points. Use these instead of one-off numbers. */
export const space = { xs: s(4), sm: s(8), md: s(12), lg: s(16), xl: s(24), xxl: s(32) } as const;

/** Corner radii. */
export const radius = { ...direction.radius, pill: 999 } as const;

/** Smallest comfortable touch target (Apple's guideline). */
export const TOUCH_TARGET = 44;

/**
 * Type scale. Sizes are before Larger Text scaling; every style here still
 * grows with the system text size.
 */
export const type: Record<'display' | 'title' | 'headline' | 'body' | 'caption' | 'overline' | 'number', TextStyle> =
  StyleSheet.create({
    /** Screen titles ("Adagio", "Settings"). */
    display: { fontSize: direction.displaySize, fontWeight: direction.weight.display, color: colors.text, letterSpacing: -0.5 },
    /** Card and sheet titles. */
    title: { fontSize: 20, fontWeight: direction.weight.title, color: colors.text },
    /** Emphasised body text, button labels. */
    headline: { fontSize: 16, fontWeight: direction.weight.headline, color: colors.text },
    body: { fontSize: 15, lineHeight: 22, color: colors.text },
    /** Secondary text. */
    caption: { fontSize: 13, lineHeight: 18, color: colors.textMuted },
    /** Small labels above numbers and sections. */
    overline: direction.overlineUppercase
      ? { fontSize: 12, fontWeight: direction.weight.overline, color: colors.textMuted, letterSpacing: 1, textTransform: 'uppercase' }
      : { fontSize: 14, fontWeight: direction.weight.overline, color: colors.textMuted },
    /** Numbers that change while you watch: fixed-width digits so they don't wobble. */
    number: { fontVariant: ['tabular-nums'], fontWeight: direction.weight.display, color: colors.text },
  });

/** The standard card. Outlined in the calm direction, a filled block in the energetic one. */
export const card: ViewStyle =
  direction.cardStyle === 'outlined'
    ? { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.lg }
    : { backgroundColor: colors.surfaceMuted, borderWidth: 0, borderColor: colors.surfaceMuted, borderRadius: radius.md, padding: space.lg };

/** A quieter card for notices and empty states. */
export const mutedCard: ViewStyle = {
  backgroundColor: direction.cardStyle === 'outlined' ? colors.surfaceMuted : colors.accentSurface,
  borderRadius: radius.md,
  padding: space.md,
};

/** The main action button. */
export const primaryButton: ViewStyle = {
  backgroundColor: colors.primary,
  minHeight: 54,
  paddingVertical: space.lg,
  paddingHorizontal: space.xl,
  borderRadius: direction.buttonShape === 'pill' ? radius.pill : radius.md,
  alignItems: 'center',
  justifyContent: 'center',
};

/** Text on the main action button. */
export const primaryButtonText: TextStyle = {
  color: colors.primaryText,
  fontSize: 17,
  fontWeight: direction.name === 'energetic' ? '800' : '700',
  textAlign: 'center',
  ...(direction.buttonTextUppercase ? { textTransform: 'uppercase', letterSpacing: 0.8 } : null),
};
