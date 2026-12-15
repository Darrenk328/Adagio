# Swimming on the Apple Watch (direction 6.3)

Branch: `release/2.0-move`, uncommitted (the lead commits). Nothing pushed, nothing uploaded.

**Nothing here has been in water or on a real Watch.** The arithmetic is unit-tested against made-up swims, both apps build, and a real swim workout session was run start to finish in the watchOS simulator (which feeds made-up strokes and laps): it started, locked, counted, cued, survived an app relaunch, ended, saved to the simulator's Health store and queued its summary. What a simulator can't show (real stroke and lap data, anything felt on the wrist, unlocking with the Digital Crown, the Watch-to-iPhone transfer) is written but unproven. The list is under "Needs a pool test".

## What's built

A swim is started and run on the Watch alone, because the phone can't come to the pool.

1. **Main screen → Swim.** A "Swim" button on the Watch app's main screen (under Start; greyed out while a run is being tracked).
2. **Start screen.** In this order: the water-safety line and the wellness line; Pool or Open water; pool length (25 m, 50 m, 25 yd); target strokes per minute (stepper, default "No target, just count my strokes"); an optional rest timer (pool only: rest every N laps for N seconds, off by default); a note that the screen locks and how to unlock it; Start swim. Every choice is remembered for next time.
3. **The swim.** A swimming `HKWorkoutSession` + `HKLiveWorkoutBuilder` (`activityType = .swimming`, `swimmingLocationType`, `lapLength` for pools). Strokes (`swimmingStrokeCount`), distance (`distanceSwimming`) and lap events come from the builder and go into the pure logic. The screen shows time, laps (open water: strokes so far), strokes per minute, and Swimming / Resting / Rest 0:22 / Paused. While locked, all of that fits on one screen without scrolling, on 40 mm and at the largest text size too.
4. **Stroke metronome.** With a target set, the wrist is tapped once per stroke at the target rate, on the same beat grid and timer as the running metronome (`PulseHaptics`). It is silent while resting (no new strokes for 8 s, or a planned rest) and while paused.
5. **Rest timer cues.** Three haptic patterns: rest, push off, last lap. They can be felt on dry land in the Watch app's "Try cues" list.
6. **Water Lock.** Turned on at Start and again at Resume, and from a "Lock screen" button. The start screen and the in-swim screen both say to hold the Digital Crown to unlock. Unlocking changes nothing about the swim; it only makes Pause and End usable.
7. **Pause and End.** Two big full-width buttons. Unlocked, they sit straight under the time, no scrolling (on a 40 mm watch the bottom edge of End is cut off by the screen edge; it is still tappable, and an unlocked screen scrolls). End always produces a summary and queues it for the phone before the save to Health is attempted, so a failed save can't lose the swim.
8. **Summary on the Watch.** Time, laps, distance, average strokes per minute, whether it was saved to Health, and a Done button.
9. **Summary to the iPhone.** `WCSession.transferUserInfo(["adagioSwimSummary": {...}])`. The phone module receives it, keeps it in UserDefaults until JavaScript takes it, and emits `onSwimSummary`.

## Files

New:

| File | What it is |
|---|---|
| `mobile/modules/adagio-core/ios/src/SwimRhythm.swift` | The pure logic (Foundation only): `SwimRhythm`, `SwimRhythmSettings`, `SwimLap`, `SwimSummary` (+ `payload`), `SwimIntervalPlan`, `SwimIntervalTimer`, `SwimIntervalSignal`, `SwimLocation`. |
| `mobile/modules/adagio-core/ios/Tests/AdagioCoreTests/SwimRhythmTests.swift` | 34 tests. |
| `mobile/ios/Adagio Watch Connection Watch App/Core-SwimRhythm.swift` | A generated COPY of `SwimRhythm.swift` (same arrangement as `Core-BeatSchedule.swift`). Don't edit it; edit the original and run `sh mobile/scripts/sync-core-to-watch.sh`. |
| `mobile/ios/Adagio Watch Connection Watch App/SwimWorkoutManager.swift` | `SwimGentleDefaults` (top of file), `SwimPoolLength`, `SwimWorkoutManager` (session, Water Lock, ticker, recovery), `SwimSummarySender` (WatchConnectivity), and a Debug-only demo. |
| `mobile/ios/Adagio Watch Connection Watch App/SwimViews.swift` | `SwimSetupView`, `SwimActiveView`, `SwimSummaryView`, the copy strings. |
| `mobile/watch-app/Core-SwimRhythm.swift`, `SwimWorkoutManager.swift`, `SwimViews.swift` | The mirror copies. |
| `docs/overnight/2.0-move/screens/watch-swim-*.png` | Simulator screenshots (made-up swim, see below). |

