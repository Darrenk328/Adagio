import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, mutedCard, radius, space, TOUCH_TARGET, type } from '../theme/design';
import { SINGLE_LINE_TITLE, TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { summariseShape } from '../workouts/model';
import WorkoutStepStrip from '../workouts/WorkoutStepStrip';
import { PLAN_DISCLAIMER } from './generators';
import {
  MONTH_NAMES,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  allSessions,
  daysBetween,
  formatDayShort,
  isTraining,
  monthGrid,
  parseYmd,
  planEndDate,
  planProgress,
  sessionDate,
  sessionTitle,
  weekForDate,
  weekStartDate,
  weekdayIndex,
  weekdayName,
  type DatedSession,
  type PlanSession,
  type TrainingPlan,
  type Ymd,
} from './model';
import { ChoiceRow, PrimaryButton, SecondaryButton } from './PlanButtons';
import { usePlans } from './PlansContext';
import { KIND_SHORT, STATUS_ICON, STATUS_TEXT, calendarCellLabel, dayCellLabel, progressLine, sessionDurationText } from './presentation';

type Props = {
  /**
   * The runner tapped Start on a session. Convert `session.workout` with
   * toSegments(...) and navigate to the run screen (see the notes file).
   */
  onStartSession: (session: PlanSession, plan: TrainingPlan) => void;
  /** Shown as "Find a plan" when there is no active plan, and after a plan ends. */
  onFindPlan?: () => void;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** The icon for a day: its status if it is a training day, a moon for rest. */
function dayIcon(session: PlanSession | null): IconName {
  if (!session || !isTraining(session)) return 'moon-outline';
  return STATUS_ICON[session.status];
}

/**
 * The plan overview: progress, a week view (seven day cells), a month
 * calendar, and the week's sessions with their actions. Needs a
 * PlansProvider above it. Not tied to navigation.
 */
export default function PlanOverviewScreen({ onStartSession, onFindPlan }: Props) {
  const { activePlan: plan, isLoading, today, markDone, skipSession, undoSession, moveSession, abandonPlan, finishPlan } = usePlans();
  const { large, accessibility: stack } = useTextSize();

  const [view, setView] = useState<'week' | 'month'>('week');
  const [weekIndex, setWeekIndex] = useState(0);
  const [month, setMonth] = useState<{ year: number; month: number }>(() => {
    const parts = parseYmd(today);
    return { year: parts?.year ?? 2026, month: parts?.month ?? 1 };
  });

  // When a plan appears (or a different one), jump to the week and month that hold today.
  const planId = plan?.id;
  useEffect(() => {
    if (!plan) return;
    const where = weekForDate(plan, today);
    setWeekIndex(where.weekIndex);
    const shown = parseYmd(where.state === 'during' ? today : weekStartDate(plan, where.weekIndex));
    if (shown) setMonth({ year: shown.year, month: shown.month });
    // Only when the plan changes: the runner's own browsing shouldn't be reset every minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);

  const dated = useMemo(() => (plan ? allSessions(plan) : []), [plan]);
  const byDate = useMemo(() => new Map(dated.map((d) => [d.date, d] as const)), [dated]);

  if (isLoading) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <ActivityIndicator accessibilityLabel="Loading your plan" />
      </View>
    );
  }

  if (!plan) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={type.display} {...SINGLE_LINE_TITLE}>
          Plan
        </Text>
        <View style={mutedCard}>
          <Text style={type.body}>You are not following a plan at the moment.</Text>
        </View>
        {onFindPlan && <PrimaryButton text="Find a plan" onPress={onFindPlan} />}
      </ScrollView>
    );
  }

  const progress = planProgress(plan, today);
  const lastWeek = plan.weeks.length - 1;
  const shownWeek = Math.min(Math.max(weekIndex, 0), lastWeek);
  const week = plan.weeks[shownWeek];
  const weekStart = weekStartDate(plan, shownWeek);
  const weekDays: { date: Ymd; session: PlanSession | null }[] = Array.from({ length: 7 }, (_, offset) => {
    const date = sessionDate(plan, shownWeek, offset);
    return { date, session: byDate.get(date)?.session ?? null };
  });
  const listed = week.sessions.filter((s) => isTraining(s) || !!s.note);

  const confirmAbandon = () => {
    Alert.alert(`Stop "${plan.name}"?`, 'The plan will move to your plan history. Your saved runs are kept.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Stop plan', style: 'destructive', onPress: () => void abandonPlan() },
    ]);
  };

  const chooseDay = (session: PlanSession) => {
    const buttons = weekDays
      .filter((d) => d.session?.id !== session.id)
      .map((d) => ({
        text: `${formatDayShort(d.date)}${d.session && isTraining(d.session) ? ` (swap with ${sessionTitle(d.session)})` : ''}`,
        onPress: async () => {
          const result = await moveSession(session.id, daysBetween(weekStart, d.date));
          if (!result.ok) Alert.alert("Can't move it there", result.message);
          else if (result.warning) Alert.alert('Moved', result.warning);
        },
      }));
    Alert.alert(`Move ${sessionTitle(session)}`, 'Pick another day in the same week.', [...buttons, { text: 'Cancel', style: 'cancel' as const }]);
  };

  const openWeekOf = (target: DatedSession) => {
    setWeekIndex(target.weekIndex);
    setView('week');
  };

  // ---- Month view data ----
  const rows = monthGrid(month.year, month.month);
  const monthTitle = `${MONTH_NAMES[month.month - 1]} ${month.year}`;
  const firstOfMonth = rows.flat().find((d): d is Ymd => d !== null) as Ymd;
  const lastOfMonth = [...rows.flat()].reverse().find((d): d is Ymd => d !== null) as Ymd;
  const canGoBackMonth = daysBetween(plan.startDate, firstOfMonth) > 0;
  const canGoForwardMonth = daysBetween(lastOfMonth, planEndDate(plan)) > 0;
  const stepMonth = (by: number) =>
    setMonth((m) => {
      const index = m.year * 12 + (m.month - 1) + by;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });
  const monthTraining = dated.filter((d) => isTraining(d.session) && daysBetween(firstOfMonth, d.date) >= 0 && daysBetween(d.date, lastOfMonth) >= 0);

  // The card's words for VoiceOver: commas instead of the "·" dividers.
  const progressSpoken = [
    progressLine(plan, today).replace(/\s*·\s*/g, ', '),
    [
      `${progress.done} of ${progress.total} sessions done (${progress.percentDone}%)`,
      ...(progress.skipped > 0 ? [`${progress.skipped} skipped`] : []),
      ...(progress.streak > 1 ? [`${progress.streak} in a row`] : []),
    ].join(', '),
    ...(plan.targetCadence !== undefined ? [`Cadence: from ${plan.baseCadence} towards ${plan.targetCadence} steps per minute`] : []),
  ].join('. ');

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {/* ---- Progress header ---- */}
      <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
        {plan.name}
      </Text>
      <View style={styles.card} accessible accessibilityRole="text" accessibilityLabel={progressSpoken}>
        <Text style={type.headline}>{progressLine(plan, today)}</Text>
        <View style={styles.progressTrack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.progressFill, { width: `${progress.percentDone}%` }]} />
        </View>
        <Text style={type.body}>
          {progress.done} of {progress.total} sessions done ({progress.percentDone}%)
          {progress.skipped > 0 ? ` · ${progress.skipped} skipped` : ''}
          {progress.streak > 1 ? ` · ${progress.streak} in a row` : ''}
        </Text>
        {plan.targetCadence !== undefined && (
          <Text style={type.caption}>
            Cadence: from {plan.baseCadence} towards {plan.targetCadence} steps per minute.
          </Text>
        )}
      </View>

      {(progress.state === 'complete' || progress.state === 'ended') && (
        <View style={styles.card}>
          <Text accessibilityRole="header" style={type.title}>
            {progress.state === 'complete' ? 'Plan complete' : 'The plan has ended'}
          </Text>
          <Text style={type.body}>
            {progress.state === 'complete'
              ? 'Every session is accounted for. Nicely done.'
              : 'The last week has passed. You can still mark sessions, or wrap the plan up.'}
          </Text>
          <PrimaryButton text="Finish plan" label="Finish plan and move it to your history" onPress={() => void finishPlan()} />
        </View>
      )}

      <ChoiceRow
        label="View"
        stack={stack}
        value={view}
        onChange={setView}
        options={[
          { value: 'week', text: 'Week' },
          { value: 'month', text: 'Month' },
        ]}
      />

      {view === 'week' ? (
        <>
          {/* ---- Week view ---- */}
          <View style={[styles.navRow, large && styles.navRowStacked]}>
            <SecondaryButton text="Previous" icon="chevron-back" label="Previous week" disabled={shownWeek === 0} onPress={() => setWeekIndex(shownWeek - 1)} />
            <View style={styles.navTitle}>
              <Text accessibilityRole="header" style={[type.title, styles.centerText]}>
                Week {shownWeek + 1} of {plan.weeks.length}
              </Text>
              <Text style={[type.caption, styles.centerText]}>
                {formatDayShort(weekStart)} to {formatDayShort(sessionDate(plan, shownWeek, 6))}
              </Text>
            </View>
            <SecondaryButton text="Next" icon="chevron-forward" label="Next week" disabled={shownWeek === lastWeek} onPress={() => setWeekIndex(shownWeek + 1)} />
          </View>
          {!!week.focus && <Text style={type.body}>{week.focus}</Text>}

          {/* Seven cells side by side; at large text sizes they become a list so nothing is squeezed. */}
          <View style={large ? styles.dayList : styles.dayRow}>
            {weekDays.map(({ date, session }) => {
              const isToday = date === today;
              const statusWord = session && isTraining(session) && session.status !== 'planned' ? STATUS_TEXT[session.status] : '';
              const kindWord = session ? KIND_SHORT[session.kind] : '';
              if (large) {
                return (
                  <View key={date} accessible accessibilityRole="text" accessibilityLabel={dayCellLabel(date, session, today)} style={[styles.dayListRow, isToday && styles.today]}>
                    <Ionicons name={dayIcon(session)} size={20} color={colors.text} />
                    <Text style={[type.headline, styles.dayListText]}>
                      {isToday ? 'Today, ' : ''}
                      {weekdayName(date)}: {session ? sessionTitle(session) : 'Nothing planned'}
                      {session && sessionDurationText(session) ? `, ${sessionDurationText(session)}` : ''}
                      {statusWord ? ` · ${statusWord}` : ''}
                    </Text>
                  </View>
                );
              }
              return (
                <View key={date} accessible accessibilityRole="text" accessibilityLabel={dayCellLabel(date, session, today)} style={[styles.dayCell, isToday && styles.today]}>
                  <Text style={[styles.dayCellTop, isToday && styles.bold]} maxFontSizeMultiplier={1.3}>
                    {WEEKDAY_SHORT[weekdayIndex(date)]}
                  </Text>
                  <Ionicons name={dayIcon(session)} size={18} color={colors.text} />
                  <Text style={styles.dayCellKind} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
                    {kindWord}
                  </Text>
                  <Text style={styles.dayCellStatus} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
                    {statusWord || (isToday ? 'Today' : ' ')}
                  </Text>
                </View>
              );
            })}
          </View>

          {/* ---- The week's sessions ---- */}
          <Text accessibilityRole="header" style={type.overline}>
            This week's sessions
          </Text>
          {listed.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              date={sessionDate(plan, shownWeek, session.dayOffset)}
              today={today}
              stack={stack}
              onStart={() => onStartSession(session, plan)}
              onDone={() => void markDone(session.id)}
              onSkip={() => void skipSession(session.id)}
              onUndo={() => void undoSession(session.id)}
              onMove={() => chooseDay(session)}
            />
          ))}
        </>
      ) : (
        <>
          {/* ---- Month view ---- */}
          <View style={[styles.navRow, large && styles.navRowStacked]}>
            <SecondaryButton text="Previous" icon="chevron-back" label="Previous month" disabled={!canGoBackMonth} onPress={() => stepMonth(-1)} />
            <View style={styles.navTitle}>
              <Text accessibilityRole="header" style={[type.title, styles.centerText]}>
                {monthTitle}
              </Text>
            </View>
            <SecondaryButton text="Next" icon="chevron-forward" label="Next month" disabled={!canGoForwardMonth} onPress={() => stepMonth(1)} />
          </View>

          {large ? (
            // Large text: the grid would be unreadable, so the month becomes a list of its sessions.
            <View style={styles.dayList}>
              {monthTraining.length === 0 && <Text style={type.body}>No sessions this month.</Text>}
              {monthTraining.map((d) => (
                <Pressable
                  key={d.session.id}
                  accessibilityRole="button"
                  accessibilityLabel={calendarCellLabel(d.date, d.session, today)}
                  accessibilityHint="Shows this week"
                  onPress={() => openWeekOf(d)}
                  style={({ pressed }) => [styles.dayListRow, d.date === today && styles.today, pressed && styles.pressed]}
                >
                  <Ionicons name={dayIcon(d.session)} size={20} color={colors.text} />
                  <Text style={[type.headline, styles.dayListText]}>
                    {formatDayShort(d.date)}: {sessionTitle(d.session)}
                    {d.session.status !== 'planned' ? ` · ${STATUS_TEXT[d.session.status]}` : ''}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <View style={styles.monthGrid}>
              <View style={styles.monthRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {WEEKDAY_NAMES.map((name) => (
                  <Text key={name} style={styles.monthHead} maxFontSizeMultiplier={1.3}>
                    {name.slice(0, 1)}
                  </Text>
                ))}
              </View>
              {rows.map((row, rowIndex) => (
                <View key={rowIndex} style={styles.monthRow}>
                  {row.map((date, col) => {
                    if (!date) return <View key={`blank-${col}`} style={styles.monthCell} />;
                    const entry = byDate.get(date) ?? null;
                    const training = entry && isTraining(entry.session) ? entry : null;
                    const isToday = date === today;
                    const dayNumber = parseYmd(date)?.day ?? '';
                    if (!entry) {
                      return (
                        <View key={date} accessible accessibilityRole="text" accessibilityLabel={`${calendarCellLabel(date, null, today)}, outside the plan`} style={[styles.monthCell, isToday && styles.today]}>
                          <Text style={[styles.monthDay, styles.muted]} maxFontSizeMultiplier={1.3}>
                            {dayNumber}
                          </Text>
                        </View>
                      );
                    }
                    return (
                      <Pressable
                        key={date}
                        accessibilityRole="button"
                        accessibilityLabel={calendarCellLabel(date, entry.session, today)}
                        accessibilityHint="Shows this week"
                        onPress={() => openWeekOf(entry)}
                        style={({ pressed }) => [styles.monthCell, styles.monthCellInPlan, isToday && styles.today, pressed && styles.pressed]}
                      >
                        <Text style={[styles.monthDay, isToday && styles.bold]} maxFontSizeMultiplier={1.3}>
                          {dayNumber}
                        </Text>
                        {training ? (
                          <>
                            <Ionicons name={STATUS_ICON[training.session.status]} size={14} color={colors.text} />
                            <Text style={styles.monthKind} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
                              {KIND_SHORT[training.session.kind]}
                            </Text>
                          </>
                        ) : (
                          <Text style={[styles.monthKind, styles.muted]} maxFontSizeMultiplier={1.3}>
                            Rest
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
              <Text style={type.caption}>A tick means done, a crossed circle skipped, an empty circle still to do. Tap a day to see its week.</Text>
            </View>
          )}
        </>
      )}

      <View style={mutedCard}>
        <Text style={type.caption}>{PLAN_DISCLAIMER}</Text>
      </View>
      <SecondaryButton text="Stop this plan" icon="close-circle-outline" danger onPress={confirmAbandon} />
    </ScrollView>
  );
}

function SessionCard({
  session,
  date,
  today,
  stack,
  onStart,
  onDone,
  onSkip,
  onUndo,
  onMove,
}: {
  session: PlanSession;
  date: Ymd;
  today: Ymd;
  stack: boolean;
  onStart: () => void;
  onDone: () => void;
  onSkip: () => void;
  onUndo: () => void;
  onMove: () => void;
}) {
  const title = sessionTitle(session);
  const training = isTraining(session);
  const duration = sessionDurationText(session);
  const isToday = date === today;
  const missed = training && session.status === 'planned' && daysBetween(date, today) > 0;
  const statusText = !training ? '' : missed ? 'Missed' : STATUS_TEXT[session.status];
  const when = `${isToday ? 'Today · ' : ''}${formatDayShort(date)}`;

  return (
    <View style={[styles.card, isToday && styles.today]}>
      <View accessible accessibilityRole="text" accessibilityLabel={[dayCellLabel(date, session, today), session.workout?.description, session.workout ? `Shape: ${summariseShape(session.workout, 'km')}` : null].filter(Boolean).join('. ')}>
        <Text style={type.overline}>{when}</Text>
        <Text style={type.title}>{title}</Text>
        {training && (
          <View style={styles.statusRow}>
            <Ionicons name={missed ? 'alert-circle-outline' : STATUS_ICON[session.status]} size={18} color={colors.text} />
            <Text style={type.headline}>
              {statusText}
              {duration ? ` · ${duration}` : ''}
            </Text>
          </View>
        )}
        {!!session.workout?.description && <Text style={[type.body, styles.gapTop]}>{session.workout.description}</Text>}
        {!!session.note && <Text style={[type.body, styles.gapTop]}>{session.note}</Text>}
        {session.workout && (
          <>
            <View style={styles.strip}>
              <WorkoutStepStrip workout={session.workout} units="km" decorative />
            </View>
            {/* The strip's text alternative, shown to everyone. */}
            <Text style={type.caption}>{summariseShape(session.workout, 'km')}</Text>
          </>
        )}
      </View>

      {training && (
        <View style={[styles.actions, stack && styles.actionsStacked]}>
          {session.status === 'planned' ? (
            <>
              {session.workout && <PrimaryButton text="Start" label={`Start ${title}`} onPress={onStart} grow={!stack} />}
              <SecondaryButton text="Mark done" icon="checkmark" label={`Mark ${title} as done`} onPress={onDone} />
              <SecondaryButton text="Skip" icon="close" label={`Skip ${title}`} onPress={onSkip} />
              <SecondaryButton text="Move" icon="swap-horizontal" label={`Move ${title} to another day`} onPress={onMove} />
            </>
          ) : (
            <SecondaryButton text="Undo" icon="arrow-undo" label={`Undo: put ${title} back to to-do`} onPress={onUndo} />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: space.xl, paddingBottom: space.xxl * 2, gap: space.md },
  card: { ...card, gap: space.sm },
  progressTrack: { height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: radius.pill, backgroundColor: colors.accentText },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  navRowStacked: { flexDirection: 'column', alignItems: 'stretch' },
  navTitle: { flexGrow: 1, flexShrink: 1 },
  centerText: { textAlign: 'center' },
  dayRow: { flexDirection: 'row', gap: space.xs },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: space.sm,
    paddingHorizontal: 2,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  dayCellTop: { fontSize: 12, color: colors.textMuted },
  dayCellKind: { fontSize: 11, fontWeight: '600', color: colors.text },
  dayCellStatus: { fontSize: 11, color: colors.textMuted },
  // Today is marked by a thicker border and the word "Today", not by colour alone.
  today: { borderWidth: 2, borderColor: colors.text, backgroundColor: colors.accentSurface },
  bold: { fontWeight: '800', color: colors.text },
  dayList: { gap: space.sm },
  dayListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: TOUCH_TARGET,
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  dayListText: { flex: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  gapTop: { marginTop: space.xs },
  strip: { marginTop: space.md, marginBottom: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  actionsStacked: { flexDirection: 'column', alignItems: 'stretch' },
  monthGrid: { gap: space.xs },
  monthRow: { flexDirection: 'row', gap: space.xs },
  monthHead: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '700', color: colors.textMuted },
  monthCell: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 1, borderRadius: radius.sm, borderWidth: 1, borderColor: 'transparent' },
  monthCellInPlan: { borderColor: colors.border, backgroundColor: colors.surface },
  monthDay: { fontSize: 13, color: colors.text },
  monthKind: { fontSize: 9, color: colors.text },
  muted: { color: colors.textMuted },
  pressed: { opacity: 0.6 },
});
