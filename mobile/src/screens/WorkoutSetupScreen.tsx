import { BIKE_SENSOR_NEEDED } from '../sport/sport';
import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, Alert, ActivityIndicator, ScrollView } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { colors } from '../theme/colors';
import { primaryButton, primaryButtonText, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import { parsePaceString, estimateCadenceFromPace, PaceUnit } from '../utils/paceToCadence';
import { useSettings } from '../settings/SettingsContext';
import { useAuth } from '../auth/AuthContext';
import { fetchPlaylistTracks, matchTracks } from '../api/client';
import * as AppleMusic from '../../modules/apple-music';
import IntervalBuilder from '../components/IntervalBuilder';
import type { Segment } from '../types/workout';
import type { WorkoutStackParamList } from '../navigation/WorkoutStack';
import { FEATURES } from '../featureFlags';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'WorkoutSetup'>;

type WorkoutMode = 'single' | 'intervals';
type InputMode = 'cadence' | 'pace';
type Activity = 'running' | 'cycling';

const UNIT: Record<Activity, string> = { running: 'SPM', cycling: 'RPM' };
const DEFAULT_CADENCE: Record<Activity, string> = { running: '170', cycling: '90' };

export default function WorkoutSetupScreen({ route, navigation }: Props) {
  const { playlistId, playlistName, musicSource } = route.params;
  // No playlist: start straight into RunScreen (no song matching).
  const musicFree = musicSource === 'none' || !playlistId;
  const { defaultTolerance, cadenceSource } = useSettings();
  const { accessibility } = useTextSize();
  const { accessToken } = useAuth();

  const [workoutMode, setWorkoutMode] = useState<WorkoutMode>('single');
  const [selectedActivity, setSelectedActivity] = useState<Activity>('running');
  // Everything below reads `activity`, never selectedActivity: with the
  // cycling flag off this is always 'running', so no path (single, intervals,
  // presets) can produce a cycling workout. See featureFlags.ts.
  const activity: Activity = FEATURES.cycling ? selectedActivity : 'running';
  const [isStartingIntervals, setIsStartingIntervals] = useState(false);

  // Single-mode state
  const [inputMode, setInputMode] = useState<InputMode>('cadence');
  const [cadence, setCadence] = useState('170');
  const [tolerance, setTolerance] = useState(String(defaultTolerance));
  const [paceInput, setPaceInput] = useState('');
  // Shared across Single mode's pace field and every segment's pace field in
  // Intervals mode — one unit for the whole workout, not per-field.
  const [paceUnit, setPaceUnit] = useState<PaceUnit>('mi');

  // Intervals-mode state
  const [segments, setSegments] = useState<Segment[]>([]);

  const unit = UNIT[activity];
  const paceSeconds = parsePaceString(paceInput);
  const isPaceInvalid = activity === 'running' && inputMode === 'pace' && paceInput.length > 0 && paceSeconds === null;

  const handleActivityChange = (next: Activity) => {
    if (next === 'cycling' && !FEATURES.cycling) return;
    setSelectedActivity(next);
    setCadence(DEFAULT_CADENCE[next]);
    if (next === 'cycling') setInputMode('cadence'); // pace-based input is running-only
  };

  const handlePaceChange = (text: string) => {
    setPaceInput(text);
    const seconds = parsePaceString(text);
    if (seconds !== null) {
      setCadence(String(estimateCadenceFromPace(seconds, paceUnit)));
    }
  };

  const handlePaceUnitChange = (next: PaceUnit) => {
    setPaceUnit(next);
    // Re-estimate immediately so the displayed cadence reflects the unit
    // that's actually selected, not stale math from the old one.
    const seconds = parsePaceString(paceInput);
    if (seconds !== null) {
      setCadence(String(estimateCadenceFromPace(seconds, next)));
    }
  };

  const handleSingleSubmit = () => {
    const cadenceNum = Number(cadence);
    const toleranceNum = Number(tolerance);
    if (!cadenceNum || cadenceNum <= 0) return;

    const runPaceUnit = activity === 'running' ? paceUnit : undefined;
    const runTargetPace =
      activity === 'running' && inputMode === 'pace' && paceSeconds !== null ? paceSeconds : undefined;
    if (musicFree) {
      navigation.navigate('Run', {
        unit,
        targetCadence: cadenceNum,
        tolerance: toleranceNum || defaultTolerance,
        paceUnit: runPaceUnit,
        targetPaceSeconds: runTargetPace,
      });
      return;
    }

    navigation.navigate('Results', {
      playlistId: playlistId!,
      playlistName: playlistName!,
      musicSource,
      cadence: cadenceNum,
      tolerance: toleranceNum || defaultTolerance,
      unit,
      // Running only: the unit they picked, and — if they set up "By pace"
      // — the pace they typed. Both end up on the Apple Watch's readout.
      paceUnit: activity === 'running' ? paceUnit : undefined,
      targetPaceSeconds:
        activity === 'running' && inputMode === 'pace' && paceSeconds !== null ? paceSeconds : undefined,
    });
  };

  const handleStartIntervalWorkout = async () => {
    if (segments.length === 0) {
      Alert.alert('Add at least one segment', 'Build your interval workout before starting.');
      return;
    }
    if (musicFree) {
      navigation.navigate('Run', {
        segments,
        unit,
        tolerance: defaultTolerance,
        paceUnit: activity === 'running' ? paceUnit : undefined,
      });
      return;
    }
    if (musicSource === 'spotify' && !accessToken) return;

    setIsStartingIntervals(true);
    try {
      // Matches the first segment's target to build the initial queue.
      // Re-matching + swapping the queue as later segments start is a
      // follow-up — for now the same queue plays through the whole workout.
      const tracks =
        musicSource === 'appleMusic'
          ? await AppleMusic.fetchPlaylistTracks(playlistId!)
          : await fetchPlaylistTracks(accessToken!, playlistId!);
      const result = await matchTracks(tracks, segments[0].target, defaultTolerance);

      if (result.matches.length === 0) {
        Alert.alert('No matches found', "Couldn't find any songs matching the first segment's target tempo.");
        return;
      }

      navigation.navigate('NowPlaying', {
        playlistId: playlistId!,
        playlistName: playlistName!,
        musicSource,
        queue: result.matches,
        segments,
        unit,
        // Segments carry a cadence target only (no per-segment pace), so
        // just the unit travels here — enough for the Watch's pace readout.
        paceUnit: activity === 'running' ? paceUnit : undefined,
      });
    } catch (err) {
      Alert.alert('Something went wrong', 'Could not load matching songs for this workout.');
    } finally {
      setIsStartingIntervals(false);
    }
  };

  // Shared between Single and Intervals modes — the playlist name plus the
  // Single/Intervals and Running/Cycling toggles.
  const sharedHeader = (
    <View>
      <Text accessibilityRole="header" style={styles.header}>{musicFree ? 'Companion run' : playlistName}</Text>
      {musicFree && (
        <Text style={styles.companionNote}>
          Works alongside any music app, or with no music. Start your music there first; Adagio coaches from your
          measured cadence and mixes its cues on top. Song matching needs Apple Music or your own files.
        </Text>
      )}

      <View style={[styles.modeSwitch, accessibility && styles.stacked]}>
        <Pressable accessibilityRole="button"
          style={[styles.modeTab, accessibility && styles.modeTabStacked, workoutMode === 'single' && styles.modeTabActive]}
          accessibilityState={{ selected: workoutMode === 'single' }}
          onPress={() => setWorkoutMode('single')}
        >
          <Text style={[styles.modeTabText, workoutMode === 'single' && styles.modeTabTextActive]}>Single</Text>
        </Pressable>
        <Pressable accessibilityRole="button"
          style={[styles.modeTab, accessibility && styles.modeTabStacked, workoutMode === 'intervals' && styles.modeTabActive]}
          accessibilityState={{ selected: workoutMode === 'intervals' }}
          onPress={() => setWorkoutMode('intervals')}
        >
          <Text style={[styles.modeTabText, workoutMode === 'intervals' && styles.modeTabTextActive]}>
            Intervals
          </Text>
        </Pressable>
      </View>

      <View style={[styles.modeSwitch, styles.subModeSwitch, accessibility && styles.stacked]}>
        <Pressable accessibilityRole="button"
          style={[styles.modeTab, accessibility && styles.modeTabStacked, activity === 'running' && styles.modeTabActive]}
          accessibilityState={{ selected: activity === 'running' }}
          onPress={() => handleActivityChange('running')}
        >
          <Text style={[styles.modeTabText, activity === 'running' && styles.modeTabTextActive]}>Running</Text>
        </Pressable>
        <Pressable accessibilityRole="button"
          style={[
            styles.modeTab,
            activity === 'cycling' && styles.modeTabActive,
            !FEATURES.cycling && styles.modeTabDisabled,
          ]}
          onPress={() => handleActivityChange('cycling')}
          disabled={!FEATURES.cycling}
          accessibilityState={{ disabled: !FEATURES.cycling }}
          accessibilityHint={FEATURES.cycling ? undefined : 'Cycling workouts are coming soon'}
        >
          <Text style={[styles.modeTabText, activity === 'cycling' && styles.modeTabTextActive]}>Cycling</Text>
          {!FEATURES.cycling && <Text style={styles.comingSoon}>Coming soon</Text>}
        </Pressable>
      </View>

      {activity === 'cycling' && (
        <Text style={styles.companionNote}>
          {cadenceSource === 'bleSensor'
            ? 'Cadence comes from your Bluetooth crank sensor, in pedal turns a minute (RPM). Cues pause while you coast.'
            : BIKE_SENSOR_NEEDED + ' Choose “Bluetooth sensor” under Settings › Cadence source and pair it there.'}
        </Text>
      )}

      {activity === 'running' && (
        <View style={[styles.unitRow, accessibility && styles.unitRowStacked]}>
          <Text style={styles.unitLabel}>Pace unit</Text>
          <View style={styles.unitToggle}>
            <Pressable accessibilityRole="button"
              style={[styles.unitButton, paceUnit === 'mi' && styles.unitButtonActive]}
          accessibilityState={{ selected: paceUnit === 'mi' }}
              onPress={() => handlePaceUnitChange('mi')}
            >
              <Text style={[styles.unitButtonText, paceUnit === 'mi' && styles.unitButtonTextActive]}>mi</Text>
            </Pressable>
            <Pressable accessibilityRole="button"
              style={[styles.unitButton, paceUnit === 'km' && styles.unitButtonActive]}
          accessibilityState={{ selected: paceUnit === 'km' }}
              onPress={() => handlePaceUnitChange('km')}
            >
              <Text style={[styles.unitButtonText, paceUnit === 'km' && styles.unitButtonTextActive]}>km</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );

  if (workoutMode === 'intervals') {
    // No outer ScrollView here on purpose: IntervalBuilder is the single
    // scrollable surface (its own FlatList), with the shared header/start
    // button passed in so everything still scrolls together.
    return (
      <IntervalBuilder
        activity={activity}
        unit={unit}
        paceUnit={paceUnit}
        segments={segments}
        onChange={setSegments}
        header={sharedHeader}
        footer={
          <Pressable accessibilityRole="button"
            style={[styles.button, isStartingIntervals && styles.buttonDisabled]}
            onPress={handleStartIntervalWorkout}
            disabled={isStartingIntervals}
          >
            {isStartingIntervals ? (
              <ActivityIndicator color={colors.primaryText} />
            ) : (
              <Text style={styles.buttonText}>Start workout</Text>
            )}
          </Pressable>
        }
      />
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      // Tap empty space or drag the page to close the keyboard.
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      // Scroll the field being edited above the keyboard.
      automaticallyAdjustKeyboardInsets
    >
      {sharedHeader}

      {activity === 'running' && (
        <View style={[styles.modeSwitch, styles.subModeSwitch, accessibility && styles.stacked]}>
          <Pressable accessibilityRole="button"
            style={[styles.modeTab, accessibility && styles.modeTabStacked, inputMode === 'cadence' && styles.modeTabActive]}
          accessibilityState={{ selected: inputMode === 'cadence' }}
            onPress={() => setInputMode('cadence')}
          >
            <Text style={[styles.modeTabText, inputMode === 'cadence' && styles.modeTabTextActive]}>
              By cadence
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={[styles.modeTab, accessibility && styles.modeTabStacked, inputMode === 'pace' && styles.modeTabActive]}
          accessibilityState={{ selected: inputMode === 'pace' }}
            onPress={() => setInputMode('pace')}
          >
            <Text style={[styles.modeTabText, inputMode === 'pace' && styles.modeTabTextActive]}>By pace</Text>
          </Pressable>
        </View>
      )}

      {activity === 'running' && inputMode === 'pace' && (
        <>
          <Text style={styles.label}>Pace (min:sec per {paceUnit === 'mi' ? 'mile' : 'km'})</Text>
          <TextInput inputAccessoryViewID="setup-done" accessibilityLabel={`Target pace per ${paceUnit === 'mi' ? 'mile' : 'kilometre'}, minutes and seconds`}
            style={[styles.input, isPaceInvalid && styles.inputError]}
            value={paceInput}
            onChangeText={handlePaceChange}
            keyboardType="numbers-and-punctuation"
            placeholder={paceUnit === 'mi' ? 'e.g. 7:30' : 'e.g. 4:40'}
          />
          {isPaceInvalid && <Text style={styles.errorText}>Enter pace as mm:ss, e.g. 7:30</Text>}
          {paceSeconds !== null && (
            <Text style={styles.hint}>
              Estimated cadence below — most runners stay in a similar cadence range across paces, so feel free to
              adjust it.
            </Text>
          )}
        </>
      )}

      <Text style={styles.label}>
        {activity === 'running' ? 'Target cadence' : 'Target RPM'} ({unit})
      </Text>
      <TextInput inputAccessoryViewID="setup-done" accessibilityLabel={`Target cadence, ${unit}`}
        style={styles.input}
        value={cadence}
        onChangeText={setCadence}
        keyboardType="number-pad"
        placeholder={activity === 'running' ? 'e.g. 170' : 'e.g. 90'}
      />

      <Text style={styles.label}>Tolerance (+/- {unit})</Text>
      <TextInput inputAccessoryViewID="setup-done" accessibilityLabel={`Tolerance, plus or minus ${unit}`} style={styles.input} value={tolerance} onChangeText={setTolerance} keyboardType="number-pad" />

      <Pressable accessibilityRole="button" style={styles.button} onPress={handleSingleSubmit}>
        <Text style={styles.buttonText}>{musicFree ? 'Start run' : 'Find matching songs'}</Text>
      </Pressable>
      <KeyboardDoneBar nativeID="setup-done" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  companionNote: { fontSize: 14, lineHeight: 20, color: colors.textMuted, marginBottom: 16 },
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: 48 },
  header: { ...type.display, fontSize: 26, marginBottom: space.lg },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: colors.border,
    borderRadius: 10,
    padding: 4,
    marginBottom: 8,
  },
  subModeSwitch: { marginTop: 12 },
  // Larger Text (accessibility sizes): options stack instead of squeezing
  // side by side, so words wrap whole.
  stacked: { flexDirection: 'column' },
  unitRowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
  unitRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  unitLabel: { fontSize: 13, color: colors.textMuted },
  unitToggle: { flexDirection: 'row', backgroundColor: colors.border, borderRadius: 8, padding: 3 },
  unitButton: { paddingVertical: 5, paddingHorizontal: 14, borderRadius: 6 },
  unitButtonActive: { backgroundColor: colors.selectedFill },
  unitButtonText: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  unitButtonTextActive: { color: colors.text },
  modeTab: { flex: 1, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 8, alignItems: 'center' },
  // Stacked (Larger Text): size to the text; flex: 1 in a column collapsed to 0 height.
  modeTabStacked: { flex: 0 },
  modeTabActive: { backgroundColor: colors.selectedFill },
  modeTabText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  modeTabTextActive: { color: colors.text },
  // Two lines ("Cycling" + "Coming soon") in the same height as one-line
  // tabs: trimmed padding offsets the extra line.
  modeTabDisabled: { opacity: 0.55, paddingVertical: 4, justifyContent: 'center' },
  comingSoon: { fontSize: 10, color: colors.textMuted, marginTop: 1, textTransform: 'uppercase', letterSpacing: 0.4 },
  label: { fontSize: 14, color: colors.textMuted, marginBottom: 6, marginTop: 16 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
    color: colors.text,
  },
  inputError: { borderColor: colors.danger },
  errorText: { fontSize: 12, color: colors.danger, marginTop: 6 },
  hint: { fontSize: 12, color: colors.textMuted, marginTop: 6, lineHeight: 17 },
  button: { ...primaryButton, backgroundColor: colors.secondary, marginTop: 32 },
  buttonText: { ...primaryButtonText },
  buttonDisabled: { opacity: 0.6 },
});
