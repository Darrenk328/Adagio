# Garmin watch app: pool swim (2.0 move)

Status: built and compiled for every watch in `garmin-watch/manifest.xml`. Screens were walked
through in the Connect IQ simulator on two watches. **Nothing here has been in water, on a real
watch, or connected to a real iPhone.** The section "What needs a pool test" lists what is still
unknown.

Wellness wording only. The stroke-beat numbers are gentle starting values and must be reviewed by
a licensed physical therapist before release (marked at the top of `garmin-watch/source/AdagioSwim.mc`).

## What was built

1. **Choosing Swim.** The app still opens straight into a run, exactly as before. In the first
   minute the run screen shows one small dim line at the bottom: "Swim? Hold MENU" (five-button
   watches), "Swim? Hold BACK" (Venu 3, Venu 3S, vivoactive 5) or "Swim? Hold screen" (watches
   with no menu key). That opens a "Pool swim" menu.
2. **Pool swim menu.** Next, Pool length (25 m, 50 m, 25 yd), Stroke beat (Off, or 10 to 80 per
   minute in steps of 2), Rest timer (until I press START, or 15 to 120 s), Last-lap tap (Off, or
   every 2 to 20 laps). All four are remembered in `Application.Storage`.
3. **Start screen.** "POOL SWIM", the chosen pool and beat, the line "Swim where there's a
   lifeguard. Never swim alone." and "Press START" (or "Press TOP BUTTON").
4. **Recording.** START closes the run that began at app open (discarded, it is under a minute)
   and starts an `ActivityRecording` session with `Activity.SPORT_SWIMMING`,
   `Activity.SUB_SPORT_LAP_SWIMMING` and `:poolLength` in metres, named "Adagio Swim".
5. **In the water (buttons only, the touch screen is ignored).** BACK marks a lap (3 s guard
   against a double press). START starts a rest; START again ends it. BACK during a rest opens
   End swim: Save, Discard, Resume.
6. **Haptics** (`AdagioSwimPulse.mc`, same one-timer queue and fixed time grid as
   `AdagioPulse.mc`, which is untouched):
   - stroke beat: one 100 ms tap per stroke at the chosen rate, only while swimming
   - lap marked: one 200 ms buzz
   - last lap of a set: two 200 ms buzzes
   - rest: one 600 ms buzz, and the beat stops
   - push off: three 120 ms taps, the beat restarts on the third (only when a rest timer is set)
   - the beat is skipped just before and after a cue so the two cannot blur together
7. **Summary on the watch.** SAVED / DISCARDED / NOT SAVED (under a minute) / NOT RECORDED, then
   laps, distance, strokes per minute ("not measured" in the shipped build), time, and whether the
   phone has confirmed receipt. A second page, "WATCH DATA (for the pool test)", shows what the
   watch itself reported (distance, average cadence, last SWOLF) so a pool tester can see whether
   the firmware fills those in.
8. **Summary to the phone.** One dictionary via `Communications.transmit`, see "What the phone
   must do".
9. **Stroke estimate (not in the build).** `AdagioStrokeSensor.mc` counts arm swings from the
   accelerometer. It is excluded from every build and labelled an estimate. See decision 6.

## Files touched

All under `garmin-watch/`. `manifest.xml` is unchanged (same app id, no new permission). No key
was created, copied or printed.

Changed:

| File | Change |
|---|---|
| `source/AdagioApp.mc` | re-offers an unconfirmed swim summary at start (in try/catch); ignores phone messages during a swim; `swimOfferable()`; `closeRunForSwim()`; saves a swim if the app is closed |
| `source/AdagioDelegate.mc` | `onMenu` and `onHold` open the Pool swim menu when a swim can be chosen. START, Back and taps untouched |
| `source/AdagioCadenceView.mc` | the hint line; stops its timer once a swim has taken over |
| `resources/strings/strings.xml` | swim strings |
| `monkey.jungle` | `base.excludeAnnotations = strokeSensor` (outside the generated block) |
| `README.md` | "Pool swim" section |

New in `source/`:

