import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { space } from '../../theme/design';
import { BigButton, Checkbox, ChoiceList, NoteCard, Stepper, useMoveType, type Choice } from '../../components/ui/move';
import { useSettings } from '../../settings/SettingsContext';
import { usePulseSettings } from '../../pulse/PulseSettingsContext';
import { useAuth } from '../../auth/AuthContext';
import * as HealthKitCadence from '../../../modules/healthkit-cadence';
import { OUTDOOR_RIDE_TIP, OUTDOOR_WALK_TIP, RECOVERY_ACKNOWLEDGEMENT, SAMPLE_CONTENT_NOTE, WELLNESS_DISCLAIMER } from '../../safety/copy';
import { CYCLE_GENTLE_SUGGESTED, NUDGE, RECOVERY_SESSIONS } from '../../safety/gentleDefaults';
import { ceilingFor, sessionCoaching } from '../../safety/safety';
import { ACTIVITIES, formatRhythm, spokenRhythm } from '../activity';
import { useActivityProfile } from '../ActivityProfileContext';
import { mayStart, rhythmKey } from '../profile';
import { buildPreset, minutesText, rhythmChoiceFor } from '../session';
import { FEATURES } from '../../featureFlags';
import { MOOD_QUESTION_BEFORE, moodEnabled, type Mood } from '../mood';
import MoodQuestion from './MoodQuestion';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'ActivitySetup'>;

type MusicChoice = 'any' | 'match' | 'files' | 'feel';

const WALK_MINUTES = [5, 10, 15, 20, 30];

/**
 * Setting up a walk, a ride or a recovery session. One screen, top to
 * bottom: the wellness note, the person's comfortable rhythm, how long, and
 * the music. Simple view shows only what is needed to start.
 */
