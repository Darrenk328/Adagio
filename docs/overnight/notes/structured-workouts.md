# 1.3-G Structured workouts (basic)

Branch: `wip/1.3/structured-workouts` (from `release/1.3`). Everything is in NEW files under
`mobile/src/workouts/`. No existing file was edited, nothing is wired into navigation, and no
dependencies were added.

## What was built

| File | What it is |
| --- | --- |
| `model.ts` | The types and all the pure helpers (expand repeats, totals, labels, speech text, validation, `toSegments`). |
| `progress.ts` | `workoutProgress(...)`: where the runner is in the workout, for mixed time/distance steps. |
| `builtIn.ts` | `buildSampleWorkouts(baseCadence)`: the five sample run workouts. |
| `serialisation.ts` | Save/load text for the library file, migration, and the list operations (duplicate, upsert, remove). |
| `editorOps.ts` | Every edit the editor makes (move, duplicate, delete, wrap in repeat...) as pure functions, plus text-field parsing. |
| `WorkoutLibraryContext.tsx` | `WorkoutLibraryProvider` + `useWorkoutLibrary()`. |
| `WorkoutLibraryScreen.tsx` | The list of workout cards. |
| `WorkoutEditorScreen.tsx` | The editor. |
| `WorkoutProgressBar.tsx` | The segmented bar for the run screen. |
| `WorkoutStepStrip.tsx` | The small "shape of the workout" picture used on the cards. |
| `useWorkoutProgress.ts` | Tiny hook that keeps the progress state between renders. |
| `useReduceMotion.ts`, `kindStyle.ts` | Small shared bits (Reduce Motion flag; colour + height per step kind). |
| `index.ts` | Re-exports everything: `import { ... } from '../workouts'`. |

## Model shape

```ts
type WorkoutStep = {
  id: string;
  kind: 'warmup' | 'work' | 'recovery' | 'cooldown';
  label?: string;                       // custom name; otherwise made from kind
  duration: { type: 'time'; seconds: number } | { type: 'distance'; meters: number };
  cadenceTarget: number | null;         // null = "no target, easy"
  toleranceOverride?: number;
  repeatGroup?: { blockId; round; of }; // filled in by expandSteps() only, never saved
};
type RepeatBlock = { type: 'repeat'; id: string; times: number; steps: WorkoutStep[] };
type StructuredWorkout = {
  id; name; description; sport: 'run' | 'bike';
  steps: (WorkoutStep | RepeatBlock)[];
  builtIn?: boolean; createdAt; updatedAt;
};
```

- Repeats are a wrapper row in the list. A repeat can't contain another repeat (kept simple on purpose).
- `expandSteps(workout)` flattens to `ExpandedStep[]`: each copy gets a unique id (`fast#2`), its
  `sourceId`, its `repeatGroup` round, its `index`, and work steps get `interval: { number, of }`
  counted across the whole workout. That is what makes "Interval 3 of 6" work.
- Distances are always stored in metres; `units` (`'mi' | 'km'`) only changes what is shown or typed.

Helpers: `estimateTotalSeconds(workout, paceSecPerKm?)`, `totalDistance(workout)` →
`{ knownMeters, allKnown }`, `validateWorkout(workout)` → `{ ok, issues[] }` (plain-English
messages, each tagged with the step/repeat id and field), `stepLabel`, `describeStep(step, units, sport?)`,
`spokenStepCue(step, next?, { units, sport })`, `summariseShape`, `toSegments`.

## How distance steps are handled

- **Estimates:** a distance step's time is guessed from a pace (`paceSecPerKm`, default 6:00/km).
  Cards say "About 32 min" when any step is a distance.
- **Progress:** `workoutProgress(steps, { elapsedSec, distanceMeters }, state)` returns the answer
  AND a new small `state` (`{ stepIndex, stepStartElapsedSec, stepStartDistanceMeters }`); pass it
  back next time (or just use `useWorkoutProgress`). A time step ends by the clock; a distance step
  ends when the distance since the step began reaches its length. Extra metres or late seconds
  carry into the next step, so nothing drifts.
- **Pause-safe:** the state holds totals only, never wall-clock times. Feed it the engine's active
  clock (`elapsedSec`, which stops while paused) and distance, and a pause changes nothing.
- **Boundary rule:** at exactly 60.0 s of a 60 s step you are in the next step.
- **Protection:** zero-length, negative or broken steps are skipped; negative/NaN totals count as
  zero; distance jumping backwards (GPS reset) never gives negative progress; fractions are always 0-1.
- **Overall bar:** each step is weighted by its estimated time. For time-only workouts this is
  exactly elapsed / total.

## What today's engine can and can't run

`useWorkoutEngine` only counts seconds through `Segment[]`. So:

- **Can run:** any time-only workout. `toSegments(workout, { easyCadence })` gives
  `{ ok: true, segments, warnings }`. All five built-ins are time-only.
- **Can't run:** anything with a distance step. `toSegments` returns
  `{ ok: false, reason: 'distance-steps', message }` with a message ready for an alert. It never guesses.
- **Quietly different (listed in `warnings`):**
  - "No target, easy" steps need a number for the old engine, so they use `easyCadence` (pass the
    base cadence). The runner will get cadence cues on easy steps.
  - `toleranceOverride` is ignored (the engine has one tolerance for the whole run). This affects
    "Long Easy".
- The engine's own banner says "Interval 3 of 14" (counting every segment). The segment `label`
  carries the better name ("Interval 2 of 6", "Recovery"), and `WorkoutProgressBar` shows it.
