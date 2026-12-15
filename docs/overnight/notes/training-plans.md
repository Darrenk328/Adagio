# 2.0-B (part 1) Training plans

Branch: `wip/2.0/training-plans` (from `release/2.0`). Everything is in NEW files under
`mobile/src/plans/`. No existing file was edited, nothing is wired into navigation, and no
dependencies were added.

> **Please read this first.** The plans were written from general coaching knowledge. They are
> deliberately cautious, and the tests prove they follow the rules below, but **no coach has
> reviewed them**. Tests can check "never more than 10% more per week"; they can't check "is this
> a good plan for a real person". **Get a qualified running coach to review the templates before
> release.** The numbers are all in small tables at the top of `generators.ts`, so changes are easy.

## What was built

| File | What it is |
| --- | --- |
| `model.ts` | Types (`TrainingPlan`, `PlanWeek`, `PlanSession`), date helpers, "today's session", "next session", progress and streak, moving a session, linking a run, and the reducer. |
| `generators.ts` | `generatePlan(options)`: Cadence Builder and the 5K / 10K / half plans. Also the templates list, the limits, and the disclaimer text. |
| `storage.ts` | Save/load text for the plans file, migration, and the state changes (start, finish, abandon, apply an action). |
| `presentation.ts` | The words the screens show and VoiceOver reads ("Wednesday, cadence session, 28 minutes, done"), as tested functions. |
| `PlansContext.tsx` | `PlansProvider`, `usePlans()`, `useToday()`. |
| `PlanPickerScreen.tsx` | Four goal cards → options → live preview → "Start plan". |
| `PlanOverviewScreen.tsx` | Progress, week view, month view, the week's sessions and their actions. |
| `TodayCard.tsx` | The Home screen card. |
| `PlanButtons.tsx` | Small shared buttons and the radio-style choice row. |
| `index.ts` | Re-exports everything: `import { ... } from '../plans'`. |

## The rules the generators enforce (and why)

Every rule here has a test that runs over **162 generated plans** (every template × every
days-per-week × every length × six base cadences from 120 to 184).

| Rule | Why |
| --- | --- |
| Timed steps only; every workout passes `validateWorkout` and converts with `toSegments`. | Today's run engine can't run distance steps. |
| Minutes, never pace. Each step has a cadence target or is "easy". | Adagio coaches cadence; pace targets are out of scope. |
| Weekly running minutes are never more than 10% (+1 min of rounding) above the biggest week so far. | The usual "10% rule" for building up gently. Measured against the biggest week so far, so the week after a cut-back can return to where it was. |
| A cut-back week (80% of the biggest week) every fourth week, skipped if the taper comes next. | Regular easier weeks. |
| Taper: last week 70% (5K/10K); last two weeks 65% then 50% (half). The final week has no long run. | Arrive fresh. |
| Easy runs grow at 60% of the speed the long run grows. | Keeps the total week gentle while the long run builds. |
| A rest day between any two hard sessions (cadence, intervals, tempo, long), also across weeks. At least two rest days every week. | Recovery. |
| No session longer than 2 h 15. Longest long run: 120 min (half). | Sensible ceiling for these levels. |
| Cadence targets: whole numbers, never above **190**, never below the runner's own cadence. | Don't push anyone to an extreme step rate. |
| Cadence Builder: each week's target is at most **1.5%** above the week before, and never goes down. Total rise about +3% (4 weeks), +4% (5), +5% (6). | Small changes are easier to hold. |
| Cadence Builder, 6 weeks: week 4 repeats week 3's target (a "settle" week). | Consolidation. |
| Cadence Builder is **not generated at 185 spm or above**: the result is `{ ok: false, reason: 'already-there', message }` with a friendly message. | Nothing sensible to build. |
| Base cadence must be 120–220, otherwise `{ ok: false, reason: 'invalid' }`. | Below 120 is a walk or a typo. |
| Same inputs → exactly the same plan (ids included). `now` is an input, never read from the clock. | Deterministic and testable. |
| No health-claim words ("prevent", "injury", "safe"…) anywhere in the generated wording. | Safe wording. Checked by a test. |

Disclaimer (exported as `PLAN_DISCLAIMER`, shown on both picker pages and on the overview;
`PLAN_DISCLAIMER_SHORT` is on the Today card):

