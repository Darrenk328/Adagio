# Adagio 2.0 "Move Your Way": report

(Also kept outside the repo as `~/Developer/Adagio-2.0-MOVE-REPORT.md`.)

13 December 2026. Branch `release/2.0-move` in `~/Developer/Adagio-2.0`, made from `release/2.0` (untouched).

**Nothing was pushed, merged into `main`, or uploaded to App Store Connect, TestFlight or Garmin.** `main` is still at `80aa42b`, the same as GitHub. The Spotify flag is off. No account was created. The bundle ID and Garmin app ID are unchanged.

**Nothing in 2.0 has been used on a real phone or watch yet.** Everything below was checked with tests and in simulators only.

## What's done

All ten steps of the build order, as far as each can go without a device, a pool, a bike, a physical therapist or the account holder. 16 commits, 210 files changed.

| Area | State |
|---|---|
| Running | Unchanged, held by a test written before any refactor |
| Activity model, safety rules, wellness wording | Built, with tests that fail on medical words |
| Walking (the headline) and Simple view | Built; used in the iPhone simulator |
| Cycling out of beta | Built; setup screen seen, no ride started in the simulator |
| Swimming on Apple Watch | Built; a swim ran in the Watch simulator. **Needs a pool** |
| Swimming on Garmin | Built; compiles. Garmin gives apps no stroke or length count, so lengths are marked by hand. **Needs a pool** |
| Strength tempo | Built; used in the simulator |
| Recovery | Built; used in the simulator. Sample programmes need a PT |
| Onboarding, Home (two designs), gentle plans, History filter | Built; used in the simulator |
| Mood check-in | Built behind a flag that is off in release builds |
| Accessibility | Largest text checked on the main screens; VoiceOver never run |
| README, store copy draft | Written (`README.md`, `docs/store-copy-2.0-draft.md`) |

The full table, with what is left for each item, is `docs/overnight/2.0-move/STATUS.md`.

### Checks and results

- TypeScript: clean.
- Jest: 67 suites, 1,478 tests, all pass (also on the two option branches that differ).
- Swift unit tests: 180, 0 failures.
- iPhone and Apple Watch simulator build: succeeded.
- Garmin: compiles for fr55, venu3, fenix7, vivoactive6.

### What using it in the simulator found (all fixed)

1. **"Feeling unwell? Stop now" crashed the screen.** A mistake of mine from earlier the same evening. Fixed, and a test now scans every screen for the same mistake.
2. **After an unwell stop the summary said "Well done" and "Lovely. See you next time."** It now says "Your session is saved. Rest for as long as you need."
3. **At the largest text size** the Pause and Stop labels were cut off, the strength count slid under the buttons, and the Home heading filled the whole screen. In Simple view all three buttons were pushed off the screen. All fixed and re-photographed.
4. **Cycling opened on Standard.** It now opens on Gentle.

## How to try each activity in the simulator

Start the bundler, then open the app in an iPhone simulator:

```bash
cd ~/Developer/Adagio-2.0/mobile && EXPO_PUBLIC_DEMO_RUN=1 npx expo start --clear
```

`EXPO_PUBLIC_DEMO_RUN=1` makes up a steady rhythm, so sessions show numbers without a sensor. The Debug app is at `mobile/ios/build/dd-move/Build/Products/Debug-iphonesimulator/Adagio.app` (drag it onto a simulator, or build the `Adagio` scheme in Xcode). Never run `expo prebuild`: it deletes the Watch app.