export default function ActivitySetupScreen({ route, navigation }: Props) {
  const { activity } = route.params;
  const a = ACTIVITIES[activity];
  const t = useMoveType();
  const { profile, updateProfile, updateRhythm } = useActivityProfile();
  const { cadenceSource, setCadenceSource } = useSettings();
  const { pulse, updatePulse } = usePulseSettings();
  const { musicSource } = useAuth();

  const isCycle = activity === 'cycle';
  const isRecovery = activity === 'recovery';
  const gentle = isCycle ? profile.cycleGentle : false;
  const coaching = sessionCoaching(activity, { gentle });
  const key = rhythmKey(activity, gentle);
  const choice = rhythmChoiceFor(profile, activity, gentle);
  const ceiling = ceilingFor(coaching, choice);
  const planned = route.params.plannedMinutes;
  const [minutes, setMinutes] = useState<number | null>(planned ?? (isRecovery ? RECOVERY_SESSIONS.walkMinutes.default : 10));
  const [music, setMusic] = useState<MusicChoice>('any');
  const [acknowledged, setAcknowledged] = useState(profile.recoveryAcknowledged);
  const [mood, setMood] = useState<Mood | null>(null);
  const askMood = moodEnabled(FEATURES.moodCheckIn, profile);

  const preset = {
    ...(askMood && mood != null ? { moodBefore: mood } : {}),
    ...buildPreset(profile, activity, {
    plannedMinutes: minutes,
    title: route.params.title,
    planSessionId: route.params.planSessionId,
      hasPedalSensor: cadenceSource === 'bleSensor',
    }),
  };

  // Which rhythm source can measure this activity.
  const sourceOk = isCycle ? cadenceSource === 'bleSensor' : cadenceSource !== 'none';

  const useThisPhone = async () => {
    await setCadenceSource('healthkit');
    await HealthKitCadence.requestAuthorization().catch(() => {});
  };

  const start = async () => {
    if (isRecovery && !acknowledged) {
      Alert.alert('One thing first', 'Please tick the box to say you have checked that light exercise is okay for you.');
      return;
    }
    if (isRecovery && !profile.recoveryAcknowledged) await updateProfile({ recoveryAcknowledged: true });
    if (!mayStart(activity, { ...profile, recoveryAcknowledged: acknowledged })) return;
    if (!profile.disclaimerSeen) void updateProfile({ disclaimerSeen: true });

    if (music === 'feel' && !pulse.enabled) {
      // "Feel the beat": Pulse Mode with a steady beat, so no headphones are needed.
      await updatePulse({ enabled: true, metronome: 'continuous' });
    }
    if (music === 'match') return navigation.navigate('PlaylistPicker', { preset });
    if (music === 'files') return navigation.navigate('LocalLibrary', { preset });
    navigation.navigate('MoveSession', preset);
  };

  const musicOptions: Choice<MusicChoice>[] = [
    { value: 'any', label: 'Any music app, or no music', detail: 'Start your own music first. Adagio coaches alongside it.', icon: 'musical-note-outline' },
    ...(musicSource === 'appleMusic' || musicSource === 'spotify'
      ? [{ value: 'match' as const, label: 'Match my playlist', detail: `Songs that fit ${formatRhythm(activity, preset.targetCadence)}`, icon: 'list-outline' as const }]
      : []),
    { value: 'files', label: 'My music files', detail: 'Played at exactly your rhythm', icon: 'folder-open-outline' },
    { value: 'feel', label: 'Feel the beat', detail: 'Taps on your wrist or phone. No headphones.', icon: 'pulse-outline' },
  ];

  const minuteOptions = isRecovery
    ? Array.from({ length: RECOVERY_SESSIONS.walkMinutes.max - RECOVERY_SESSIONS.walkMinutes.min + 1 }, (_, i) => RECOVERY_SESSIONS.walkMinutes.min + i)
    : WALK_MINUTES;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={t.title}>
        {route.params.title ?? a.name}
      </Text>
      {!t.simple && <Text style={t.body}>{a.tagline}.</Text>}

      <NoteCard icon="heart-outline" text={WELLNESS_DISCLAIMER} />

      {isRecovery && (
        <View style={styles.block}>
          <Checkbox checked={acknowledged} onChange={setAcknowledged} label={RECOVERY_ACKNOWLEDGEMENT} />
          <NoteCard icon="document-text-outline" text={SAMPLE_CONTENT_NOTE} />
        </View>
      )}

      {isCycle && !t.simple && (
        <>
          <ChoiceList
            label="Where are you riding?"
            value={profile.cycleIndoor}
            onChange={(v) => void updateProfile({ cycleIndoor: v })}
            options={[
              { value: true, label: 'Indoors', detail: 'A trainer or an exercise bike', icon: 'home-outline' },
              { value: false, label: 'Outdoors', detail: 'Short cues and wrist taps', icon: 'bicycle-outline' },
            ]}
          />
          {!profile.cycleIndoor && <NoteCard icon="ear-outline" text={OUTDOOR_RIDE_TIP} tone="caution" />}
          <ChoiceList
            label="How would you like to ride?"
            value={profile.cycleGentle}
            onChange={(v) => void updateProfile({ cycleGentle: v })}
            options={[
              { value: true, label: 'Gentle', detail: `Easy pedalling, around ${CYCLE_GENTLE_SUGGESTED.min} to ${CYCLE_GENTLE_SUGGESTED.max} turns a minute`, icon: 'leaf-outline' },
              { value: false, label: 'Standard', detail: 'Hold a pedal speed you choose', icon: 'speedometer-outline' },
            ]}
          />
        </>
      )}

      {/* The comfortable rhythm: measured, or set by hand. */}
      <View style={styles.block}>
        <Text accessibilityRole="header" style={t.heading}>
          Your comfortable rhythm
        </Text>
        {choice.comfortable != null ? (
          <Text style={t.body} accessibilityLabel={`Your comfortable rhythm is ${spokenRhythm(activity, choice.comfortable)}`}>
            {formatRhythm(activity, choice.comfortable)}. Adagio keeps you around this.
          </Text>
        ) : (
          <Text style={t.body}>
            Not measured yet. {isCycle ? 'Pedal' : 'Walk'} normally for 2 minutes and Adagio will learn your own rhythm. Until then it uses a cautious{' '}
            {formatRhythm(activity, coaching.defaultTarget)}.
          </Text>
        )}
        <Text style={t.small}>{a.unitExplained}</Text>
        <BigButton
          kind="quiet"
          icon="timer-outline"
          label={choice.comfortable != null ? 'Measure again' : 'Measure my rhythm'}
          hint="Takes 2 minutes"
          onPress={() => navigation.navigate('Calibration', { activity, gentle })}
        />
      </View>

      {!sourceOk && (
        <View style={styles.block}>
          <NoteCard
            icon="phone-portrait-outline"
            title={isCycle ? 'No pedal sensor yet' : 'Nothing is counting your steps yet'}
            text={
              isCycle
                ? 'A Bluetooth sensor on the pedal arm measures your pedal speed. Without one, Adagio still keeps time and plays the beat for you to follow.'
                : 'Adagio can use this iPhone to count your steps: keep it in a pocket. Or choose a watch in Settings. Without one, Adagio still keeps time and plays the beat for you to follow.'
            }
          />
          {!isCycle && <BigButton kind="quiet" icon="phone-portrait-outline" label="Use this iPhone" onPress={() => void useThisPhone()} />}
          {isCycle && (
            <>
              <Checkbox
                checked={profile.cyclePhoneEstimate}
                onChange={(v) => void updateProfile({ cyclePhoneEstimate: v })}
                label="Estimate my pedal speed with this iPhone"
              />
              {profile.cyclePhoneEstimate && (
                <NoteCard
                  icon="phone-portrait-outline"
                  title="This is an estimate"
                  text="Put the iPhone in a snug thigh pocket or a leg strap, not on the handlebars. It works best on an indoor bike. A pedal sensor is more accurate."
                />
              )}
            </>
          )}
        </View>
      )}

      {!t.simple && key && (
        <>
          {coaching.safety.allowNudge && (
            <ChoiceList
              label="Your target"
              value={choice.nudge}
              onChange={(nudge) => void updateRhythm(key, { nudge })}
              options={NUDGE.choices.map((n) =>
                n === 0
                  ? { value: 0, label: 'Stay at my comfortable rhythm' }
                  : { value: n, label: `A gentle nudge: ${n} more a minute`, detail: 'Only if it feels good' },
              )}
            />
          )}
          <Stepper
            label="Never coach me above"
            value={ceiling}
            min={Math.max(coaching.range.min, choice.comfortable ?? coaching.range.min)}
            max={coaching.range.max}
            onChange={(next) => void updateRhythm(key, { ceiling: next })}
            format={(n) => formatRhythm(activity, n)}
            spoken={(n) => spokenRhythm(activity, n)}
            note="Your ceiling. Adagio never sets a target or gives a cue above this."
          />
        </>
      )}

      <ChoiceList
        label="How long?"
        value={minutes ?? 0}
        onChange={(v) => setMinutes(v === 0 ? null : v)}
        options={[
          ...minuteOptions.filter((m) => !t.simple || m <= 20).map((m) => ({ value: m, label: minutesText(m) })),
          ...(isRecovery ? [] : [{ value: 0, label: 'As long as I like' }]),
        ]}
      />
      {!t.simple && <Text style={t.small}>Adagio tells you when the time is up. You can stop sooner or carry on. Rest whenever you like.</Text>}

      {!t.simple && (
        <>
          <ChoiceList label="Music" value={music} onChange={setMusic} options={musicOptions} />
          {activity === 'walk' && <NoteCard icon="ear-outline" text={OUTDOOR_WALK_TIP} />}
        </>
      )}

      {askMood && <MoodQuestion question={MOOD_QUESTION_BEFORE} value={mood} onChange={setMood} />}

      <BigButton icon="play" label={a.startLabel} onPress={() => void start()} disabled={isRecovery && !acknowledged} hint={isRecovery && !acknowledged ? 'Tick the box above first' : undefined} />
      {isRecovery && (
        <>
          <BigButton kind="quiet" icon="leaf-outline" label="Gentle programmes" onPress={() => navigation.navigate('MovePlans')} hint="Sample programmes that grow slowly" />
          <BigButton kind="quiet" icon="share-outline" label="Share with my care team" onPress={() => navigation.navigate('CareTeamShare')} hint="Shows a summary first. Nothing is sent until you choose." />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
  block: { gap: space.md },
});
