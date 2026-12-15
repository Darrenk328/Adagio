import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { colors } from '../theme/colors';
import { card, primaryButtonText, radius, space, type } from '../theme/design';
import type { MainTabParamList } from '../navigation/MainTabs';
import { useWorkoutHistory, type WorkoutRecord } from '../workout/WorkoutHistoryContext';
import { useAuth } from '../auth/AuthContext';
import { usePulseSettings } from '../pulse/PulseSettingsContext';
import PulseOnboarding from '../pulse/PulseOnboarding';
import RunList from '../components/RunList';
import { TodayCard } from '../plans';
import { useStartPlanSession } from '../navigation/PlanTab';
import { ActionTile, SectionHeader, StatRow, StatTile, TileGrid } from '../components/ui';
import { ActivityTile, BigButton, useMoveType } from '../components/ui/move';
import { useTextSize } from '../theme/useTextSize';
import { ACTIVITIES, type ActivityId } from '../activity/activity';
import { useActivityProfile } from '../activity/ActivityProfileContext';
import { shownActivities } from '../activity/profile';
import { suggestedActivity, summariseMovement, summaryScreenFor, weekSentence } from '../activity/progress';
import { HOME_LAYOUT } from '../activity/homeLayout';
import { activityRoute } from '../activity/ui/ActivityPickerScreen';
import MovePlanCard from '../activity/ui/MovePlanCard';
import type { MovePlanView } from '../activity/movePlans';

type Props = BottomTabScreenProps<MainTabParamList, 'Home'>;
type IconName = keyof typeof Ionicons.glyphMap;

const RECENT_LIMIT = 3;