| File | What it holds |
|---|---|
| `AdagioSwim.mc` | review-me constants, saved settings, `supported()`, labels, the queue of summaries the phone has not confirmed |
| `AdagioSwimMath.mc` | pure functions: pool metres, distance, target limits, beat period, strokes per minute, lap cue, clock |
| `AdagioSwimPulse.mc` | swim haptics |
| `AdagioSwimSession.mc` | the swim state machine, recording, summary |
| `AdagioSwimView.mc` | start, swimming, rest and summary screens |
| `AdagioSwimDelegate.mc` | buttons, End swim menu, Pool swim menu |
| `AdagioStrokeSource.mc` | default: no stroke count (`strokes()` is always null) |
| `AdagioStrokeSensor.mc` | accelerometer estimate, excluded from builds |
| `AdagioSwimTests.mc` | unit tests |

## Per-device support

Generated from the installed SDK's device files
(`~/Library/Application Support/Garmin/ConnectIQ/Devices/<id>/compiler.json`, `simulator.json`,
`<id>.api.debug.xml`), SDK 9.2.0. "Swim symbols" counts these ten names in the device's API file:
`SPORT_SWIMMING`, `SUB_SPORT_LAP_SWIMMING`, `poolLength`, `swimSwolf`, `swimStrokeType`,
`averageDistance`, `registerSensorDataListener`, `vibrate`, `addLap`, `setTimerEventListener`.
"App buttons" are the ones an app can see (the LIGHT button is not one).

| Product id | Watch | CIQ API | App memory | Touch | Buttons | How Swim is chosen | Swim symbols in device API file | Swim offered |
|---|---|---|---|---|---|---|---|---|
| `fr55` | Forerunner® 55 | 3.4.2, 3.4.6 | 128 KB | no | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr165` | Forerunner® 165 | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr165m` | Forerunner® 165 Music | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr255` | Forerunner® 255 | 5.2.0 | 512 KB | no | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr255m` | Forerunner® 255 Music | 5.2.0 | 768 KB | no | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr255s` | Forerunner® 255s | 5.2.0 | 512 KB | no | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr255sm` | Forerunner® 255s Music | 5.2.0 | 768 KB | no | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr265` | Forerunner® 265 | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr265s` | Forerunner® 265s | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr57042mm` | Forerunner® 570 42mm | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr57047mm` | Forerunner® 570 47mm | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr955` | Forerunner® 955 / Solar | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr965` | Forerunner® 965 | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fr970` | Forerunner® 970 | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix7` | fēnix® 7 / quatix® 7 | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix7s` | fēnix® 7S | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix7x` | fēnix® 7X / tactix® 7 / quatix® 7X Solar / Enduro™ 2 | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix7pro` | fēnix® 7 Pro | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix843mm` | fēnix® 8 43mm | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix847mm` | fēnix® 8 47mm / 51mm / tactix® 8 47mm / 51mm / quatix® 8 47mm / 51mm | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenix8solar47mm` | fēnix® 8 Solar 47mm | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `fenixe` | fēnix® E | 6.0.2 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `epix2pro47mm` | epix™ Pro (Gen 2) 47mm / quatix® 7 Pro | 5.2.0 | 768 KB | yes | 4 | hold UP (Menu) | 10 of 10 | yes |
| `venu3` | Venu® 3 | 5.2.0 | 768 KB | yes | 2 | hold BACK (Menu) | 10 of 10 | yes |
| `venu3s` | Venu® 3S | 5.2.0 | 768 KB | yes | 2 | hold BACK (Menu) | 10 of 10 | yes |
| `venu441mm` | Venu® 4 41mm | 6.0.2 | 768 KB | yes | 2 | touch and hold the screen | 10 of 10 | yes |
| `venu445mm` | Venu® 4 45mm / D2™ Air X15 | 6.0.2 | 768 KB | yes | 2 | touch and hold the screen | 10 of 10 | yes |
| `vivoactive5` | vívoactive® 5 | 5.2.0 | 768 KB | yes | 2 | hold BACK (Menu) | 10 of 10 | yes |
| `vivoactive6` | vívoactive® 6 | 6.0.2 | 768 KB | yes | 2 | touch and hold the screen | 10 of 10 | yes |
| `venux1` | Venu® X1 | 6.0.2 | 768 KB | yes | 2 | touch and hold the screen | 10 of 10 | yes |

