import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { BigButton, NoteCard, useMoveType } from '../../components/ui/move';
import { SAMPLE_CONTENT_NOTE } from '../../safety/copy';
import { ACTIVITIES } from '../activity';
import { useMovePlan } from '../MovePlanContext';
import type { MovePlanView } from '../movePlans';

type Props = {
  /** Start the plan's next session. */
  onStart: (next: NonNullable<MovePlanView['next']>) => void;
  /** Open the list of plans. */
  onBrowse: () => void;
  /** With no plan: show a "Find a gentle plan" row (otherwise nothing). */
  showFind?: boolean;
};

/**
 * The gentle plan on Home and on the Plan tab: what is next, how the week
 * is going in kind words, and the "add a little next week?" question when
 * a full week is done. Nothing here ever says a session was missed.
 */
export default function MovePlanCard({ onStart, onBrowse, showFind }: Props) {
  const { view, isLoading, answer, easier } = useMovePlan();
  const t = useMoveType();
  if (isLoading) return null;

  if (!view) {
    if (!showFind) return null;
    return (
      <Pressable accessibilityRole="button" accessibilityHint="Walking, cycling and mixed plans that grow slowly" onPress={onBrowse} style={({ pressed }) => [styles.find, pressed && styles.pressed]}>
        <Ionicons name="leaf-outline" size={22} color={colors.text} />
        <Text style={[t.body, styles.findText]}>Find a gentle plan</Text>
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </Pressable>
    );
  }

  const { template, next, offerStepUp } = view;
  return (
    <View style={styles.card}>
      <Text style={t.small}>Your plan</Text>
      <Text accessibilityRole="header" style={t.heading}>
        {template.name}
      </Text>
      <Text style={t.body}>{view.line}</Text>

      {next && (
        <BigButton
          icon="play"
          label={`${next.minutes} minute ${next.activity === 'cycle' ? 'ride' : next.activity === 'strength' ? 'strength' : 'walk'}`}
          spokenLabel={`Start: ${next.title}`}
          onPress={() => onStart(next)}
        />
      )}

      {offerStepUp && (
        <View style={styles.question}>
          <Text style={[t.body, styles.bold]}>
            Would you like to add {offerStepUp.addMinutes} minute{offerStepUp.addMinutes === 1 ? '' : 's'} next week?
          </Text>
          <Text style={t.small}>Only if this week felt comfortable. Staying the same is fine.</Text>
          <BigButton kind="quiet" label={`Yes, ${offerStepUp.toMinutes} minutes next week`} onPress={() => void answer(true)} />
          <BigButton kind="quiet" label="Stay the same" onPress={() => void answer(false)} />
        </View>
      )}
      {view.agreedNext != null && <Text style={t.small}>Next week: {view.agreedNext} minutes, as you chose.</Text>}
      {!next && !offerStepUp && <Text style={t.small}>Rest, or move however you like. The plan starts a new week on its own.</Text>}

      {template.sample && <NoteCard icon="document-text-outline" text={SAMPLE_CONTENT_NOTE} />}

      <View style={styles.links}>
        {view.canMakeEasier && (
          <Pressable accessibilityRole="button" onPress={() => void easier()} style={styles.link} hitSlop={6}>
            <Text style={[t.small, styles.linkText]}>Make it easier</Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="button" onPress={onBrowse} style={styles.link} hitSlop={6}>
          <Text style={[t.small, styles.linkText]}>Change plan</Text>
        </Pressable>
      </View>
      <Text style={t.small} accessibilityElementsHidden importantForAccessibility="no">
        {ACTIVITIES[template.rotation[0]].name} · {view.planned} a week · {view.minutes} minutes
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card, borderRadius: radius.lg, gap: space.sm },
  question: { gap: space.sm, marginTop: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border },
  bold: { fontWeight: '700' },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.accentText, fontWeight: '700', textDecorationLine: 'underline' },
  find: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60 },
  findText: { flex: 1, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