Changed:

| File | Change |
|---|---|
| `…Watch App/PulseHaptics.swift` (+ mirror) | `setSwimMetronome(strokesPerMinute:)`; patterns `rest`, `pushOff`, `lastLap`; metronome beats are skipped for a moment while one of those plays. Running behaviour is untouched when no swim metronome is set. |
| `…Watch App/ContentView.swift` (+ mirror) | "Swim" button and start-screen sheet; the root view shows the swim screens while a swim is on; three entries in "Try cues"; Debug-only demo hooks. |
| `…Watch App/Adagio_Watch_ConnectionApp.swift` (+ mirror) | Activates the summary sender at launch; ignores a phone-started run while a swim is on; `handleActiveWorkoutRecovery`. |
| `mobile/scripts/sync-core-to-watch.sh` | Also copies `SwimRhythm.swift`. |
| `mobile/modules/healthkit-cadence/ios/src/WatchStatusBridge.swift` | Receives `adagioSwimSummary` (`didReceiveUserInfo`), `activateForIncomingTransfers()`, and the `SwimSummaryStore` (UserDefaults buffer). |
| `mobile/modules/healthkit-cadence/ios/src/HealthKitCadenceModule.swift` | Event `onSwimSummary`; `consumePendingSwimSummaries()`; `acknowledgeSwimSummary(startedAtMs)`; activates WatchConnectivity in `OnCreate`. |
| `mobile/modules/healthkit-cadence/index.ts` | `SwimSummary`, `SwimLapDetail`, `addSwimSummaryListener(cb)`, `consumePendingSwimSummaries()`. |
| `mobile/ios/Adagio.xcodeproj/project.pbxproj` | Only the Watch target's two HealthKit purpose strings (Debug and Release), which said "running cadence" only. No file entries, no signing, bundle ID or team changes. |
| `mobile/watch-app/README.md` | A "Swimming" section. |

Nothing under `mobile/src/` was touched.

### Why there are no new file entries in `project.pbxproj`

The Watch target is a **file-system-synchronized folder** (`PBXFileSystemSynchronizedRootGroup`): every Swift file in `mobile/ios/Adagio Watch Connection Watch App/` is compiled automatically. `Core-BeatSchedule.swift` and `PulseHaptics.swift` have no entries either. The build log shows the three new files being compiled.

No `pod install` was run and none is needed to build. The two phone-side Swift files that changed were already in the HealthKitCadence pod. `SwimRhythm.swift` is new in the AdagioCore pod's folder, but no iPhone code uses it; it joins the pod the next time someone runs `pod install` (no Podfile.lock change: no podspec changed).

## The payload

Exactly the agreed shape, with one thing to know: **a property list has no null**, and both `transferUserInfo` and UserDefaults only carry property lists. So the Watch leaves out `poolLengthMeters`, `avgStrokesPerMin` and `targetStrokesPerMin` when they have no value, and the phone (`SwimSummaryStore.forJavaScript`) puts `null` back before JavaScript sees it. JavaScript always gets all eleven keys.