Result: **Swim is offered on all 30 products.** No product had to be excluded. The app still
checks at run time (`AdagioSwim.supported()`: `Toybox has :ActivityRecording`,
`Activity has :SPORT_SWIMMING`, `Activity has :SUB_SPORT_LAP_SWIMMING`, `Attention has :vibrate`,
`Application has :Storage`). If any check fails on some firmware, the hint and the menu never
appear and the app is the run app it was.

What "offered" means and does not mean: the symbols exist, the code compiles for that watch, and
the menu trigger exists in that watch's key map. It does not mean the swim was tried on that
watch. Only `fr55` and `venu3` were opened in the simulator; none were tried on hardware.

Sport constants and `minApiLevel`: the manifest's `minApiLevel` is 3.2.0. `Activity.SPORT_SWIMMING`
and `Activity.SUB_SPORT_LAP_SWIMMING` are marked "API Level 3.2.0" in the SDK docs, so they are
inside the minimum. (The older `ActivityRecording.SPORT_SWIMMING` is 1.0.0 and deprecated; not used.)

## What Connect IQ does and does not expose for swimming

`$SDK` = `~/Library/Application Support/Garmin/ConnectIQ/Sdks/connectiq-sdk-mac-9.2.0-2026-06-09-92a1605b2`.

| Claim | Where it was checked |
|---|---|
| A third-party app can start a lap-swimming recording: `createSession` with `:sport`, `:subSport` and `:poolLength` (Float, metres). The docs say `:poolLength` is required for lap swimming and that without it "activity data may have undefined behavior" | `$SDK/doc/Toybox/ActivityRecording.html` |
| `Activity.Info` has **no stroke-count field, no length-count field** and there is no callback for "length finished" | `$SDK/doc/Toybox/Activity/Info.html` (full field list read) |
| `Activity.Info` does have `swimSwolf` ("from the previous length"), `swimStrokeType` ("from the previous length") and `averageDistance` (average stroke distance "from the previous interval"), API 1.2.2. The docs' supported-device lists for these include all 30 products | same file; symbols also present in every `<id>.api.debug.xml` |
| `Activity.Info.currentCadence`, `averageCadence`, `elapsedDistance` exist with no swim-specific promise | same file |
| `ActivityMonitor.Info` has nothing swim-specific (steps, floors, intensity minutes and so on) | `$SDK/doc/Toybox/ActivityMonitor/Info.html` |
| `Session.setTimerEventListener` only reports timer events (start, stop, pause, resume, lap, and so on). Lap data only; nothing about lengths or strokes | `$SDK/doc/Toybox/ActivityRecording/Session.html` |
| Raw accelerometer is available: `Sensor.registerSensorDataListener` (API 2.3.0), x/y/z in milli-g, up to 4 s per batch; every one of the 30 lists a 100 Hz maximum accelerometer rate | `$SDK/doc/Toybox/Sensor.html`; `maxAccelRate` in each `simulator.json` |
| Using `Toybox.Sensor` needs the **Sensor permission** in the manifest | compile experiment: `ERROR: fr55: ...: Permission 'Sensor' required for '$.Toybox.Sensor'.` |
| Null is allowed in a transmitted dictionary and in Storage | `Communications.TransmitType` and `Application.PropertyValueType` in the docs |
| Venu 4 (both sizes), vivoactive 6 and Venu X1 have no Menu key (only enter and esc) | `keys` in each `simulator.json` |
| On Venu 3, Venu 3S and vivoactive 5 the Menu key is a hold on the same button as Back | `keys` in each `simulator.json` (same location, `isHold: true`) |

**What is not known:** whether the watch firmware runs its own length and stroke detection during
a recording started by a third-party app, and therefore whether `swimSwolf`, `swimStrokeType`,
`averageDistance`, `currentCadence` or `elapsedDistance` are ever filled in for us. The docs do
not say. The simulator returned nothing for them ("--" on the watch-data page). Only a pool swim
on a real watch can answer it. Because of that, the app does not rely on any of them: laps are
marked by hand and the metronome works on its own.