> These plans are general guidance, not medical advice. Listen to your body, and stop if you feel
> pain, dizziness or unusual shortness of breath. If you have a health condition or are new to
> exercise, check with a doctor before you start.

## What the sessions look like

- **Cadence blocks** (Cadence Builder): 5 min easy, N × (block at the week's target, 2 min easy), 5 min easy.
  Blocks by week: 5×1 min, 6×1, 5×2, 4×3, 4×4, 3×6. Easy runs are 25 min with no target.
  Days: 2/week = cadence + easy; 3 = cadence, easy, cadence; 4 = cadence, easy, cadence, easy.
- **Run/walk** (5K beginner): 5 min walk, N × (run at base cadence, walk), 5–6 min walk. Three run days;
  a 4th/5th day is **cross-training** (no workout, just a note; it can be marked done but not "started").
- **Cadence pickups** (10K/half beginner): 10 min easy, N × (1 min at base +3%, 2 min easy), 5 min easy. N grows 4 → 8.
- **Intervals** (intermediate, odd weeks): 10 min easy, N × (2 min at base +5%, 2 min easy), 8 min easy.
- **Tempo run** (intermediate, even weeks): 10 min easy, 16–30 steady minutes at base +2%, 8 min easy.
- **Easy run / Long run / Shakeout run**: one step, no cadence target.
- Day layout (day 0 = the weekday the plan starts on): 3 days = easy, –, quality, –, –, long, –;
  4 days adds an easy run the day after quality; 5 days = easy, quality, –, easy, easy, long, –.

## The templates, week by week (one example of each)

Day names assume a Monday start. "Total min" is running minutes for the week.

### Cadence Builder (6 weeks, 3 days a week, base 170 spm)

For runners who already run 25 to 30 minutes comfortably.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Cadence blocks 25 · Wed Easy run 25 · Fri Cadence blocks 25 | 75 | Blocks at 172 spm (your usual is 170). |
| 2 | Mon Cadence blocks 28 · Wed Easy run 25 · Fri Cadence blocks 28 | 81 | Blocks at 173 spm (your usual is 170). |
| 3 | Mon Cadence blocks 30 · Wed Easy run 25 · Fri Cadence blocks 30 | 85 | Blocks at 175 spm (your usual is 170). |
| 4 | Mon Cadence blocks 30 · Wed Easy run 25 · Fri Cadence blocks 30 | 85 | Hold 175 spm: a week to let the new rhythm settle. |
| 5 | Mon Cadence blocks 34 · Wed Easy run 25 · Fri Cadence blocks 34 | 93 | Blocks at 177 spm (your usual is 170). |
| 6 | Mon Cadence blocks 34 · Wed Easy run 25 · Fri Cadence blocks 34 | 93 | Reach 179 spm in longer blocks. |

### 5K: Run/Walk (8 weeks, 3 days a week, base 170 spm)

For new runners who can walk briskly for 30 minutes.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Run/walk 30 · Wed Run/walk 30 · Fri Run/walk 30 | 90 | Run 1 min, walk 1 min 30 s, 8 times. |
| 2 | Mon Run/walk 32 · Wed Run/walk 32 · Fri Run/walk 32 | 96 | Run 1 min 30 s, walk 1 min 30 s, 7 times. |
| 3 | Mon Run/walk 34 · Wed Run/walk 34 · Fri Run/walk 34 | 102 | Run 2 min, walk 2 min, 6 times. |
| 4 | Mon Run/walk 30 · Wed Run/walk 30 · Fri Run/walk 30 | 90 | An easier week: 5 rounds of 2 min running. |
| 5 | Mon Run/walk 36 · Wed Run/walk 36 · Fri Run/walk 36 | 108 | Run 3 min, walk 2 min, 5 times. |
| 6 | Mon Run/walk 38 · Wed Run/walk 38 · Fri Run/walk 38 | 114 | Run 5 min, walk 2 min, 4 times. |
| 7 | Mon Run/walk 40 · Wed Run/walk 40 · Fri Run/walk 40 | 120 | Run 8 min, walk 2 min, 3 times. |
| 8 | Mon Run/walk 30 · Wed Run/walk 30 · Fri Run/walk 30 | 90 | An easier week. Your 5K is at the end of it: use walk breaks whenever you like. |

### 5K: Intermediate (6 weeks, 4 days a week, base 170 spm)

For runners who already run 30 minutes without stopping, three times a week.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Easy run 25 · Wed Intervals 34 · Thu Easy run 25 · Sat Long run 35 | 119 | Intervals, plus a long run of 35 minutes. |
| 2 | Mon Easy run 26 · Wed Tempo run 35 · Thu Easy run 26 · Sat Long run 38 | 125 | Tempo run, plus a long run of 38 minutes. |
| 3 | Mon Easy run 27 · Wed Intervals 38 · Thu Easy run 27 · Sat Long run 41 | 133 | Intervals, plus a long run of 41 minutes. |
| 4 | Mon Easy run 24 · Wed Tempo run 33 · Thu Easy run 24 · Sat Long run 33 | 114 | An easier week to soak up the work. Long run 33 min. |
| 5 | Mon Easy run 29 · Wed Intervals 38 · Thu Easy run 29 · Sat Long run 44 | 140 | Intervals, plus a long run of 44 minutes. |
| 6 | Mon Easy run 23 · Wed Tempo run 32 · Thu Easy run 23 · Sat Shakeout run 15 | 93 | Goal week: short and easy. Your 5K is at the end of it. |

### 10K: Beginner (10 weeks, 3 days a week, base 170 spm)

For runners who can already run 30 minutes without stopping.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Easy run 22 · Wed Cadence pickups 27 · Sat Long run 40 | 89 | Cadence pickups, plus a long run of 40 minutes. |
| 2 | Mon Easy run 23 · Wed Cadence pickups 27 · Sat Long run 44 | 94 | Cadence pickups, plus a long run of 44 minutes. |
| 3 | Mon Easy run 24 · Wed Cadence pickups 30 · Sat Long run 48 | 102 | Cadence pickups, plus a long run of 48 minutes. |
| 4 | Mon Easy run 21 · Wed Cadence pickups 27 · Sat Long run 38 | 86 | An easier week to soak up the work. Long run 38 min. |
| 5 | Mon Easy run 26 · Wed Cadence pickups 30 · Sat Long run 52 | 108 | Cadence pickups, plus a long run of 52 minutes. |
| 6 | Mon Easy run 27 · Wed Cadence pickups 33 · Sat Long run 56 | 116 | Cadence pickups, plus a long run of 56 minutes. |
| 7 | Mon Easy run 29 · Wed Cadence pickups 33 · Sat Long run 62 | 124 | Cadence pickups, plus a long run of 62 minutes. |
| 8 | Mon Easy run 25 · Wed Cadence pickups 30 · Sat Long run 49 | 104 | An easier week to soak up the work. Long run 49 min. |
| 9 | Mon Easy run 31 · Wed Cadence pickups 36 · Sat Long run 67 | 134 | Cadence pickups, plus a long run of 67 minutes. |
| 10 | Mon Easy run 24 · Wed Cadence pickups 30 · Sat Shakeout run 15 | 69 | Goal week: short and easy. Your 10K is at the end of it. |

### 10K: Intermediate (8 weeks, 4 days a week, base 170 spm)

For runners who already run 45 minutes comfortably and have done a 5K or 10K before.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Easy run 30 · Wed Intervals 34 · Thu Easy run 30 · Sat Long run 50 | 144 | Intervals, plus a long run of 50 minutes. |
| 2 | Mon Easy run 31 · Wed Tempo run 35 · Thu Easy run 31 · Sat Long run 54 | 151 | Tempo run, plus a long run of 54 minutes. |
| 3 | Mon Easy run 33 · Wed Intervals 38 · Thu Easy run 33 · Sat Long run 58 | 162 | Intervals, plus a long run of 58 minutes. |
| 4 | Mon Easy run 29 · Wed Tempo run 33 · Thu Easy run 29 · Sat Long run 47 | 138 | An easier week to soak up the work. Long run 47 min. |
| 5 | Mon Easy run 35 · Wed Intervals 38 · Thu Easy run 35 · Sat Long run 63 | 171 | Intervals, plus a long run of 63 minutes. |
| 6 | Mon Easy run 36 · Wed Tempo run 40 · Thu Easy run 36 · Sat Long run 68 | 180 | Tempo run, plus a long run of 68 minutes. |
| 7 | Mon Easy run 38 · Wed Intervals 42 · Thu Easy run 38 · Sat Long run 73 | 191 | Intervals, plus a long run of 73 minutes. |
| 8 | Mon Easy run 31 · Wed Tempo run 34 · Thu Easy run 31 · Sat Shakeout run 15 | 111 | Goal week: short and easy. Your 10K is at the end of it. |

### Half Marathon: Beginner (14 weeks, 4 days a week, base 170 spm)

For runners who can already run 45 minutes without stopping.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Easy run 25 · Wed Cadence pickups 27 · Thu Easy run 25 · Sat Long run 55 | 132 | Cadence pickups, plus a long run of 55 minutes. |
| 2 | Mon Easy run 26 · Wed Cadence pickups 27 · Thu Easy run 26 · Sat Long run 60 | 139 | Cadence pickups, plus a long run of 60 minutes. |
| 3 | Mon Easy run 28 · Wed Cadence pickups 30 · Thu Easy run 28 · Sat Long run 65 | 151 | Cadence pickups, plus a long run of 65 minutes. |
| 4 | Mon Easy run 24 · Wed Cadence pickups 27 · Thu Easy run 24 · Sat Long run 52 | 127 | An easier week to soak up the work. Long run 52 min. |
| 5 | Mon Easy run 29 · Wed Cadence pickups 30 · Thu Easy run 29 · Sat Long run 71 | 159 | Cadence pickups, plus a long run of 71 minutes. |
| 6 | Mon Easy run 31 · Wed Cadence pickups 33 · Thu Easy run 31 · Sat Long run 78 | 173 | Cadence pickups, plus a long run of 78 minutes. |
| 7 | Mon Easy run 33 · Wed Cadence pickups 33 · Thu Easy run 33 · Sat Long run 85 | 184 | Cadence pickups, plus a long run of 85 minutes. |
| 8 | Mon Easy run 28 · Wed Cadence pickups 30 · Thu Easy run 28 · Sat Long run 68 | 154 | An easier week to soak up the work. Long run 68 min. |
| 9 | Mon Easy run 35 · Wed Cadence pickups 36 · Thu Easy run 35 · Sat Long run 92 | 198 | Cadence pickups, plus a long run of 92 minutes. |
| 10 | Mon Easy run 37 · Wed Cadence pickups 36 · Thu Easy run 37 · Sat Long run 101 | 211 | Cadence pickups, plus a long run of 101 minutes. |
| 11 | Mon Easy run 40 · Wed Cadence pickups 39 · Thu Easy run 40 · Sat Long run 110 | 229 | Cadence pickups, plus a long run of 110 minutes. |
| 12 | Mon Easy run 43 · Wed Cadence pickups 39 · Thu Easy run 43 · Sat Long run 119 | 244 | Cadence pickups, plus a long run of 119 minutes. |
| 13 | Mon Easy run 31 · Wed Cadence pickups 33 · Thu Easy run 31 · Sat Long run 78 | 173 | Taper: less running so you arrive fresh. |
| 14 | Mon Easy run 26 · Wed Cadence pickups 27 · Thu Easy run 26 · Sat Shakeout run 15 | 94 | Goal week: short and easy. Your half marathon is at the end of it. |

### Half Marathon: Intermediate (12 weeks, 4 days a week, base 170 spm)

For runners who already run an hour comfortably and have done a 10K before.

| Week | Sessions (minutes) | Total min | Focus |
| --- | --- | --- | --- |
| 1 | Mon Easy run 35 · Wed Intervals 34 · Thu Easy run 35 · Sat Long run 70 | 174 | Intervals, plus a long run of 70 minutes. |
| 2 | Mon Easy run 37 · Wed Tempo run 35 · Thu Easy run 37 · Sat Long run 76 | 185 | Tempo run, plus a long run of 76 minutes. |
| 3 | Mon Easy run 38 · Wed Intervals 38 · Thu Easy run 38 · Sat Long run 82 | 196 | Intervals, plus a long run of 82 minutes. |
| 4 | Mon Easy run 34 · Wed Tempo run 33 · Thu Easy run 34 · Sat Long run 65 | 166 | An easier week to soak up the work. Long run 65 min. |
| 5 | Mon Easy run 40 · Wed Intervals 38 · Thu Easy run 40 · Sat Long run 88 | 206 | Intervals, plus a long run of 88 minutes. |
| 6 | Mon Easy run 43 · Wed Tempo run 40 · Thu Easy run 43 · Sat Long run 95 | 221 | Tempo run, plus a long run of 95 minutes. |
| 7 | Mon Easy run 45 · Wed Intervals 42 · Thu Easy run 45 · Sat Long run 103 | 235 | Intervals, plus a long run of 103 minutes. |
| 8 | Mon Easy run 39 · Wed Tempo run 37 · Thu Easy run 39 · Sat Long run 82 | 197 | An easier week to soak up the work. Long run 82 min. |
| 9 | Mon Easy run 47 · Wed Intervals 42 · Thu Easy run 47 · Sat Long run 111 | 247 | Intervals, plus a long run of 111 minutes. |
| 10 | Mon Easy run 50 · Wed Tempo run 45 · Thu Easy run 50 · Sat Long run 120 | 265 | Tempo run, plus a long run of 120 minutes. |
| 11 | Mon Easy run 37 · Wed Intervals 34 · Thu Easy run 37 · Sat Long run 78 | 186 | Taper: less running so you arrive fresh. |
| 12 | Mon Easy run 32 · Wed Tempo run 32 · Thu Easy run 32 · Sat Shakeout run 15 | 111 | Goal week: short and easy. Your half marathon is at the end of it. |
Cadence Builder targets for other base cadences (6 weeks): 150 → 152, 153, 155, 155, 156, 158 ·
165 → 167, 168, 170, 170, 172, 173 · 180 → 182, 184, 185, 185, 187, 189 · 184 → 186, 188, 190, 190, 190, 190.

## Wiring

Provider (once, near `WorkoutLibraryProvider`; no props):

```tsx
<PlansProvider>
  {/* app */}
</PlansProvider>
```

Starting a session (the same function serves the overview and the Today card):

```tsx
const { defaultTolerance } = useSettings();
const startSession = (session: PlanSession, plan: TrainingPlan) => {
  if (!session.workout) return;
  const result = toSegments(session.workout, { easyCadence: plan.baseCadence });
  if (!result.ok) return Alert.alert("Can't start this session yet", result.message);
  navigation.navigate('Run', { segments: result.segments, unit: 'SPM', tolerance: defaultTolerance, workout: session.workout });
};
```

`PlanPickerScreen`: props `baseCadence?: number` (pre-fills the field), `onStarted(plan)`, `onCancel?()`.

```tsx
<PlanPickerScreen baseCadence={runnerBaseCadence} onStarted={() => navigation.replace('PlanOverview')} onCancel={() => navigation.goBack()} />
```

`PlanOverviewScreen`: props `onStartSession(session, plan)`, `onFindPlan?()`.

```tsx
<PlanOverviewScreen onStartSession={startSession} onFindPlan={() => navigation.navigate('PlanPicker')} />
```

`TodayCard` (Home screen): props `onStartSession(session, plan)`, `onOpenPlan?()`, `showFindPlan?: boolean`, `onFindPlan?()`.
Renders nothing with no active plan, unless `showFindPlan` and `onFindPlan` are both given.

```tsx
<TodayCard onStartSession={startSession} onOpenPlan={() => navigation.navigate('PlanOverview')} showFindPlan onFindPlan={() => navigation.navigate('PlanPicker')} />
```

Linking a finished run (wherever the run is saved, right after `addWorkout`):

```tsx
const { linkRun } = usePlans();
const record = await addWorkout(summary);
const session = await linkRun(record);   // a WorkoutRecord already has id, startedAtMs, endedAt, durationSec
// session is the PlanSession that was marked done, or null if the run didn't fit one.
```

`usePlans()` gives: `activePlan`, `history`, `isLoading`, `today`, `createPlan(options)`, `markDone(id, runId?)`,
`skipSession(id)`, `undoSession(id)`, `moveSession(id, dayOffset)`, `abandonPlan()`, `finishPlan()`, `linkRun(run)`.

## Decisions

1. **Every day is a session, rest days included** (7 per week, `kind: 'rest'`, `workout: null`). Other option: only
   store training days. Seven makes the week view and "move" simple: moving a session just swaps places
   with whatever is on the target day. Easy to change: only `buildWeek` and `moveSession` know.
2. **Plan weeks start on the plan's start weekday**, not always Monday. "Start today" on a Thursday gives
   Thursday-to-Wednesday weeks, with a session on day one. `dayOffset` is counted from that day.
3. **Dates are "YYYY-MM-DD" strings; maths is done on whole day numbers** (counted in UTC, which has no clock
   changes). Tested across US and UK clock-change days and in three time zones.
4. **The goal run itself is not a session.** The last day of a race plan is a rest day with the note
   "Goal day: your 10K…". Reason: the engine can only run timed steps, and a timed "race" would end at
   the wrong moment. Add a real session once distance steps work.
5. **Cross-training has no workout** (`workout: null`, like rest) so the app doesn't nag about cadence on a
   bike ride. It only appears in the 5K run/walk plan at 4–5 days. The `'cross'` kind is otherwise unused.
6. **Linking a run:** same local day as the run's start; the session must have a workout and not already be
   done; the run must be at least **half** the planned time (`MIN_LINK_FRACTION`); if several fit, the
   closest duration wins; a run is never linked twice. A skipped session can be linked (they changed
   their mind). Shorter runs can still be marked done by hand.
7. **Moving:** same week only; done/skipped sessions don't move and can't be swapped onto. A move that puts
   two hard days back to back still happens, with a warning to show.
8. **Streak** = sessions done in a row counting back from the newest one that was due. A skip or a missed
   day ends it; today's session doesn't count against it until the day is over.
9. **A finished plan is not filed away automatically.** The overview shows "Plan complete" with a
   "Finish plan" button, so the last "Mark done" can still be undone. Starting a new plan files the old one
   ("finished" if nothing was left, else "abandoned").
10. **History keeps summaries only** (name, dates, outcome, sessions done/total), newest first, max 20.
11. **Storage:** `training-plans.json` in the documents folder, `{ version: 1, active, history }`. Loading
    never throws. A plan with a broken session is dropped whole (better than a half-plan); small things
    (missing name, odd status) are repaired. Workouts are read with the workout library's own parser.
12. **Race plans measure load in running minutes per week**; the 5K run/walk plan counts time on feet
    (walking included). Its *running* minutes jump faster than 10% in places (for example 3 → 5 minute
    blocks), which is normal for run/walk plans but worth a coach's eye.
13. **Plan and session ids are built from the template, start date and `now`**, so the generators stay
    deterministic. Session ids (`w3-d5`) never change, even after a move.
14. **Week view at large text** (`useTextSize().large`, 1.3× and up) becomes a list; so does the month view.
    Today is marked with a thicker border and the word "Today", status with an icon and a word.
15. **"Move" uses a plain system alert** with the other six days as buttons: simple and VoiceOver-friendly.

## Dependencies added

None.

## Tests

`cd mobile && npx tsc --noEmit -p . && npx jest`: tsc clean; **729 tests pass in 28 suites**
(550 before). New: **179 tests** in 5 files: dates 31, model 40, generators 56, storage 37,
presentation 15. The plan tests also pass with `TZ` set to Los Angeles, Auckland and London.

## Needs real-world checking

- **Coach review of every template** (see the top of this file). Things to look at first: the run/walk
  progression, half-marathon beginner long runs (55 → 119 min in 12 weeks), whether beginners should have
  a quality session at all, and the taper sizes.
- The three screens and the card type-check but have **never been rendered** (no simulator tonight). Check
  light/dark, the largest text size (week and month should become lists), and VoiceOver (each day cell
  should read as one item; choices as radio buttons).
- The 7-column cells are about 43 pt wide on a small iPhone; the month cells are buttons, so check they are
  comfortable to tap.
- **Walk steps get cadence cues.** `toSegments` gives "easy" steps the base cadence because the engine needs
  a number, so the run/walk plan will coach 170 spm during walk breaks. This needs a small engine change
  ("no target" segments) before the 5K beginner plan feels right.
- Saving survives an app restart (the file read/write isn't unit-tested, only the text format).
- `linkRun` on a real run, including one that starts before midnight and ends after.
- `today` refreshes when the app comes to the front and once a minute; check the card changes over midnight.
