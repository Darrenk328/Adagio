import { DynamicColorIOS, Platform, useColorScheme, type ColorValue } from 'react-native';

// Adagio color palette: white (light) or black (dark) surfaces, yellow/lime
// accents. Every value has a light and a dark variant; on iOS the `colors`
// below are DynamicColorIOS values, so the system picks the right one per
// appearance (and switches live) without any screen re-rendering. Contrast
// (WCAG, text 4.5:1) was checked for every text/background pair in both modes.
//
// Use `palette.light` / `palette.dark` (plain strings) only where a library
// needs a string, e.g. the React Navigation theme (see useThemePalette()).

const light = {
  background: '#FFFFFF',
  surface: '#FFFFFF',
  /** Subtle filled areas: segmented-control tracks, info cards, empty states. */
  surfaceMuted: '#F6F6F6',
  text: '#1A1A1A',
  textMuted: '#616161',
  border: '#E8E8E8',
  /** Selected segment in a segmented control (lighter than its track in dark mode, like iOS). */
  selectedFill: '#FFFFFF',

  primary: '#E8F02A', // yellow — primary buttons / active states
  secondary: '#A6E22E', // lime green — fills and highlights (not text on white)
  primaryText: '#1A1A1A', // dark text on the yellow/lime buttons (both modes)

  /** Lime-family colour that is readable as text/icons on the background. */
  accentText: '#4A7A00',
  /** Soft lime tint behind highlighted rows (e.g. Pulse Mode runs on Home). */
  accentSurface: '#F7FBEA',
  success: '#1E7B47',
  warning: '#A35F00',
  danger: '#C62828',
  /** Amber info card (e.g. "Spotify isn't playing"). */
  cautionSurface: '#FFF4E0',
};

type Palette = typeof light;

const dark: Palette = {
  background: '#000000',
  surface: '#1C1C1E',
  surfaceMuted: '#2C2C2E',
  text: '#F2F2F7',
  textMuted: '#A1A1A6',
  border: '#38383A',
  selectedFill: '#636366',

  primary: '#E8F02A',
  secondary: '#A6E22E',
  primaryText: '#1A1A1A',

  accentText: '#A6E22E',
  accentSurface: '#1F2A0C',
  success: '#4CD07D',
  warning: '#FFB340',
  danger: '#FF6B6B',
  cautionSurface: '#3A2A10',
};

export const palette = { light, dark };

/** Plain-string palette for the current appearance (for libraries that need strings). */
export function useThemePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

function dynamic(lightValue: string, darkValue: string): ColorValue {
  return Platform.OS === 'ios' ? DynamicColorIOS({ light: lightValue, dark: darkValue }) : lightValue;
}

export const colors = Object.fromEntries(
  (Object.keys(light) as (keyof Palette)[]).map((key) => [key, dynamic(light[key], dark[key])]),
) as Record<keyof Palette, ColorValue>;

/**
 * Fixed colours that are the same in light and dark mode. Pulse Mode's
 * full-screen states keep their exact colours so the cues look identical
 * everywhere (watch, phone, either appearance); their text colours were
 * chosen for contrast on that fill (white on blue 6.1:1, ink on orange 8.6:1,
 * ink on lime 11.2:1).
 */
export const fixed = {
  ink: '#1A1A1A',
  white: '#FFFFFF',
  pulseBlue: '#1D5FBF',
  pulseOrange: '#F5A623',
  pulseGreen: '#A6E22E',
  /** Destructive fills with white text (5.6:1). */
  dangerFill: '#C62828',
  stravaOrange: '#FC5200',
  spotifyGreen: '#1DB954',
  appleMusicRed: '#FA2D48',
};
