import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { MainTabParamList } from '../navigation/MainTabs';
import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, Linking, Alert, ScrollView, ActivityIndicator, Image, useWindowDimensions } from 'react-native';
import AppSwitch from '../components/AppSwitch';
import MoveSettingsSection from '../activity/ui/MoveSettingsSection';
import SensorsPanel from '../sensors/SensorsPanel';
import { LinkRow } from '../components/ui';
import { card, space, type } from '../theme/design';
import BikeSettingsSection from '../sport/BikeSettingsSection';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fixed } from '../theme/colors';
import { SINGLE_LINE_TITLE, TITLE_MAX_SCALE } from '../theme/useTextSize';
import { useAuth } from '../auth/AuthContext';
import { HR_CEILING_RANGE, useSettings } from '../settings/SettingsContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { useStrava } from '../strava/StravaContext';
import PulseModeSection from '../pulse/PulseModeSection';
import { FEATURES } from '../featureFlags';
import { CONNECT_IQ_STORE_URL } from '../config';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import AccountSheet from '../account/AccountSheet';
import { useAccount } from '../account';

const GETSONGBPM_URL = 'https://getsongbpm.com';

const STATUS_LABEL: Record<string, string> = {
  idle: 'Not connected',
  needsGCM: "Garmin Connect Mobile isn't installed",
  opening: 'Opening Garmin Connect…',
  found: 'Found device — waiting for connection…',
  connected: 'Connecting…',
  ready: 'Connected',
  notConnected: 'Not connected',
  bluetoothNotReady: 'Bluetooth not ready',
  notFound: 'Device not found',
  invalidDevice: 'Invalid device',
  noDeviceReturned: "Couldn't find a device — try again",
  unknown: 'Unknown status',
  // healthkit-cadence statuses (its 'tracking' arrives here already
  // normalized to 'ready' by LiveCadenceContext, so it reuses that label)
  stopped: 'Not tracking',
  error: 'Something went wrong',
  unavailable: 'Requires iOS 26 or later',
};

