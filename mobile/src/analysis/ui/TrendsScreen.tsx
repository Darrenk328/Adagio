import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { card, mutedCard, radius, space, TOUCH_TARGET, type } from '../../theme/design';
import { TITLE_MAX_SCALE, useTextSize } from '../../theme/useTextSize';
import { SPORT_CONFIG, SPORTS, sportConfig, type Sport } from '../../sport/sport';
import { BODY_NOTE, NOT_MEDICAL_NOTE, durationWords } from '../format';
import { TREND_METRIC_LABEL, TREND_METRICS, type TrendMetric } from '../trendMetrics';
import {
  DEFAULT_WEEKS,
  localYmd,
  personalBests,
  shortDate,
  trendInsights,
  trendRunsFromRecords,
  weeklyAggregates,
  type Best,
  type TrendRecord,
} from '../trends';
import InsightsCard from './InsightsCard';
import TrendChart from './TrendChart';

type Props = {
  /** Saved workouts, in any order (e.g. `useWorkoutHistory().workouts`). */
  records: readonly TrendRecord[];
  /** "Now", in Unix ms. Only needed for previews and tests; defaults to the real time. */
  nowMs?: number;
  /** Called when a personal best is tapped, with that workout's id. Leave out and the rows are plain text. */
  onOpenWorkout?: (id: string) => void;
};

/**
 * Week-by-week trends, a few sentences about them, and personal bests.
 * Gets its workouts as a prop and touches no context, so it can be placed
 * on any tab or stack. Works signed out: it only reads what is passed in.
 */
