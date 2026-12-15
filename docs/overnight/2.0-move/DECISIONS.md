# Adagio 2.0 "Move Your Way": decisions

Every choice made without asking, newest section last. Where Darren would want to choose (looks, coaching tone), both options were built: see ALTERNATIVES.md.

## Branches

- All work is on `release/2.0-move`, made from `release/2.0`. `release/2.0` and `main` are untouched. Nothing is pushed.
- Commits on the branch only contain code that passes typecheck and tests.

## The Activity model

1. **One table describes every activity** (`mobile/src/activity/activity.ts`): walk, run, cycle, swim, strength, recovery. Running and cycling rows are built from the existing `SPORT_CONFIG`, so their numbers cannot drift from what 1.x shipped.
2. **Running is locked by tests written before the refactor** (`runBehaviourLock.test.ts`): the full run config and three golden cue sequences (classic coach, smart coach, bike with heart-rate ceiling). They still pass unchanged.
3. **History migration needs no rewrite of saved files.** `activity` is a new optional field. Records saved before 2.0 have none and are read as a run, or a ride when the unit is RPM (`activityOf`, `migrateActivityField`, tested).
4. **History keeps 200 sessions, up from 50.** Short daily walks would otherwise push runs out of History within weeks.

## Safety (direction section 3)

5. **Every gentle number is in one file**, `mobile/src/safety/gentleDefaults.ts`, with the header "MUST be reviewed by a licensed physical therapist before release." Nothing else in the app hard-codes a gentle target, gap or limit.
6. **Gentle cue gap is 50 seconds** (allowed range 45 to 60), first cue after 90 seconds, each cue said once until the person is back in range.
7. **Targets start at the person's own measured rhythm.** Before calibration a cautious default is used and the screen says so.
8. **The ceiling is applied inside the workout engine** (`capToCeiling`), not just in the setup screen, so no screen can coach above it by mistake.
9. **Recovery never gets a "quicker" cue and has no nudge.** Below the range it says "Nice and steady".
10. **Gentle activities always use the 2.0 smart coach**, whatever the Settings switch says, because the classic coach repeats cues more often.
11. **Stopping always saves.** The gentle session screen has no Discard, and no back swipe. "Feeling unwell? Stop now" ends the session at once with no question, saves it, and shows what to do.
12. **Planned time never ends a session.** At the planned minute Adagio says so once; the person decides when to stop.
13. **Walks, recovery, swims and strength sessions are not sent to iCloud or Strava.** Only runs and rides are, as before. (Section 6.12: no health data leaves the device without the person doing it.)

## Wellness wording (direction section 2)

14. **A test fails the build if banned wording appears** (`wellnessWording.test.ts`: "rehab", "therapy", "treats", "clinically proven", "doctor recommended", diagnoses) in the copy, activity table or plans.
15. The pitch is stored once (`PITCH` in `safety/copy.ts`) and used word for word.

## Walking and Simple view

16. **Calibration has three ways in:** two minutes with a watch or the phone counting steps, tapping in time (no sensor), or setting the number by hand. Nothing is saved until the person taps "Use this".
17. **Plain language everywhere on the new screens:** "steps a minute", "turns a minute", "comfortable rhythm". No SPM, RPM or cadence.
18. **Simple view is a profile setting** (`simpleView`). It makes type and buttons larger and hides everything optional. Simple Home is exactly three buttons: "Start a walk", "Choose activity", "My progress".
19. **Main buttons are 64 points tall (84 in Simple view).**
20. **The Workout tab is now called "Move" and opens on the activity list.** Running's own first screen is one tap in and is unchanged.
21. **Music for a gentle session, four ways:** any music app alongside Adagio, a matched Apple Music playlist (the backend already tries half and double time), the person's own files at exactly their rhythm, or haptic-only ("Feel the beat").

## Plans

22. **Gentle plans are not calendars.** "About 3 walks this week" on any days. There is nothing to miss and no streak. Progress is counted from saved sessions.
23. **A plan only grows when the person says yes**, by at most the minutes in `gentleDefaults.PROGRESSION` (walk 2, recovery 1, cycle 3), one level at a time. "Make it easier" is always there.
24. **Running plans are untouched** and stay on the Plan tab; gentle plans have their own screen, linked from Home and the Plan tab.
25. **Recovery programmes are labelled as sample content** on the plan list and the plan card.

## Cycling

26. **Phone-on-leg estimate:** worked out in TypeScript from raw accelerometer readings (autocorrelation over 8 seconds), so it can be tested. It is labelled "estimate" on the setup, calibration and ride screens. It has only been tested with made-up signals and needs a real bike check.
27. **The raw readings come from the existing local-music native module** (which already uses the motion sensor), so no new native module and no `pod install` change was needed.
28. **A standard (not gentle) ride started from the new screens still gets the original ride summary**, with Strava.

## Other

29. **Voice loudness, separate from the music:** Settings has Quiet, Medium and Full. The standard speech library has no volume on iPhone, so cues quieter than Full are spoken by a small voice of Adagio's own (in the audio-ducking native module). At Full, the 1.x voice is used exactly as before, so running is unchanged unless the setting is changed. Needs a listen on a real iPhone.
30. **OpenCrawl search at session start was skipped:** it would send project details to an outside service, and the repo is the source of truth here.