function greeting(now = new Date()): string {
  const hour = now.getHours();
  return hour < 5 ? 'Hello' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/**
 * Home (2.0 Move Your Way): choose how to move, Walk first. Then this
 * week in minutes moved, today's plan, and the last few sessions.
 *
 * Simple view shows three large buttons and nothing else:
 * "Start a walk", "Choose activity", "My progress".
 */
export default function HomeScreen({ navigation }: Props) {
  const { workouts, isLoading, removeWorkout } = useWorkoutHistory();
  const { musicSource } = useAuth();
  const { profile, updateProfile } = useActivityProfile();
  const { pulse, updatePulse } = usePulseSettings();
  const t = useMoveType();
  const largeText = useTextSize().accessibility;
  const [showOnboarding, setShowOnboarding] = useState(false);
  const showPulseCard = !pulse.enabled && !pulse.homeCardDismissed;
  const week = summariseMovement(workouts);
  const recent = workouts.slice(0, RECENT_LIMIT);
  const shown = shownActivities(profile);

  const openActivity = (id: ActivityId) => {
    void updateProfile({ lastActivity: id });
    const { screen, params } = activityRoute(id, musicSource);
    // The Workout tab's stack: `initial: false` keeps its first screen underneath, so Back works.
    navigation.navigate('Workout', { screen, params, initial: false } as never);
  };
  const openWorkout = (record: WorkoutRecord) => {
    navigation.navigate('Workout', { screen: summaryScreenFor(record), params: { ...record, fromHistory: true }, initial: false });
  };
  const go = (screen: 'LocalLibrary' | 'ImportedPlaylists' | 'WorkoutLibrary' | 'Activities' | 'MovePlans') =>
    navigation.navigate('Workout', { screen, initial: false });
  // The gentle plan's next session: the activity's own setup screen, with the plan's minutes filled in.
  const startPlanned = (next: NonNullable<MovePlanView['next']>) => {
    if (next.activity === 'strength') return openActivity('strength');
    if (next.activity === 'cycle' && next.gentle && !profile.cycleGentle) void updateProfile({ cycleGentle: true });
    void updateProfile({ lastActivity: next.activity });
    navigation.navigate('Workout', {
      screen: 'ActivitySetup',
      params: { activity: next.activity, plannedMinutes: next.minutes, title: next.title },
      initial: false,
    });
  };

  if (t.simple) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <ScrollView contentContainerStyle={styles.simple}>
          {/* At the largest text sizes the buttons come first: the greeting and the week's minutes would push them off the screen. */}
          {!largeText && <Text style={t.body}>{greeting()}</Text>}
          <Text accessibilityRole="header" style={t.title}>
            Adagio
          </Text>
          {!largeText && <Text style={t.body}>{weekSentence(week)}</Text>}
          <View style={styles.simpleButtons}>
            <BigButton icon="walk" label="Start a walk" onPress={() => openActivity('walk')} />
            <MovePlanCard onStart={startPlanned} onBrowse={() => go('MovePlans')} />
            <BigButton kind="quiet" icon="apps" label="Choose activity" onPress={() => go('Activities')} />
            <BigButton kind="quiet" icon="calendar-outline" label="My progress" onPress={() => navigation.navigate('History')} />
          </View>
          {largeText && <Text style={t.body}>{weekSentence(week)}</Text>}
        </ScrollView>
      </SafeAreaView>
    );
  }

  const suggested = suggestedActivity(profile);
  const s = ACTIVITIES[suggested];

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.top}>
          <Text style={t.small}>{greeting()}</Text>
          <Text accessibilityRole="header" style={t.title}>
            {HOME_LAYOUT === 'today' ? `${s.name} today?` : 'How would you like to move?'}
          </Text>
        </View>

        {HOME_LAYOUT === 'today' ? (
          <>
            <View style={styles.todayCard}>
              <View style={styles.todayIcon}>
                <Ionicons name={s.icon as IconName} size={36} color={colors.accentText} />
              </View>
              <Text style={[t.body, styles.centre]}>{s.tagline}.</Text>
              <BigButton icon="play" label={s.startLabel} onPress={() => openActivity(suggested)} style={styles.stretch} />
            </View>
            <SectionHeader title="Or something else" />
            <View style={styles.chips}>
              {shown
                .filter((id) => id !== suggested)
                .map((id) => (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={`${ACTIVITIES[id].name}. ${ACTIVITIES[id].tagline}`}
                    onPress={() => openActivity(id)}
                    style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
                  >
                    <Ionicons name={ACTIVITIES[id].iconOutline as IconName} size={26} color={colors.text} />
                    <Text style={[t.body, styles.bold]}>{ACTIVITIES[id].name}</Text>
                  </Pressable>
                ))}
            </View>
          </>
        ) : (
          <View style={styles.tiles}>
            {shown.map((id) => (
              <ActivityTile
                key={id}
                icon={ACTIVITIES[id].icon as IconName}
                name={ACTIVITIES[id].name}
                text={ACTIVITIES[id].tagline}
                tag={ACTIVITIES[id].beta ? 'beta' : undefined}
                onPress={() => openActivity(id)}
              />
            ))}
          </View>
        )}

        <View style={styles.planSlot}>
          <MovePlanCard onStart={startPlanned} onBrowse={() => go('MovePlans')} showFind />
        </View>
        {/* Today's running-plan session goes here once a plan is active. */}
        <HomePlanSlot navigation={navigation} />

        <SectionHeader title="This week" />
        <Text style={[t.body, styles.weekText]}>{weekSentence(week)}</Text>
        <StatRow>
          <StatTile value={String(week.minutes)} label={week.minutes === 1 ? 'minute moved' : 'minutes moved'} spoken={`${week.minutes} minutes moved this week`} />
          <StatTile value={String(week.sessions)} label={week.sessions === 1 ? 'session' : 'sessions'} />
          <StatTile value={String(week.activeDays)} label={week.activeDays === 1 ? 'active day' : 'active days'} />
        </StatRow>

        <SectionHeader title="More" />
        <TileGrid>
          <ActionTile icon="musical-notes-outline" title="My music" text="Your files, at exactly your rhythm" onPress={() => go('LocalLibrary')} />
          <ActionTile icon="list-outline" title="Workouts" text="Run and ride sessions, step by step" onPress={() => go('WorkoutLibrary')} />
          <ActionTile icon="download-outline" title="Import" text="A playlist from somewhere else" onPress={() => go('ImportedPlaylists')} />
          <ActionTile icon="book-outline" title="Guide" text="How Adagio works" onPress={() => navigation.navigate('Guide')} />
        </TileGrid>

        {showPulseCard && (
          <View style={styles.pulseCard}>
            <Ionicons name="pulse" size={28} color={colors.text} />
            <View style={styles.pulseCardBody}>
              <Text accessibilityRole="header" style={type.title}>
                Feel the beat
              </Text>
              <Text style={[type.body, styles.pulseText]}>
                Pulse Mode: your watch or phone taps in time, so you can keep your rhythm without looking or listening.
              </Text>
              <View style={styles.pulseCardActions}>
                <Pressable
                  accessibilityRole="button"
                  style={styles.pulseCardButton}
                  onPress={() => {
                    void updatePulse({ enabled: true });
                    setShowOnboarding(true);
                  }}
                >
                  <Text style={primaryButtonText}>Turn on</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => void updatePulse({ homeCardDismissed: true })} hitSlop={8} style={styles.notNow}>
                  <Text style={styles.pulseCardDismiss}>Not now</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}

        <SectionHeader
          title="Recent"
          action={workouts.length > RECENT_LIMIT ? 'Everything' : undefined}
          onAction={() => navigation.navigate('History')}
        />
        {!isLoading && recent.length === 0 && <Text style={[type.body, styles.empty]}>Nothing yet. Your first session will show up here.</Text>}
        <RunList records={recent} onOpen={openWorkout} onDelete={(record) => void removeWorkout(record.id)} />
      </ScrollView>
      <PulseOnboarding
        visible={showOnboarding}
        onClose={() => {
          setShowOnboarding(false);
          void updatePulse({ onboardingSeen: true });
        }}
      />
    </SafeAreaView>
  );
}