| To try | Do this |
|---|---|
| Introduction | Fresh install. Six steps; Skip works on each |
| Walking | Home › Walking › Start walk. Stop › Finish shows the summary |
| Measure your rhythm | Walking › Measure my rhythm › Tap in time |
| Simple view | Settings › Simple view. Home becomes three buttons |
| Cycling | Home › Cycling. Gentle or Standard, indoors or outdoors |
| Strength | Home › Strength › Start. Counts lower, pause, lift |
| Recovery | Home › Recovery, tick the box, Start session. Try the red "Feeling unwell? Stop now" |
| Share with my care team | On the Recovery screen, at the bottom |
| Gentle plans | Plan tab › Gentle plans |
| Swimming (phone) | Home › Swimming: safety note, watch steps, playlist builder |
| Swimming (Watch) | Run the Watch app in a Watch simulator and open Swim. Launch options for demo screens are in `mobile/watch-app/README.md` |
| History filter | History tab, after sessions of two kinds |
| Largest text | `xcrun simctl ui booted content_size accessibility-extra-extra-extra-large` (back with `large`) |
| Dark | `xcrun simctl ui booted appearance dark` |
| Mood check-in | Add `EXPO_PUBLIC_ENABLE_MOOD=1` to the bundler command, then switch it on in Settings |

Screenshots of all of these are in `docs/overnight/2.0-move/screens/` (76 files).

## Branches (all local)

| Branch | What it is |
|---|---|
| `release/2.0-move` (`90854b7`) | The work. Uses tiles and the warm coach |
| `alt/2.0-move/home/tiles` | Same as the release branch |
| `alt/2.0-move/home/today` | One line different: Home shows one suggestion for today |
| `alt/2.0-move/coach/warm` | Same as the release branch |
| `alt/2.0-move/coach/minimal` | One line different: fewer words, quiet while all is well |
| `release/2.0` | Untouched |

No `wip/` branch was needed: nothing was left broken. The comparison and my recommendation (tiles, warm) are in `docs/overnight/2.0-move/ALTERNATIVES.md`.

## Needs Darren, the account holder, or a physical therapist

**A licensed physical therapist, before any release**
- Every number in `mobile/src/safety/gentleDefaults.ts`.
- The swim defaults at the top of the Watch's `SwimWorkoutManager.swift`.
- The sample recovery programmes and the named strength exercises (the app labels them as not yet reviewed).

**The account holder**
- Privacy policy and App Store privacy answers: the app now reads walking steps, pedal speed, swim strokes and swim distance from Health. The mood answer and the "checked with my doctor" tick box stay on the phone.
- Any TestFlight or App Store upload.
- The accounts service, which is still off.

**Darren**
- Pick the Home design and the coaching tone.
- Decide whether the mood check-in goes in.
- Read the store copy draft and README.
- The real-world checks at the end of `docs/phase3-real-run-checklist.md`: M1 to M22 (phone and watch), B1 to B6 (bike), W1 to W12 (pool). Start with M22 (one ordinary run, to confirm running is unchanged) and M18 (the unwell button).

**Known gaps** are listed in STATUS.md. The main ones: VoiceOver has never been run; voice loudness and every wrist tap have never been heard or felt; walking has no trends chart yet; strength has no matched music; the care-team share is text and a spreadsheet file, not a PDF; the caregiver set-up view was not built.

## Time log

From the commit times on this Mac (the clock is the only source; no timer was kept).

| Time | What |
|---|---|
| 19:18 | Direction saved; branch made |
| 19:24 to 19:27 | Running lock, activity model, safety rules, profile, engine |
| 19:37 to 19:40 | Walking, Simple view, Home, gentle plans |
| 19:44 to 19:49 | Cycling, strength, recovery |
| 19:52 to 19:56 | Onboarding, Settings, mood flag, README, store copy, checklist |
| 20:04 | Garmin swim (helper agent) |
| about 19:25 to 20:27 | Apple Watch swim (helper agent, about 63 minutes, alongside the rest) |
| 20:00 to 20:35 | Simulator build, the simulator pass and its fixes, screenshots, status, option branches, this report |

## Where the notes are

`~/Developer/Adagio-2.0/docs/overnight/2.0-move/`: `STATUS.md`, `DECISIONS.md` (57 decisions), `ALTERNATIVES.md`, `PROGRESS.md`, `notes/watch-swim.md`, `notes/garmin-swim.md`, `screens/`.
