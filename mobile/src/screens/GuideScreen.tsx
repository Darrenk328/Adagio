import React from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, type ColorValue } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { colors } from '../theme/colors';
import { card, space, type } from '../theme/design';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { useAuth } from '../auth/AuthContext';
import { useSettings } from '../settings/SettingsContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { usePulseSettings } from '../pulse/PulseSettingsContext';
import { useStrava } from '../strava/StravaContext';
import { FEATURES } from '../featureFlags';
import { WELLNESS_DISCLAIMER } from '../safety/copy';
import type { MainTabParamList } from '../navigation/MainTabs';

type Props = BottomTabScreenProps<MainTabParamList, 'Guide'>;

type Status = 'done' | 'todo' | 'optional' | 'unknown';

/**
 * How to use Adagio: set things up in Settings first (with live checkmarks
 * for what's already done), then start a workout. The start/end steps are
 * written for whichever cadence source the runner picked.
 */
export default function GuideScreen({ navigation }: Props) {
  const { musicSource } = useAuth();
  const { cadenceSource } = useSettings();
  const { watchStatus, garminStatus } = useLiveCadence();
  const { pulse } = usePulseSettings();
  const strava = useStrava();

  const openSettings = () => navigation.navigate('Settings');
  const openWorkout = () => navigation.navigate('Workout');

  const musicText =
    musicSource === 'spotify'
      ? 'Spotify is connected.'
      : musicSource === 'appleMusic'
        ? 'Apple Music is connected.'
        : `Running without music. Connect ${FEATURES.spotify ? 'Spotify or Apple Music' : 'Apple Music'} in Settings any time.`;

  const sourceLabel: Record<string, string> = {
    none: 'None',
    garmin: 'Garmin watch',
    appleWatch: 'Apple Watch',
    healthkit: 'iPhone',
  };

  // Step 3 depends on the cadence source.
  let deviceStatus: Status = 'unknown';
  let deviceTitle = 'Set up your watch';
  let deviceSteps: string[] = [];
  if (cadenceSource === 'garmin') {
    deviceTitle = 'Set up your Garmin';
    deviceStatus = garminStatus?.hasDevice && garminStatus.installed !== false ? 'done' : 'todo';
    deviceSteps = [
      'Install the Garmin Connect app on this iPhone and pair your watch in it.',
      'Install Adagio on your watch: Settings › Garmin Watch › Get Adagio on your Garmin (Connect IQ Store).',
      'In Settings › Garmin Watch, tap Find Device and pick your watch. It’s remembered after that.',
      'Keep Bluetooth on and the Garmin Connect app installed.',
    ];
  } else if (cadenceSource === 'appleWatch') {
    deviceTitle = 'Set up your Apple Watch';
    deviceStatus = watchStatus?.paired && watchStatus.appInstalled ? 'done' : watchStatus ? 'todo' : 'unknown';
    deviceSteps = [
      'Install Adagio on your Watch: open the Watch app on this iPhone › Available Apps › Install.',
      'In Settings › Apple Watch, tap Request HealthKit Access once and allow it.',
      'Allow Location on the Watch when it asks, so your route is saved.',
    ];
  } else if (cadenceSource === 'healthkit') {
    deviceTitle = 'Allow Health access';
    deviceStatus = 'unknown';
    deviceSteps = [
      'In Settings › Cadence source › iPhone, tap Request HealthKit Access and allow it.',
      'Carry your iPhone while you run: it estimates your cadence from its motion sensors.',
    ];
  } else {
    deviceTitle = 'Choose a cadence source first';
    deviceStatus = 'todo';
    deviceSteps = ['Pick Garmin, Apple Watch or iPhone above, then come back here for its setup steps.'];
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>How to use Adagio</Text>
        <Text style={styles.subtitle}>
          Set everything up in Settings once, then start workouts from the Workout tab.
        </Text>

        {/* 2.0 Move Your Way: the short version, in plain words, before the running set-up. */}
        <View style={styles.card} accessible={false}>
          <Text accessibilityRole="header" style={styles.cardTitle}>
            Move your way
          </Text>
          {[
            'Open the Move tab and choose Walking, Cycling, Swimming, Strength, Recovery or Running.',
            'The first time, tap “Measure my rhythm” and move normally for two minutes. That becomes your comfortable rhythm.',
            'Adagio coaches gently, about once a minute at most, and never above the limit you set.',
            'Pause or stop whenever you like. Your session is always saved.',
            'Want larger text and fewer buttons? Settings › Simple view.',
          ].map((line) => (
            <View key={line} style={styles.bulletRow}>
              <Text style={styles.bullet}>•</Text>
              <Text style={styles.bulletText}>{line}</Text>
            </View>
          ))}
          <Text style={styles.body}>{WELLNESS_DISCLAIMER}</Text>
          <Pressable accessibilityRole="button" style={styles.action} onPress={openWorkout}>
            <Text style={styles.actionText}>Go to Move</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.text} />
          </Pressable>
        </View>

        <Text accessibilityRole="header" style={styles.sectionLabel}>
          Running with Adagio
        </Text>

        <Text accessibilityRole="header" style={styles.sectionLabel}>1 · Set up (once)</Text>

        <Step
          number={1}
          title="Music"
          status={musicSource === 'spotify' || musicSource === 'appleMusic' ? 'done' : 'optional'}
          body={musicText}
          extra={
            musicSource === 'spotify'
              ? ['Keep the Spotify app installed and signed in. Adagio opens it briefly to start your music.']
              : !FEATURES.spotify && musicSource !== 'appleMusic'
                ? ['Using Spotify? Play it as usual and choose Run without music for coaching.']
                : undefined
          }
        />

        <Step
          number={2}
          title="Cadence source"
          status={cadenceSource === 'none' ? 'todo' : 'done'}
          body={
            cadenceSource === 'none'
              ? 'Settings › Cadence source: choose where your live cadence comes from. Without one, Adagio can’t coach you.'
              : `Using: ${sourceLabel[cadenceSource]}. Change it in Settings › Cadence source.`
          }
          actionLabel="Open Settings"
          onAction={openSettings}
        />

        <Step number={3} title={deviceTitle} status={deviceStatus} steps={deviceSteps} actionLabel="Open Settings" onAction={openSettings} />

        <Step
          number={4}
          title="Extras (optional)"
          status="optional"
          steps={[
            `Pulse Mode: vibration and colour cues, no sound needed. ${pulse.enabled ? 'On.' : 'Off.'}`,
            `Strava (limited beta): upload runs from the summary. ${strava.connected ? 'Connected.' : 'Not connected.'}`,
            'Notifications: allow them so cues and “run started” alerts reach you while the phone is locked.',
          ]}
          actionLabel="Open Settings"
          onAction={openSettings}
        />

        <Text accessibilityRole="header" style={styles.sectionLabel}>2 · Start a workout</Text>

        <Step
          number={5}
          title="Start on your iPhone"
          status="unknown"
          steps={[
            'Move tab › Running › pick a playlist (or Run without music).',
            'Set your target: by cadence, by pace, or intervals › Start.',
            ...(musicSource === 'spotify' ? ['Adagio switches to Spotify for a moment to start the music, then comes back.'] : []),
            ...(cadenceSource === 'garmin'
              ? ['Your Garmin shows “Open Adagio?”: press the select button once. Garmin always asks; the phone can’t skip it.']
              : cadenceSource === 'appleWatch'
                ? ['Your Apple Watch starts the workout by itself.']
                : []),
          ]}
          actionLabel="Go to Move"
          onAction={openWorkout}
        />

        {cadenceSource === 'garmin' && (
          <Step
            number={6}
            title="Or start on your Garmin"
            status="unknown"
            steps={[
              'Open Adagio on the watch first.',
              'Your iPhone asks “Garmin run started — set up?”. Tap Set up and pick your playlist and target.',
            ]}
          />
        )}

        <Text accessibilityRole="header" style={styles.sectionLabel}>3 · During and after</Text>

        <Step
          number={cadenceSource === 'garmin' ? 7 : 6}
          title="While you run"
          status="unknown"
          steps={[
            'Cues tell you to speed up or slow down when your cadence (or pace, for “By pace”) drifts off target.',
            musicSource === 'spotify'
              ? 'Pause and play from the workout screen. If Spotify ever stops, tap Open Spotify on the orange card.'
              : 'Pause and resume from the workout screen.',
            'You can lock your phone: tracking, GPS and cues keep going.',
          ]}
        />

        <Step
          number={cadenceSource === 'garmin' ? 8 : 7}
          title="Finish"
          status="unknown"
          steps={[
            'Tap the red Stop button on the phone, or on the Garmin press Back › Save (Discard throws the run away on both).',
            'Your summary shows cadence, pace, distance, route and songs, with an Upload to Strava button.',
          ]}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const STATUS_ICON: Record<Status, { name: keyof typeof Ionicons.glyphMap; color: ColorValue; label: string }> = {
  done: { name: 'checkmark-circle', color: colors.success, label: 'Done' },
  todo: { name: 'alert-circle', color: colors.warning, label: 'To do' },
  optional: { name: 'ellipse-outline', color: colors.textMuted, label: 'Optional' },
  unknown: { name: 'information-circle-outline', color: colors.textMuted, label: '' },
};

function Step({
  number,
  title,
  status,
  body,
  steps,
  extra,
  actionLabel,
  onAction,
}: {
  number: number;
  title: string;
  status: Status;
  body?: string;
  steps?: string[];
  extra?: string[];
  actionLabel?: string;
  onAction?: () => void;
}) {
  const icon = STATUS_ICON[status];
  // Larger Text: the status goes under the title so the title keeps the full
  // width (side by side, "Garmin" broke into "Garmi"/"n").
  const { accessibility: stack } = useTextSize();
  return (
    <View style={styles.card} accessible={false}>
      <View style={[styles.cardHeader, stack && styles.cardHeaderStacked]}>
        <View style={styles.number}>
          <Text style={styles.numberText}>{number}</Text>
        </View>
        <Text style={[styles.cardTitle, stack && styles.cardTitleStacked]}>{title}</Text>
        {status !== 'unknown' && (
          <View style={styles.statusRow} accessibilityLabel={icon.label}>
            <Ionicons name={icon.name} size={20} color={icon.color} />
            <Text style={[styles.statusText, { color: icon.color }]}>{icon.label}</Text>
          </View>
        )}
      </View>
      {!!body && <Text style={styles.body}>{body}</Text>}
      {[...(steps ?? []), ...(extra ?? [])].map((line, i) => (
        <View key={i} style={styles.bulletRow}>
          <Text style={styles.bullet}>•</Text>
          <Text style={styles.bulletText}>{line}</Text>
        </View>
      ))}
      {actionLabel && onAction && (
        <Pressable accessibilityRole="button" style={styles.action} onPress={onAction}>
          <Text style={styles.actionText}>{actionLabel}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.text} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: 40 },
  title: { ...type.display },
  subtitle: { ...type.body, color: colors.textMuted, marginTop: space.xs },
  sectionLabel: { ...type.overline, marginTop: space.xl, marginBottom: space.xs },
  card: { ...card, marginTop: space.sm },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardHeaderStacked: { flexWrap: 'wrap' },
  // Grows with the number at Larger Text (a fixed 26 pt circle clipped it).
  number: {
    minWidth: 26,
    minHeight: 26,
    paddingHorizontal: 6,
    borderRadius: 999,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: { fontSize: 14, fontWeight: '800', color: colors.primaryText },
  cardTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: colors.text },
  cardTitleStacked: { flexBasis: '70%' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statusText: { fontSize: 13, fontWeight: '600' },
  body: { fontSize: 14, lineHeight: 20, color: colors.text, marginTop: 8 },
  bulletRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  bullet: { fontSize: 14, lineHeight: 20, color: colors.textMuted },
  bulletText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  action: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, marginTop: 10 },
  actionText: { fontSize: 14, fontWeight: '700', color: colors.text, textDecorationLine: 'underline' },
});
