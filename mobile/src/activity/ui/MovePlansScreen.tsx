import React from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { BigButton, NoteCard, useMoveType } from '../../components/ui/move';
import { SAMPLE_CONTENT_NOTE, WELLNESS_DISCLAIMER } from '../../safety/copy';
import { useMovePlan } from '../MovePlanContext';
import { FAMILY_TITLE, MOVE_PLAN_TEMPLATES, type MovePlanFamily } from '../movePlans';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'MovePlans'>;

const FAMILIES: MovePlanFamily[] = ['walk', 'cycle', 'mix', 'recovery'];

/** Every gentle plan, grouped. One plan is followed at a time; changing plan never deletes anything. */
export default function MovePlansScreen({ navigation }: Props) {
  const t = useMoveType();
  const { view, start, stop } = useMovePlan();
  const activeId = view?.template.id;

  const choose = (templateId: string, name: string) => {
    const go = () => void start(templateId).then(() => navigation.goBack());
    if (!activeId || activeId === templateId) return go();
    Alert.alert(`Switch to “${name}”?`, 'Your sessions stay saved. The new plan starts at its first week.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Switch', onPress: go },
    ]);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={t.title}>
        Gentle plans
      </Text>
      <Text style={t.body}>
        A plan suggests a few sessions a week. Do them on any days you like. It only gets longer when you say so, and there is nothing to catch up on.
      </Text>
      <NoteCard icon="heart-outline" text={WELLNESS_DISCLAIMER} />

      {FAMILIES.map((family) => (
        <View key={family} style={styles.group}>
          <Text accessibilityRole="header" style={t.heading}>
            {FAMILY_TITLE[family]}
          </Text>
          {family === 'recovery' && <NoteCard icon="document-text-outline" text={SAMPLE_CONTENT_NOTE} />}
          {MOVE_PLAN_TEMPLATES.filter((p) => p.family === family).map((p) => {
            const active = p.id === activeId;
            const last = p.levels[p.levels.length - 1];
            return (
              <View key={p.id} style={[styles.plan, active && styles.planOn]}>
                <Text style={[t.body, styles.bold]}>
                  {p.name}
                  {active ? ' (your plan)' : ''}
                </Text>
                <Text style={t.small}>{p.blurb}</Text>
                <Text style={t.small}>
                  {p.sessionsPerWeek} a week · {p.levels[0] === last ? `${last} minutes` : `${p.levels[0]} to ${last} minutes`}
                </Text>
                {active ? (
                  <BigButton kind="quiet" label="Stop this plan" onPress={() => void stop()} hint="Your saved sessions are kept" />
                ) : (
                  <BigButton kind="quiet" label="Follow this plan" spokenLabel={`Follow ${p.name}`} onPress={() => choose(p.id, p.name)} />
                )}
              </View>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
  group: { gap: space.md },
  plan: { ...card, borderRadius: radius.lg, gap: space.sm },
  planOn: { borderColor: colors.text, borderWidth: 2 },
  bold: { fontWeight: '700' },
});
