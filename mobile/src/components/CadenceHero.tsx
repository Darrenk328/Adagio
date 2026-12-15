import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';

export type CadenceHeroProps = {
  currentCadence: number | null;
  targetCadence: number | undefined | null;
  tolerance: number;
  unit: string;
  /** The cadence source is connected and sending. */
  live: boolean;
  /** An easy step (a walk break, a recovery): there is no target right now. */
  easy?: boolean;
};

/** Where the runner is against the target, in words and an icon (never colour alone). */
export function cadenceStatus({ currentCadence, targetCadence, tolerance, live, easy }: CadenceHeroProps) {
  if (easy) {
    return { state: 'none' as const, icon: 'leaf-outline' as const, text: 'Easy: no target for this step', color: colors.textMuted };
  }
  const diff = currentCadence != null && targetCadence ? currentCadence - targetCadence : null;
  if (diff == null) {
    return {
      state: 'none' as const,
      icon: 'ellipse-outline' as const,
      text: live ? 'Waiting for your first steps' : 'Not connected yet',
      color: colors.textMuted,
    };
  }
  if (Math.abs(diff) <= tolerance) {
    return { state: 'on' as const, icon: 'checkmark-circle' as const, text: 'On target', color: colors.success };
  }
  return diff > 0
    ? { state: 'over' as const, icon: 'arrow-down-circle' as const, text: `${diff} over: ease off`, color: colors.warning }
    : { state: 'under' as const, icon: 'arrow-up-circle' as const, text: `${Math.abs(diff)} under: quicker steps`, color: colors.accentText };
}

/** What VoiceOver reads for the whole hero, as one item. */
export function cadenceSpoken(props: CadenceHeroProps) {
  const status = cadenceStatus(props);
  if (props.currentCadence == null) return `Cadence: ${status.text}`;
  const lower = props.unit.toLowerCase();
  const unit = lower === 'spm' ? 'steps per minute' : lower === 'rpm' ? 'revolutions per minute' : props.unit;
  return `Cadence ${props.currentCadence} ${unit}` + (props.targetCadence ? `, target ${props.targetCadence}, ${status.text}` : '');
}

/**
 * Run-screen direction: BIG NUMBER.
 *
 * The live cadence, huge, with one line under it that says where you are
 * against the target in words and an arrow. Readable at a glance at arm's
 * length, mid-stride.
 *
 * (The other direction, a dial, is on the branch alt/1.2/run-screen/gauge.
 * It replaces only the component below.)
 */
export default function CadenceHero(props: CadenceHeroProps) {
  const { currentCadence, targetCadence, tolerance, unit } = props;
  const { accessibility } = useTextSize();
  const status = cadenceStatus(props);

  return (
    <View style={styles.hero} accessible accessibilityLabel={cadenceSpoken(props)}>
      <Text style={type.overline}>Live cadence</Text>
      <View style={styles.numberRow}>
        <Text
          style={[type.number, styles.number]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
          maxFontSizeMultiplier={1.3}
        >
          {currentCadence ?? '—'}
        </Text>
        <Text style={styles.unit} maxFontSizeMultiplier={1.6}>
          {unit}
        </Text>
      </View>
      <View style={[styles.statusRow, accessibility && styles.statusRowStacked]}>
        <View style={styles.status}>
          <Ionicons name={status.icon} size={20} color={status.color} />
          <Text style={[type.headline, styles.statusText]}>{status.text}</Text>
        </View>
        {!!targetCadence && (
          <Text style={[type.caption, styles.target]}>
            Target {targetCadence} ±{tolerance}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { ...card, borderRadius: radius.lg, paddingVertical: space.xl, alignItems: 'center' },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: space.sm, alignSelf: 'stretch' },
  number: { fontSize: 104, fontWeight: '800', letterSpacing: -2, flexShrink: 1 },
  unit: { fontSize: 20, fontWeight: '600', color: colors.textMuted },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: space.lg,
    rowGap: space.xs,
    marginTop: space.xs,
  },
  statusRowStacked: { flexDirection: 'column' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  statusText: { flexShrink: 1 },
  target: { fontVariant: ['tabular-nums'] },
});
