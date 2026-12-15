# Adagio Watch App (watchOS companion)

Source of truth for the **"Adagio Watch Connection Watch App"** Xcode target
— a minimal watchOS app that starts a real `HKWorkoutSession` on a paired
Apple Watch and mirrors it to the iPhone via
`startMirroringToCompanionDevice()`. The phone side that receives it is
`modules/healthkit-cadence/ios/src/HealthKitCadenceModule.swift`
(`startObservingMirroredSessions` / `adopt`), surfaced in the app as the
**Apple Watch** cadence source.

## Why this folder exists

`mobile/ios/` is now committed (minus `Pods/` and `build/`), so the Xcode
watch target — `ios/Adagio Watch Connection Watch App/`, its embed phase
and entitlements — comes with a normal clone; run `pod install` in
`mobile/ios/` and build. This folder remains a mirror of those Swift files
from before that. **If you edit one, edit the other.**

The one remaining trap is **`npx expo prebuild`** (worst with `--clean`), which
regenerates `mobile/ios/` and deletes the watch target. It's blocked in this repo — see
`CLAUDE.md` → "Never run" — but if `ios/` ever gets damaged, restore with
`git checkout -- mobile/ios` or follow the steps below. The proper long-term fix is
still an Expo config plugin (e.g. the `@bacons/apple-targets` pattern) that generates
the target from tracked source.

## Recreating the target by hand (only if mobile/ios/ is lost)

Everything below was learned the hard way on a real Apple Watch SE 3;
each item was a separate real failure.

1. **File → New → Target → watchOS → Watch App.** Xcode's wizard, when run
   inside this Expo-generated project, produced a **"Watch-only App"**
   structure: a launch-prohibited *iOS* stub container (`watchapp2-container`
   product type, `ITSWatchOnlyContainer`) wrapping the real watchOS app,
   and it did **not** wire the phone target to embed anything. So:
2. On the **Adagio** (phone) target, add an **Embed Watch Content** copy-files
   phase (`dstSubfolderSpec = 16`, `dstPath = "$(CONTENTS_FOLDER_PATH)/Watch"`)
   that embeds **`Adagio Watch Connection Watch App.app`** — the inner
   watchOS app, *not* the iOS stub container (the installer rejects the stub:
   `MIInstallerErrorDomain error 92 / InvalidWatchKitApp`). Add a target
   dependency on that inner target too.
3. Watch app target build settings (it uses `GENERATE_INFOPLIST_FILE`):
   - `INFOPLIST_KEY_WKCompanionAppBundleIdentifier = com.darrenkapturski.Adagio`
   - `INFOPLIST_KEY_WKWatchOnly = NO` (YES means "no companion app exists")
   - `INFOPLIST_KEY_NSHealthShareUsageDescription` / `NSHealthUpdateUsageDescription`
   - `CODE_SIGN_ENTITLEMENTS` → `AdagioWatchApp.entitlements` (HealthKit)
   - Bundle ID must be the phone app's plus exactly one component (App Store
     Connect rejects more): `com.darrenkapturski.Adagio.watchkitapp`.
   - `INFOPLIST_FILE` → `AdagioWatchApp-Info.plist` (kept *outside* the target's
     synchronized folder). It carries `WKBackgroundModes = [workout-processing]`,
     which has no `INFOPLIST_KEY_` equivalent. Without it watchOS ends the
     workout session the moment the wrist drops — the phone saw the mirrored
     session arrive and go straight to "Not tracking".
4. Add the watch app target to the **Adagio scheme's Build list** with
   Run checked, or it simply won't build as part of the phone build.
5. **Register the Watch's UDID** on developer.apple.com (Apple Configurator
   can read it via the paired iPhone — Xcode's Devices window won't show an
   unregistered Watch). Then delete the cached watch-app provisioning
   profile under `~/Library/Developer/Xcode/UserData/Provisioning Profiles`
   so automatic signing mints one that actually includes the Watch —
   otherwise the Watch app reports "cannot be installed at this time".
6. **Developer Mode on** on the Watch itself (Settings → Privacy & Security).
7. The Watch app's store-style install may still say "integrity could not
   be verified" for a dev-signed build. Install it **directly** instead:
   `xcrun devicectl device install app --device <watch-id> "<...>/Adagio.app/Watch/Adagio Watch Connection Watch App.app"`
   — that's the path Xcode's own Run uses and it establishes trust.

## Behavior

Tap **Start** on the Watch → session starts and mirrors to the phone.
Phone status flips to "Connected" and publishes live cadence (steps/min
derived from the workout's cumulative stepCount over a 10 s window,
EMA-smoothed — HealthKit has no running-cadence quantity type). Stop is
Watch-driven; the phone never ends a mirrored session itself.

## Swimming (2.0)

A swim is started and run **on the Watch alone**: tap **Swim** on the main
screen. The phone can't come to the pool, so nothing is mirrored; the Watch
runs its own swimming `HKWorkoutSession`, taps the stroke rhythm on the wrist,
saves the workout to Health, and sends a summary to the iPhone afterwards
(`WCSession.transferUserInfo`, key `adagioSwimSummary`; received by
`modules/healthkit-cadence/ios/src/WatchStatusBridge.swift`).

- `SwimWorkoutManager.swift`: the session, Water Lock, the gentle defaults
  (top of the file: **must be reviewed by a licensed physical therapist
  before release**) and the sender of the summary.
- `SwimViews.swift`: start screen, in-swim screen, summary.
- `Core-SwimRhythm.swift`: the stroke-rate and rest-timer arithmetic. A COPY
  of `modules/adagio-core/ios/src/SwimRhythm.swift`: edit the original, run
  `sh scripts/sync-core-to-watch.sh`, and test with `swift test` in
  `modules/adagio-core/ios`.
- `PulseHaptics.swift`: `setSwimMetronome` and the "rest" / "pushOff" /
  "lastLap" patterns reuse the running metronome's beat grid.

To look at the swim screens in the simulator without water (Debug builds):
`xcrun simctl launch <watch> com.darrenkapturski.Adagio.watchkitapp -AdagioSwimDemo active`
(`main`, `setup`, `active`, `unlocked`, `rest`, `paused` or `summary`).

A real swim session also runs in the watchOS simulator (it feeds made-up
strokes and laps). The simulator turns Water Lock on but can't hold the
Digital Crown, so End can't be reached by hand there: launch with
`-AdagioSwimDebugEndAfter 45` and the swim ends by itself 45 seconds after it
starts (Debug builds only).

None of this has been in water yet. What needs a pool test is listed in
`docs/overnight/2.0-move/notes/watch-swim.md`.
