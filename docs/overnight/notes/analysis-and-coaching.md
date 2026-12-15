# 2.0-B (part 2): run analysis, trends, and live coaching rules

Branch: `wip/2.0/analysis-and-coaching` (from `release/2.0`). Nothing existing was edited; every file is new.

## What was built

| Where | What |
| --- | --- |
| `mobile/src/analysis/stats.ts` | Small maths helpers: weighted mean, weighted quantile, Theil–Sen line fit with a 95% range. |
| `mobile/src/analysis/runAnalysis.ts` | Everything about ONE run: moving / stopped / no-data time, time in zone (whole run and per interval), average, median, spread, drift, longest streak, drops, pace, and the evenly spaced chart points. |
| `mobile/src/analysis/trends.ts` | Across runs: weeks, trend findings, personal bests, insight sentences. |
| `mobile/src/analysis/insights.ts` | The sentence rules for one run, and `pickInsights` (max 3). |
| `mobile/src/analysis/format.ts`, `trendMetrics.ts` | The words: clock times, "32 minutes", the chart's VoiceOver sentence, the chart-as-table rows, the safety notes. |
| `mobile/src/analysis/ui/` | `CadenceChart`, `ZoneBar`, `DriftCard`, `TrendChart`, `InsightsCard`, `RunAnalysisSection`, `TrendsScreen` (all plain `View`s; no chart or SVG library). |
| `mobile/src/coaching/zones.ts` | Heart-rate zones (5 zones from a max HR) and pace zones. |
| `mobile/src/coaching/liveCoach.ts` | `coachStep`: merges cadence, pace and heart rate into at most one cue every 25 s. |

No dependencies added. No existing file changed.

## Test results

`cd mobile && npx tsc --noEmit -p . && npx jest`: typecheck clean; **30 suites, 746 tests pass**. **196 of those are new** (7 new test files):

- `analysis/__tests__/stats.test.ts` 8
- `analysis/__tests__/runAnalysis.test.ts` 59
- `analysis/__tests__/formatInsights.test.ts` 20
- `analysis/__tests__/trends.test.ts` 35
- `analysis/__tests__/trendMetrics.test.ts` 5
- `coaching/__tests__/zones.test.ts` 15
- `coaching/__tests__/liveCoach.test.ts` 54 (includes 6 random three-signal runs and 8 random cadence-only runs)

**Not tested: the screens themselves.** Jest here only runs pure `.ts` logic, and I was not allowed to use the simulator. The components typecheck against the real `WorkoutSummaryParams` and `WorkoutRecord` types, but nobody has looked at them on a screen yet. Expect to adjust spacing and maybe colours once you see them (see "Needs a real look" below).

## Formulas, and why

**Time, not readings.** Readings arrive unevenly (watch: about one a second; phone: every few seconds; Bluetooth can drop out). So every reading "owns" the seconds until the next one, and all totals are in seconds. If the next reading is more than `MAX_GAP_SEC = 10` s away, the reading only owns one normal interval and the rest is **no data**. The old summary counted readings, which over-weights whichever stretch had the fastest sensor.

- *Moving* = cadence at or above the sport's `minActiveCadence` from `sport.ts` (run 60, bike 20). Nothing is hard-coded to 60.
- *Stopped* = readings arrived but under that number. *No data* = nothing arrived.
- Note: the workout clock stops while paused, so paused time never shows up in `t` at all. "Stopped" here means stoplights and walking, not the pause button.

**Time in zone.** Uses `zoneFor` from `cadenceCoach.ts`, so "in zone" means exactly what the live screen means (target ± tolerance, edges included). Only moving time with a target counts. Percentages use largest-remainder rounding so they always add up to 100.

**Intervals.** Segment windows run back to back from 0 on the workout clock (the same clock the engine uses). After the last interval there is no target (the engine also stops coaching there), so that time is left out of zone numbers. A reading's owned time is cut at an interval boundary.

**Average / median / spread.** Time-weighted mean; weighted median; spread = interquartile range (width of the middle half of moving time). "Mostly 168 to 174" in the chart sentence is the middle 80% (10th to 90th percentile).

**Drift.**
1. Moving readings are squashed into windows of 10 s or longer (median time, median value; at most about 150 windows).
2. A **Theil–Sen** line is fitted: the slope is the median of the slopes between every pair of windows. Reported as spm per 10 minutes. Chosen over least squares because one stoplight or sprint drags a least-squares line a long way; Theil–Sen ignores up to about 29% odd points.
3. Sen's method gives a 95% range for the slope.
4. `confident` is true only if: moving time ≥ 10 min, ≥ 30 windows, first and last third both have data, AND (the 95% range is narrower than 6 spm/10 min OR it sits wholly on one side of zero).
5. `direction`: `unclear` if not confident; `steady` if |slope| < 1.5; else `falling` / `rising`.
6. Thirds: the run's clock time cut in three, time-weighted average of each.
7. **Interval workouts with different targets**: drift is measured on "cadence minus that interval's target" (`relativeToTarget: true`). Otherwise a planned easy cool-down would look like tiring.