export default function TrendsScreen({ records, nowMs, onOpenWorkout }: Props) {
  const { accessibility } = useTextSize();
  const [metric, setMetric] = useState<TrendMetric>('cadence');
  const runs = useMemo(() => trendRunsFromRecords(records), [records]);
  const sportsWithRuns = SPORTS.filter((s) => runs.some((r) => r.sport === s));
  const [pickedSport, setPickedSport] = useState<Sport | null>(null);
  const sport: Sport = pickedSport ?? sportsWithRuns[0] ?? 'run';
  const config = sportConfig(sport);

  // Follows the calendar while the screen stays open (checked each minute), so the weeks roll over at midnight.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const today = useMemo(() => localYmd(nowMs ?? Date.now()), [nowMs, tick]);
  const mine = useMemo(() => runs.filter((r) => r.sport === sport), [runs, sport]);
  const weeks = useMemo(() => weeklyAggregates(mine, today, DEFAULT_WEEKS), [mine, today]);
  const insights = useMemo(() => trendInsights(runs, today, sport), [runs, today, sport]);
  const bests = useMemo(() => personalBests(runs, sport), [runs, sport]);

  const bestRows: { label: string; value: string; best: Best }[] = [];
  if (bests.mostTimeInZone) bestRows.push({ label: 'Most time in zone', value: durationWords(bests.mostTimeInZone.value), best: bests.mostTimeInZone });
  if (bests.longestStreak) bestRows.push({ label: 'Longest unbroken time in zone', value: durationWords(bests.longestStreak.value), best: bests.longestStreak });
  if (bests.bestInZonePct) bestRows.push({ label: 'Highest share in zone', value: `${bests.bestInZonePct.value}%`, best: bests.bestInZonePct });
  if (bests.closestToTarget) {
    bestRows.push({
      label: 'Average closest to target',
      value: `${Math.round(bests.closestToTarget.avgCadence)} ${config.unitLabel} (target ${bests.closestToTarget.target})`,
      best: bests.closestToTarget,
    });
  }
  if (bests.longestRun) bestRows.push({ label: `Longest ${config.workoutNoun}`, value: durationWords(bests.longestRun.value), best: bests.longestRun });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
        Trends
      </Text>

      {sportsWithRuns.length > 1 && (
        <View style={[styles.segmented, accessibility && styles.stacked]} accessibilityRole="radiogroup" accessibilityLabel="Sport">
          {SPORTS.map((s) => {
            const checked = s === sport;
            return (
              <Pressable
                key={s}
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                accessibilityLabel={SPORT_CONFIG[s].label}
                onPress={() => setPickedSport(s)}
                style={({ pressed }) => [styles.segment, checked && styles.segmentOn, pressed && !checked && styles.pressed]}
              >
                <Text style={[styles.segmentText, checked && styles.segmentTextOn]}>
                  {checked ? '✓ ' : ''}
                  {SPORT_CONFIG[s].label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {mine.length === 0 ? (
        <View style={styles.muted}>
          <Text style={styles.body}>
            Nothing here yet. Finish a {config.workoutNoun} with a cadence source and your weekly trends will start to appear.
          </Text>
        </View>
      ) : (
        <>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Last {DEFAULT_WEEKS} weeks
          </Text>
          <View style={[styles.segmented, accessibility && styles.stacked]} accessibilityRole="radiogroup" accessibilityLabel="What the chart shows">
            {TREND_METRICS.map((m) => {
              const checked = m === metric;
              return (
                <Pressable
                  key={m}
                  accessibilityRole="radio"
                  accessibilityState={{ checked }}
                  accessibilityLabel={TREND_METRIC_LABEL[m]}
                  onPress={() => setMetric(m)}
                  style={({ pressed }) => [styles.segment, checked && styles.segmentOn, pressed && !checked && styles.pressed]}
                >
                  {/* The tick shows the choice without relying on the fill colour. */}
                  <Text style={[styles.segmentText, checked && styles.segmentTextOn]} numberOfLines={accessibility ? undefined : 1} adjustsFontSizeToFit={!accessibility} minimumFontScale={0.7}>
                    {checked ? '✓ ' : ''}
                    {TREND_METRIC_LABEL[m]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.card}>
            <TrendChart weeks={weeks} metric={metric} spokenUnit={config.spokenUnit} />
          </View>
        </>
      )}

      <View style={styles.gap} />
      <InsightsCard insights={insights} title="What the last few weeks show" />

      {bestRows.length > 0 && (
        <>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Personal bests
          </Text>
          <View style={styles.card}>
            {bestRows.map((row) => {
              const when = shortDate(row.best.day);
              const inner = (
                <>
                  <Text style={styles.bestLabel}>{row.label}</Text>
                  <Text style={styles.bestValue}>{row.value}</Text>
                  <Text style={styles.bestWhen}>{when}</Text>
                </>
              );
              const spoken = `${row.label}: ${row.value}, on ${when}`;
              return onOpenWorkout ? (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={spoken}
                  accessibilityHint="Opens that workout"
                  onPress={() => onOpenWorkout(row.best.runId)}
                  style={({ pressed }) => [styles.bestRow, pressed && styles.pressed]}
                >
                  {inner}
                </Pressable>
              ) : (
                <View key={row.label} style={styles.bestRow} accessible accessibilityLabel={spoken}>
                  {inner}
                </View>
              );
            })}
          </View>
        </>
      )}

      {insights.length === 0 && (
        <Text style={styles.footNote}>
          {BODY_NOTE} {NOT_MEDICAL_NOTE}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  title: { ...type.display, marginBottom: space.md },
  sectionTitle: { ...type.overline, marginTop: space.xl, marginBottom: space.sm },
  card: { ...card },
  muted: { ...mutedCard },
  body: { ...type.body },
  segmented: { flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.md, padding: space.xs, marginBottom: space.md },
  stacked: { flexDirection: 'column' },
  segment: { flex: 1, minHeight: TOUCH_TARGET, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingHorizontal: space.sm, paddingVertical: space.sm },
  segmentOn: { backgroundColor: colors.selectedFill },
  segmentText: { ...type.headline, color: colors.textMuted, textAlign: 'center' },
  segmentTextOn: { color: colors.text },
  pressed: { opacity: 0.6 },
  gap: { height: space.lg },
  bestRow: { minHeight: TOUCH_TARGET, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  bestLabel: { ...type.caption },
  bestValue: { ...type.headline, ...type.number },
  bestWhen: { ...type.caption },
  footNote: { ...type.caption, marginTop: space.lg },
});