- `spokenStepCue` is NOT hooked up to speech: that needs a small engine change (it speaks its own
  segment text today) and I was told not to edit the engine. The text is ready and tested.

## Wiring

Provider (once, near the other providers; `baseCadence` is optional, default 170):

```tsx
<WorkoutLibraryProvider baseCadence={runnerBaseCadence}>
  {/* app */}
</WorkoutLibraryProvider>
```

Library screen: props `onStart(workout)`, `onEdit(workoutId)`, `onNew()`, optional `units`
(`'mi'|'km'`, default `'mi'`), optional `paceSecPerKm`.

```tsx
function WorkoutLibraryRoute({ navigation }) {
  const { baseCadence } = useWorkoutLibrary();
  const { defaultTolerance } = useSettings();
  return (
    <WorkoutLibraryScreen
      onNew={() => navigation.navigate('WorkoutEditor', {})}
      onEdit={(workoutId) => navigation.navigate('WorkoutEditor', { workoutId })}
      onStart={(workout) => {
        const result = toSegments(workout, { easyCadence: baseCadence });
        if (!result.ok) return Alert.alert("Can't start this workout yet", result.message);
        navigation.navigate('Run', { segments: result.segments, unit: 'SPM', tolerance: defaultTolerance });
      }}
    />
  );
}
```

Editor screen: props `workoutId?` (missing = new; a built-in id opens as an unsaved copy),
`sport?` (for new workouts, default `'run'`), `units?`, `onDone(saved | null)`.

```tsx
function WorkoutEditorRoute({ route, navigation }) {
  return <WorkoutEditorScreen workoutId={route.params?.workoutId} onDone={() => navigation.goBack()} />;
}
// In the stack: options={{ headerShown: false, gestureEnabled: false }}
// (gestureEnabled: false so a back-swipe can't skip the "Discard changes?" question).
```

Progress bar on the run screen: props `steps`, `progress`, `units`, optional `sport`, `paceSecPerKm`.
To use it, pass the `StructuredWorkout` to the run screen as well as the segments.

```tsx
const { steps, progress } = useWorkoutProgress(workout, {
  elapsedSec: engine.elapsedSec,
  distanceMeters: engine.currentDistanceMeters ?? 0,
});
return <WorkoutProgressBar steps={steps} progress={progress} units={paceUnit ?? 'mi'} />;
```

## Decisions

1. **Repeats are a block in the list, not a flag on steps.** Other option: a `repeatGroup` id on
   each step. A block is easier to edit, validate and draw. The task's `repeatGroup` field is kept
   on steps but only as "which round is this", filled in by `expandSteps`. Easy to change later:
   only `expandSteps` and the editor know about blocks.
2. **Progress needs a small state object.** With distance steps you can't tell where a step began
   from the totals alone. Time-only workouts work with no state at all (tested).
3. **A single work step is called "Main set"**, not "Interval 1 of 1". A custom label always wins
   ("Hill 2 of 4" inside a repeat).
4. **Built-ins are never saved.** They are rebuilt from `baseCadence` each launch, so changing the
   base cadence updates their targets. Duplicating one freezes the numbers into an editable copy.
   Base cadence is clamped to 120-220 so the targets always pass validation. There is no
   "base cadence" setting in the app yet, so the provider takes it as a prop (default 170).
5. **Storage:** `structured-workouts.json` in the documents folder (same approach as workout
   history), shaped `{ version: 1, workouts: [...] }`. Loading never throws: bad entries are
   repaired or dropped and counted. An older bare-array shape is migrated. Max 100 saved workouts.
6. **Editor saves each valid keystroke** (not on blur like `IntervalBuilder`), so tapping Save
   with the keyboard open loses nothing. Leaving a field tidies the text back to the saved value.
7. **Validation shows only after the first Save attempt**, marked with an icon and the word "Fix"
   (not colour alone). Limits: run cadence 100-240, bike 30-160, step max 6 h / 100 km, repeat
   2-50, max 200 steps once expanded.
8. **"Repeat" wraps the step and the one after it** (the usual fast/easy pair), default ×4.
   "Remove repeat" keeps the steps once each.
9. **Left out of the editor to keep it simple:** per-step tolerance (kept if already on a step,
   e.g. a duplicated "Long Easy", just not editable), sport picker, pace-to-cadence entry.
10. **Step strip / bar:** block height differs by kind (work tall, recovery short) as well as
    colour, and the card shows the shape as a sentence for everyone.
11. **Distance fields** are typed in km or miles (decimal pad), stored as whole metres.
12. Sample workout wording was checked by a test for health/injury claim words.

## Dependencies added

None.

## Tests

`cd mobile && npx tsc --noEmit -p . && npx jest`: tsc clean; **333 tests pass in 13 suites**
(189 before). New: **144 tests** in 5 files: model 48, progress 34, editorOps 25,
serialisation 22, builtIn 15.

## Not tested here / needs a real device

The three screens/components type-check but have **never been rendered** (no simulator allowed
tonight). Please look at them on a device or simulator before shipping:

- Library and editor layout in light/dark, at the largest text size, and with VoiceOver (card
  custom actions, radio choices, the repeat-count adjustable control, KeyboardDoneBar).
- Progress bar on a real run: the fill sliding each second, Reduce Motion on (it should jump),
  very long workouts (many thin blocks).
- Spoken step cues during a real run (text is ready, not hooked to speech yet).
- Distance steps with real GPS: needs engine support first; then check how noisy GPS distance
  behaves at step boundaries.
- Saving survives an app restart (the file read/write itself isn't unit-tested, only the text format).
