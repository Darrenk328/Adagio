import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { BigButton, NoteCard, Stepper, useMoveType } from '../../components/ui/move';
import { useSettings } from '../../settings/SettingsContext';
import { useLiveCadence } from '../../cadence/LiveCadenceContext';
import { useWorkoutEngine } from '../../workout/useWorkoutEngine';
import { useDemoRhythm } from '../../workout/demoCadence';
import { announce } from '../../utils/useAnnounce';
import { CALIBRATION } from '../../safety/gentleDefaults';
import { sessionCoaching } from '../../safety/safety';
import { ACTIVITIES, formatRhythm, spokenRhythm } from '../activity';
import { useActivityProfile } from '../ActivityProfileContext';
import { calibrationProgress, measureComfortable, tempoFromTaps, timeLeftText, type CalibrationReading, type CalibrationResult } from '../calibration';
import { rhythmKey } from '../profile';
import { usePedalEstimate } from '../usePedalEstimate';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'Calibration'>;
type Stage = 'intro' | 'measuring' | 'result' | 'tapping';

/**
 * "Walk normally for 2 minutes." Adagio listens, takes the middle of what
 * it measured as the person's comfortable rhythm, and saves it only when
 * they say it looks right. They can always set the number by hand instead.
 */
export default function CalibrationScreen({ route, navigation }: Props) {
  const { activity, gentle } = route.params;
  const a = ACTIVITIES[activity];
  const t = useMoveType();
  const coaching = sessionCoaching(activity, { gentle });
  const key = rhythmKey(activity, !!gentle);
  const { updateRhythm, profile } = useActivityProfile();
  const { cadenceSource } = useSettings();
  const [stage, setStage] = useState<Stage>('intro');
  const [result, setResult] = useState<CalibrationResult | null>(null);
  const [value, setValue] = useState(coaching.defaultTarget);
  const verb = activity === 'cycle' ? 'Pedal' : 'Walk';
  // Cycling with no pedal sensor: the phone on the leg can measure it (an estimate).
  const byPhone = activity === 'cycle' && cadenceSource !== 'bleSensor' && profile.cyclePhoneEstimate;
  const noSensor = !byPhone && (cadenceSource === 'none' || (activity === 'cycle' && cadenceSource !== 'bleSensor'));

  const save = async (comfortable: number) => {
    // A new comfortable rhythm starts with the default ceiling again.
    if (key) await updateRhythm(key, { comfortable, ceiling: null });
    announce(`Saved. Your comfortable rhythm is ${spokenRhythm(activity, comfortable)}.`);
    navigation.goBack();
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {stage === 'intro' && (
        <>
          <Text accessibilityRole="header" style={t.title}>
            Find your comfortable rhythm
          </Text>
          <Text style={t.body}>
            {verb} normally for 2 minutes, the way you would on any ordinary day. Don’t try to go fast. Adagio measures your own {a.rhythmUnit} and uses that as your target.
          </Text>
          <Text style={t.small}>You can stop at any time. Nothing is saved until you say so.</Text>
          {byPhone && <NoteCard icon="phone-portrait-outline" title="Using this iPhone (an estimate)" text="Put it in a snug thigh pocket or a leg strap before you start." />}
          {noSensor ? (
            <>
              <NoteCard
                icon="hand-left-outline"
                title="No watch or sensor"
                text={`You can tap in time with your ${activity === 'cycle' ? 'pedalling' : 'steps'} instead, or set the number yourself.`}
              />
              <BigButton icon="hand-left-outline" label="Tap in time" onPress={() => setStage('tapping')} />
            </>
          ) : (
            <BigButton icon="play" label="Start 2 minutes" onPress={() => setStage('measuring')} />
          )}
          <BigButton
            kind="quiet"
            label="Set it myself"
            onPress={() => {
              setResult(null);
              setStage('result');
            }}
          />
        </>
      )}

      {stage === 'measuring' && (
        <Measuring
          activity={activity}
          gentle={gentle}
          byPhone={byPhone}
          onDone={(r) => {
            setResult(r);
            if (r.ok) setValue(r.comfortable);
            announce(r.ok ? `Done. Your comfortable rhythm is about ${spokenRhythm(activity, r.comfortable)}.` : r.message);
            setStage('result');
          }}
        />
      )}

      {stage === 'tapping' && (
        <Tapping
          activity={activity}
          onDone={(tempo) => {
            const clamped = Math.max(coaching.range.min, Math.min(coaching.range.max, tempo));
            setValue(clamped);
            setResult({ ok: true, comfortable: clamped, readings: 0, low: clamped, high: clamped });
            setStage('result');
          }}
        />
      )}

      {stage === 'result' && (
        <>
          <Text accessibilityRole="header" style={t.title}>
            {result?.ok ? 'Your comfortable rhythm' : 'Set your rhythm'}
          </Text>
          {result && !result.ok && <NoteCard icon="alert-circle-outline" text={result.message} tone="caution" />}
          {result?.ok && result.readings > 0 && (
            <Text style={t.body}>
              You were mostly between {result.low} and {result.high}. Change the number if it doesn’t feel right.
            </Text>
          )}
          <Stepper
            label={a.name}
            value={value}
            min={coaching.range.min}
            max={coaching.range.max}
            onChange={setValue}
            format={(n) => formatRhythm(activity, n)}
            spoken={(n) => spokenRhythm(activity, n)}
            note={a.unitExplained}
          />
          <BigButton icon="checkmark" label="Use this" onPress={() => void save(value)} />
          <BigButton kind="quiet" icon="refresh" label="Measure again" onPress={() => setStage('intro')} />
        </>
      )}
    </ScrollView>
  );
}

