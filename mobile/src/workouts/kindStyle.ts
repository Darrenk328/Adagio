import type { ColorValue } from 'react-native';
import { colors, fixed } from '../theme/colors';
import type { StepKind } from './model';

/**
 * How each kind of step is drawn in the step strip and the progress bar.
 * Colour is never the only clue: each kind also has its own block HEIGHT
 * (work is tallest, recovery shortest), so the shape of the workout reads
 * without colour, and every strip has a text alternative for VoiceOver.
 */
export const KIND_COLOR: Record<StepKind, ColorValue> = {
  warmup: colors.warning,
  work: colors.accentText,
  recovery: colors.textMuted,
  cooldown: fixed.pulseBlue,
};

/** Block height as a share of the strip's full height. */
export const KIND_HEIGHT: Record<StepKind, number> = {
  warmup: 0.6,
  work: 1,
  recovery: 0.4,
  cooldown: 0.6,
};
