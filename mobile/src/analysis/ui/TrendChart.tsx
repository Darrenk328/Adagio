import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { radius, space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { describeTrendChart, formatWeekValue, spokenWeekValue, trendScale, weekValue, type TrendMetric } from '../trendMetrics';
import type { WeekAggregate } from '../trends';

const BAR_AREA = 120;

type Props = {
  /** Oldest first (what weeklyAggregates returns). */
  weeks: readonly WeekAggregate[];
  metric: TrendMetric;
  /** "steps per minute" / "revolutions per minute", for VoiceOver. */
  spokenUnit?: string;
};

/**
 * One bar per week, drawn with plain Views. Every bar has its number
 * printed on it and its week underneath, and a week with nothing recorded
 * shows a dash instead of an empty bar, so the chart reads without colour.
 *
 * At the Accessibility text sizes eight labels cannot sit side by side, so
 * the chart turns into a list: one row per week with a sideways bar.
 */
export default function TrendChart({ weeks, metric, spokenUnit }: Props) {
  const { accessibility } = useTextSize();
  const values = weeks.map((w) => weekValue(w, metric));
  const scale = trendScale(values, metric);
  const share = (v: number | null) => (v == null ? 0 : Math.max(0.04, Math.min(1, (v - scale.min) / (scale.max - scale.min))));
  const summary = describeTrendChart(weeks, metric, spokenUnit);
  const rowLabel = (w: WeekAggregate, v: number | null) => `Week of ${w.label}: ${spokenWeekValue(v, metric, spokenUnit)}`;

  if (accessibility) {
    return (
      <View>
        <Text style={styles.summary}>{summary}</Text>
        {weeks.map((w, i) => (
          <View key={w.key} style={styles.listRow} accessible accessibilityLabel={rowLabel(w, values[i])}>
            <View style={styles.listHead}>
              <Text style={styles.listLabel}>{w.label}</Text>
              <Text style={styles.listValue}>{formatWeekValue(values[i], metric)}</Text>
            </View>
            <View style={styles.listTrack}>{values[i] != null && <View style={[styles.listBar, { flex: share(values[i]) }]} />}
              <View style={{ flex: 1 - share(values[i]) }} />
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View>
      <View style={styles.row} accessible accessibilityRole="image" accessibilityLabel={summary}>
        {weeks.map((w, i) => {
          const v = values[i];
          const [dayPart, monthPart] = w.label.split(' ');
          return (
            <View key={w.key} style={styles.column}>
              <View style={styles.barArea}>
                <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.3}>
                  {formatWeekValue(v, metric)}
                </Text>
                {v != null && <View style={[styles.bar, { height: Math.round(share(v) * (BAR_AREA - 24)) }]} />}
              </View>
              <Text style={styles.week} maxFontSizeMultiplier={1.3}>
                {dayPart}
              </Text>
              <Text style={styles.week} maxFontSizeMultiplier={1.3}>
                {monthPart}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.summary}>{summary}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  column: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  barArea: { height: BAR_AREA, alignSelf: 'stretch', justifyContent: 'flex-end', alignItems: 'stretch', borderBottomWidth: 1, borderColor: colors.border },
  bar: { backgroundColor: colors.accentText, borderTopLeftRadius: radius.sm / 2, borderTopRightRadius: radius.sm / 2 },
  value: { ...type.caption, color: colors.text, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'], marginBottom: 2 },
  week: { ...type.caption, fontSize: 11, lineHeight: 14, textAlign: 'center' },
  summary: { ...type.caption, marginTop: space.sm },
  listRow: { marginTop: space.md },
  listHead: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' },
  listLabel: { ...type.body },
  listValue: { ...type.body, ...type.number },
  listTrack: { flexDirection: 'row', height: 12, marginTop: space.xs, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  listBar: { backgroundColor: colors.accentText },
});
