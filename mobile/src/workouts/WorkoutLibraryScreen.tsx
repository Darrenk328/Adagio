import React, { useCallback } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, mutedCard, primaryButton, radius, space, TOUCH_TARGET, type } from '../theme/design';
import { SINGLE_LINE_TITLE, useTextSize } from '../theme/useTextSize';
import {
  estimateTotalSeconds,
  expandSteps,
  formatDistance,
  formatDurationShort,
  formatDurationSpoken,
  hasDistanceSteps,
  summariseShape,
  totalDistance,
  type DistanceUnits,
  type StructuredWorkout,
} from './model';
import { WorkoutSaveError } from './serialisation';
import { useWorkoutLibrary } from './WorkoutLibraryContext';
import WorkoutStepStrip from './WorkoutStepStrip';

type Props = {
  /** The runner tapped Start. Use toSegments(workout, …) to hand it to the run screen. */
  onStart: (workout: StructuredWorkout) => void;
  /** Open the editor for this saved workout (also called with the new copy after duplicating). */
  onEdit: (workoutId: string) => void;
  /** Open the editor with a blank workout. */
  onNew: () => void;
  /** Miles or kilometres for distance steps. */
  units?: DistanceUnits;
  /** The runner's easy pace in seconds per km, to estimate the time of distance steps. */
  paceSecPerKm?: number;
};

/** A change to the library didn't happen (library full, or the file couldn't be written). */
function showSaveError(err: unknown) {
  Alert.alert("Couldn't save", err instanceof WorkoutSaveError ? err.message : 'Something went wrong. Please try again.');
}

/**
 * The workout library: every workout as a card with its name, description,
 * total time and a small picture of its shape. Needs a WorkoutLibraryProvider
 * above it. Not tied to navigation: everything it does goes out through
 * the callbacks.
 */
export default function WorkoutLibraryScreen({ onStart, onEdit, onNew, units = 'mi', paceSecPerKm }: Props) {
  const { workouts, isLoading, duplicate, deleteWorkout } = useWorkoutLibrary();
  const { accessibility: stack } = useTextSize();

  const confirmDelete = useCallback(
    (workout: StructuredWorkout) => {
      Alert.alert(`Delete "${workout.name}"?`, "This workout will be removed from your library. This can't be undone.", [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void deleteWorkout(workout.id).catch(showSaveError) },
      ]);
    },
    [deleteWorkout],
  );

  const duplicateAndEdit = useCallback(
    async (workout: StructuredWorkout) => {
      try {
        const copy = await duplicate(workout.id);
        if (copy) onEdit(copy.id);
      } catch (err) {
        showSaveError(err);
      }
    },
    [duplicate, onEdit],
  );

  const renderItem = ({ item }: { item: StructuredWorkout }) => (
    <WorkoutCard
      workout={item}
      units={units}
      paceSecPerKm={paceSecPerKm}
      stack={stack}
      onStart={() => onStart(item)}
      onEdit={() => onEdit(item.id)}
      onDuplicate={() => void duplicateAndEdit(item)}
      onDelete={() => confirmDelete(item)}
    />
  );

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={workouts}
      keyExtractor={(w) => w.id}
      renderItem={renderItem}
      ListHeaderComponent={
        <View style={styles.header}>
          <Text accessibilityRole="header" style={type.display} {...SINGLE_LINE_TITLE}>
            Workouts
          </Text>
          <Text style={[type.caption, styles.intro]}>
            Step-by-step sessions with a cadence target for each part. Sample targets are set from your usual cadence.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Opens the workout editor"
            onPress={onNew}
            style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
          >
            <Ionicons name="add" size={20} color={colors.text} />
            <Text style={type.headline}>New workout</Text>
          </Pressable>
          {isLoading && <ActivityIndicator accessibilityLabel="Loading your workouts" style={styles.loading} />}
        </View>
      }
      ListEmptyComponent={
        <View style={mutedCard}>
          <Text style={type.body}>No workouts yet. Tap New workout to build one.</Text>
        </View>
      }
    />
  );
}

