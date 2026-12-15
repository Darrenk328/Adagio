# Pulse Mode

Cadence coaching you can **feel and see**, with no sound needed. It's built for Deaf and
hard-of-hearing runners and works with or without music. Planned and approved 2026-10-04
(Prompt 6), and built on the `pulse-mode` branch. Real-device checks are in
[phase3-real-run-checklist.md §4](phase3-real-run-checklist.md#4-pulse-mode).

## What the runner gets

- **Vibration cues** on one device only: the watch when one is connected, otherwise the iPhone.
  - **Speed up / slow down** are on by default.
  - **Back on target** is on by default: one tap after you return to range following a cue.
  - **New interval** fires when an interval segment changes.
- **Metronome** is off by default. Settings offers three choices:
  - **Guide beats** (recommended): 8 beats at the target right after each speed up / slow down cue.
  - **Continuous**: a beat for the whole run.
  - Beats land on every other step by default; "every step" is optional.
- **Screen colours** on the phone and watch: blue + ⬆ SPEED UP, orange + ⬇ SLOW DOWN, green
  + ✓ ON TARGET. The colour changes once per zone change and never flashes.
- **Cue banner**: every cue, spoken or not, also appears as large text on the workout screen,
  and VoiceOver reads it out. No alert in the app is audio-only.
- **Run without music**: available from the Login screen or the top of the playlist list. It
  goes Setup → Run screen and skips playlists and song matching.
- **Visual walkthrough**: shown the first time Pulse Mode is turned on, and any time from
  Settings › Pulse Mode › "Show me the patterns".
  - Each pattern is drawn, described in words, and can be played with **Feel it**.
  - It ends with an optional practice quiz.
  - It shows the patterns for the runner's own watch.

## Patterns

| Cue | Apple Watch (`WKHapticType`) | Garmin (`Attention.vibrate`) | iPhone (Core Haptics) |
|---|---|---|---|
| Speed up | `.directionUp` (rising) | 2 × 120 ms, 180 ms apart | 2 sharp taps |
| Slow down | `.directionDown` (falling) | 1 × 700 ms | 0.7 s buzz |
| Back on target | `.success` | 1 × 220 ms | 0.15 s soft buzz |
| New interval | `.start` | 3 × 120 ms | 3 taps |
| Metronome beat | `.click` | 1 × 80 ms | 1 sharp tap |

The single source of truth for wording is [`mobile/src/pulse/patterns.ts`](../mobile/src/pulse/patterns.ts).
Keep it in sync with:
- [`PulseHaptics.swift`](../mobile/ios/Adagio%20Watch%20Connection%20Watch%20App/PulseHaptics.swift)
- [`AdagioPulse.mc`](../garmin-watch/source/AdagioPulse.mc)
- [`PulseFeedbackModule.swift`](../mobile/modules/pulse-feedback/ios/src/PulseFeedbackModule.swift)

Garmin cues are built from separate single buzzes on one Timer, because Garmin's docs say
Forerunners don't support multi-profile vibration patterns.

## When cues fire

One decision drives spoken nudges, haptics and the banner:
[`cadenceCoach.ts`](../mobile/src/cadence/cadenceCoach.ts).
- A cue needs 3 off-target readings in a row, and comes at most once every 25 s (the same
  rule as the spoken nudges).
- "Back on target" fires after 2 in-range readings that follow a cue.
- Every reading counts, including a steady, unchanged number
  (`LiveCadenceContext.cadenceReadings`).
- The screen colour follows readings with 2-reading hysteresis, so it doesn't flicker at the
  edge of the range.

## Where it runs (and why)

| | Locked / wrist down | Notes |
|---|---|---|
| **Apple Watch** | ✅ | Apple allows `WKInterfaceDevice.play` in the background only with an active workout session (Adagio always has one), and requires the **Audio** background mode for haptics during a workout (`UIBackgroundModes: audio` in `AdagioWatchApp-Info.plist`). |
| **Garmin** | ✅ | The Adagio app is in the foreground during the run. Calls are guarded with `Attention has :vibrate` and the watch's own Vibration setting; the screen shows "Vibration is off" if that setting is off. |
| **iPhone, screen on** | ✅ | Core Haptics, and a native metronome timer. |
| **iPhone, locked** | ⚠️ notification | Apple: no haptics in the background. Instead, cues become a **time-sensitive local notification** (`⬆ Speed up · 162 → target 170`). It buzzes and shows the words on the Lock Screen, and each one replaces the last. Permission is asked only when Pulse Mode is on, cadence is coming from the iPhone or none, and a watch hasn't connected within 30 s. |

The watch runs its own metronome and guide beats, because sending every beat over Bluetooth
would wobble. The phone sends only settings, which ride along with each target update, and
cues.

### Time-sensitive notifications

- **Entitlement:** `com.apple.developer.usernotifications.time-sensitive`, in
  `mobile/ios/Adagio/Adagio.entitlements`.
  - It needs a paid developer team, which Adagio has, and no request to Apple.
  - Automatic signing adds the capability to the App ID on the next device build.
  - Without the entitlement, iOS quietly downgrades the notifications to normal ones, which
    Focus can silence.
- **Focus:** time-sensitive notifications break through Focus modes such as Do Not Disturb
  and Fitness when that Focus allows time-sensitive notifications, which is the default.
  - The runner can turn this off per app in iOS Settings › Notifications › Adagio.
  - iOS may ask once whether to keep allowing them.
  - The app reads this setting (`getNotificationStatus().timeSensitive`).
- **App Review:** time-sensitive is meant for alerts that need attention right away. A live
  coaching cue during an active workout fits that. Never use it for anything else.

### Apple Watch heart rate

Apple warns that HealthKit stops collecting heart rate while the haptic engine runs.
Occasional cues barely matter. The **Continuous** metronome can leave gaps in heart-rate
data, and Settings and the walkthrough say so.

## Code map

| Piece | File |
|---|---|
| Cue decision + colour zone | `mobile/src/cadence/cadenceCoach.ts` |
| Spoken cues (now optional) | `mobile/src/cadence/useCadenceNudges.ts` |
| Shared workout engine (NowPlaying + Run) | `mobile/src/workout/useWorkoutEngine.ts` |
| Music-free run screen | `mobile/src/screens/RunScreen.tsx` |
| Settings storage | `mobile/src/pulse/PulseSettingsContext.tsx` |
| Cue delivery (watch / phone / notification) | `mobile/src/pulse/usePulseFeedback.ts` |
| Colour panel, cue banner, beat dot | `mobile/src/pulse/PulseVisuals.tsx` |
| Walkthrough + Feel it | `mobile/src/pulse/PulseOnboarding.tsx` |
| Settings section | `mobile/src/pulse/PulseModeSection.tsx` |
| iPhone haptics / notifications / keep-awake | `mobile/modules/pulse-feedback/` |
| Watch messaging | `setPulseConfig` / `sendPulseCue` in `modules/healthkit-cadence` and `modules/garmin-cadence` |
| Apple Watch | `PulseHaptics.swift`, `ContentView.swift`, `WorkoutMirroringManager.swift` |
| Garmin | `AdagioPulse.mc`, `AdagioCadenceView.mc`, `AdagioApp.mc` |

## Open questions for the real-device test

These come from the research and are listed in checklist §4:
- Can each cue be felt mid-run, on each device, and in a pocket or armband?
- Is `.click` / the Garmin timer steady at ~1.4 Hz?
- Does a new Garmin `vibrate()` cut off one that's still playing?
- Does the Forerunner 55 respect long vs short buzzes?
- How large are the heart-rate gaps with Continuous on?
- Does a time-sensitive cue come through Do Not Disturb and Fitness Focus?
- How much battery does it use?
