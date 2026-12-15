import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { radius, space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { durationWords, formatClock } from '../format';
import type { ZoneTime } from '../runAnalysis';

type Props = {
  zone: ZoneTime;
  /** Smaller bar and one line of numbers: used inside the per-interval list. */
  compact?: boolean;
  /** Said before the numbers by VoiceOver ("Interval 2, Fast"). Default "Time in target zone". */
  label?: string;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const PARTS: { key: 'below' | 'in' | 'above'; name: string; icon: IconName }[] = [
  { key: 'below', name: 'Below', icon: 'arrow-down' },
  { key: 'in', name: 'In zone', icon: 'checkmark' },
  { key: 'above', name: 'Above', icon: 'arrow-up' },
];

/**
 * Time below / in / above the target zone as one stacked bar, low to high
 * from left to right. Each part also has its own row with an arrow or tick,
 * its name, its percentage and its time, so nothing depends on colour: the
 * "below" part of the bar is an empty outline, "in zone" is solid, and
 * "above" is solid with a thick edge.
 */
export default function ZoneBar({ zone, compact = false, label = 'Time in target zone' }: Props) {
  const { accessibility } = useTextSize();
  const sec = { below: zone.belowSec, in: zone.inSec, above: zone.aboveSec };
  const pct = { below: zone.belowPct, in: zone.inPct, above: zone.abovePct };
  const spoken =
    zone.totalSec > 0
      ? `${label}: in zone ${pct.in} percent, ${durationWords(sec.in)}. Below ${pct.below} percent, ${durationWords(sec.below)}. Above ${pct.above} percent, ${durationWords(sec.above)}.`
      : `${label}: no data.`;

  return (
    <View accessible accessibilityLabel={spoken}>
      <View style={[styles.bar, compact && styles.barCompact]}>
        {zone.totalSec > 0 ? (
          PARTS.filter((p) => sec[p.key] > 0).map((p) => <View key={p.key} style={[styles[p.key], { flex: sec[p.key] }]} />)
        ) : (
          <View style={styles.empty} />
        )}
      </View>
      {compact ? (
        <Text style={styles.compactText}>
          {zone.totalSec > 0 ? `Below ${pct.below}% · In zone ${pct.in}% · Above ${pct.above}%` : 'No data'}
        </Text>
      ) : (
        <View style={[styles.rows, accessibility && styles.rowsStacked]}>
          {PARTS.map((p) => (
            <View key={p.key} style={[styles.part, accessibility && styles.partStacked]}>
              <View style={styles.partHead}>
                <Ionicons name={p.icon} size={14} color={colors.textMuted} />
                <Text style={styles.partName}>{p.name}</Text>
              </View>
              <Text style={styles.partPct}>{pct[p.key]}%</Text>
              <Text style={styles.partTime}>{formatClock(sec[p.key])}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', height: 22, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  barCompact: { height: 12 },
  below: { borderWidth: 2, borderColor: colors.textMuted, backgroundColor: colors.surface },
  in: { backgroundColor: colors.success },
  above: { backgroundColor: colors.warning, borderLeftWidth: 4, borderColor: colors.text },
  empty: { flex: 1 },
  rows: { flexDirection: 'row', marginTop: space.sm },
  rowsStacked: { flexDirection: 'column' },
  part: { flex: 1 },
  partStacked: { marginBottom: space.sm },
  partHead: { flexDirection: 'row', alignItems: 'center' },
  partName: { ...type.caption, marginLeft: space.xs, flexShrink: 1 },
  partPct: { ...type.title, ...type.number },
  partTime: { ...type.caption, fontVariant: ['tabular-nums'] },
  compactText: { ...type.caption, marginTop: space.xs },
});
