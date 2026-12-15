import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { space } from '../../theme/design';
import { BigButton, ChoiceList, NoteCard, Stepper, useMoveType } from '../../components/ui/move';
import { useActivityProfile } from '../../activity/ActivityProfileContext';
import { WELLNESS_DISCLAIMER } from '../../safety/copy';
import { STRENGTH } from '../../safety/gentleDefaults';
import { minutesText } from '../../activity/session';
import { EXERCISES, STRENGTH_NOTE, makeTempoPlan, tempoLabel, tempoWords, totalSeconds } from '../tempo';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'StrengthSetup'>;

const POSITION_TEXT = { seated: 'Sitting in a chair', 'standing with support': 'Standing, holding a chair or wall', standing: 'Standing' } as const;

/**
 * Strength tempo: pick an exercise, and Adagio keeps a slow count for each
 * repetition. Simple view offers the seated exercises and the standard
 * 3-1-1 count; the numbers can be changed in the normal view.
 */
export default function StrengthSetupScreen({ navigation }: Props) {
  const t = useMoveType();
  const { profile, updateProfile } = useActivityProfile();
  const [exerciseId, setExerciseId] = useState(EXERCISES[0].id);
  const saved = profile.strength;
  const plan = makeTempoPlan(saved);
  const setStrength = (patch: Partial<typeof saved>) => void updateProfile({ strength: { ...saved, ...patch } });
  const setTempo = (patch: Partial<typeof saved.tempo>) => setStrength({ tempo: { ...saved.tempo, ...patch } });
  const seconds = (n: number) => `${n} second${n === 1 ? '' : 's'}`;
  const shown = t.simple ? EXERCISES.filter((e) => e.position === 'seated') : EXERCISES;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={t.title}>
        Strength
      </Text>
      <Text style={t.body}>A slow, steady count for each repetition. {tempoWords(plan.tempo)}</Text>
      <NoteCard icon="heart-outline" text={WELLNESS_DISCLAIMER} />
      <NoteCard icon="information-circle-outline" text={STRENGTH_NOTE} />

      <ChoiceList
        label="Exercise"
        value={exerciseId}
        onChange={setExerciseId}
        options={shown.map((e) => ({ value: e.id, label: e.name, detail: e.id === 'my-own' ? 'Any movement you already know' : POSITION_TEXT[e.position] }))}
      />

      {!t.simple && (
        <>
          <Text accessibilityRole="header" style={t.heading}>
            The count: {tempoLabel(plan.tempo)}
          </Text>
          <Stepper label="Lower for" value={plan.tempo.lowerSec} min={1} max={STRENGTH.phaseLimitsSec.max} onChange={(v) => setTempo({ lowerSec: v })} format={seconds} spoken={seconds} />
          <Stepper label="Pause for" value={plan.tempo.pauseSec} min={0} max={STRENGTH.phaseLimitsSec.max} onChange={(v) => setTempo({ pauseSec: v })} format={seconds} spoken={seconds} />
          <Stepper label="Lift for" value={plan.tempo.liftSec} min={1} max={STRENGTH.phaseLimitsSec.max} onChange={(v) => setTempo({ liftSec: v })} format={seconds} spoken={seconds} />
          <Stepper label="Repetitions in a set" value={plan.reps} min={STRENGTH.reps.min} max={STRENGTH.reps.max} onChange={(v) => setStrength({ reps: v })} />
          <Stepper label="Sets" value={plan.sets} min={STRENGTH.sets.min} max={STRENGTH.sets.max} onChange={(v) => setStrength({ sets: v })} />
          <Stepper
            label="Rest between sets"
            value={plan.restSec}
            min={STRENGTH.restSec.min}
            max={STRENGTH.restSec.max}
            step={10}
            onChange={(v) => setStrength({ restSec: v })}
            format={seconds}
            spoken={seconds}
          />
        </>
      )}

      <Text style={t.small}>
        {plan.sets} set{plan.sets === 1 ? '' : 's'} of {plan.reps}, about {minutesText(Math.max(1, Math.round(totalSeconds(plan) / 60)))}. Stop or rest whenever you like.
      </Text>
      <BigButton icon="play" label="Start" onPress={() => navigation.navigate('StrengthSession', { exerciseId })} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
});
