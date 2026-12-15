# 2.0 "Move Your Way": status

Branch `release/2.0-move`, local only. Nothing is pushed, merged into `main`, or uploaded anywhere.

Key: ✅ built and checked here (tests, simulator) · 🟡 built, needs a real device, pool, bike or a person to finish checking · 🔴 not finished · ⏭ not built, on purpose

"Checked here" never means a real phone or watch. Nothing in 2.0 has been used on a real device yet.

## What was run, and the results

| Check | Result |
|---|---|
| TypeScript (`npx tsc --noEmit -p .` in `mobile/`) | Clean |
| Jest (`npx jest` in `mobile/`) | 67 suites, 1,478 tests, all pass |
| Swift unit tests (`swift test` in `mobile/modules/adagio-core/ios`) | 180 tests, 0 failures (34 are the swim logic) |
| iPhone app + Apple Watch app, simulator build (`xcodebuild`, Debug) | Build succeeded. Built before the last JavaScript-only fixes; no Swift changed after it |
| Garmin watch app (`monkeyc`) | Compiles for fr55, venu3, fenix7, vivoactive6 (run by the lead); the Garmin helper also reported every device in the manifest building and 6 of 6 simulator unit tests passing |
| iPhone simulator, by hand | Onboarding, Home (both designs), Simple view, walk, strength, recovery including "Feeling unwell? Stop now", plans, swimming screen, care-team share, History filter, Settings: all opened and used. Cycling: the setup screen was opened; no ride was started |
| Apple Watch simulator, by the Watch helper | A swim session ran start to finish; strokes and laps there are invented by the simulator |
| Screenshots | `screens/`: light, dark and largest text for Home (both designs), Simple view and the walk screen; light for the rest; 34 Apple Watch swim screens |

Not run: VoiceOver (the simulator cannot run it), anything with sound or wrist taps, anything on a real device.

## Features (direction section 6)

| | Item | Status | What is left |
|---|---|---|---|
| 5 | Activity model; old runs become "run" | ✅ | |
| 6.6 | Running unchanged | ✅ by a lock test written before the refactor | 🟡 one real run to confirm (checklist M22) |
| 3 | Safety rules and `gentleDefaults.ts` | ✅ | 🟡 **A physical therapist must review every number** before release |
| 2 | Wellness wording, disclaimers, tests that fail on medical words | ✅ | |
| 6.1 | Walking: measure your rhythm, comfortable target, optional nudge, ceiling, four ways to have music, summary | ✅ in simulator with a made-up rhythm | 🟡 real steps from a phone, Watch or Garmin; matched music on a real walk |
| 4 | Simple view | ✅ | |
| 6.2 | Cycling: indoor or outdoor, Gentle (the default) or Standard, sensor or phone-on-leg estimate, plans | ✅ logic and tests; setup screen seen | 🟡 a real ride; the phone-on-leg estimate has never been on a leg |
| 6.3 | Swimming, Apple Watch: Water Lock, laps, strokes, wrist taps at a stroke rhythm, rest timer, summary | ✅ logic tests and a simulator swim | 🟡 **needs a pool.** Taps never felt; crown unlock never tried; Watch to iPhone transfer never run end to end |
| 6.3 | Swimming, Garmin | ✅ compiles, unit tests | 🟡 needs a pool and a Garmin. Connect IQ gives third-party apps no stroke or length count, so lengths are marked with BACK and strokes are not shown. Devices are listed in `notes/garmin-swim.md` |
| 6.3 | Swim playlist from your own songs | ✅ | 🟡 it lists and shares song names and says how to copy the files across; it does not copy them itself. Apple Music songs cannot be copied, and the screen says so. Needs a listen in the water |
| 6.4 | Strength: 3-1-1 count, sets, rests, seated exercises | ✅ in simulator | 🟡 taps and the spoken count on a real phone. Music matched to the count is not built: the count plays over any music app |
| 6.5 | Recovery: tick box first time, "Feeling unwell? Stop now", sample programmes, share with my care team | ✅ in simulator | 🟡 PT review of the sample programmes (labelled "Sample programme. Not yet reviewed by a physical therapist."). The share is text and a spreadsheet file, not a PDF |
| 6.5 | Caregiver set-up view (stretch goal) | ⏭ | Simple view covers the big-button part; nothing lets a family member set it up for someone |
| 6.7 | Mood check-in | ✅ behind a flag that is **off** in release builds | Darren to decide whether to switch it on. The Settings line and 988 link are built |
| 6.8 | Gentle plans, "Mix it up", minutes moved this week, History filter by activity | ✅ | Analysis (rhythm over time) exists for runs and rides only, not yet for walks |
| 6.9 | Onboarding, six steps, all skippable | ✅ | |
| 6.10 | Home, two designs; two coaching tones | ✅ both built, on `alt/` branches | Darren to choose (ALTERNATIVES.md recommends tiles and warm) |
| 6.11 | Accounts and sync | ⏭ left off, untouched | Needs the account holder |
| 6.12 | Health permissions per activity; nothing leaves the phone without a tap | ✅ | 🟡 privacy policy and App Store answers need updating (below) |
| 4 | Largest text size | ✅ on Home, Simple view, walk, strength | 🟡 not every screen was looked at at the largest size (setup, plans, swimming, share were only seen at normal size) |
| 4 | VoiceOver labels, Reduce Motion, Bold Text, Button Shapes | 🟡 labels and roles are written on every new control | Never run with VoiceOver on. Needs a real phone |
| 4 | Contrast | 🟡 uses the app's existing colour pairs in light and dark | Not measured for the new screens |
| 4 | Voice loudness separate from music | ✅ builds, setting works | 🟡 never heard |
| 10 | README and store copy draft | ✅ `README.md`, `docs/store-copy-2.0-draft.md` | Darren and the account holder to read before any of it is used |

## Known gaps and rough edges

- The music choice screen after onboarding and one Settings row still use older words ("Companion mode", "metronome").
- A gentle session with matched music uses the run-styled "Now Playing" screen (decision 38).
- A gentle plan ticks off sessions by counting History; only running plans tick a specific session.
- Swims: if saving on the phone failed at the moment a summary arrived, that summary would be lost from the app (the swim stays in Apple Health). Decision 55.
- On the Apple Watch, if watchOS cannot hand an interrupted swim back to the app, that swim's summary is lost.
- With very large text, the Watch's locked swim screen falls back to normal-size text so that it always fits one screen.
- In the simulator, tapping "Start session" and then another button very quickly opened a second screen on top of the session. Not seen with normal taps; worth a try on a phone.

## Needs a human

**A licensed physical therapist**
- Every number in `mobile/src/safety/gentleDefaults.ts` (targets, nudges, ceilings, cue spacing, plan steps).
- `SwimGentleDefaults` at the top of the Watch's `SwimWorkoutManager.swift` (12 to 40 strokes a minute, start at 20, rest 30 seconds every 2 laps).
- The sample recovery programmes and the named strength exercises.

**The account holder (holds the developer accounts)**
- Privacy policy and App Store privacy answers: walking steps, pedal speed, swim strokes and swim distance are now read from Health; the optional mood answer and the "checked with my doctor" tick box are kept on the phone only; "Share with my care team" sends only what the user chooses, when they tap it.
- The accounts service (left off).
- Any TestFlight or App Store upload. None was made.

**Darren**
- Choose the Home design and the coaching tone (ALTERNATIVES.md).
- Decide on the mood check-in.
- The device, bike and pool checks at the end of `docs/phase3-real-run-checklist.md` (M1 to M22, B1 to B6, W1 to W12).
