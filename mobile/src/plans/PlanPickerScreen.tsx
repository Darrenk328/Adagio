import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import { colors } from '../theme/colors';
import { card, mutedCard, radius, space, TOUCH_TARGET, type } from '../theme/design';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { useAnnounce } from '../utils/useAnnounce';
import { summariseShape } from '../workouts/model';
import WorkoutStepStrip from '../workouts/WorkoutStepStrip';
import { CADENCE_LIMITS, PLAN_DISCLAIMER, PLAN_GOALS, generatePlan, templateFor } from './generators';
import { formatDayLong, formatDayShort, isTraining, nextMonday, sessionDate, weekMinutes, type PlanGoal, type PlanLevel, type TrainingPlan } from './model';
import { ChoiceRow, PrimaryButton, SecondaryButton } from './PlanButtons';
import { usePlans } from './PlansContext';
import { planShapeLabel, sessionLine } from './presentation';

type Props = {
  /** The runner's usual cadence, to pre-fill the field (they can change it). */
  baseCadence?: number;
  /** Called after the plan is created and saved. Navigate to the plan overview from here. */
  onStarted: (plan: TrainingPlan) => void;
  /** Optional "Cancel" at the top of the first page. */
  onCancel?: () => void;
};

const DONE_BAR_ID = 'plan-picker-done';

/**
 * Pick a plan: the four goals as cards, then the options for the chosen
 * goal with a live preview, then "Start plan". Needs a PlansProvider above
 * it. Not tied to navigation: it reports back through the callbacks.
 */
