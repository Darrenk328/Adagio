import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppSwitch from '../components/AppSwitch';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import { colors } from '../theme/colors';
import { card, mutedCard, primaryButton, radius, space, TOUCH_TARGET, type } from '../theme/design';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { announce, HIDDEN_FROM_VOICEOVER } from '../utils/useAnnounce';
import { formatDuration, parseDurationString } from '../utils/duration';
import {
  addStep,
  canMove,
  deleteItem,
  distanceInputText,
  duplicateItem,
  isDirty,
  moveItem,
  newStep,
  newWorkout,
  parseCadenceInput,
  parseDistanceInput,
  setRepeatTimes,
  unwrapRepeat,
  updateStep,
  wrapInRepeat,
} from './editorOps';
import {
  KIND_NAME,
  LIMITS,
  cadenceUnit,
  estimateTotalSeconds,
  expandSteps,
  formatDurationShort,
  hasDistanceSteps,
  isRepeatBlock,
  validateWorkout,
  type DistanceUnits,
  type RepeatBlock,
  type Sport,
  type StepKind,
  type StructuredWorkout,
  type ValidationIssue,
  type WorkoutItem,
  type WorkoutStep,
} from './model';
import { duplicateWorkout, WorkoutSaveError } from './serialisation';
import { useWorkoutLibrary } from './WorkoutLibraryContext';

type Props = {
  /** The workout to edit. Leave out for a new workout. A built-in opens as an unsaved copy. */
  workoutId?: string;
  /** Sport for a NEW workout (existing workouts keep theirs). */
  sport?: Sport;
  /** Miles or kilometres for distance steps. */
  units?: DistanceUnits;
  /** Called when the editor should close: the saved workout, or null if the runner cancelled. */
  onDone: (saved: StructuredWorkout | null) => void;
};

const DONE_BAR = 'workout-editor-done';
const KINDS: StepKind[] = ['warmup', 'work', 'recovery', 'cooldown'];

/** Where a step or repeat block sits, for VoiceOver: "Step 2 of 5", "Step 1 of 2 in the repeat". */
function placeOf(items: WorkoutItem[], id: string): string | null {
  const top = items.findIndex((item) => item.id === id);
  if (top >= 0) return `${isRepeatBlock(items[top]) ? 'Repeat block. Position' : 'Step'} ${top + 1} of ${items.length}`;
  for (const item of items) {
    if (!isRepeatBlock(item)) continue;
    const inner = item.steps.findIndex((s) => s.id === id);
    if (inner >= 0) return `Step ${inner + 1} of ${item.steps.length} in the repeat`;
  }
  return null;
}

/** A problem's message with the short units said in full, for VoiceOver. */
function spokenIssue(message: string): string {
  return message.replace(/\bspm\b/g, 'steps per minute').replace(/\brpm\b/g, 'revolutions per minute');
}

/**
 * A simple workout editor: name, a list of steps, and "Repeat ×N" blocks.
 * Needs a WorkoutLibraryProvider above it (it loads and saves through it).
 * Not tied to navigation: it only calls onDone.
 */
export default function WorkoutEditorScreen({ workoutId, sport = 'run', units = 'mi', onDone }: Props) {
  const library = useWorkoutLibrary();
  // Wait for the saved workouts to load, or an id for one of them wouldn't be found yet.
  if (library.isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator accessibilityLabel="Loading workout" />
      </View>
    );
  }
  return <Editor key={workoutId ?? 'new'} workoutId={workoutId} sport={sport} units={units} onDone={onDone} />;
}