export default function SettingsScreen({ navigation }: BottomTabScreenProps<MainTabParamList, 'Settings'>) {
  // Very large text (about 160%+): stack each label above its value so long
  // words like "Connected" never break mid-word in a narrow right column.
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.6;
  const { musicSource, logout } = useAuth();
  const serviceName = musicSource === 'appleMusic' ? 'Apple Music' : 'Spotify';
  const musicFree = musicSource === 'none';
  const { defaultTolerance, setDefaultTolerance, cadenceSource, setCadenceSource, smartCoaching, setSmartCoaching, heartRateCeiling, setHeartRateCeiling } = useSettings();
  const {
    connectionStatus,
    deviceName,
    currentCadence,
    findDevice,
    requestHealthAccess,
    watchStatus,
    reconnectWatch,
    garminStatus,
  } = useLiveCadence();
  const [isReconnecting, setIsReconnecting] = useState(false);

  const handleReconnectWatch = async () => {
    setIsReconnecting(true);
    try {
      await reconnectWatch();
    } catch (err) {
      Alert.alert('Couldn’t reach Apple Watch', err instanceof Error ? err.message : String(err));
    } finally {
      setIsReconnecting(false);
    }
  };

  // For Apple Watch, "connected" only exists while a workout is mirroring;
  // between workouts the useful question is whether a Watch with Adagio is
  // there at all — so that's what the status line answers.
  const watchStatusLabel =
    connectionStatus === 'ready'
      ? 'Tracking'
      : watchStatus == null
        ? 'Checking…'
        : !watchStatus.supported || !watchStatus.paired
          ? 'No Watch paired'
          : !watchStatus.appInstalled
            ? 'Adagio not on Watch'
            : 'Ready';
  const watchStatusIsGood = connectionStatus === 'ready' || (watchStatus?.paired && watchStatus?.appInstalled);
  const [toleranceInput, setToleranceInput] = useState(String(defaultTolerance));

  const [ceilingInput, setCeilingInput] = useState(heartRateCeiling != null ? String(heartRateCeiling) : '');
  const handleCeilingBlur = () => {
    const value = Math.round(Number(ceilingInput));
    if (ceilingInput.trim() === '') return void setHeartRateCeiling(null);
    if (value >= HR_CEILING_RANGE.min && value <= HR_CEILING_RANGE.max) return void setHeartRateCeiling(value);
    // Not a believable ceiling: put back what was saved.
    setCeilingInput(heartRateCeiling != null ? String(heartRateCeiling) : '');
    Alert.alert('Heart-rate ceiling', `Enter a number between ${HR_CEILING_RANGE.min} and ${HR_CEILING_RANGE.max}, or leave it empty.`);
  };
  const handleToleranceBlur = () => {
    const value = Number(toleranceInput);
    if (value > 0) {
      setDefaultTolerance(value);
    } else {
      setToleranceInput(String(defaultTolerance)); // reset to last valid value
    }
  };

  const handleRequestHealthAccess = async () => {
    try {
      await requestHealthAccess();
      // HealthKit only shows its system prompt once ever per app — if
      // access was already granted or denied earlier (e.g. from testing
      // the other HealthKit-based source), this resolves instantly with
      // no dialog at all. Without this, that looked indistinguishable
      // from "the button doesn't work" — real bug report from testing.
      Alert.alert(
        'HealthKit access requested',
        'If this is the first time, you should have seen a system permission prompt. If not, a decision was already made previously — check Settings app › Privacy & Security › Health › Adagio to confirm.',
      );
    } catch (err) {
      // HealthKit never reveals whether READ access was actually granted
      // (a denied read type just silently returns no data later) — this
      // failing means the prompt itself couldn't be shown (e.g. HealthKit
      // unavailable on this device), which is worth surfacing directly.
      Alert.alert('Could not request HealthKit access', err instanceof Error ? err.message : String(err));
    }
  };

  const account = useAccount();
  const [accountOpen, setAccountOpen] = useState(false);

  const handleLogout = () => {
    Alert.alert(`Log out of ${serviceName}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: logout },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets>
      <Text accessibilityRole="header" style={styles.header} {...SINGLE_LINE_TITLE}>Settings</Text>
      <View style={styles.guideRow}>
        <LinkRow icon="book-outline" title="How to use Adagio" detail="Set-up checklist and how a workout works" onPress={() => navigation.navigate('Guide')} />
        {account.backendConfigured && (
          <LinkRow
            icon="person-circle-outline"
            title="Account"
            detail={account.status === 'signedIn' ? account.user?.email ?? 'Signed in' : 'Not signed in. Adagio works without one.'}
            onPress={() => setAccountOpen(true)}
          />
        )}
      </View>
      <AccountSheet visible={accountOpen} onClose={() => setAccountOpen(false)} />

      <MoveSettingsSection />

      {musicFree ? (
        <>
          <Text accessibilityRole="header" style={styles.sectionLabel}>Music</Text>
          <View style={styles.card}>
            <View style={[styles.row, stacked && styles.rowStacked]}>
              <Text style={styles.rowLabel}>Status</Text>
              <Text style={[styles.rowValue, stacked && styles.rowValueStacked]}>Companion mode (any music app, or none)</Text>
            </View>
            {/* Back to the Login screen, where Spotify / Apple Music live. */}
            <Pressable accessibilityRole="button" style={styles.logoutButton} onPress={() => void logout()}>
              <Text style={styles.logoutButtonText}>
                {FEATURES.spotify ? 'Connect Spotify or Apple Music' : 'Connect Apple Music'}
              </Text>
            </Pressable>
            {!FEATURES.spotify && (
              <Text style={[styles.hint, styles.spotifyTip]}>
                Using Spotify? Play it in the Spotify app as usual and Adagio coaches you alongside it.
              </Text>
            )}
          </View>
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={styles.sectionLabel}>{serviceName} account</Text>
          <View style={styles.card}>
            <View style={[styles.row, stacked && styles.rowStacked]}>
              <Text style={styles.rowLabel}>Status</Text>
              <Text style={[styles.rowValue, stacked && styles.rowValueStacked]}>{musicSource ? 'Connected' : 'Not connected'}</Text>
            </View>
            <Pressable accessibilityRole="button" style={styles.logoutButton} onPress={handleLogout}>
              <Text style={styles.logoutButtonText}>Log out</Text>
            </Pressable>
          </View>
        </>
      )}

      <Text accessibilityRole="header" style={styles.sectionLabel}>Matching</Text>
      <View style={styles.card}>
        <Text style={styles.rowLabel}>Default tolerance (+/-)</Text>
        <TextInput inputAccessoryViewID="settings-done" accessibilityLabel="Default tolerance, plus or minus"
          style={styles.input}
          value={toleranceInput}
          onChangeText={setToleranceInput}
          onBlur={handleToleranceBlur}
          keyboardType="number-pad"
        />
        <Text style={styles.hint}>Used to pre-fill the tolerance field when setting up a workout.</Text>
      </View>

      <Text accessibilityRole="header" style={styles.sectionLabel}>Coaching</Text>
      <View style={styles.card}>
        <View style={styles.coachRow}>
          <Text style={[styles.rowLabel, styles.coachLabel]} accessibilityElementsHidden importantForAccessibility="no">Smarter cues</Text>
          <AppSwitch value={smartCoaching} onValueChange={(v) => void setSmartCoaching(v)} accessibilityLabel="Smarter cues" />
        </View>
        <Text style={styles.hint}>
          No cues in the first minute, and each cue at most twice until you are back in range. Off: a cue every 25 seconds while you are off target.
        </Text>
        {smartCoaching && (
          <>
            <Text style={[styles.rowLabel, styles.coachGap]} accessibilityElementsHidden importantForAccessibility="no">Heart-rate ceiling (bpm)</Text>
            <TextInput inputAccessoryViewID="settings-done" accessibilityLabel="Heart-rate ceiling, beats per minute. Leave empty for none."
              style={styles.input}
              value={ceilingInput}
              onChangeText={setCeilingInput}
              onBlur={handleCeilingBlur}
              keyboardType="number-pad"
              maxLength={3}
              placeholder="None"
              placeholderTextColor={colors.textMuted}
            />
            <Text style={styles.hint}>
              Optional. With a Bluetooth heart-rate strap paired below, Adagio says “ease off” when you go above this, and holds back “speed up” cues until you are under it. Pick a number you are comfortable with: this is not medical advice.
            </Text>
          </>
        )}
      </View>

      <Text accessibilityRole="header" style={styles.sectionLabel}>Cadence source</Text>
      <View style={styles.card}>
        <View style={styles.cadenceToggle}>
          <Pressable accessibilityRole="button"
            style={[styles.cadenceOption, stacked && styles.cadenceOptionFull, cadenceSource === 'none' && styles.cadenceOptionActive]}
          accessibilityState={{ selected: cadenceSource === 'none' }}
            onPress={() => setCadenceSource('none')}
          >
            <Text style={[styles.cadenceOptionText, cadenceSource === 'none' && styles.cadenceOptionTextActive]}>
              None
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={[styles.cadenceOption, stacked && styles.cadenceOptionFull, cadenceSource === 'garmin' && styles.cadenceOptionActive]}
          accessibilityState={{ selected: cadenceSource === 'garmin' }}
            onPress={() => setCadenceSource('garmin')}
          >
            <Text style={[styles.cadenceOptionText, cadenceSource === 'garmin' && styles.cadenceOptionTextActive]}>
              Garmin Watch
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={[styles.cadenceOption, stacked && styles.cadenceOptionFull, cadenceSource === 'healthkit' && styles.cadenceOptionActive]}
          accessibilityState={{ selected: cadenceSource === 'healthkit' }}
            onPress={() => setCadenceSource('healthkit')}
          >
            <Text
              style={[styles.cadenceOptionText, cadenceSource === 'healthkit' && styles.cadenceOptionTextActive]}
            >
              iPhone (HealthKit)
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={[styles.cadenceOption, stacked && styles.cadenceOptionFull, cadenceSource === 'appleWatch' && styles.cadenceOptionActive]}
          accessibilityState={{ selected: cadenceSource === 'appleWatch' }}
            onPress={() => setCadenceSource('appleWatch')}
          >
            <Text
              style={[styles.cadenceOptionText, cadenceSource === 'appleWatch' && styles.cadenceOptionTextActive]}
            >
              Apple Watch
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={[styles.cadenceOption, styles.cadenceOptionFull, cadenceSource === 'bleSensor' && styles.cadenceOptionActive]}
            accessibilityState={{ selected: cadenceSource === 'bleSensor' }}
            onPress={() => setCadenceSource('bleSensor')}
          >
            <Text style={[styles.cadenceOptionText, cadenceSource === 'bleSensor' && styles.cadenceOptionTextActive]}>
              Bluetooth sensor
            </Text>
          </Pressable>
        </View>
        <Text style={styles.hint}>
          {cadenceSource === 'healthkit'
            ? // Deliberately not calling this "Apple Watch" — it's cadence estimated
              // from the iPhone's own sensors via HealthKit, not real Watch telemetry.
              'Estimates your cadence from the iPhone’s own motion sensors during a workout. Requires iOS 26+ and a granted HealthKit permission below.'
            : cadenceSource === 'bleSensor'
              ? 'Reads live cadence straight from a Bluetooth footpod, whatever watch you wear (COROS, Polar, Suunto, none). Also bike crank sensors.'
              : cadenceSource === 'appleWatch'
              ? 'Reads real live cadence from a paired Apple Watch. Starting a workout here launches Adagio on your Watch automatically; you can also start it from the Watch itself.'
              : 'When set to Garmin Watch, live cadence from a paired watch drives in-workout coaching cues when your pace drifts from the target.'}
        </Text>

        {cadenceSource === 'bleSensor' && <SensorsPanel />}
        {cadenceSource === 'bleSensor' && FEATURES.cycling && <BikeSettingsSection />}

        {cadenceSource === 'garmin' && (
          <View style={styles.garminStatus}>
            <View style={[styles.row, stacked && styles.rowStacked]}>
              <Text style={styles.rowLabel}>{deviceName ?? garminStatus?.deviceName ?? 'Status'}</Text>
              <View style={[styles.statusWithAction, stacked && styles.statusWithActionStacked]}>
                <Text style={[styles.rowValue, stacked && styles.rowValueStacked, connectionStatus !== 'ready' && styles.rowValueWarn]}>
                  {STATUS_LABEL[connectionStatus] ?? connectionStatus}
                </Text>
                <Pressable accessibilityRole="button"
                  style={({ pressed }) => [styles.reconnectButton, pressed && { opacity: 0.6 }]}
                  onPress={findDevice}
                  accessibilityLabel="Reconnect Garmin watch"
                >
                  <Ionicons name="refresh" size={18} color={colors.text} />
                </Pressable>
              </View>
            </View>
            {garminStatus?.installed === false && (
              <Text style={[styles.hint, styles.rowValueWarn]}>
                The Adagio app isn’t on this watch. Get it from the Connect IQ Store below, then reconnect.
              </Text>
            )}
            <Pressable
              style={({ pressed }) => [styles.logoutButton, styles.storeButton, pressed && { opacity: 0.6 }]}
              onPress={() => void Linking.openURL(CONNECT_IQ_STORE_URL)}
              accessibilityRole="link"
              accessibilityHint="Opens Adagio Running in the Connect IQ Store"
            >
              {/* Decorative; at very large text it would sit alone beside the wrapped label. */}
              {!stacked && <Ionicons name="download-outline" size={18} color={colors.text} />}
              <Text style={styles.logoutButtonText}>Get Adagio on your Garmin</Text>
            </Pressable>
            {currentCadence != null && (
              <View style={[styles.row, stacked && styles.rowStacked]}>
                <Text style={styles.rowLabel}>Live cadence</Text>
                <Text style={[styles.rowValue, stacked && styles.rowValueStacked]}>{currentCadence} spm</Text>
              </View>
            )}
            <Pressable accessibilityRole="button" style={styles.logoutButton} onPress={findDevice}>
              <Text style={styles.logoutButtonText}>
                {garminStatus?.hasDevice ? 'Choose a different watch' : 'Find Device'}
              </Text>
            </Pressable>
            <Text style={styles.hint}>
              Your watch is remembered between launches. Starting a workout asks it to open Adagio — confirm on
              the watch and it begins recording.
            </Text>
          </View>
        )}

        {cadenceSource === 'healthkit' && (
          <View style={styles.garminStatus}>
            <View style={[styles.row, stacked && styles.rowStacked]}>
              <Text style={styles.rowLabel}>Status</Text>
              <Text style={[styles.rowValue, stacked && styles.rowValueStacked]}>{STATUS_LABEL[connectionStatus] ?? connectionStatus}</Text>
            </View>
            {currentCadence != null && (
              <View style={[styles.row, stacked && styles.rowStacked]}>
                <Text style={styles.rowLabel}>Live cadence</Text>
                <Text style={[styles.rowValue, stacked && styles.rowValueStacked]}>{currentCadence} spm</Text>
              </View>
            )}
            <Pressable accessibilityRole="button" style={styles.logoutButton} onPress={handleRequestHealthAccess}>
              <Text style={styles.logoutButtonText}>Request HealthKit Access</Text>
            </Pressable>
            <Text style={styles.hint}>
              Tracking itself starts automatically when a workout begins — this button just grants the
              permission ahead of time.
            </Text>
          </View>
        )}

        {cadenceSource === 'appleWatch' && (
          <View style={styles.garminStatus}>
            <View style={[styles.row, stacked && styles.rowStacked]}>
              <Text style={styles.rowLabel}>Status</Text>
              <View style={[styles.statusWithAction, stacked && styles.statusWithActionStacked]}>
                <Text style={[styles.rowValue, stacked && styles.rowValueStacked, !watchStatusIsGood && styles.rowValueWarn]}>{watchStatusLabel}</Text>
                <Pressable accessibilityRole="button"
                  style={({ pressed }) => [styles.reconnectButton, pressed && { opacity: 0.6 }]}
                  onPress={handleReconnectWatch}
                  disabled={isReconnecting}
                  accessibilityLabel="Reconnect Apple Watch"
                >
                  {isReconnecting ? (
                    <ActivityIndicator size="small" color={colors.text} />
                  ) : (
                    <Ionicons name="refresh" size={18} color={colors.text} />
                  )}
                </Pressable>
              </View>
            </View>
            {watchStatus && watchStatus.paired && !watchStatus.appInstalled && (
              <Text style={styles.hint}>
                Install Adagio on your Watch: open the Watch app on this iPhone, scroll to Available Apps, and tap
                Install next to Adagio.
              </Text>
            )}
            {currentCadence != null && (
              <View style={[styles.row, stacked && styles.rowStacked]}>
                <Text style={styles.rowLabel}>Live cadence</Text>
                <Text style={[styles.rowValue, stacked && styles.rowValueStacked]}>{currentCadence} spm</Text>
              </View>
            )}
            <Pressable accessibilityRole="button" style={styles.logoutButton} onPress={handleRequestHealthAccess}>
              <Text style={styles.logoutButtonText}>Request HealthKit Access</Text>
            </Pressable>
            <Text style={styles.hint}>
              Grant this once, ahead of time. Tap ↻ if a workout can’t find your Watch — it re-checks the
              Watch and starts listening again.
            </Text>
          </View>
        )}
      </View>

      <PulseModeSection />

      <StravaSection />

      {FEATURES.spotify && (
        <Text style={styles.testerBuild}>Tester build: Spotify enabled</Text>
      )}

      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(GETSONGBPM_URL)} style={styles.attribution}>
        {/* Capped at 2×: at the largest sizes "GetSongBPM.com" (one long word) broke mid-word. */}
        <Text style={styles.attributionText} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
          Tempo data provided by <Text style={styles.attributionLink}>GetSongBPM.com</Text>
        </Text>
      </Pressable>
      <KeyboardDoneBar nativeID="settings-done" />
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * Strava connect / disconnect, auto-upload (off by default), and how Garmin
 * runs get there. Brand: the official "Connect with Strava" button asset,
 * 48 pt tall, linking to Strava's OAuth page; "Powered by Strava" logo.
 */
function StravaSection() {
  const stacked = useWindowDimensions().fontScale >= 1.6; // see SettingsScreen
  const { isLoading, connected, athlete, autoUpload, setAutoUpload, connect, disconnect } = useStrava();
  const [busy, setBusy] = useState(false);

  const handleConnect = async () => {
    setBusy(true);
    try {
      const result = await connect();
      if (!result.ok && result.error) Alert.alert('Strava', result.error);
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = () => {
    Alert.alert('Disconnect Strava?', 'Adagio will stop uploading runs and lose access to your Strava account.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await disconnect();
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const name = athlete ? [athlete.firstname, athlete.lastname].filter(Boolean).join(' ') : '';

  return (
    <>
      <Text accessibilityRole="header" style={styles.sectionLabel}>Strava (limited beta)</Text>
      <View style={styles.card}>
        {isLoading ? (
          <ActivityIndicator color={colors.textMuted} />
        ) : !connected ? (
          <>
            <Text style={[styles.hint, styles.stravaIntro]}>
              Upload runs recorded with Adagio (Apple Watch or iPhone GPS) to your Strava account. Strava limits how
              many accounts a new app can connect, so spots are limited for now.
            </Text>
            <Pressable
              onPress={handleConnect}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Connect with Strava"
              style={({ pressed }) => [styles.stravaConnect, (pressed || busy) && { opacity: 0.7 }]}
            >
              <Image source={require('../../assets/strava/btn_strava_connect_with_orange.png')} style={styles.stravaButtonImage} />
            </Pressable>
          </>
        ) : (
          <>
            <View style={[styles.row, stacked && styles.rowStacked]}>
              <Text style={styles.rowLabel}>Connected</Text>
              <Text style={[styles.rowValue, stacked && styles.rowValueStacked]} numberOfLines={2}>
                {name || 'Strava account'}
              </Text>
            </View>
            <View style={[styles.row, styles.stravaToggleRow, stacked && styles.rowStacked]}>
              <View style={[styles.stravaToggleText, stacked && { flex: 0, alignSelf: 'stretch' }]}>
                <Text style={styles.rowLabel}>Auto-upload runs</Text>
                <Text style={styles.hint}>Upload GPS runs to Strava as soon as you end them. Off: use the button on the summary.</Text>
              </View>
              <AppSwitch value={autoUpload} onValueChange={(v) => void setAutoUpload(v)} trackColor={{ true: '#FC5200' }} accessibilityLabel="Auto-upload runs" />
            </View>
            <Pressable accessibilityRole="button" style={styles.logoutButton} onPress={handleDisconnect} disabled={busy}>
              <Text style={styles.logoutButtonText}>{busy ? 'Disconnecting…' : 'Disconnect Strava'}</Text>
            </Pressable>
          </>
        )}

        <Text style={[styles.hint, styles.stravaGarminNote]}>
          Garmin runs aren’t uploaded by Adagio: Garmin Connect sends them to Strava itself. To turn that on, link
          the two in Strava under Settings → Applications → Garmin, or in the Garmin Connect app under Connected
          Apps → Strava.
        </Text>
        {/* Official black logo, unmodified (Strava's brand rules), on a white
            badge so it stays visible in dark mode; invisible on the white card
            in light mode. */}
        <View style={styles.poweredByBadge}>
          <Image
            source={require('../../assets/strava/api_logo_pwrdBy_strava_horiz_black.png')}
            style={styles.poweredByStrava}
            resizeMode="contain"
            accessibilityLabel="Powered by Strava"
          />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: space.lg, paddingBottom: 48 },
  header: { ...type.display, marginBottom: space.md },
  sectionLabel: { ...type.overline, marginBottom: space.sm, marginTop: space.xl },
  card: { ...card },
  coachRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  coachLabel: { flex: 1 },
  coachGap: { marginTop: space.lg },
  guideRow: { marginBottom: space.xs, gap: space.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  // rowLabel keeps its natural width (device names are short); rowValue
  // takes the rest and wraps instead of overflowing off-screen — status
  // strings like "Found device — waiting for connection…" are longer
  // than this row was originally designed for.
  rowLabel: { fontSize: 15, color: colors.text, fontWeight: '600', flexShrink: 0, marginRight: 12 },
  rowValue: { fontSize: 15, color: colors.textMuted, flex: 1, textAlign: 'right' },
  rowValueWarn: { color: colors.danger },
  rowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  rowValueStacked: { flex: 0, textAlign: 'left' },
  statusWithActionStacked: { flex: 0, alignSelf: 'stretch', justifyContent: 'space-between' },
  statusWithAction: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10 },
  reconnectButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutButton: {
    backgroundColor: colors.border,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  logoutButtonText: { color: colors.text, fontSize: 15, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
  storeButton: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginVertical: 10 },
  testerBuild: { fontSize: 12, color: colors.textMuted, textAlign: 'center', marginTop: 24 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
    marginTop: 8,
    marginBottom: 8,
  },
  hint: { fontSize: 12, color: colors.textMuted, lineHeight: 17 },
  spotifyTip: { marginTop: 10 },
  // flexWrap, not a single flex:1 row: four options ("iPhone (HealthKit)",
  // "Apple Watch", etc.) don't fit legibly across one row on a normal
  // phone width — wraps into a 2x2 grid instead of squeezing/clipping text.
  cadenceToggle: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: colors.border,
    borderRadius: 8,
    padding: 3,
    marginBottom: 10,
  },
  cadenceOption: { flexGrow: 1, flexBasis: '46%', paddingVertical: 8, paddingHorizontal: 6, borderRadius: 6, alignItems: 'center', margin: 2 },
  cadenceOptionFull: { flexBasis: '100%' },
  cadenceOptionActive: { backgroundColor: colors.selectedFill },
  cadenceOptionText: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  cadenceOptionTextActive: { color: colors.text },
  garminStatus: { marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.border },
  stravaIntro: { marginBottom: 12 },
  // Official asset is 237x48 px @1x (474x96 @2x): rendered at its native 48 pt height.
  stravaConnect: { alignSelf: 'flex-start' },
  stravaButtonImage: { width: 237, height: 48 },
  stravaToggleRow: { alignItems: 'center' },
  stravaToggleText: { flex: 1, marginRight: 12 },
  stravaGarminNote: { marginTop: 14 },
  // 365x37 px source; shown smaller than Adagio's own branding, as the guidelines require.
  poweredByBadge: { alignSelf: 'flex-start', marginTop: 14, backgroundColor: fixed.white, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6, marginLeft: -8 },
  poweredByStrava: { width: 146, height: 15 },
  attribution: { marginTop: 32, alignItems: 'center' },
  attributionText: { fontSize: 13, color: colors.textMuted },
  attributionLink: { color: colors.text, fontWeight: '600', textDecorationLine: 'underline' },
});
