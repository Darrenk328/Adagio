import React, { useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, Alert } from 'react-native';
import { RectButton, Swipeable } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { colors, fixed, useThemePalette } from '../theme/colors';
import { SINGLE_LINE_TITLE, useTextSize } from '../theme/useTextSize';
import { FEATURES } from '../featureFlags';
import { formatDuration } from '../utils/duration';
import type { MainTabParamList } from '../navigation/MainTabs';
import { useWorkoutHistory, type WorkoutRecord } from '../workout/WorkoutHistoryContext';
import { useAuth } from '../auth/AuthContext';
import { usePulseSettings } from '../pulse/PulseSettingsContext';
import PulseOnboarding from '../pulse/PulseOnboarding';
import { MIN_RUNNING_CADENCE } from '../cadence/cadenceCoach';

type Props = BottomTabScreenProps<MainTabParamList, 'Home'>;

const RECENT_LIMIT = 5;

const SOURCE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  none: 'musical-notes-outline',
  garmin: 'watch-outline',
  healthkit: 'phone-portrait-outline',
  appleWatch: 'watch-outline',
};

function formatWhen(endedAt: number): string {
  const d = new Date(endedAt);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + `, ${time}`;
}

// Same rule as the summary: standing / walking readings don't count.
function averageCadence(record: WorkoutRecord): number | null {
  const running = record.samples.map((s) => s.cadence).filter((c) => c >= MIN_RUNNING_CADENCE);
  if (running.length === 0) return null;
  return Math.round(running.reduce((sum, c) => sum + c, 0) / running.length);
}