## Decisions, and what was considered instead

1. **Run stays the default; Swim is one hold away in the first minute.** A start-up "Run or
   Swim?" screen would add a press for every runner, and the phone's "Start on watch" flow expects
   the watch to begin recording as soon as it opens. A second app (its own store listing) would
   need a new app id, which is not allowed. The Menu key and touch-and-hold did nothing before, so
   runners lose nothing. The cost: a swimmer has to notice the hint, and has 60 seconds. After the
   first minute the run is a real run and the offer goes away on purpose, so a long run can never
   be thrown away by a stray hold.
2. **The run is closed only when the swimmer presses START on the swim screen.** Opening the menu
   and backing out leaves the run exactly as it was. The phone is told the same thing it is told
   for an accidental open: `{event: "ended", saved: false, reason: "short"}`. No phone change needed.
3. **Laps are marked by hand** (BACK), because Connect IQ gives no length or stroke count (above).
   Alternative: trust `elapsedDistance` from the watch. Rejected until a pool test shows it is filled in.
4. **Buttons only in the water.** Water on a touch screen causes false touches, so taps, swipes
   and holds are swallowed while swimming or resting.
5. **Rest timer is off by default** (rest lasts until START). The phone's gentle defaults use a
   30 s rest; on the watch an open-ended rest was judged the gentler default because nothing buzzes
   a swimmer back in before they are ready.
6. **The accelerometer stroke estimate is built but switched off.** It needs the Sensor permission.
   Adding a permission changes what the store listing asks users to accept, and the estimate has
   never seen real swimming, so it is kept out by `base.excludeAnnotations = strokeSensor`. With
   it off, `strokes` and `avgStrokesPerMin` are null and the watch shows "not measured". To turn
   it on: change the jungle line to `noStrokeSensor` and add `<iq:uses-permission id="Sensor"/>`
   (steps at the top of `AdagioStrokeSensor.mc`). When on, the watch labels the number "est.".
7. **`"event": "swimSummary"` is sent alongside `"type": "swimSummary"`.** The brief asked for
   `type` only. The phone app that is in the store today reads any dictionary without an `event`
   key as a cadence update (see below), which would mark the watch app as "running" and could
   prompt "run started on watch". With `event` present, today's phone routes it to listeners that
   ignore unknown event names. It is one extra key and the rest of the shape is exactly as asked.
8. **A summary the phone has not confirmed is kept and sent again** (up to 5 kept; re-sent when
   the app next opens and every 15 s while the summary is on screen). A phone left in a locker is
   the normal case at a pool. So the same summary can arrive twice: the phone must de-duplicate
   on `startedAtSec`.
9. **`durationSec` is the whole session including rests.** Average strokes per minute (when
   measured) uses swimming time only.
10. **Swims under a minute are discarded**, same rule as runs.
11. **Limits mirror `mobile/src/safety/gentleDefaults.ts`** (10 to 80 strokes per minute, default
    off). Monkey C cannot import that file, so the numbers live in two places and both need the
    same physical-therapist review.
12. **A lap is one pool length.** The screen says LAPS; distance is laps times pool length.

## Checks that were run

Command form (from the README), run from `garmin-watch/`:
`"$SDK/bin/monkeyc" -f monkey.jungle -d <device> -o bin/Adagio-<device>.prg -y keys/developer_key.der -w`

- **Baseline** (before any change), `fr55`: `BUILD SUCCESSFUL`, no warnings.
- **Final sources, all 30 products**: 30 of 30 printed `BUILD SUCCESSFUL` and nothing else. Zero
  errors, zero warnings. That includes the five asked for:
  ```
  fr55: BUILD SUCCESSFUL
  fr265: BUILD SUCCESSFUL
  fenix7: BUILD SUCCESSFUL
  venu3: BUILD SUCCESSFUL
  vivoactive5: BUILD SUCCESSFUL
  ```
  After the 30-product run only three code comments were reworded; the five above were compiled
  again after that, with the same output.
  One warning appeared during development and was fixed, not hidden:
  `AdagioSwimSession.mc:217,12: Statement is not reachable`.
