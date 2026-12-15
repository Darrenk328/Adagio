# 2.0 "Move Your Way": progress

Updated after every feature so the work can be picked up after a restart. Branch: `release/2.0-move` (made from `release/2.0`, which is untouched). Direction: `docs/DIRECTION-2.0.md`. Nothing is pushed.

Started 13 December 2026.

## Done (in build order)

1. **Direction saved** as `docs/DIRECTION-2.0.md`.
2. **Running locked in.** `mobile/src/activity/__tests__/runBehaviourLock.test.ts` was written against the code as it was, before any refactor.
3. **Activity model** (`mobile/src/activity/activity.ts`): walk, run, cycle, swim, strength, recovery. Old history records get an activity when loaded.
4. **Safety module** (`mobile/src/safety/`): `gentleDefaults.ts`, `safety.ts`, `copy.ts`, and wording tests that fail on medical language (strings, and every new screen's source).
5. **Saved profile** (`activity/profile.ts` + context).
6. **Workout engine** reads the activity: words, cue spacing, ceiling cap, kind words.
7. **Walking**: picker, setup, "Measure my rhythm" (sensor, tap in time, or by hand), the large session screen, the summary. Four ways to have music.
8. **Simple view** and the new Home (tiles or today).
9. **Gentle plans** (walking, cycling, recovery samples, "Mix it up"), counted from History, growing only on "yes".
10. **Cycling** as a full activity: indoor or outdoor, gentle or standard, pedal sensor or the phone-on-leg estimate.
11. **Strength tempo**: 3-1-1 count by taps and words, sets and rests, seated exercises.
12. **Recovery mode**: tick box the first time, "Feeling unwell? Stop now", no "quicker" cue, "Share with my care team" (text and spreadsheet file).
13. **Onboarding** rewritten (six steps, all skippable). **Settings**: Simple view, activities on Home, voice loudness.
14. **Mood check-in** behind a flag that is off in release builds.
15. **Swimming, phone side**: the Swimming screen (safety note, how to start on the watch, playlist from your own songs, your swims), and the inbox that saves swims sent by the Apple Watch or Garmin.
16. **Voice loudness** separate from the music (a small native voice; needs a listen on a real iPhone).
17. **Two coaching tones** (`safety/coachTone.ts`) and two Home layouts (`activity/homeLayout.ts`).
18. **README**, **store copy draft** (`docs/store-copy-2.0-draft.md`), and the device, bike and pool checks added to the end of `docs/phase3-real-run-checklist.md`.

19. **Apple Watch swim** (helper agent, reviewed and committed by the lead) and **Garmin pool swim** (helper agent, committed). Notes in `notes/`.
20. **Simulator pass**: every new screen opened and used in the iPhone simulator; screenshots in `screens/`. It found and fixed: a crash on "Feeling unwell? Stop now", a summary that praised after an unwell stop, several broken layouts at the largest text size, and a cycling default of Standard (now Gentle). Details in DECISIONS.md 46 to 57.
21. **History filter by activity**, and the two plain notes under the swim playlist.
22. **STATUS.md**, **ALTERNATIVES.md**, the four `alt/2.0-move/` branches, and the report at `~/Developer/Adagio-2.0-MOVE-REPORT.md`.

## Finished

All ten steps of the build order are done as far as they can be without a real device, a pool, a bike, a physical therapist or the account holder. What is left is in STATUS.md under "Needs a human".

## To pick up after a restart

- Typecheck: `cd mobile && npx tsc --noEmit -p .`  Tests: `npx jest` (67 suites, 1,478 tests at the last run).
- Swift tests: `cd mobile/modules/adagio-core/ios && swift test` (180 tests).
- Simulator: start the bundler with `cd mobile && EXPO_PUBLIC_DEMO_RUN=1 npx expo start --clear`, then open the Debug app in an iPhone simulator. `EXPO_PUBLIC_DEMO_RUN=1` makes up a steady rhythm so sessions have numbers without a sensor.
- Commit with explicit paths, never `git add -A`.
- Never run `expo prebuild` (it deletes the Watch app).