function WorkoutCard({
  workout,
  units,
  paceSecPerKm,
  stack,
  onStart,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  workout: StructuredWorkout;
  units: DistanceUnits;
  paceSecPerKm?: number;
  stack: boolean;
  onStart: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const builtIn = !!workout.builtIn;
  const stepCount = expandSteps(workout).length;
  const totalSec = estimateTotalSeconds(workout, paceSecPerKm);
  const estimated = hasDistanceSteps(workout);
  const distance = totalDistance(workout);
  const shape = summariseShape(workout, units);

  const meta = [
    `${estimated ? 'About ' : ''}${formatDurationShort(totalSec)}`,
    distance.allKnown ? formatDistance(distance.knownMeters, units) : null,
    `${stepCount} step${stepCount === 1 ? '' : 's'}`,
    builtIn ? 'Sample' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // One VoiceOver element for the card's words. The Start / Edit / Copy /
  // Delete buttons below it are separate elements, so the card itself is
  // plain text (no custom actions: they would offer every job twice).
  const a11yLabel = [
    workout.name,
    builtIn ? 'sample workout' : null,
    workout.description,
    `${estimated ? 'About ' : ''}${formatDurationSpoken(totalSec)}`,
    `${stepCount} step${stepCount === 1 ? '' : 's'}`,
    `Shape: ${shape}`,
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <View style={styles.card}>
      <View accessible accessibilityLabel={a11yLabel}>
        <Text style={type.title}>{workout.name}</Text>
        {!!workout.description && <Text style={[type.body, styles.description]}>{workout.description}</Text>}
        <Text style={[type.caption, styles.meta]}>{meta}</Text>
        <View style={styles.strip}>
          <WorkoutStepStrip workout={workout} units={units} paceSecPerKm={paceSecPerKm} decorative />
        </View>
        {/* The strip's text alternative, shown to everyone (not just VoiceOver). */}
        <Text style={type.caption}>{shape}</Text>
      </View>

      <View style={[styles.actions, stack && styles.actionsStacked]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Start ${workout.name}`}
          onPress={onStart}
          style={({ pressed }) => [styles.startButton, !stack && styles.grow, pressed && styles.pressed]}
        >
          <Text style={styles.startText}>Start</Text>
        </Pressable>
        {builtIn ? (
          <SecondaryButton icon="copy-outline" text="Duplicate" label={`Duplicate ${workout.name} to edit it`} onPress={onDuplicate} />
        ) : (
          <>
            <SecondaryButton icon="create-outline" text="Edit" label={`Edit ${workout.name}`} onPress={onEdit} />
            <SecondaryButton icon="copy-outline" text="Copy" label={`Duplicate ${workout.name}`} onPress={onDuplicate} />
            <SecondaryButton icon="trash-outline" text="Delete" label={`Delete ${workout.name}`} onPress={onDelete} danger />
          </>
        )}
      </View>
    </View>
  );
}

function SecondaryButton({
  icon,
  text,
  label,
  onPress,
  danger,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  text: string;
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const tint = danger ? colors.danger : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
      <Ionicons name={icon} size={18} color={tint} />
      <Text style={[type.headline, { color: tint }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.xl, paddingBottom: space.xxl * 2, gap: space.md },
  header: { gap: space.sm, marginBottom: space.sm },
  intro: { marginBottom: space.xs },
  loading: { marginTop: space.sm },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  card: { ...card, gap: space.md },
  description: { marginTop: space.xs },
  meta: { marginTop: space.xs },
  strip: { marginTop: space.md, marginBottom: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  actionsStacked: { flexDirection: 'column', alignItems: 'stretch' },
  grow: { flexGrow: 1 },
  startButton: { ...primaryButton, minHeight: TOUCH_TARGET, paddingVertical: space.md },
  startText: { fontSize: 16, fontWeight: '700', color: colors.primaryText },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  pressed: { opacity: 0.6 },
});