**Drops below target.** A run of below-zone readings lasting ≥ 5 s counts once. Slowing to a stop does not count.

**Pace.** Same order as the summary screen's own `summarizeRun` (which is private to that screen, so the logic is repeated): phone GPS, then watch distance (last minus first), then adding up speed readings ("estimate").

**Chart points.** `chartSeries` cuts the run into up to 120 equal buckets, never narrower than two readings. Empty buckets between two close readings are filled in; real dropouts stay as gaps; stopped buckets are marked. `RunAnalysisSection` asks for 60 so each column is wide enough to see.

**Weeks.** A run is turned into a local calendar day (year, month, day) once, and all week maths uses those three numbers (Monday-start weeks). That is why clock-change days cannot push a run into the wrong week. A run belongs to the day it **started**.

**Trend findings.** Last 4 weeks, first two against last two. Needs ≥ 3 runs with at least 1 in each half. Reported only if: cadence changed ≥ 3 spm, time in zone ≥ 8 points, drift ≥ 2 spm/10 min. Run and bike are never mixed.

**Personal bests.** Most time in zone, longest unbroken time in zone, highest share in zone, average closest to target, longest run. The two percentage-style bests need ≥ 10 moving minutes (2 minutes at 100% is not a best). Ties go to whoever did it first.

**Insights.** Each rule makes a candidate with a priority; the top 3 are shown. Wording rules are at the top of `insights.ts`; a test scans every sentence for judgemental or medical words. `InsightsCard` always shows "Listen to your body, and stop if you feel pain."

## Live coach (`coachStep`)

`coachStep(state, reading, config, nowMs) → { state, cue | null }`. Pure: it never changes the state passed in (a test freezes it).

- Each signal decides for itself using the **real** `coachReading` from `cadenceCoach.ts` (3 readings off target in a row; 2 in a row to be "back"). Pace is negated the same way the engine does it. Heart rate's low–high zone is fed in as "middle ± half width".
- Only `coachStep` lets a cue out: **one cue per 25 s** (`minGapMs`; anything under 20 s is raised to 20 s), **none in the first 60 s**, **at most one per step**.
- Priority: heart rate above zone → cadence → pace → heart rate below zone (off unless `cueWhenBelow`) → "back on target" cues.
- **No nagging**: each off-target cue is given at most twice (`maxRepeats`) until that signal comes back into range or goes off the other way.
- "Back on target" only comes after an off-target cue was really given for that signal.
- While heart rate is above the zone, "speed up" cues from cadence and pace are held back.
- Every cue is ≤ 8 words (tested for all ids, both sports). `state.counts` counts cues by id, on the phone only.
- A signal with no config, or no readings, is ignored. Cadence only = today's behaviour plus the spacing rules.

**How close to today's coach?** Two tests:
1. A run whose cues are already ≥ 25 s apart: `coachStep` with default settings gives exactly what `coachReading` gives, cue for cue, second for second.
2. Eight random hour-long runs (uneven reading times): `coachStep` equals "today's `coachReading` + every cue waits 25 s after the previous one".

So the differences from today are exactly three, all asked for: the 60 s warm-up, "back on target" also waits for the gap (today it can come 2 readings after a cue), and the twice-then-quiet rule (today it repeats every 25 s for ever).

## Decisions

| Decision | Other options | Why | Hard to change? |
| --- | --- | --- | --- |
| Theil–Sen for drift | Least squares; first third vs last third only | Robust to stoplights and sprints; gives an honest range. Thirds are still shown because they are easier to read. | Easy: one function. |
| Totals in seconds, with a 10 s gap rule | Count readings (what the summary does now) | Fair across slow and fast sensors; dropouts are shown as dropouts. | Easy: `MAX_GAP_SEC`. |
| Drift against targets for interval runs | Raw cadence | Planned changes are not tiring. | Easy. |
| No-nagging counted per signal "episode" | Literally "twice in a row" | With the literal rule, heart-rate-high came back after every single other cue and pace never got a turn. I hit this in a test and changed it. Stricter than asked. | Easy. |
| Heart rate below zone is silent by default | Cue it | Adagio is a cadence app; "speed up for your heart rate" felt pushy. | One flag. |
| Cadence-only keeps today's words ("Pick up the pace a bit."); with pace also coached, cadence says "Quicker, shorter steps." | One wording always | So "pick up the pace" can only mean pace when both are on. | Easy: `cueText` / `config.texts`. |
| `TrendChart` becomes a list at Accessibility text sizes | Shrink the labels | Eight labels cannot sit side by side at those sizes. | Easy. |
| Trends are analysed on the fly from saved records | Store analysis in the history file | No change to the saved format; 50 records is quick. | Would need a migration if stored later. |

Known small things: a "cadence back on target" cue can arrive late if pace cues were queued ahead of it (it is dropped if they have drifted off again). The average-cadence trend does not know if the runner changed their target between weeks. `summarizeRun` logic is duplicated because the original is private to the screen.