export default function PlanPickerScreen({ baseCadence, onStarted, onCancel }: Props) {
  const { activePlan, createPlan, today } = usePlans();
  const { accessibility: stack } = useTextSize();

  const [goal, setGoal] = useState<PlanGoal | null>(null);
  const [level, setLevel] = useState<PlanLevel>('beginner');
  const [days, setDays] = useState(3);
  const [weeks, setWeeks] = useState(6);
  const [startChoice, setStartChoice] = useState<'today' | 'monday'>('monday');
  const [cadenceText, setCadenceText] = useState(baseCadence && Number.isFinite(baseCadence) ? String(Math.round(baseCadence)) : '');
  const [saving, setSaving] = useState(false);

  const template = goal ? templateFor(goal, level) : null;
  const startDate = startChoice === 'today' ? today : nextMonday(today);
  const cadence = Number(cadenceText);

  const options = useMemo(
    () => (goal ? { goal, level, startDate, baseCadence: cadenceText.trim() ? cadence : NaN, daysPerWeek: days, weeks } : null),
    [goal, level, startDate, cadenceText, cadence, days, weeks],
  );
  // The preview is the real plan, made the same way "Start plan" will make it.
  const preview = useMemo(() => (options ? generatePlan({ ...options, now: 0 }) : null), [options]);
  // iOS has no live regions: say the notice out loud when it appears or changes.
  useAnnounce(goal && preview && !preview.ok ? preview.message : null);

  const chooseGoal = (next: PlanGoal) => {
    setGoal(next);
    setDays(templateFor(next, level).daysPerWeek.default);
  };
  const chooseLevel = (next: PlanLevel) => {
    setLevel(next);
    if (goal) setDays(templateFor(goal, next).daysPerWeek.default);
  };

  const start = async () => {
    if (!options || saving) return;
    setSaving(true);
    const result = await createPlan(options);
    setSaving(false);
    if (result.ok) onStarted(result.plan);
    else Alert.alert(result.reason === 'already-there' ? "You're already there" : "Can't make this plan yet", result.message);
  };
  const confirmStart = () => {
    if (!activePlan) return void start();
    Alert.alert('Replace your current plan?', `"${activePlan.name}" will move to your plan history and this plan will take its place.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: () => void start() },
    ]);
  };

  // ---- Page 1: the four goals ----
  if (!goal || !template) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
          Find a plan
        </Text>
        <Text style={type.caption}>Pick what you would like to work towards. Every plan is measured in minutes and coached by cadence, not pace.</Text>
        {PLAN_GOALS.map((g) => (
          <Pressable
            key={g.goal}
            accessibilityRole="button"
            accessibilityLabel={`${g.title}. ${g.blurb}`}
            accessibilityHint="Shows the options for this plan"
            onPress={() => chooseGoal(g.goal)}
            style={({ pressed }) => [styles.goalCard, pressed && styles.pressed]}
          >
            <View style={styles.goalText}>
              <Text style={type.title}>{g.title}</Text>
              <Text style={type.body}>{g.blurb}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
          </Pressable>
        ))}
        <View style={mutedCard}>
          <Text style={type.caption}>{PLAN_DISCLAIMER}</Text>
        </View>
        {onCancel && <SecondaryButton text="Cancel" onPress={onCancel} />}
      </ScrollView>
    );
  }

  // ---- Page 2: options and preview ----
  const dayOptions = [];
  for (let d = template.daysPerWeek.min; d <= template.daysPerWeek.max; d++) dayOptions.push({ value: d, text: String(d) });
  const weekOptions = [];
  for (let w = template.weeks.min; w <= template.weeks.max; w++) weekOptions.push({ value: w, text: `${w} weeks` });
  const plan = preview?.ok ? preview.plan : null;
  const maxMinutes = plan ? Math.max(1, ...plan.weeks.map(weekMinutes)) : 1;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <SecondaryButton text="All plans" icon="chevron-back" label="Back to all plans" onPress={() => setGoal(null)} />
      <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
        {template.name}
      </Text>
      <Text style={type.body}>{template.before}</Text>

      {goal !== 'cadence' && (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={type.overline}>
            Level
          </Text>
          <ChoiceRow
            label="Level"
            stack={stack}
            value={level}
            onChange={chooseLevel}
            options={[
              { value: 'beginner', text: 'Beginner' },
              { value: 'intermediate', text: 'Intermediate' },
            ]}
          />
        </View>
      )}

      {goal === 'cadence' && (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={type.overline}>
            Length
          </Text>
          <ChoiceRow label="Length" stack={stack} value={weeks} onChange={setWeeks} options={weekOptions} />
        </View>
      )}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={type.overline}>
          Days per week
        </Text>
        <ChoiceRow label="Days per week" stack={stack} value={Math.min(Math.max(days, template.daysPerWeek.min), template.daysPerWeek.max)} onChange={setDays} options={dayOptions} />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={type.overline}>
          Start
        </Text>
        <ChoiceRow
          label="Start"
          stack={stack}
          value={startChoice}
          onChange={setStartChoice}
          options={[
            { value: 'monday', text: `Next Monday (${formatDayShort(nextMonday(today))})` },
            { value: 'today', text: `Today (${formatDayShort(today)})` },
          ]}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={type.overline}>
          Your usual cadence
        </Text>
        <View style={[styles.cadenceRow, stack && styles.cadenceRowStacked]}>
          <TextInput
            accessibilityLabel="Your usual cadence, in steps per minute"
            style={styles.input}
            value={cadenceText}
            onChangeText={(t) => setCadenceText(t.replace(/[^0-9]/g, '').slice(0, 3))}
            keyboardType="number-pad"
            inputAccessoryViewID={DONE_BAR_ID}
            placeholder="170"
            placeholderTextColor={colors.textMuted}
            maxLength={3}
          />
          <Text style={[type.caption, !stack && styles.cadenceHelp]}>
            Steps per minute on an easy run ({CADENCE_LIMITS.minBase} to {CADENCE_LIMITS.maxBase}). Every target in the plan is worked out from this.
          </Text>
        </View>
      </View>

      {preview && !preview.ok && (
        <View style={styles.notice} accessible accessibilityRole="text">
          <Ionicons name="information-circle-outline" size={20} color={colors.text} />
          <Text style={[type.body, styles.noticeText]}>{preview.message}</Text>
        </View>
      )}

      {plan && (
        <>
          <View style={styles.previewCard}>
            <Text accessibilityRole="header" style={type.title}>
              Week 1
            </Text>
            <Text style={type.caption}>{plan.weeks[0].focus}</Text>
            {plan.weeks[0].sessions.filter(isTraining).map((session) => (
              <View key={session.id} style={styles.previewSession}>
                <Text style={type.headline}>
                  {formatDayShort(sessionDate(plan, 0, session.dayOffset))} · {sessionLine(session)}
                </Text>
                {session.workout ? (
                  <>
                    <WorkoutStepStrip workout={session.workout} units="km" height={20} decorative />
                    <Text style={type.caption}>{summariseShape(session.workout, 'km')}</Text>
                  </>
                ) : (
                  !!session.note && <Text style={type.caption}>{session.note}</Text>
                )}
              </View>
            ))}
          </View>

          <View style={styles.previewCard}>
            <Text accessibilityRole="header" style={type.title}>
              The whole plan
            </Text>
            <Text style={type.caption}>
              {plan.weeks.length} weeks, {plan.daysPerWeek} days a week, from {formatDayLong(plan.startDate)}.
              {plan.targetCadence ? ` Cadence from ${plan.baseCadence} to ${plan.targetCadence} steps per minute.` : ''}
            </Text>
            {/* A bar per week; the sentence under it says the same thing in words. */}
            <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {plan.weeks.map((week) => (
                <View key={week.index} style={[styles.bar, { height: Math.max(4, Math.round((weekMinutes(week) / maxMinutes) * 56)) }]} />
              ))}
            </View>
            <Text style={type.caption}>{planShapeLabel(plan)}</Text>
          </View>
        </>
      )}

      <View style={mutedCard}>
        <Text style={type.caption}>{PLAN_DISCLAIMER}</Text>
      </View>

      <PrimaryButton text={saving ? 'Starting…' : 'Start plan'} disabled={!plan || saving} onPress={confirmStart} />
      <KeyboardDoneBar nativeID={DONE_BAR_ID} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.xl, paddingBottom: space.xxl * 2, gap: space.md },
  goalCard: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH_TARGET },
  goalText: { flex: 1, gap: space.xs },
  section: { gap: space.sm, marginTop: space.sm },
  cadenceRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  cadenceRowStacked: { flexDirection: 'column', alignItems: 'stretch' },
  cadenceHelp: { flex: 1 },
  input: {
    minWidth: 88,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.surface,
  },
  notice: { ...mutedCard, flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', backgroundColor: colors.cautionSurface },
  noticeText: { flex: 1 },
  previewCard: { ...card, gap: space.sm },
  previewSession: { gap: space.xs, marginTop: space.sm },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 56, marginTop: space.sm },
  bar: { flex: 1, borderRadius: 3, backgroundColor: colors.accentText },
  pressed: { opacity: 0.6 },
});