function Editor({ workoutId, sport, units, onDone }: Required<Omit<Props, 'workoutId'>> & { workoutId?: string }) {
  const { getWorkout, saveWorkout, baseCadence, workouts } = useWorkoutLibrary();
  const { accessibility: stack } = useTextSize();

  // Worked out once, when the editor opens.
  const [initial] = useState<StructuredWorkout>(() => {
    const existing = workoutId ? getWorkout(workoutId) : undefined;
    if (!existing) return newWorkout(sport, sport === 'bike' ? 90 : baseCadence);
    if (existing.builtIn) return duplicateWorkout(existing, workouts.map((w) => w.name));
    return existing;
  });
  const isNew = !workoutId || !getWorkout(workoutId) || !!getWorkout(workoutId)?.builtIn;
  const [draft, setDraft] = useState<StructuredWorkout>(initial);
  // Problems are shown only after the first Save attempt, so a half-built
  // workout isn't covered in red while the runner is still typing.
  const [showIssues, setShowIssues] = useState(false);
  const [saving, setSaving] = useState(false);

  const validation = useMemo(() => validateWorkout(draft), [draft]);
  const issuesFor = (itemId?: string, field?: ValidationIssue['field']) =>
    showIssues ? validation.issues.filter((i) => i.itemId === itemId && (!field || i.field === field)) : [];

  const setItems = (change: (items: WorkoutItem[]) => WorkoutItem[]) => setDraft((d) => ({ ...d, steps: change(d.steps) }));
  const unit = cadenceUnit(draft.sport);
  const stepBase = draft.sport === 'bike' ? 90 : baseCadence;
  const totalSec = estimateTotalSeconds(draft);
  const stepCount = expandSteps(draft).length;

  const handleSave = async () => {
    if (!validation.ok) {
      setShowIssues(true);
      const n = validation.issues.length;
      // VoiceOver: the "Fix" notes are hard to find by swiping, so once the
      // alert is closed (and VoiceOver has settled) say the first one and where it is.
      const first = validation.issues[0];
      const where = first.itemId ? placeOf(draft.steps, first.itemId) : null;
      const spoken = `First thing to fix. ${where ? `${where}. ` : ''}${spokenIssue(first.message)}`;
      Alert.alert(
        'Almost there',
        `${n === 1 ? 'One thing needs' : `${n} things need`} fixing before this workout can be saved. Look for the notes marked "Fix".`,
        [{ text: 'OK', onPress: () => void setTimeout(() => announce(spoken), 800) }],
      );
      return;
    }
    setSaving(true);
    try {
      const saved = await saveWorkout({ ...draft, name: draft.name.trim(), description: draft.description.trim() });
      onDone(saved);
    } catch (err) {
      // Nothing was saved (library full, or the file couldn't be written): stay here with the draft intact.
      Alert.alert("Couldn't save this workout", err instanceof WorkoutSaveError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    if (!isDirty(initial, draft)) {
      onDone(null);
      return;
    }
    Alert.alert('Discard changes?', "Your changes to this workout haven't been saved.", [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => onDone(null) },
    ]);
  };

  // Moving a card gives no other feedback to VoiceOver, so say where it went.
  const moveAndSay = (id: string, direction: -1 | 1) => {
    const place = placeOf(moveItem(draft.steps, id, direction), id);
    setItems((items) => moveItem(items, id, direction));
    if (place) announce(`Moved ${direction < 0 ? 'up' : 'down'}. ${place}.`);
  };

  const stepCard = (step: WorkoutStep, inRepeat: boolean) => {
    const move = canMove(draft.steps, step.id);
    return (
      <StepCard
        key={step.id}
        step={step}
        unit={unit}
        units={units}
        stack={stack}
        nested={inRepeat}
        defaultCadence={stepBase}
        issues={issuesFor(step.id)}
        canMoveUp={move.up}
        canMoveDown={move.down}
        onChange={(patch) => setItems((items) => updateStep(items, step.id, patch))}
        onMoveUp={() => moveAndSay(step.id, -1)}
        onMoveDown={() => moveAndSay(step.id, 1)}
        onDuplicate={() => setItems((items) => duplicateItem(items, step.id))}
        onDelete={() => setItems((items) => deleteItem(items, step.id))}
        onRepeat={inRepeat ? undefined : () => setItems((items) => wrapInRepeat(items, step.id))}
      />
    );
  };

  return (
    <View style={styles.screen}>
      <KeyboardDoneBar nativeID={DONE_BAR} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        // Scroll the field being edited above the keyboard.
        automaticallyAdjustKeyboardInsets
      >
        <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
          {isNew ? 'New workout' : 'Edit workout'}
        </Text>

        <View style={styles.field}>
          <Text style={type.overline} {...HIDDEN_FROM_VOICEOVER}>
            Name
          </Text>
          <TextInput
            inputAccessoryViewID={DONE_BAR}
            accessibilityLabel="Workout name"
            style={styles.input}
            value={draft.name}
            onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
            placeholder="e.g. Tuesday intervals"
            placeholderTextColor={colors.textMuted}
            maxLength={LIMITS.maxNameLength}
            returnKeyType="done"
          />
          <IssueList issues={issuesFor(undefined, 'name')} />
        </View>

        <View style={styles.field}>
          <Text style={type.overline} {...HIDDEN_FROM_VOICEOVER}>
            Description (optional)
          </Text>
          <TextInput
            inputAccessoryViewID={DONE_BAR}
            accessibilityLabel="Workout description, optional"
            style={styles.input}
            value={draft.description}
            onChangeText={(description) => setDraft((d) => ({ ...d, description }))}
            placeholder="One line about this workout"
            placeholderTextColor={colors.textMuted}
            maxLength={140}
            returnKeyType="done"
          />
        </View>

        <Text accessibilityRole="header" style={[type.title, styles.sectionTitle]}>
          Steps
        </Text>
        <Text style={type.caption}>
          {stepCount} step{stepCount === 1 ? '' : 's'} · {hasDistanceSteps(draft) ? 'about ' : ''}
          {formatDurationShort(totalSec)} total
        </Text>
        {hasDistanceSteps(draft) && (
          <View style={mutedCard}>
            <Text style={type.caption}>
              Steps measured by distance can be saved, but Adagio can only run timed steps for now.
            </Text>
          </View>
        )}
        <IssueList issues={issuesFor(undefined, 'steps')} />

        {draft.steps.map((item) =>
          isRepeatBlock(item) ? (
            <RepeatCard
              key={item.id}
              block={item}
              stack={stack}
              issues={issuesFor(item.id)}
              move={canMove(draft.steps, item.id)}
              onTimes={(times) => setItems((items) => setRepeatTimes(items, item.id, times))}
              onMoveUp={() => moveAndSay(item.id, -1)}
              onMoveDown={() => moveAndSay(item.id, 1)}
              onDuplicate={() => setItems((items) => duplicateItem(items, item.id))}
              onUngroup={() => setItems((items) => unwrapRepeat(items, item.id))}
              onDelete={() => setItems((items) => deleteItem(items, item.id))}
              onAddStep={() => setItems((items) => addStep(items, newStep('work', stepBase), item.id))}
            >
              {item.steps.map((s) => stepCard(s, true))}
            </RepeatCard>
          ) : (
            stepCard(item, false)
          ),
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => setItems((items) => addStep(items, newStep('work', stepBase)))}
          style={({ pressed }) => [styles.outlineButton, pressed && styles.pressed]}
        >
          <Ionicons name="add" size={20} color={colors.text} />
          <Text style={type.headline}>Add step</Text>
        </Pressable>

        <View style={[styles.footer, stack && styles.column]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: saving, busy: saving }}
            disabled={saving}
            onPress={() => void handleSave()}
            style={({ pressed }) => [primaryButton, !stack && styles.grow, (pressed || saving) && styles.pressed]}
          >
            <Text style={styles.primaryText}>Save workout</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={handleCancel} style={({ pressed }) => [styles.outlineButton, styles.cancel, pressed && styles.pressed]}>
            <Text style={type.headline}>Cancel</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

/** Inline problems. The word "Fix" and an icon mark them, not just the red colour. */
function IssueList({ issues }: { issues: ValidationIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <View accessibilityLiveRegion="polite">
      {issues.map((issue, i) => (
        <View key={`${issue.field}-${i}`} style={styles.issueRow}>
          <Ionicons name="alert-circle" size={16} color={colors.danger} />
          <Text style={styles.issueText} accessibilityLabel={`Fix: ${spokenIssue(issue.message)}`}>
            Fix: {issue.message}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** A row of choices where exactly one is picked (VoiceOver: radio buttons). */
function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  stack,
}: {
  label: string;
  options: { value: T; text: string }[];
  value: T;
  onChange: (value: T) => void;
  stack: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.choiceRow, stack && styles.column]}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked }}
            accessibilityLabel={`${label}: ${option.text}`}
            onPress={() => onChange(option.value)}
            style={[styles.choice, checked && styles.choiceChecked]}
          >
            {/* The tick shows the choice without relying on colour. */}
            {checked && <Ionicons name="checkmark" size={16} color={colors.text} />}
            <Text style={[styles.choiceText, checked && styles.choiceTextChecked]}>{option.text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function IconButton({
  icon,
  label,
  onPress,
  disabled,
  danger,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={20} color={disabled ? colors.border : danger ? colors.danger : colors.textMuted} />
    </Pressable>
  );
}

/**
 * The time or distance field. Each keystroke that reads as a real value is
 * saved straight away (so tapping Save with the keyboard still open loses
 * nothing); on leaving the field the text is tidied back to the saved value.
 */
function LengthField({ step, units, onChange }: { step: WorkoutStep; units: DistanceUnits; onChange: (patch: Partial<WorkoutStep>) => void }) {
  const isTime = step.duration.type === 'time';
  const canonical = step.duration.type === 'time' ? formatDuration(Math.round(step.duration.seconds)) : distanceInputText(step.duration.meters, units);
  const [text, setText] = useState(canonical);
  const unitName = units === 'mi' ? 'miles' : 'kilometres';
  return (
    <View style={styles.inputGroup}>
      <Text style={type.caption} {...HIDDEN_FROM_VOICEOVER}>
        {isTime ? 'Time (min:sec)' : `Distance (${units})`}
      </Text>
      <TextInput
        inputAccessoryViewID={DONE_BAR}
        accessibilityLabel={isTime ? 'Step time, minutes and seconds' : `Step distance in ${unitName}`}
        style={styles.smallInput}
        value={text}
        onChangeText={(next) => {
          setText(next);
          if (isTime) {
            const seconds = parseDurationString(next);
            if (seconds !== null) onChange({ duration: { type: 'time', seconds } });
          } else {
            const meters = parseDistanceInput(next, units);
            if (meters !== null) onChange({ duration: { type: 'distance', meters } });
          }
        }}
        onBlur={() => setText(canonical)}
        keyboardType={isTime ? 'numbers-and-punctuation' : 'decimal-pad'}
        placeholder={isTime ? 'mm:ss' : units === 'mi' ? '0.25' : '0.4'}
        placeholderTextColor={colors.textMuted}
      />
    </View>
  );
}

function CadenceField({ step, unit, onChange }: { step: WorkoutStep; unit: string; onChange: (patch: Partial<WorkoutStep>) => void }) {
  const canonical = step.cadenceTarget === null ? '' : String(Math.round(step.cadenceTarget));
  const [text, setText] = useState(canonical);
  return (
    <View style={styles.inputGroup}>
      <Text style={type.caption} {...HIDDEN_FROM_VOICEOVER}>
        Target ({unit})
      </Text>
      <TextInput
        inputAccessoryViewID={DONE_BAR}
        accessibilityLabel={`Step cadence target, ${unit === 'rpm' ? 'revolutions per minute' : 'steps per minute'}`}
        style={styles.smallInput}
        value={text}
        onChangeText={(next) => {
          setText(next);
          const value = parseCadenceInput(next);
          if (value !== null) onChange({ cadenceTarget: value });
        }}
        onBlur={() => setText(canonical)}
        keyboardType="number-pad"
        maxLength={3}
      />
    </View>
  );
}

function StepCard({
  step,
  unit,
  units,
  stack,
  nested,
  defaultCadence,
  issues,
  canMoveUp,
  canMoveDown,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
  onRepeat,
}: {
  step: WorkoutStep;
  unit: string;
  units: DistanceUnits;
  stack: boolean;
  nested: boolean;
  defaultCadence: number;
  issues: ValidationIssue[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  onChange: (patch: Partial<WorkoutStep>) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Missing for steps already inside a repeat. */
  onRepeat?: () => void;
}) {
  const name = step.label?.trim() || KIND_NAME[step.kind];
  const hasTarget = step.cadenceTarget !== null;
  return (
    <View style={[styles.stepCard, nested && styles.stepCardNested]}>
      <Choice
        label="Step type"
        stack={stack}
        value={step.kind}
        onChange={(kind) => onChange({ kind })}
        options={KINDS.map((kind) => ({ value: kind, text: KIND_NAME[kind] }))}
      />

      <TextInput
        inputAccessoryViewID={DONE_BAR}
        accessibilityLabel="Step name, optional"
        style={styles.labelInput}
        value={step.label ?? ''}
        onChangeText={(label) => onChange({ label: label || undefined })}
        placeholder={`Name (optional): ${KIND_NAME[step.kind]}`}
        placeholderTextColor={colors.textMuted}
        maxLength={30}
        returnKeyType="done"
      />

      <Choice
        label="Measure by"
        stack={stack}
        value={step.duration.type}
        onChange={(next) => {
          if (next === step.duration.type) return;
          // Sensible starting values: 1 minute, or one lap of a track (a quarter mile for mile users).
          onChange({ duration: next === 'time' ? { type: 'time', seconds: 60 } : { type: 'distance', meters: units === 'mi' ? 402 : 400 } });
        }}
        options={[
          { value: 'time', text: 'Time' },
          { value: 'distance', text: 'Distance' },
        ]}
      />

      <View style={[styles.inputRow, stack && styles.column]}>
        {/* Keyed by type so the text starts fresh when switching time <-> distance. */}
        <LengthField key={step.duration.type} step={step} units={units} onChange={onChange} />
        {hasTarget && <CadenceField step={step} unit={unit} onChange={onChange} />}
      </View>

      <View style={[styles.switchRow, stack && styles.switchRowStacked]}>
        <View style={styles.switchText}>
          {/* The switch carries this label. */}
          <Text style={type.body} {...HIDDEN_FROM_VOICEOVER}>
            Cadence target
          </Text>
          {!hasTarget && <Text style={type.caption}>No target: run this step easy.</Text>}
        </View>
        <AppSwitch
          accessibilityLabel="Cadence target for this step"
          value={hasTarget}
          onValueChange={(on) => onChange({ cadenceTarget: on ? Math.round(defaultCadence) : null })}
        />
      </View>

      <IssueList issues={issues} />

      <View style={styles.actionRow}>
        <IconButton icon="chevron-up" label={`Move ${name} up`} onPress={onMoveUp} disabled={!canMoveUp} />
        <IconButton icon="chevron-down" label={`Move ${name} down`} onPress={onMoveDown} disabled={!canMoveDown} />
        <IconButton icon="copy-outline" label={`Duplicate ${name}`} onPress={onDuplicate} />
        <IconButton icon="trash-outline" label={`Delete ${name}`} onPress={onDelete} danger />
        {onRepeat && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Repeat ${name}`}
            accessibilityHint="Puts this step and the one after it in a repeat block"
            onPress={onRepeat}
            style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
          >
            <Ionicons name="repeat" size={18} color={colors.accentText} />
            <Text style={styles.textButtonText}>Repeat</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function RepeatCard({
  block,
  stack,
  issues,
  move,
  onTimes,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onUngroup,
  onDelete,
  onAddStep,
  children,
}: {
  block: RepeatBlock;
  stack: boolean;
  issues: ValidationIssue[];
  move: { up: boolean; down: boolean };
  onTimes: (times: number) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onUngroup: () => void;
  onDelete: () => void;
  onAddStep: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.repeatCard}>
      <View style={[styles.repeatHeader, stack && styles.column]}>
        <View style={styles.repeatTitle}>
          <Ionicons name="repeat" size={20} color={colors.text} />
          <Text accessibilityRole="header" accessibilityLabel={`Repeat ${block.times} ${block.times === 1 ? 'time' : 'times'}`} style={type.title}>
            Repeat ×{block.times}
          </Text>
        </View>
        {/* One VoiceOver control: swipe up or down to change the count. */}
        <View
          style={styles.stepper}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Number of repeats"
          accessibilityValue={{ min: LIMITS.minRepeat, max: LIMITS.maxRepeat, now: block.times, text: `${block.times} times` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => onTimes(block.times + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Fewer repeats"
            disabled={block.times <= LIMITS.minRepeat}
            onPress={() => onTimes(block.times - 1)}
            style={({ pressed }) => [styles.stepperButton, pressed && styles.pressed]}
          >
            <Ionicons name="remove" size={22} color={block.times <= LIMITS.minRepeat ? colors.border : colors.text} />
          </Pressable>
          <Text style={[type.number, styles.stepperValue]}>{block.times}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More repeats"
            disabled={block.times >= LIMITS.maxRepeat}
            onPress={() => onTimes(block.times + 1)}
            style={({ pressed }) => [styles.stepperButton, pressed && styles.pressed]}
          >
            <Ionicons name="add" size={22} color={block.times >= LIMITS.maxRepeat ? colors.border : colors.text} />
          </Pressable>
        </View>
      </View>

      <IssueList issues={issues} />
      {children}

      <Pressable accessibilityRole="button" onPress={onAddStep} style={({ pressed }) => [styles.outlineButton, pressed && styles.pressed]}>
        <Ionicons name="add" size={18} color={colors.text} />
        <Text style={type.headline}>Add step to repeat</Text>
      </Pressable>

      <View style={styles.actionRow}>
        <IconButton icon="chevron-up" label="Move repeat block up" onPress={onMoveUp} disabled={!move.up} />
        <IconButton icon="chevron-down" label="Move repeat block down" onPress={onMoveDown} disabled={!move.down} />
        <IconButton icon="copy-outline" label="Duplicate repeat block" onPress={onDuplicate} />
        <IconButton icon="trash-outline" label="Delete repeat block and its steps" onPress={onDelete} danger />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Remove repeat"
          accessibilityHint="Keeps the steps, once each"
          onPress={onUngroup}
          style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
        >
          <Text style={styles.textButtonText}>Remove repeat</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  content: { padding: space.xl, paddingBottom: space.xxl * 2, gap: space.md },
  column: { flexDirection: 'column', alignItems: 'stretch' },
  grow: { flexGrow: 1 },
  pressed: { opacity: 0.6 },
  field: { gap: space.xs },
  sectionTitle: { marginTop: space.sm },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    fontSize: 16,
    color: colors.text,
    minHeight: TOUCH_TARGET,
  },
  issueRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, marginTop: space.xs },
  issueText: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.danger },

  stepCard: { ...card, padding: space.md, gap: space.md },
  stepCardNested: { backgroundColor: colors.background },
  labelInput: {
    fontSize: 15,
    color: colors.text,
    minHeight: TOUCH_TARGET,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: space.sm,
  },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  choiceChecked: { borderWidth: 2, borderColor: colors.text, backgroundColor: colors.surfaceMuted },
  choiceText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  choiceTextChecked: { color: colors.text, fontWeight: '700' },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md },
  inputGroup: { gap: space.xs },
  smallInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: 16,
    color: colors.text,
    minWidth: 96,
    minHeight: TOUCH_TARGET,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  switchRowStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  switchText: { flex: 1 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
  iconButton: { width: TOUCH_TARGET, height: TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  textButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.sm,
  },
  textButtonText: { fontSize: 14, fontWeight: '700', color: colors.accentText },

  repeatCard: {
    borderWidth: 2,
    borderColor: colors.border,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    padding: space.md,
    gap: space.md,
    backgroundColor: colors.surfaceMuted,
  },
  repeatHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  repeatTitle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  stepperButton: {
    width: TOUCH_TARGET,
    height: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  stepperValue: { fontSize: 20, minWidth: 36, textAlign: 'center' },

  outlineButton: {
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
  footer: { flexDirection: 'row', alignItems: 'stretch', gap: space.md, marginTop: space.lg },
  cancel: { minHeight: 52 },
  primaryText: { fontSize: 16, fontWeight: '700', color: colors.primaryText },
});