export default function HomeScreen({ navigation }: Props) {
  const { workouts, isLoading, removeWorkout } = useWorkoutHistory();
  const p = useThemePalette(); // RectButton's press highlight needs a plain colour
  const { accessibility: bigText } = useTextSize();
  const recent = workouts.slice(0, RECENT_LIMIT);
  const { musicSource } = useAuth();
  const musicFree = musicSource === 'none';
  const { pulse, updatePulse } = usePulseSettings();
  const [showOnboarding, setShowOnboarding] = useState(false);
  const showPulseCard = !pulse.enabled && !pulse.homeCardDismissed;

  const turnOnPulse = () => {
    void updatePulse({ enabled: true });
    setShowOnboarding(true);
  };

  // Swipe and tap are separate actions: a swipe (left = reveal Delete) must
  // never also open the workout. The row is a gesture-handler RectButton,
  // which a starting swipe cancels; on top of that, taps right after a
  // swipe are ignored, and a tap on a row that's swiped open just closes it.
  const openRowRef = useRef<Swipeable | null>(null);
  const lastSwipeAtRef = useRef(0);
  const noteSwipe = () => {
    lastSwipeAtRef.current = Date.now();
  };
  const onRowPress = (record: WorkoutRecord) => {
    if (Date.now() - lastSwipeAtRef.current < 500) return;
    if (openRowRef.current) {
      openRowRef.current.close();
      openRowRef.current = null;
      return;
    }
    openWorkout(record);
  };

  const openWorkout = (record: WorkoutRecord) => {
    // Push the summary onto the Workout tab's stack (on top of the picker,
    // so back/Done have somewhere sensible to go) and switch to that tab.
    navigation.navigate('Workout', {
      screen: 'WorkoutSummary',
      params: { ...record, fromHistory: true },
      initial: false,
    });
  };

  const confirmDelete = (record: WorkoutRecord) => {
    Alert.alert('Delete this workout?', `${record.playlistName} · ${formatWhen(record.endedAt)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void removeWorkout(record.id) },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} {...SINGLE_LINE_TITLE}>Adagio</Text>
        <Text style={styles.subtitle}>
          {musicFree
            ? 'Coaching for your running cadence'
            : FEATURES.cycling
              ? 'Match your playlist to your running (or cycling) cadence'
              : 'Match your playlist to your running cadence'}
        </Text>

        <Pressable accessibilityRole="button" style={styles.button} onPress={() => navigation.navigate('Workout')}>
          <Text style={styles.buttonText}>{musicFree ? 'Start a run' : 'Start a workout'}</Text>
        </Pressable>

        {showPulseCard && (
          <View style={styles.pulseCard}>
            <Ionicons name="pulse" size={28} color={colors.text} />
            <View style={styles.pulseCardBody}>
              <Text style={styles.pulseCardTitle}>Pulse Mode</Text>
              <Text style={styles.pulseCardText}>
                Feel your cadence: your watch vibrates to say speed up or slow down, and the screen changes colour. No
                sound needed.
              </Text>
              <View style={styles.pulseCardActions}>
                <Pressable accessibilityRole="button" style={styles.pulseCardButton} onPress={turnOnPulse}>
                  <Text style={styles.buttonText}>Turn on</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => void updatePulse({ homeCardDismissed: true })} hitSlop={8}>
                  <Text style={styles.pulseCardDismiss}>Not now</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}

        <View style={styles.recentSection}>
          <Text style={styles.recentLabel}>Recent</Text>

          {!isLoading && recent.length === 0 && (
            <Text style={styles.recentEmpty}>No workouts yet — start one to see it here.</Text>
          )}

          {recent.map((record) => {
            const avg = averageCadence(record);
            const songCount = record.songs.length;
            return (
              // Swipe left to reveal Delete; long-press does the same for
              // anyone who doesn't discover the swipe.
              <Swipeable
                key={record.id}
                overshootRight={false}
                onSwipeableOpenStartDrag={noteSwipe}
                onSwipeableCloseStartDrag={noteSwipe}
                onSwipeableWillOpen={noteSwipe}
                onSwipeableWillClose={noteSwipe}
                onSwipeableOpen={(_direction, swipeable) => {
                  // Only one row open at a time.
                  if (openRowRef.current && openRowRef.current !== swipeable) openRowRef.current.close();
                  openRowRef.current = swipeable;
                }}
                onSwipeableClose={(_direction, swipeable) => {
                  if (openRowRef.current === swipeable) openRowRef.current = null;
                }}
                renderRightActions={() => (
                  <Pressable accessibilityRole="button" style={styles.deleteAction} onPress={() => confirmDelete(record)}>
                    <Ionicons name="trash-outline" size={20} color="#FFFFFF" />
                    <Text style={styles.deleteActionText}>Delete</Text>
                  </Pressable>
                )}
              >
                <RectButton
                  style={styles.card}
                  underlayColor={p.text}
                  activeOpacity={0.06}
                  onPress={() => onRowPress(record)}
                  onLongPress={() => confirmDelete(record)}
                >
                  {/* RectButton takes no accessibility props, so this view is the
                      VoiceOver element: double-tap opens the run, and "Delete"
                      replaces the swipe (swipe up/down to pick the action). */}
                  <View
                    style={styles.cardInner}
                    accessible
                    accessibilityRole="button"
                    accessibilityHint="Opens the run summary. Actions available: Delete."
                    accessibilityActions={[{ name: 'activate' }, { name: 'delete', label: 'Delete' }]}
                    onAccessibilityAction={(e) =>
                      e.nativeEvent.actionName === 'delete' ? confirmDelete(record) : onRowPress(record)
                    }
                  >
                  {/* Decorative; hidden at accessibility text sizes to give the words room. */}
                  {!bigText && (
                    <View style={styles.cardIcon}>
                      <Ionicons
                        name={record.musicFree ? 'pulse' : (SOURCE_ICON[record.cadenceSource] ?? 'walk-outline')}
                        size={20}
                        color={colors.accentText}
                      />
                    </View>
                  )}
                  <View style={styles.cardBody}>
                    <Text style={styles.cardTitle}>
                      {record.playlistName}
                    </Text>
                    <Text style={styles.cardMeta}>
                      {formatWhen(record.endedAt)}
                    </Text>
                    <Text style={styles.cardStats}>
                      {formatDuration(record.durationSec)}
                      {avg != null ? `  ·  ${avg} ${record.unit} avg` : ''}
                      {record.musicFree
                        ? record.pulse
                          ? '  ·  Pulse Mode'
                          : ''
                        : `  ·  ${songCount} ${songCount === 1 ? 'song' : 'songs'}`}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                  </View>
                </RectButton>
              </Swipeable>
            );
          })}
        </View>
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

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, paddingTop: 32, paddingBottom: 32 },
  title: { fontSize: 34, fontWeight: '700', color: colors.text, marginBottom: 8 },
  subtitle: { fontSize: 15, color: colors.textMuted, marginBottom: 28, lineHeight: 21 },
  button: {
    backgroundColor: colors.primary,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonText: { color: colors.primaryText, fontSize: 16, fontWeight: '600' },
  recentSection: { marginTop: 40 },
  pulseCard: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.accentSurface,
  },
  pulseCardBody: { flex: 1 },
  pulseCardTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  pulseCardText: { fontSize: 14, lineHeight: 20, color: colors.text, marginTop: 4 },
  pulseCardActions: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 12 },
  pulseCardButton: { backgroundColor: colors.secondary, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18 },
  pulseCardDismiss: { fontSize: 15, fontWeight: '600', color: colors.textMuted },
  recentLabel: { fontSize: 13, fontWeight: '600', color: colors.textMuted, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  recentEmpty: { fontSize: 14, color: colors.textMuted },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  deleteAction: {
    width: 84,
    marginBottom: 10,
    marginLeft: 8,
    borderRadius: 12,
    backgroundColor: fixed.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  deleteActionText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  cardInner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { flex: 1, minWidth: 0 },
  cardTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  cardMeta: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  cardStats: { fontSize: 13, color: colors.text, marginTop: 4, fontVariant: ['tabular-nums'] },
});