## How to wire it

**Summary screen** (`WorkoutSummaryScreen.tsx`, anywhere inside its `ScrollView`, e.g. after the Cadence section):

```tsx
import { RunAnalysisSection } from '../analysis/ui';
// ...
<RunAnalysisSection record={route.params} />
```

Props: `record` needs `durationSec, unit, tolerance, samples` and optionally `targetCadence, segments, paceUnit, targetPaceSeconds, gpsDistanceMeters`. Route params and `WorkoutRecord` both fit as they are.

**Trends screen** (new tab or a screen in a stack; it has its own `ScrollView`):

```tsx
import { TrendsScreen } from '../analysis/ui';
import { useWorkoutHistory } from '../workout/WorkoutHistoryContext';

function TrendsRoute({ navigation }) {
  const { workouts } = useWorkoutHistory();
  return <TrendsScreen records={workouts} onOpenWorkout={(id) => {
    const w = workouts.find((x) => x.id === id);
    if (w) navigation.navigate('WorkoutSummary', { ...w, fromHistory: true });
  }} />;
}
```

Props: `records` (required), `onOpenWorkout?` (makes personal bests tappable), `nowMs?` (previews only). It needs no account and no network.

**Live coach** in `useWorkoutEngine.ts` (I did not edit the engine). It replaces the `coachReading` call inside `useCadenceNudges`, or sits beside it behind a flag:

```ts
const coachRef = useRef(initialLiveCoachState());
useEffect(() => {
  const { state, cue } = coachStep(coachRef.current, {
    paused: !cuesActive,
    cadence: sourceLive ? currentCadence : null,          // null = lost
    paceSeconds: targetPaceSeconds != null ? livePaceSeconds : undefined,
    heartRateBpm: latestHeartRate,                         // undefined if no strap
  }, {
    sport,
    cadence: activeTargetCadence != null ? { target: activeTargetCadence, tolerance } : undefined,
    pace: targetPaceSeconds != null ? { targetSeconds: targetPaceSeconds } : undefined,
    heartRate: hrRange ?? undefined,                       // hrTargetRange(hrZones(maxHr), 2)
  }, Date.now());
  coachRef.current = state;
  if (cue) { onCoachCue(cue.kind); speak(cue.text); }      // cue.kind is the existing CoachCue
}, [readingKey, heartRateKey, cuesActive]);
```

Important: pass a number only when a **new** reading arrived for that signal (`undefined` = nothing new, `null` = signal lost). Each number counts towards the "3 in a row" streak, so passing the same heart rate again on a cadence tick would count it twice. The simplest way is one effect per signal, each passing only its own field.

Today the engine coaches cadence **or** pace (`coachMode`). `coachStep` can do both at once; to keep today's behaviour, pass only the one that `coachMode` picks.

## Where heart rate comes from

- **Bluetooth chest straps / armbands: already there.** `mobile/modules/ble-sensors` parses the standard Heart Rate service and emits `onHeartRate { id, bpm }`. In JS: `addHeartRateListener((e) => …)` from `modules/ble-sensors`. The lead needs a small hook that keeps the latest `bpm` plus a counter that goes up on each event (for the effect key), and marks it lost (`null`) if nothing arrives for about 5 s.
- **Apple Watch: not forwarded today.** I found no heart-rate code in the watch app target. It would need: (1) the watch app's workout session to collect heart rate (`HKLiveWorkoutBuilder` / an `HKAnchoredObjectQuery` for heart rate) with the HealthKit read permission and usage text; (2) sending each value over the existing `WCSession` messages next to cadence; (3) the phone-side native module passing it to JS as a new event. That is native work and needs a real watch to test.
- **Garmin**: the Connect IQ app could send heart rate in the same message as cadence; not done.
- **Max heart rate** needs a settings field: age (gives `220 − age`, shown with `AGE_ESTIMATE_LABEL`) and an optional measured maximum that wins. Show `HR_ZONES_NOTE` wherever zones are shown. None of this is medical guidance and the UI must not present it that way.

## Needs real data or a real look

- **The screens have never been rendered.** Check on a phone: chart column widths on a small screen, the band and bar colours in dark mode, the largest text size, VoiceOver reading order, the trend chart's list mode.
- Every threshold is a first guess: `MAX_GAP_SEC` 10, `DROP_MIN_SEC` 5, drift confidence (10 min, 30 windows, range 6), steady < 1.5, insight thresholds in `INSIGHT`, trend thresholds in `TREND`, heart-rate zone percentages.
- Real sensor timing: HealthKit-on-phone cadence may arrive slower than 10 s apart, which would make whole runs "no data". If so, raise `MAX_GAP_SEC`.
- The live coach has only been run on made-up timelines. Real heart rate lags effort by 20 to 60 s, so "ease off" may come late; the 3-reading streak may be too quick for a 1 Hz strap (3 s). Consider a longer streak for heart rate after trying it.
- Whether twice-then-quiet feels right on a real run, or too quiet.
