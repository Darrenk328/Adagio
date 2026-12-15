import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TrendsScreen } from '../analysis/ui';
import { card, radius } from '../theme/design';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { colors } from '../theme/colors';
import { space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import type { MainTabParamList } from '../navigation/MainTabs';
import { useWorkoutHistory, type WorkoutRecord } from '../workout/WorkoutHistoryContext';
import { formatTotalTime, groupByMonth } from '../workout/weekSummary';
import RunList from '../components/RunList';
import { SectionHeader } from '../components/ui';
import { activitiesIn, filterByActivity, summaryScreenFor, type ActivityFilter } from '../activity/progress';
import { ACTIVITIES } from '../activity/activity';

type Props = BottomTabScreenProps<MainTabParamList, 'History'>;

/** History (2.0): every saved run by month, or your trends over the weeks. */
export default function HistoryScreen({ navigation }: Props) {
  const { workouts, isLoading, removeWorkout } = useWorkoutHistory();
  // Show one activity, or all of them. The choice is offered once there is more than one kind of session.
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const kinds = activitiesIn(workouts);
  const shownFilter: ActivityFilter = filter !== 'all' && !kinds.includes(filter) ? 'all' : filter;
  const groups = groupByMonth(filterByActivity(workouts, shownFilter));
  const { accessibility: stack } = useTextSize();

  const open = (record: WorkoutRecord) =>
    navigation.navigate('Workout', { screen: summaryScreenFor(record), params: { ...record, fromHistory: true }, initial: false });

  const [view, setView] = useState<'runs' | 'trends'>('runs');
  const tabs = (
    <View style={[styles.tabs, stack && styles.tabsStacked]} accessibilityRole="tablist">
      {(['runs', 'trends'] as const).map((id) => (
        <Pressable
          key={id}
          accessibilityRole="tab"
          accessibilityState={{ selected: view === id }}
          onPress={() => setView(id)}
          style={[styles.tab, stack && styles.tabStacked, view === id && styles.tabOn]}
        >
          <Text style={[type.headline, view !== id && styles.tabTextOff]}>{id === 'runs' ? 'Sessions' : 'Trends'}</Text>
        </Pressable>
      ))}
    </View>
  );

  if (view === 'trends') {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.tabsBar}>{tabs}</View>
        <TrendsScreen
          records={workouts}
          onOpenWorkout={(id) => {
            const record = workouts.find((w) => w.id === id);
            if (record) open(record);
          }}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={2}>
          History
        </Text>
        <View style={styles.tabsGap}>{tabs}</View>
        {!isLoading && workouts.length === 0 && (
          <Text style={[type.body, styles.empty]}>
            Everything you do is saved here, on this iPhone. Finish a session and it will appear.
          </Text>
        )}
        {kinds.length > 1 && (
          <View style={styles.filters} accessibilityRole="radiogroup" accessibilityLabel="Show">
            {(['all', ...kinds] as ActivityFilter[]).map((id) => {
              const label = id === 'all' ? 'All' : ACTIVITIES[id].name;
              const on = shownFilter === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on, checked: on }}
                  accessibilityLabel={id === 'all' ? 'All activities' : label}
                  onPress={() => setFilter(id)}
                  style={[styles.filter, on && styles.filterOn]}
                >
                  <Text style={[type.headline, !on && styles.tabTextOff]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {groups.map((group) => {
          const total = group.records.reduce((sum, r) => sum + r.durationSec, 0);
          const runCount = `${group.records.length} ${group.records.length === 1 ? 'session' : 'sessions'}`;
          return (
            <View key={group.key}>
              <SectionHeader title={[group.title, runCount, formatTotalTime(total)].join(' · ')} spokenTitle={[group.title, runCount, formatTotalTime(total)].join(', ')} />
              <RunList records={group.records} onOpen={open} onDelete={(record) => void removeWorkout(record.id)} />
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  tabsGap: { marginTop: space.md },
  tabsBar: { paddingHorizontal: space.lg, paddingTop: space.lg },
  tabs: { flexDirection: 'row', gap: space.sm, marginBottom: space.md },
  tab: { ...card, flex: 1, minHeight: 44, paddingVertical: space.sm, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  // Wraps onto more lines when the names are long or the text is large.
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  filter: { ...card, minHeight: 44, paddingVertical: space.sm, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.md },
  filterOn: { backgroundColor: colors.accentSurface, borderColor: colors.text, borderWidth: 2 },
  tabsStacked: { flexDirection: 'column' },
  tabStacked: { flex: 0, alignSelf: 'stretch' },
  tabOn: { backgroundColor: colors.accentSurface, borderColor: colors.text, borderWidth: 2 },
  tabTextOff: { color: colors.textMuted },
  empty: { color: colors.textMuted, marginTop: space.lg },
});
