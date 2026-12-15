import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { card, mutedCard, space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { sportConfig, sportFromUnit } from '../../sport/sport';
import { durationWords, formatClock } from '../format';
import { runInsights } from '../insights';
import { analyzeRun, chartSeries, inputFromRecord, type RunLike } from '../runAnalysis';
import CadenceChart from './CadenceChart';
import DriftCard from './DriftCard';
import InsightsCard from './InsightsCard';
import ZoneBar from './ZoneBar';

/** Chart columns. 60 keeps each column wide enough to see on a small phone. */
const CHART_BUCKETS = 60;

type Props = {
  /** A saved workout, or the summary screen's route params: both have the fields needed. */
  record: RunLike;
};

/**
 * Everything the analysis knows about one workout, ready to drop into the
 * summary screen: `<RunAnalysisSection record={route.params} />`.
 * Reads nothing but its prop (no context, no storage).
 */
export default function RunAnalysisSection({ record }: Props) {
  const { accessibility } = useTextSize();
  const sport = sportFromUnit(record.unit);
  const config = sportConfig(sport);
  const unit = config.unitLabel;
  const spokenUnit = config.spokenUnit;

  const { analysis, series, insights } = useMemo(() => {
    const input = inputFromRecord(record);
    const a = analyzeRun(input);
    return { analysis: a, series: chartSeries(input, CHART_BUCKETS), insights: runInsights(a, sport) };
  }, [record, sport]);

  if (!analysis.hasData) {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          Analysis
        </Text>
        <View style={styles.muted}>
          <Text style={styles.body}>No cadence readings were saved for this {config.workoutNoun}, so there is nothing to analyse.</Text>
        </View>
      </View>
    );
  }

  const zone = analysis.zone;
  // Label, value as shown, and (where the value has a unit) the value as VoiceOver should say it.
  const cadenceRow = (label: string, value: number): [string, string, string] => [label, `${Math.round(value)} ${unit}`, `${Math.round(value)} ${spokenUnit}`];
  const rows: [string, string, string?][] = [
    ['Moving time', formatClock(analysis.movingSec)],
    ...(analysis.stoppedSec >= 1 ? ([[sport === 'bike' ? 'Coasting or stopped' : 'Standing or walking', formatClock(analysis.stoppedSec)]] as [string, string][]) : []),
    ...(analysis.noDataSec >= 5 ? ([['No readings', formatClock(analysis.noDataSec)]] as [string, string][]) : []),
    cadenceRow('Average while moving', analysis.avgCadence as number),
    cadenceRow('Middle value (median)', analysis.medianCadence as number),
    cadenceRow('Usual spread', analysis.spreadIqr as number),
    ...(zone && zone.totalSec > 0
      ? ([
          ['Longest time in zone', durationWords(analysis.longestInZoneSec)],
          ['Dips below the zone', String(analysis.dropsBelow)],
        ] as [string, string][])
      : []),
  ];

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        Cadence over time
      </Text>
      <View style={styles.card}>
        <CadenceChart series={series} analysis={analysis} unitLabel={unit} />
      </View>

      {zone && zone.totalSec > 0 && (
        <>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Time in target zone
          </Text>
          <View style={styles.card}>
            <ZoneBar zone={zone} />
          </View>
        </>
      )}

      {analysis.segments.length > 0 && (
        <>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            By interval
          </Text>
          <View style={styles.card}>
            {analysis.segments.map((s) => {
              const name = `${s.index + 1}. ${s.segment.label || 'Interval'}`;
              return (
                <View key={s.segment.id ?? s.index} style={styles.segment}>
                  {/* The bar below says all of this, so VoiceOver skips the visible copy. */}
                  <View style={[styles.segmentHead, accessibility && styles.stacked]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Text style={styles.segmentName}>{name}</Text>
                    <Text style={styles.segmentTarget}>
                      {s.segment.easy ? 'Easy, no target' : `Target ${s.segment.target} ${unit}`}
                      {s.avgCadence != null ? ` · averaged ${Math.round(s.avgCadence)}` : ''}
                    </Text>
                  </View>
                  <ZoneBar
                    zone={s.zone}
                    compact
                    label={`Interval ${s.index + 1}, ${s.segment.label || 'no name'}, ${s.segment.easy ? 'easy, no target' : `target ${s.segment.target} ${spokenUnit}`}${s.avgCadence != null ? `, averaged ${Math.round(s.avgCadence)}` : ''}`}
                  />
                </View>
              );
            })}
          </View>
        </>
      )}

      <Text accessibilityRole="header" style={styles.sectionTitle}>
        Start to finish
      </Text>
      <DriftCard drift={analysis.drift} unitLabel={unit} spokenUnit={spokenUnit} />

      <Text accessibilityRole="header" style={styles.sectionTitle}>
        Details
      </Text>
      <View style={styles.card}>
        {rows.map(([label, value, spoken]) => (
          <View key={label} style={[styles.row, accessibility && styles.stacked]} accessible accessibilityLabel={`${label}: ${spoken ?? value}`}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowValue}>{value}</Text>
          </View>
        ))}
      </View>

      <View style={styles.gap} />
      <InsightsCard insights={insights} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space.xl },
  sectionTitle: { ...type.overline, marginTop: space.lg, marginBottom: space.sm },
  card: { ...card },
  muted: { ...mutedCard },
  body: { ...type.body },
  segment: { marginBottom: space.md },
  segmentHead: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: space.xs },
  segmentName: { ...type.headline, flexShrink: 1 },
  segmentTarget: { ...type.caption },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  rowLabel: { ...type.body, color: colors.textMuted, flexShrink: 1, paddingRight: space.md },
  rowValue: { ...type.body, ...type.number },
  gap: { height: space.lg },
});