- **Test build** (`-t`, `fr55`): `BUILD SUCCESSFUL`.
- **Package check** (`monkeyc -e -r ...` written to a scratch folder, not uploaded anywhere):
  `39 OUT OF 39 DEVICES BUILT`, `BUILD SUCCESSFUL`. (39 is the number of hardware part numbers
  across the 30 products in the SDK's device files.)
- **Size on fr55**, the smallest watch (128 KB app limit): code grew from 9,041 to 24,257 bytes,
  data from 3,456 to 8,570 bytes. The simulator's memory readout was 39.2 of 123.8 KB on the run screen and 47.5
  with the swim menus open.
- **Unit tests in the simulator** (`monkeydo ... fr55 -t`): `Ran 6 tests`,
  `PASSED (passed=6, failed=0, errors=0)`. The last run used a scratch copy of the final sources
  with the phone sends replaced by a no-op (so the simulator would not ask for an Android phone);
  an earlier run of the unchanged repo build gave the same result.
- **Stroke-estimate variant** (scratch copy with the jungle line flipped and the Sensor permission
  added; the repo is unchanged): compiles for `fr55`, `fr265`, `fenix7`, `venu3`, `vivoactive5`
  (`BUILD SUCCESSFUL` each); tests `Ran 11 tests`, `PASSED (passed=11, failed=0, errors=0)`.
  Those tests feed it made-up sine waves (for example "24/min for 120 s counted 48",
  "80/min for 60 s counted 80"). They show the arithmetic is self-consistent. They say nothing
  about real swimming.
- **Screens seen in the simulator.** With the real build on `fr55`: the run screen with "SPM",
  "--", "Waiting for GPS" and the hint "Swim? Hold MENU". Everything after that was driven with a
  **scratch copy** that differs from the repo in two ways only: START on the run screen opens the
  swim menu (the simulator's hold-for-Menu could not be automated), and every phone send is
  replaced by a no-op. Seen on `fr55`: the menu, pool length cycling 25 m, 50 m, 25 yd and
  surviving an app restart, the stroke-beat list, rest timer and last-lap rows, the start screen
  with the safety line, START to swimming, BACK counting a lap, a second BACK inside 3 s ignored,
  lap 2 of a 2-lap set going to an automatic 15 s rest and back to swimming, START to rest, BACK
  to End swim, Save after a minute giving SAVED / LAPS 2 / DISTANCE 50 m / STROKES/MIN not
  measured / TIME 1:07, and the watch-data page (all "--"). Seen on `venu3`: the hint, the menu
  (Next chosen by touch), the start screen ("Press TOP BUTTON"), a screen tap while swimming doing nothing, BACK
  counting a lap, top button to rest, End swim, Resume, Discard and the DISCARDED summary.
  Layout problems found there were fixed (safety line now breaks at the sentence; the bottom hint
  alternates when both halves do not fit; rest row spacing).
  The wording "Swim? Hold BACK" for Venu 3, Venu 3S and vivoactive 5 was added after the last
  simulator run (those watches showed "Swim? Hold MENU" before, which names a button they do not
  have). It compiles; it has not been seen on screen.

## What could not be verified here

- The real Menu-hold and touch-and-hold triggers. The code path behind them was exercised, the
  hold itself was not.
- The 26 products that were compiled but never opened in the simulator (layout, fonts).
- Any vibration. The simulator does not buzz.
- **Watch to iPhone `swimSummary` message.** This needs a real Garmin watch and a real iPhone.
  The simulator can only fake a phone link through an Android phone on ADB; with the normal build
  it puts up "There is no data connection. Please connect an Android device to ADB". So the
  transmit, the "Sent to phone" confirmation and the re-send were never seen working.
- The saved activity. The simulator wrote no FIT file that could be inspected.

## What needs a pool test (real watch, real water)

1. Does a third-party lap-swim recording save, and how does it look in Garmin Connect: sport
   "Pool Swim"? pool length right? one length per lap press? distance right, wrong, or zero?
2. The "WATCH DATA" page after a swim: are distance, average cadence and last SWOLF filled in or
   "--"? This decides whether the watch's own counts could ever replace hand-marked laps.
3. Buttons underwater and with wet hands: is BACK for a lap easy to hit at the wall? Is the 3 s
   guard right?
4. Does the touch screen stay ignored in water on a touch watch? The docs note some watches turn
   a right swipe into a Back press, which here would count a lap. Needs checking on a Venu or
   vivoactive.
5. Can the stroke beat be felt while swimming, and at which rates? Is 100 ms long enough?
6. Can lap, last lap, rest and push off be told apart by feel alone?
7. Does the push-off countdown land when expected, and does the beat restart cleanly after it?
8. Is "Swim? Hold MENU" noticed, and is one minute long enough to get to the start screen at
   the poolside?
9. Battery and memory over a long swim (an hour) on the Forerunner 55.
10. Does the summary reach the iPhone afterwards, including when the phone was out of range
    during the swim, and does it arrive only once from the user's point of view?
11. The stroke estimate, if anyone wants it: turn it on (decision 6), swim counted lengths of
    each stroke type, compare the estimate with a hand count. Freestyle, breaststroke and
    backstroke move the wrist differently; the thresholds were chosen without any real data.

Before any of this goes to users: a licensed physical therapist reviews the numbers at the top
of `AdagioSwim.mc` and the SWIM block in `mobile/src/safety/gentleDefaults.ts`.

## What the phone must do

Nothing was changed in `mobile/modules/garmin-cadence/ios/src/`. This is what was read there and
what follows from it.

**Today's behaviour** (`GarminCadenceModule.swift`, `onMessageReceived`): a bare number is a
cadence; a dictionary with a String `"event"` is emitted as `onWatchEvent {event, saved, reason}`
and handling stops; **any other dictionary is emitted as `onCadenceReceived`** with whichever of
`cadence`, `speedMps`, `distance` are present (none, for an unknown dictionary). On the JS side
any cadence event marks the watch app as running (`LiveCadenceContext.tsx`) and
`GarminWatchStart.tsx` calls `watchRunStarted(true)`. The watch-event listeners act only on
`started` and `ended` and ignore other names. That is why the summary carries
`"event": "swimSummary"`: today's phone app ignores it harmlessly.

**The message:**

```
{
  "type": "swimSummary",
  "event": "swimSummary",
  "startedAtSec": 1797200000,      // Unix seconds; also the swim's id
  "durationSec": 1260,             // whole session, rests included
  "poolLengthMeters": 25.0,        // 25.0, 50.0 or 22.86
  "laps": 20,                      // pool lengths, marked by hand
  "distanceMeters": 500.0,         // laps x pool length
  "strokes": null,                 // number, or null = not measured
  "avgStrokesPerMin": null,        // number, or null = not measured
  "targetStrokesPerMin": null      // number, or null = no stroke beat was set
}
```

**To do on the phone:**

1. In `onMessageReceived`, check `payload["type"] == "swimSummary"` **before** the `"event"`
   branch and emit a new event (for example `onSwimSummary`) with the fields above.
2. Treat `strokes`, `avgStrokesPerMin` and `targetStrokesPerMin` as optional. Null arrives as
   `NSNull`; show "not measured" (or no target), never 0.
3. De-duplicate on `startedAtSec`. The same summary can arrive more than once, and can arrive
   hours later, when the watch app is next opened near the phone.
4. Do not take a swim summary as a sign that a run is in progress.
5. When a swimmer presses START on the watch, the phone gets
   `{event: "ended", saved: false, reason: "short"}` for the run that opened with the app. That
   is existing behaviour for an accidental open; nothing new is needed, but it will happen
   every swim.
6. If strokes are ever shown and came from the estimate, label them an estimate. Today they are
   always null.

## Housekeeping

- No git command that changes state was run. Nothing was uploaded.
- Build outputs are in `garmin-watch/bin/` (gitignored).
- Scratch copies used for the simulator and the stroke variant are outside the repo, in the
  session scratch folder, and can be deleted.
- The Connect IQ simulator was quit when the work finished.
