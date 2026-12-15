import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, space, TOUCH_TARGET, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { summariseShape } from '../workouts/model';
import WorkoutStepStrip from '../workouts/WorkoutStepStrip';
import { PLAN_DISCLAIMER_SHORT } from './generators';
import type { PlanSession, TrainingPlan } from './model';
import { PrimaryButton, SecondaryButton } from './PlanButtons';
import { usePlans } from './PlansContext';
import { progressLine, todaySummary } from './presentation';

type Props = {
  /** The runner tapped Start on today's session (same job as on the plan overview). */
  onStartSession: (session: PlanSession, plan: TrainingPlan) => void;
  /** Open the plan overview. When given, a "View plan" button is shown. */
  onOpenPlan?: () => void;
  /** With no active plan: show a small "Find a plan" row instead of nothing. */
  showFindPlan?: boolean;
  onFindPlan?: () => void;
};

/**
 * The plan card for the Home screen: today's session with a Start button,
 * or "Rest day", or what is coming next. Renders nothing when there is no
 * active plan (unless `showFindPlan` is set). Needs a PlansProvider above it.
 */
export default function TodayCard({ onStartSession, onOpenPlan, showFindPlan, onFindPlan }: Props) {
  const { activePlan: plan, isLoading, today } = usePlans();
  const { accessibility: stack } = useTextSize();

  if (isLoading) return null;

  if (!plan) {
    if (!showFindPlan || !onFindPlan) return null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Find a training plan"
        accessibilityHint="Shows the plans you can follow"
        onPress={onFindPlan}
        style={({ pressed }) => [styles.findRow, pressed && styles.pressed]}
      >
        <Ionicons name="calendar-outline" size={20} color={colors.text} />
        <Text style={[type.headline, styles.findText]}>Find a plan</Text>
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </Pressable>
    );
  }

  const summary = todaySummary(plan, today);
  const session = summary.type === 'session' ? summary.dated.session : null;
  const progress = progressLine(plan, today);
  // Commas instead of the "·" dividers, which VoiceOver would read out or skip oddly.
  const spoken = [summary.line, progress].filter(Boolean).map((part) => part.replace(/\.$/, '')).join('. ').replace(/\s*·\s*/g, ', ');

  return (
    <View style={styles.card}>
      {/* The heading stays outside the grouped text so VoiceOver's Headings rotor can find it. */}
      <View>
        <Text style={type.overline}>{plan.name}</Text>
        <Text accessibilityRole="header" style={type.title}>
          {summary.heading}
        </Text>
        <View accessible accessibilityRole="text" accessibilityLabel={spoken}>
          <Text style={[type.body, styles.line]}>{summary.line}</Text>
          <Text style={type.caption}>{progress}</Text>
        </View>
      </View>

      {session?.workout && (
        <View style={styles.shape}>
          <WorkoutStepStrip workout={session.workout} units="km" height={22} decorative />
          <Text style={type.caption}>{summariseShape(session.workout, 'km')}</Text>
        </View>
      )}
      {session && !session.workout && !!session.note && <Text style={type.body}>{session.note}</Text>}
      {session && <Text style={type.caption}>{PLAN_DISCLAIMER_SHORT}</Text>}

      {(session?.workout || onOpenPlan) && (
        <View style={[styles.actions, stack && styles.actionsStacked]}>
          {session?.workout && <PrimaryButton text="Start" label={`Start ${session.workout.name}`} onPress={() => onStartSession(session, plan)} grow={!stack} />}
          {onOpenPlan && <SecondaryButton text="View plan" icon="calendar-outline" onPress={onOpenPlan} />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card, gap: space.sm },
  line: { marginTop: space.xs },
  shape: { gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  actionsStacked: { flexDirection: 'column', alignItems: 'stretch' },
  findRow: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: TOUCH_TARGET, paddingVertical: space.md },
  findText: { flex: 1 },
  pressed: { opacity: 0.6 },
});