- `poolLengthMeters` is `22.86` for a 25 yd pool.
- `distanceMeters`: pool = laps × pool length (falls back to HealthKit's distance if no lap event ever arrived); open water = HealthKit's distance.
- `strokes` are what Apple Watch counts: strokes of the arm wearing the Watch (front crawl: every second arm stroke).
- `swimmingSec` / `avgStrokesPerMin`: with lap events, lap time and strokes inside laps; without (open water), the time between stroke readings no more than 8 s apart.
- Times are rounded to 0.1 s, distance to 0.01 m.

## How to use it from the app (not wired into any screen)

```ts
import { addSwimSummaryListener, consumePendingSwimSummaries, type SwimSummary } from '../../modules/healthkit-cadence';

const sub = addSwimSummaryListener(saveSwim);              // live arrivals
consumePendingSwimSummaries().then((list) => list.forEach(saveSwim)); // arrived while nothing listened
```

- Subscribe first, then consume. A summary that lands between the two can reach `saveSwim` twice, so **skip a `startedAtMs` you already have**. (The Watch also re-sends a summary it isn't sure arrived.)
- After the listener returns without throwing, the wrapper calls the native `acknowledgeSwimSummary`, which removes that summary from the buffer. If the listener throws, it stays buffered and comes back from `consumePendingSwimSummaries()`.
- `consumePendingSwimSummaries()` returns oldest first and empties the buffer: call it when the app can actually save.
- If Jest mocks `modules/healthkit-cadence`, add the two new functions to the mock.
- Privacy: the summary stays on the two devices. Nothing here sends it anywhere else.

## Decisions (and what else was possible)

1. **Pure logic lives in `adagio-core` and is copied to the Watch**, not written straight into the Watch folder. That is how `Core-BeatSchedule.swift` already works, and it is the only way `swift test` can reach it (the Watch target has no test target). Alternative: a watchOS unit-test target in the Xcode project; more project surgery, slower tests.
2. **Stroke data comes from the live builder's running total** (`statistics(for:).sumQuantity()`), timed by the end of the most recent sample, as the brief asked. Alternative, if a pool test shows the builder reports strokes in slow batches: an `HKAnchoredObjectQuery` on `swimmingStrokeCount`, which hands over each sample with its own start and end. The pure logic wouldn't change much (`addStrokeSample` once per sample).
3. **Live rate = strokes over a rolling 30 s window**, shown once there are 10 s of swimming, nil after 8 s without a new stroke. Strokes are whole numbers, so over 30 s one stroke is 2 per minute; a shorter window follows changes faster but jumps about. All three numbers are in `SwimRhythmSettings`.
4. **"Resting" is judged on when the Watch heard of the last stroke, the rate on the data's own time.** A reading delivered a few seconds late then doesn't look like a rest, and doesn't bend the rate.
5. **The first strokes after a rest count in the total but not in the rate.** When exactly they were swum isn't known (only the total and one timestamp arrive), so giving them a duration would be a guess.
6. **Summary averages use laps when there are any** (their times come from the Watch's own turn detection and don't depend on how often strokes are reported), and stroke timing only for open water.
7. **Per-lap strokes are worked out when asked for**, not when the lap event arrives, so strokes reported after the lap event still land in the right lap. Expect a stroke either way at lap boundaries.
8. **Reused the existing metronome instead of writing a second scheduler.** `PulseHaptics.updateContinuousMetronome` now also runs when a swim rate is set; same `BeatSchedule` grid, same strict timer. Alternative considered and rejected: driving it through the phone's Pulse Mode config (`apply(config:)` with fake settings), which would have tangled swim state with the phone's settings.
9. **Target stepper starts from the swimmer's own rate.** The first tap on + goes from "No target" to the average of their last swim (or 20 if there isn't one), then moves one stroke per minute at a time, between 12 and 40. Adagio never raises it by itself. All of these are in `SwimGentleDefaults`, marked **must be reviewed by a licensed physical therapist before release**.
10. **Rest timer is a simple plan: N laps, then N seconds.** The rest is timed from the end of the lap (lap events can arrive late), "last lap" comes when the lap before the last one finishes, a lap finished during a rest counts as the first of the next set, and 3 or more new strokes during a rest end it quietly (no "push off" tap for someone already swimming). Not built: sets with different lengths, send-off intervals ("leave every 1:00").
11. **Haptic patterns differ by number of taps as well as by feel** (rest: one `.stop`; push off: two `.start`; last lap: one `.notification`), because fine differences are hard to feel in water. I avoided `.directionUp`: on a run it means "speed up", and swim mode must never push.
12. **Safety copy first on the start screen**, above the choices, so it is read (and read out by VoiceOver) every time. Cost: Start is at the bottom of a scrolling list. Alternative: copy at the bottom next to Start.
13. **Unlocked screen puts Pause and End right under the time; locked screen puts the numbers first.** Wet fingers scroll badly, and a locked screen can't scroll at all, so each state shows what it's for without scrolling. Alternative: Apple-Workout-style swipe pages.
14. **End has no "Are you sure?"** Stopping must be easy, and ending always keeps the swim. The cost of a mis-tap is a swim that ends early (it can't be resumed).
15. **`.segment` workout events are ignored.** I don't know what HealthKit sends a third-party swim session for them, so nothing depends on them.
16. **No GPS route for open water.** Distance is whatever HealthKit reports. Adding a route would mean a location prompt inside the swim flow.
17. **The swim button is under Start on the existing run screen**, not a new activity picker. The Watch home screen redesign belongs with section 6.10.
18. **Health access for swim strokes and swim distance is asked for when the swim screen is first opened**, not at launch, and only those two plus workouts.
19. **Delivery to JavaScript is "keep until taken"**: every summary is written to UserDefaults first and removed only when JS acknowledges it or consumes the list. Alternative (emit only, buffer only when nobody listens) needs to know whether a JS listener exists for that one event, which Expo SDK 51's legacy emitter doesn't report per event.
20. **Crash recovery is implemented but narrow.** If the Watch app is relaunched with a swim still running, it re-attaches (`recoverActiveWorkoutSession`) so the swim can still be ended and saved. Only for swims (a flag in UserDefaults), so running behaves exactly as before. Per-lap stroke counts from before the crash are lost.
21. **Button text contrast:** black on yellow and green, white on a dark red (white on system yellow/green is under 2:1).
22. **The locked in-swim screen always fits one screenful.** A locked screen can't be scrolled, so the hint, time, laps, rate and status are laid out with `ViewThatFits`: the roomy layout if it fits (two-line hint, two columns, target line), otherwise a compact one (one-line "Hold Crown to unlock", one number per row, no target line), otherwise the compact one a text size smaller at a time until it fits. In the simulators the 46 mm and 40 mm watches both get the compact layout. With the largest text setting the locked screen therefore shows smaller text than the user asked for, rather than hiding the rest countdown below the edge. Alternatives: a page per number turned by the crown (Water Lock takes the crown), or dropping numbers at large text sizes.
23. **Debug-only launch hooks** (`-AdagioSwimDemo…`, `-AdagioSwimDebugEndAfter`) inside `#if DEBUG`. They exist because the simulator can't tap the Health sheet through `simctl` or hold the crown. Alternative: a UI-test target; more project changes than this job allowed.

## What is tested, and how

- **`swift test` in `mobile/modules/adagio-core/ios`** (run after the last change to `SwimRhythm.swift`): `Executed 180 tests, with 0 failures (0 unexpected)`, of which `SwimRhythmTests`: `Executed 34 tests, with 0 failures (0 unexpected)`. Before this work the suite was 146 tests, 0 failures. The 34 new tests cover: steady rate, no rate before 10 s, following a change of rhythm, 5-second-apart readings, the window not growing; resting after 8 s, rest left out of rate and swimming time, late delivery, the "swimming started" mark; totals that don't grow or go backwards, out-of-order times; per-lap strokes and times, duplicate and out-of-order laps, strokes that arrive after the lap event; pool, yard-pool, no-lap, open-water and almost-empty summaries; the payload's exact keys, rounding, omitted nulls and property-list validity; the rest timer (sets, late lap events, one- and two-lap sets, a lap during a rest, early push-off, no rest planned, clamped plans); and one whole made-up swim (two sets of 4 × 25 m) through both pieces.
- **Watch payload → phone buffer → JS shape**: checked once with a throwaway Swift script that compiled `SwimRhythm.swift` together with the real `SwimSummaryStore` source and pushed two summaries through a property-list round trip (13 checks passed: same key on both sides, junk rejected, nulls restored, duplicate kept once, oldest first, consumed once, acknowledged removed). It is not a committed test: the healthkit-cadence pod has no test target.
- **`npx tsc --noEmit -p .` in `mobile/`**: exit 0.
- **Build** (iPhone app with the embedded Watch app, after the last code edit): `cd mobile/ios && xcodebuild -workspace Adagio.xcworkspace -scheme Adagio -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd-swim build` → `** BUILD SUCCEEDED **`, exit 0. No warnings from the new or changed swim files. The built Watch `Info.plist` carries the new Health purpose strings; its bundle ID is unchanged.
- **A real swim session in the watchOS simulator** (Apple Watch Series 11 46 mm, watchOS 26.5; the simulator makes up the strokes and laps, so this proves the plumbing, not the numbers). Driven by taps on the simulator screen; screenshots `watch-swim-real-*.png` (pictures 3, 4 and 6 show the locked screen as it was before decision 22; its final look is `watch-swim-in-swim.png`):
  1. Opening Swim for the first time showed the Health sheet with Swimming Distance and Swimming Strokes, under the new purpose strings. (A new user sees two Health sheets: the existing one at first launch for running, this one when Swim is first opened.)
  2. Start swim started a swimming `HKWorkoutSession`; the clock ran; the system's water-drop icon appeared in the status bar and the on-screen unlock hint showed (`isWaterLockEnabled` read true). Pressing the crown brought up the system's own "Press and hold crown to turn off water lock" screen.
  3. Lap events arrived through the live builder (the lap count rose about every 10 s) and so did stroke counts (the live rate read 142 to 160 with the simulator's data).
  4. With the rest timer on (2 laps, 30 s): "Last lap" showed after lap 1, "Rest" after lap 2, and the rest ended by itself when strokes kept coming (the early push-off rule).
  5. At times no stroke update came for more than 8 s while laps kept arriving: the screen showed "Resting" and "—". That is simulator data, but it is exactly the risk in pool-test item 1.
  6. The app was terminated mid-swim and relaunched: the swim screen came back with the clock still running (2:03) and its 9 laps.
  7. A second swim was ended after 45 s through the real `end()` (by the Debug hook below, because the simulator can't hold the Digital Crown): the summary showed Time 0:45, Laps 2, Distance 50 yd, 138 strokes per minute, "Saved to Health."; Done went back to the main screen. The queued payload, read from the app's own preferences in the simulator: `{"startedAtMs": 1797210436268, "durationSec": 45.2, "swimmingSec": 21.7, "location": "pool", "poolLengthMeters": 22.86, "laps": 2, "distanceMeters": 45.72, "strokes": 93, "avgStrokesPerMin": 138.5, "targetStrokesPerMin": 20, "lapDetails": [{"durationSec": 11.7, "strokes": 21}, {"durationSec": 10.0, "strokes": 29}]}`. It stayed queued (no iPhone is paired with that simulator), which is the intended behaviour.
  8. Reinstalling the app while a swim was running ended the simulator's session; the next launch showed the main screen and that swim's summary was gone. Only a development situation, but it shows the limit of recovery: if watchOS can't hand the session back, the swim is lost.
- **Three bugs found by that run and by a 40 mm simulator, all fixed:** the rest-timer steppers' labels broke up letter by letter ("Ev / ery / 2"); "1 laps"; and on a 40 mm watch the locked in-swim screen ran past the bottom, hiding "Swimming" / "Rest 0:22" where a locked screen can't scroll (decision 22).
- **Screens with a made-up swim** (Debug demo, below), 46 mm at the default and the largest text size (`watch-swim-*.png`, `…-largest-text.png`) and the in-swim screens and summary on 40 mm (`watch-swim-40mm-*.png`): start screen (safety copy, choices, stepper, Start), in-swim locked, unlocked, rest, paused, summary. Looked at one by one. The in-swim and summary pictures are from the final build. The main-screen and start-screen pictures (`watch-swim-main-…`, `watch-swim-start-…`) were taken three small layout fixes earlier; those fixes did not touch what they show (the rest timer is off in them). The water-drop icon in the status bar of some 46 mm pictures is the simulator's Water Lock left on by the real session.

## Not verified (say so to Darren)

- Anything on a real Watch, and anything in water.
- Pause and Resume in a real session, and unlocking with the Digital Crown: the simulator can't hold the crown, so in the real session only Start and End (through the Debug hook) were exercised. Pause, Resume and "Lock screen" were only seen with the made-up swim.
- The numbers themselves: the simulator's strokes and laps are invented (93 strokes in 45 s).
- The Watch → iPhone transfer end to end. There is no paired iPhone + Watch simulator pair on this Mac, and I didn't run the React Native app. The phone-side Swift compiles and its buffer logic passed the throwaway check above; `onSwimSummary` has never fired in a running app.
- Haptics of any kind (the simulator has none): the metronome and the three cues have never been felt.
- Crash recovery beyond the one simulator relaunch above.

## Needs a pool test

In rough order of how much could be wrong:

1. **How often do strokes arrive?** (In the simulator they do arrive through the live builder, with gaps.) On a real Watch: every few seconds or only in batches (per length)? If updates are more than about 8 s apart, the screen will flip to "Resting", the live rate will stay "—" and the metronome will stop mid-length. Fix then: raise `restAfter` in `SwimRhythmSettings`, or switch to an anchored query (decision 2).
2. **Lap events.** (They arrive in the simulator.) On a real Watch: how long after the turn, and do their date intervals match the length swum? The rest timer and the pool summary depend on them. What arrives in open water? What are `.segment` events?
3. **Can the metronome be felt underwater?** It uses the light `.click`. It may need a stronger haptic type. Does it keep time with the wrist down and the screen off?
4. **Can rest, push off and last lap be told apart in water**, and from the metronome?
5. **Water Lock.** (It engages right after Start in the simulator.) On a real Watch: does it engage, and after holding the Digital Crown, do Pause and End respond, and does the on-screen hint disappear within a second? Does Resume lock again? Does the "Lock screen" button work?
6. **Pause, Resume, End on the Watch**, and the saved workout in Fitness/Health: a pool swim with the right lap length (also 25 yd), laps and distance.
7. **Stroke count against strokes counted by hand**, and per-lap counts (expect ±1 at each turn).
8. **The summary on the iPhone** with the phone left in a locker during the swim and the Adagio app closed: does it arrive when the two are together again?
9. **Open water**: is a distance reported without Adagio asking for location?
10. **The Health permission sheet** on a real Watch (in the simulator it lists Swimming Distance and Swimming Strokes).
11. **Rest timer feel** when lap events are late (the rest is shortened by the delay).
12. **Killing the app mid-swim** and reopening it (crash recovery).
13. The gentle defaults (12–40 strokes per minute, start at 20, rest 30 s every 2 laps) with a physical therapist.

## Account holder / developer-account / other people

- **No new capability or entitlement.** HealthKit is already on the Watch target; the `workout-processing` and `audio` background modes are already in its Info.plist; WatchConnectivity and Water Lock need neither. No bundle ID, team or signing change.
- **Health purpose strings changed** (Watch target): they now mention swim strokes and distance. Worth a read before submission.
- **Privacy policy and App Store privacy answers (account holder):** Adagio now reads and writes swimming stroke count and swimming distance in HealthKit and saves swim workouts. The data stays on the Watch and the paired iPhone.
- **Physical therapist:** `SwimGentleDefaults` at the top of `SwimWorkoutManager.swift`, and the wording on the start screen.
- **Pool test:** an Apple Watch on a wrist, in a pool, with someone else there.

## Looking at the screens without a pool (Debug builds)

```
xcrun simctl launch <watch-udid> com.darrenkapturski.Adagio.watchkitapp -AdagioSwimDemo active
```

`main | setup | active | unlocked | rest | paused | summary`; add `-AdagioSwimDemoScroll rhythm|start` (setup) or `bottom` (main), and `-AdagioSwimDemoTextSize largest`. No workout session is started and nothing is saved or sent; the numbers come from the real logic fed a made-up swim (6 × 25 m at 24 strokes per minute).

For a real session in the simulator: launch with `-AdagioSwimDebugEndAfter 45`, tap Swim and Start swim, and the swim ends by itself 45 s after it starts (the simulator turns Water Lock on but can't hold the crown, so End can't be reached by hand; touches still get through in the simulator, which a real Watch would block).

Both are compiled out of Release builds (`#if DEBUG`).

Left behind on this Mac's simulators (both shut down again):

- Adagio is installed on "Apple Watch Series 11 (46mm)" and "Apple Watch SE 3 (40mm)".
- The 46 mm one has Health access granted to Adagio, two short made-up swims in its Health store, and the settings from the real session (25 yd, rest timer on, target 20, "last swim 138 strokes per minute", one unsent summary). Deleting the app from that simulator clears the settings.
- **Water Lock is still on in the 46 mm simulator** (it survives a reboot; the water-drop icon shows in its status bar). It doesn't block touches in a simulator. To clear it, open that simulator in Simulator.app and press and hold the Digital Crown.