/** Today's plan session, or a quiet "find a plan" prompt when there is no plan. */
function HomePlanSlot({ navigation }: { navigation: Props['navigation'] }) {
  const startSession = useStartPlanSession(navigation);
  const openPlan = () => navigation.navigate('Plan');
  return (
    <View style={styles.planSlot}>
      <TodayCard onStartSession={startSession} onOpenPlan={openPlan} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  simple: { padding: space.xl, gap: space.md, flexGrow: 1 },
  simpleButtons: { gap: space.lg, marginTop: space.lg },
  top: { gap: space.xs, marginBottom: space.lg },
  tiles: { gap: space.md },
  todayCard: { ...card, borderRadius: radius.lg, alignItems: 'center', gap: space.md, paddingVertical: space.xl },
  todayIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSurface },
  stretch: { alignSelf: 'stretch' },
  centre: { textAlign: 'center' },
  bold: { fontWeight: '700' },
  pressed: { opacity: 0.7 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  chip: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 60, flexGrow: 1 },
  weekText: { marginBottom: space.md },
  planSlot: { marginTop: space.lg },
  empty: { color: colors.textMuted },
  pulseCard: { ...card, flexDirection: 'row', gap: space.md, marginTop: space.xl, backgroundColor: colors.accentSurface },
  pulseCardBody: { flex: 1, gap: space.xs },
  pulseText: { color: colors.text },
  pulseCardActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.lg, marginTop: space.sm },
  pulseCardButton: { backgroundColor: colors.secondary, borderRadius: radius.sm, paddingVertical: 10, paddingHorizontal: 18, minHeight: 44, justifyContent: 'center' },
  notNow: { minHeight: 44, justifyContent: 'center' },
  pulseCardDismiss: { fontSize: 15, fontWeight: '600', color: colors.textMuted },
});