/** The two minutes themselves. Uses the workout engine so the watch or phone is started the same way a session starts it; nothing is saved. */
function Measuring({ activity, gentle, byPhone, onDone }: { activity: Props['route']['params']['activity']; gentle?: boolean; byPhone?: boolean; onDone: (result: CalibrationResult) => void }) {
  const t = useMoveType();
  const a = ACTIVITIES[activity];
  const isFocused = useIsFocused();
  const live = useLiveCadence();
  const demo = useDemoRhythm(undefined, sessionCoaching(activity, { gentle }).defaultTarget);
  const [done, setDone] = useState(false);
  const engine = useWorkoutEngine({
    title: 'Finding your rhythm',
    musicSource: 'none',
    accessToken: null,
    tolerance: 0,
    unit: a.storedUnit,
    activity,
    gentle,
    // No target: a calibration never coaches.
    started: true,
    running: !done,
    isFocused,
    trackRoute: false,
  });
  const readingsRef = useRef<CalibrationReading[]>([]);
  const elapsedRef = useRef(0);
  elapsedRef.current = engine.elapsedSec;
  const pedal = usePedalEstimate(!!byPhone && demo == null && !done);
  const usingPhone = !!byPhone && pedal.available;
  const current = demo ?? (usingPhone ? pedal.value : live.connectionStatus === 'ready' ? live.currentCadence : null);

  // One reading per live update (or per second in the demo).
  useEffect(() => {
    if (current == null || done) return;
    readingsRef.current.push({ t: elapsedRef.current, value: current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.cadenceReadings, pedal.readings, demo, done]);

  const finish = () => {
    if (done) return;
    setDone(true);
    void engine.discard();
    onDone(measureComfortable(readingsRef.current, activity, { gentle }));
  };

  useEffect(() => {
    if (engine.elapsedSec >= CALIBRATION.durationSec) finish();
    // Halfway, tell VoiceOver users how it is going.
    if (engine.elapsedSec === CALIBRATION.durationSec / 2) announce('Halfway. One minute left.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.elapsedSec]);

  const progress = calibrationProgress(engine.elapsedSec);
  return (
    <>
      <Text accessibilityRole="header" style={t.title}>
        {activity === 'cycle' ? 'Pedal normally' : 'Walk normally'}
      </Text>
      <View style={styles.meter} accessible accessibilityRole="progressbar" accessibilityLabel={timeLeftText(engine.elapsedSec)} accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${Math.round(progress * 100)}%` }]} />
        </View>
        <Text style={t.heading}>{timeLeftText(engine.elapsedSec)}</Text>
      </View>
      <View style={styles.big} accessible accessibilityLabel={current != null ? spokenRhythm(activity, current) : 'Waiting for your first steps'}>
        <Text style={[t.title, styles.bigNumber]} maxFontSizeMultiplier={1.5}>
          {current != null ? Math.round(current) : '–'}
        </Text>
        <Text style={t.body}>{a.rhythmUnit}</Text>
      </View>
      {engine.watchError && <NoteCard icon="watch-outline" text={engine.watchError} tone="caution" />}
      <BigButton kind="quiet" icon="stop" label="Stop" onPress={finish} hint="Stops measuring and shows what Adagio has so far" />
    </>
  );
}

/** No sensor: tap a big button in time with each step. */
function Tapping({ activity, onDone }: { activity: Props['route']['params']['activity']; onDone: (tempo: number) => void }) {
  const t = useMoveType();
  const [taps, setTaps] = useState<number[]>([]);
  const tempo = tempoFromTaps(taps);
  return (
    <>
      <Text accessibilityRole="header" style={t.title}>
        Tap in time
      </Text>
      <Text style={t.body}>
        {activity === 'cycle' ? 'Tap the button each time one foot pushes down.' : 'Tap the button each time a foot lands.'} About 15 taps is plenty.
      </Text>
      <BigButton icon="hand-left-outline" label="Tap" style={styles.tapButton} onPress={() => setTaps((list) => [...list, Date.now()])} spokenLabel="Tap on each step" />
      <Text style={t.heading} accessibilityLiveRegion="polite">
        {tempo != null ? `About ${formatRhythm(activity, tempo)}` : `${taps.length} tap${taps.length === 1 ? '' : 's'} so far`}
      </Text>
      <BigButton kind="quiet" icon="checkmark" label="Done" disabled={tempo == null} onPress={() => tempo != null && onDone(tempo)} />
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
  meter: { gap: space.sm },
  track: { height: 16, borderRadius: 8, backgroundColor: colors.surfaceMuted, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  fill: { height: '100%', backgroundColor: colors.accentText },
  big: { ...card, borderRadius: radius.lg, alignItems: 'center', paddingVertical: space.xl },
  bigNumber: { fontSize: 72, fontVariant: ['tabular-nums'] },
  tapButton: { minHeight: 140 },
});
