import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { radius, space, TOUCH_TARGET, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { chartTableRows, describeChart, formatClock } from '../format';
import type { ChartBucket, ChartSeries, RunAnalysis } from '../runAnalysis';

/** The plot keeps this height at every text size, so the chart never squashes. */
const PLOT_HEIGHT = 160;
/** Height of the little mark for a reading inside the zone. */
const MARK = 4;

type Props = {
  series: ChartSeries;
  analysis: RunAnalysis;
  /** "spm" / "rpm" */
  unitLabel: string;
};

/**
 * Cadence over time, drawn with plain Views (the app has no chart library).
 *
 * How to read it without colour:
 *   - the shaded band is the target zone,
 *   - a reading inside the zone is a short flat mark sitting in the band,
 *   - a reading outside the zone is a BAR reaching from the edge of the band
 *     out to the reading, so misses stick out of the band,
 *   - stopped time is a thin line along the bottom, gaps are left empty.
 *
 * VoiceOver reads one sentence for the whole chart, and "Show as table"
 * opens the same data as rows of text.
 */
export default function CadenceChart({ series, analysis, unitLabel }: Props) {
  const { accessibility } = useTextSize();
  const [tableOpen, setTableOpen] = useState(false);
  const summary = describeChart(analysis, unitLabel);
  const { yMin, yMax, durationSec } = series;
  const y = (value: number) => ((Math.max(yMin, Math.min(yMax, value)) - yMin) / (yMax - yMin)) * PLOT_HEIGHT;
  const hasBands = series.bands.length > 0;
  const midTime = durationSec / 2;
  const rows = tableOpen ? chartTableRows(series, unitLabel) : [];

  return (
    <View>
      <View accessible accessibilityRole="image" accessibilityLabel={summary} style={styles.chartRow}>
        {/* Up-and-down axis: top and bottom numbers */}
        <View style={styles.yAxis}>
          <Text style={styles.axisText} maxFontSizeMultiplier={1.4}>
            {yMax}
          </Text>
          <Text style={styles.axisText} maxFontSizeMultiplier={1.4}>
            {unitLabel}
          </Text>
          <Text style={styles.axisText} maxFontSizeMultiplier={1.4}>
            {yMin}
          </Text>
        </View>

        <View style={styles.plot}>
          {/* Target zone band(s): one for a single target, one per interval */}
          {durationSec > 0 &&
            series.bands.map((band, i) => (
              <View
                key={`band-${i}`}
                style={[
                  styles.band,
                  {
                    left: `${(band.tStart / durationSec) * 100}%`,
                    width: `${((band.tEnd - band.tStart) / durationSec) * 100}%`,
                    bottom: y(band.low),
                    height: Math.max(2, y(band.high) - y(band.low)),
                  },
                ]}
              >
                <View style={styles.targetLine} />
              </View>
            ))}

          {/* One thin column per bucket of time */}
          <View style={styles.columns}>
            {series.buckets.map((b) => (
              <View key={b.index} style={styles.column}>
                {renderMark(b, y)}
              </View>
            ))}
          </View>
        </View>
      </View>

      {/* Time axis: start, middle, end */}
      <View style={styles.timeAxis} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text style={styles.axisText}>{formatClock(0)}</Text>
        <Text style={styles.axisText}>{formatClock(midTime)}</Text>
        <Text style={styles.axisText}>{formatClock(durationSec)}</Text>
      </View>

      {/* Key: every kind of mark with its name */}
      <View style={[styles.legend, accessibility && styles.legendStacked]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {hasBands && (
          <View style={styles.legendItem}>
            <View style={styles.legendBand} />
            <Text style={styles.legendText}>Target zone</Text>
          </View>
        )}
        <View style={styles.legendItem}>
          <View style={styles.legendIn} />
          <Text style={styles.legendText}>{hasBands ? 'In zone (flat mark)' : 'Cadence'}</Text>
        </View>
        {hasBands && (
          <View style={styles.legendItem}>
            <View style={styles.legendOut} />
            <Text style={styles.legendText}>Out of zone (bar)</Text>
          </View>
        )}
        <View style={styles.legendItem}>
          <View style={styles.legendStopped} />
          <Text style={styles.legendText}>Stopped</Text>
        </View>
      </View>

      {/* The same thing in words, for everyone */}
      <Text style={styles.summary}>{summary}</Text>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: tableOpen }}
        accessibilityLabel={tableOpen ? 'Hide table' : 'Show as table'}
        onPress={() => setTableOpen((v) => !v)}
        style={({ pressed }) => [styles.tableToggle, pressed && styles.pressed]}
      >
        <Ionicons name={tableOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.accentText} />
        <Text style={styles.tableToggleText}>{tableOpen ? 'Hide table' : 'Show as table'}</Text>
      </Pressable>

      {tableOpen && (
        <View style={styles.table}>
          <View style={[styles.tableRow, accessibility && styles.tableRowStacked]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Text style={[styles.tableHead, styles.cellTime]}>Time</Text>
            <Text style={[styles.tableHead, styles.cell]}>Cadence</Text>
            <Text style={[styles.tableHead, styles.cell]}>Zone</Text>
          </View>
          {rows.map((row) => (
            <View key={row.key} accessible accessibilityLabel={row.spoken} style={[styles.tableRow, accessibility && styles.tableRowStacked]}>
              <Text style={[styles.tableCell, styles.cellTime]}>{row.time}</Text>
              <Text style={[styles.tableCell, styles.cell]}>{row.cadence}</Text>
              <Text style={[styles.tableCell, styles.cell]}>{row.zone || '–'}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function renderMark(b: ChartBucket, y: (value: number) => number) {
  if (b.state === 'gap') return null;
  if (b.state === 'stopped' || b.cadence == null) return <View style={styles.stoppedMark} />;
  const at = y(b.cadence);
  if (b.target != null && (b.zone === 'below' || b.zone === 'above')) {
    // A bar from the middle of the zone out to the reading. It always pokes
    // out of the band, which is what makes a miss visible without colour.
    const mid = y(b.target);
    const bottom = Math.min(mid, at);
    return <View style={[styles.outBar, { bottom, height: Math.max(6, Math.abs(at - mid)) }]} />;
  }
  return <View style={[styles.inMark, { bottom: Math.max(0, at - MARK / 2) }]} />;
}

const styles = StyleSheet.create({
  chartRow: { flexDirection: 'row' },
  yAxis: { width: 44, height: PLOT_HEIGHT, justifyContent: 'space-between', alignItems: 'flex-end', paddingRight: space.sm },
  axisText: { ...type.caption, fontVariant: ['tabular-nums'] },
  plot: {
    flex: 1,
    height: PLOT_HEIGHT,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  band: {
    position: 'absolute',
    backgroundColor: colors.accentSurface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.accentText,
    justifyContent: 'center',
  },
  targetLine: { height: 1, backgroundColor: colors.accentText, opacity: 0.5 },
  columns: { ...StyleSheet.absoluteFillObject, flexDirection: 'row' },
  column: { flex: 1, height: PLOT_HEIGHT },
  inMark: { position: 'absolute', left: 0, right: 0, height: MARK, backgroundColor: colors.success },
  outBar: { position: 'absolute', left: 0.5, right: 0.5, backgroundColor: colors.warning },
  stoppedMark: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, backgroundColor: colors.textMuted },
  timeAxis: { flexDirection: 'row', justifyContent: 'space-between', marginLeft: 44, marginTop: space.xs },
  legend: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md },
  legendStacked: { flexDirection: 'column' },
  legendItem: { flexDirection: 'row', alignItems: 'center', marginRight: space.lg, marginBottom: space.xs },
  legendText: { ...type.caption, flexShrink: 1 },
  legendBand: {
    width: 18,
    height: 12,
    marginRight: space.sm,
    backgroundColor: colors.accentSurface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.accentText,
  },
  legendIn: { width: 18, height: MARK, marginRight: space.sm, backgroundColor: colors.success },
  legendOut: { width: 6, height: 16, marginLeft: 6, marginRight: space.sm + 6, backgroundColor: colors.warning },
  legendStopped: { width: 18, height: 2, marginRight: space.sm, backgroundColor: colors.textMuted },
  summary: { ...type.body, marginTop: space.sm },
  tableToggle: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH_TARGET, marginTop: space.xs },
  tableToggleText: { ...type.headline, color: colors.accentText, marginLeft: space.sm },
  pressed: { opacity: 0.6 },
  table: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.sm },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tableRowStacked: { flexDirection: 'column' },
  tableHead: { ...type.overline },
  tableCell: { ...type.body, fontVariant: ['tabular-nums'] },
  cellTime: { flex: 1.4 },
  cell: { flex: 1 },
});
