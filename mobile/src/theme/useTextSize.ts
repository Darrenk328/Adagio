import { useWindowDimensions } from 'react-native';

/**
 * Larger Text breakpoints, from the system font scale (Settings ›
 * Accessibility › Display & Text Size › Larger Text). iOS steps:
 * default 1.0, largest regular (XXXL) ~1.35, accessibility sizes AX1 ~1.65
 * up to AX5 ~3.1.
 *
 * - `large`: the largest regular size and up. Tight side-by-side layouts
 *   (three columns) start stacking here.
 * - `accessibility`: the Accessibility sizes. Every side-by-side control
 *   (segments, label/value rows, stat columns) stacks vertically, so words
 *   wrap between words instead of breaking mid-word.
 */
export function useTextSize() {
  const { fontScale } = useWindowDimensions();
  return { fontScale, large: fontScale >= 1.3, accessibility: fontScale >= 1.6 };
}

/**
 * Cap for very large display text (screen titles, the big live numbers): it
 * still grows with Larger Text, but a single long word ("complete") never has
 * to break across lines on a phone screen.
 */
export const TITLE_MAX_SCALE = 2;

/**
 * Props for a one-word title ("Adagio", "Settings"): it grows with Larger Text
 * up to TITLE_MAX_SCALE, always stays on one line, and shrinks to fit the
 * screen width rather than overflowing or breaking mid-word ("Adagi / o").
 * Spread onto a Text: <Text style={...} {...SINGLE_LINE_TITLE}>.
 */
export const SINGLE_LINE_TITLE = {
  numberOfLines: 1,
  adjustsFontSizeToFit: true,
  minimumFontScale: 0.4,
  maxFontSizeMultiplier: TITLE_MAX_SCALE,
} as const;