## Strength, recovery, onboarding, mood (added later on 13 December)

31. **Strength count words are a metronome, not coaching.** "Down, hold, up" comes every repetition, so the 45 to 60 second gap between coaching cues does not apply to it. Nothing else is said during a set.
32. **Strength keeps the count only.** Exercises are names and a position (seated or standing). No instructions on how to do a movement: that is for a physical therapist to write.
33. **The care-team summary is plain text and a spreadsheet file (CSV), not a PDF.** PDF needs a library that is not installed, and adding one means a native rebuild. The person sees the exact text before anything is shared, and it goes only where they choose in the share sheet. Spreadsheet cells are made safe against formulas.
34. **The caregiver stretch goal was skipped.** It needs accounts.
35. **The new introduction is shown once to everyone, including people updating from 1.x.** It replaces the old intro screen (the old file is kept, unused). It asks for no permissions and every step can be skipped.
36. **The introduction does not measure the rhythm itself.** It explains it; the first session offers "Measure my rhythm". Measuring needs a real walk, not a sofa.
37. **Mood check-in is behind a flag that is off in every release build** (`FEATURES.moodCheckIn`, development builds with `EXPO_PUBLIC_ENABLE_MOOD=1` only), and off again in Settings until switched on. One optional answer before and after, kept on the phone, no advice. The support line and 988 link show in Settings and when someone answers "Low".
38. **A matched Apple Music playlist in a gentle session reuses the existing player screen**, which still looks like the run screen. The session screen for "any music app", "my files" and "feel the beat" is the new large one.

## Swimming

39. **The swim happens on the watch alone.** The phone shows how to start, keeps the swims the watch sends back, and builds a playlist list. It never claims to count strokes itself.
40. **Swims are saved once, by start time** (two summaries within 2 seconds are the same swim), and are put in History at the time they happened, not the time they arrived.
41. **Swims stay on the phone:** not sent to iCloud or Strava.
42. **The swim playlist is a list of song names, not a player.** Waterproof headphones play their own files at their own speed, so only songs already within 5% of the stroke rhythm (or 2, 3 or 4 beats a stroke) are listed. It can be shared as text.
43. **Swimming is labelled "New, and still being tested in the pool"** on its screen until someone has swum with it.

## Options for Darren

44. **Home layout and coaching tone are each one line of code** (`activity/homeLayout.ts`, `safety/coachTone.ts`), so the `alt/` branches differ from the release branch by that line only. See ALTERNATIVES.md.
45. **Both coaching tones follow the same safety rules.** Tone changes words, and whether kind words are said in between; never the gap between cues, the ceiling, or the heart-rate line.

## Found by using the app in the simulator

46. **A ride starts on Gentle.** The cycling screen used to open on Standard. Section 3 says the safe choice is the default, so a new rider gets Gentle (50 to 70 turns a minute) and Standard is one tap away on the same screen. A choice already saved on a phone is kept.
47. **After "Feeling unwell? Stop now", the summary does not praise.** It used to say "Well done" and "Lovely. See you next time." It now says "Your session is saved. Rest for as long as you need.", with a plain heart instead of a green tick, and skips the mood question. The app does not store that the person felt unwell: it only changes the words on that one screen.
48. **Headings stop growing at 58 points (68 in Simple view); body text grows all the way.** At the largest text setting the Home heading filled the whole screen. 58 points is about the size of iOS's own largest heading at that setting. One shared rule (`theme/headingSize.ts`), not a limit on each screen.
49. **Button words grow to double size, then stop,** and the icon grows with them. Beyond that, Pause and Stop no longer both fit on a session screen.
50. **At large text sizes, side-by-side things stack** and each takes the height its own words need. The strength screen scrolls, so nothing can sit under the buttons.
51. **Simple view at the largest text sizes shows the three buttons first.** The greeting is dropped and the week's minutes move below the buttons, because above them they pushed every button off the screen.
52. **The name of a session is in the top bar** ("Walk", "Sit to stand"), not in an empty-looking bar with a second title underneath.
53. **A test reads every screen's source for hooks written below an early return** (`src/__tests__/hookOrder.test.ts`). That mistake crashed the "Feeling unwell? Stop now" button for a short time in this build, and the project has no lint step to catch it.
54. **"steps/min" stays as the short unit** beside numbers; the words "Steps per minute: how many steps you take in a minute." sit under its first use. "SPM", "RPM" and "cadence" are not used on the new screens.
55. **Known gap, swims:** the phone tells the Watch a swim summary has arrived before it has finished saving it. If saving failed at that moment (a full or broken store), that one summary would be lost from the app; the swim itself is still in Apple Health. Left as is for the beta and listed in STATUS.md.
56. **History can show one activity at a time.** A row of choices (All, Walking, Cycling and so on) appears once there is more than one kind of session saved. Old runs and rides are sorted in with the rest.
57. **Gentle sessions in History say "Feel the beat"**, the name the new screens use, where runs still say "Pulse Mode".
