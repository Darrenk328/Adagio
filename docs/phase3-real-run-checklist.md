# Real-device test checklist (master list)

**This is the master list of everything waiting on a real-device test.** It's kept up to
date as features are built; each section says when it was added. Do it all in one session,
then report results so failures can be debugged together.

Start with the **[Test plan](#test-plan-two-sessions)**: two sessions (your iPhone +
Forerunner, then Rayan's iPhone + Apple Watch), grouped by run.

Sections:
1. [Phone locked (background modes)](#1-phone-locked-background-modes): Phase 3, added 2026-10-04
2. [Strava](#2-strava): Prompt 4, added 2026-10-04
3. [Garmin watch app release](#3-garmin-watch-app-release): Prompt 5, added 2026-10-04
4. [Pulse Mode](#4-pulse-mode): Prompt 6, added 2026-10-04 (branch `pulse-mode`, not merged yet)

---

## Test plan: two sessions

Only one iPhone + watch pair can be connected at a time, so the test is split:

- **Session A: your iPhone 17 + Forerunner 55.** Everything except the Apple Watch.
  Builds installed **2026-10-18** from `pulse-mode` (Release build, so no Metro or home Wi-Fi
  needed; new Garmin `Adagio.prg` copied and verified).
- **Session B: Rayan's iPhone 14 + Apple Watch SE 3.** The Apple Watch checks. Tell me when
  they're plugged in and I'll install the same builds.

The sections further down (1–4) define each check (letters A–I, S1–S17, G1–G13, P0–P33).
This plan says **which run covers which checks**. Runs in the same block can be done
back-to-back on one outing. Mark results in the sections below, or just list them per run.

### Session A: your iPhone 17 + Forerunner 55

**Before you go (once):** Bluetooth on, Location for Adagio = While Using, not in Low Power
Mode. Settings › Pulse Mode **off** to start. Unplug the Forerunner; Adagio should still be
in its app list. Open Adagio a minute early so the hosted backend wakes up.

### Results so far

| Date | Run | Result |
|---|---|---|
| 2026-10-18 | Darren, Spotify + Garmin, By pace, ~1.5 mi | Found: cadence cues contradicted pace, artwork/songs stuck on song 1, no Garmin distance, 0 spm in range. All fixed (`e6f6394`); re-test F1–F5. |
| 2026-10-18 | Darren, Spotify start (after Release builds went silent) | Root cause from device logs: Spotify accepted "play this list" from the background but stayed silent. Fixed with wake + add-to-queue (`95aa277`); start verified in the log. Watch start/end added (`0083052`). All devices on `0083052` (Forerunner prg verified, CadenceProto removed + backed up). |
| 2026-10-18 | Rayan, Apple Music + Apple Watch, By pace, 0.49 mi | ✅ GPS route + distance, S5 upload, ~1 reading/s, range without 0s. ❌ "Unknown song" for song 2 (fixed `6af2fed`, not yet installed). F1: cues fired; which ones (Slow down expected) not confirmed, so recheck. |

### Fixes from the 2026-10-18 run (re-test these first)

Found on the first Session A/B run: cues said "speed up" while you were well under your
target pace; the album art and the summary's song list stuck on the first song; no
distance during Garmin runs; "0–169" cadence range.

| # | Check | How to tell |
|---|---|---|
| F1 | **By-pace runs coach on pace** | Set up **By pace** (e.g. 9:00 /mi) and run clearly faster (e.g. 8:00): you get **Slow down**, never "Speed up". Run clearly slower: **Speed up**. The banner shows pace ("8:06 /mi → target 9:00 /mi"). Pulse colour (phone, Garmin, Apple Watch) follows pace too. By-cadence and interval runs still coach on cadence. |
| F2 | **Live card labels** | The cadence column says **On target / Off target** (not "pace"); the pace row still says Fast / Slow. On the Garmin: "-6 OFF TARGET" (or "-6 SPM" on small screens). |
| F3 | **Songs follow playback** | Let 3–4 songs play without touching Skip: artwork and title change within ~10 s of each new song (Apple Music ~3 s), and the summary lists every song by name. Apple Music: no "Unknown song" (seen on Rayan's 2026-10-18 run, fixed by matching on title/artist). |
| F4 | **Garmin distance** | During a Garmin run: distance on the phone's live card (last column, in your unit) and on the watch next to pace ("8:07 /mi  1.53 mi"). It matches the summary distance at the end. |
| F6 | **Spotify keeps playing after the switch** | Start with Spotify closed or idle: Adagio switches to Spotify, comes back, and the song **keeps playing**; the rest of the matched songs follow (they're added to Spotify's queue, so clear "Next in queue" first). Verified once in the device log 2026-10-18 17:12 (queued 13/13, playing on iPhone). |
| F7 | **Resume after a long pause** | Pause 30 s+, tap play: music returns (if a plain resume stays silent, Adagio switches to Spotify briefly). If it ever can't, an orange "Spotify isn't playing" card with Open Spotify appears instead of a frozen screen. |
| F8 | **Start on the watch** | Open Adagio on the Forerunner with no workout on the phone: the phone shows "Garmin run started — set up?" (a notification if Adagio is in the background/locked, then the prompt when you open it). Set up → start → the watch shows the target. |
| F9 | **End on the watch** | Back → **Save** on the watch: the phone shows the summary by itself. Back → **Discard**: the phone says the run was discarded and saves nothing. |
| F10 | **Watch app opens and closes cleanly** | Open Adagio on the Forerunner (from the phone's prompt or by hand): no "IQ !" error screen. End on the phone or with Back › Save on the watch: the watch shows SAVED (or DISCARDED) for a moment, then closes, with no error screen. (Crashes seen 2026-10-18: "Error in comm callback", "Failed invoking <symbol>"; fixed `e7179b7`, `decd07b`.) |
| F11 | **Swipe vs tap on Recent** | Swipe a recent workout left: only Delete appears (the workout doesn't open). Tap the swiped row: it closes. Tap a row normally: it opens. (Simulator-verified.) |
| F12 | **Guide tab** | Guide shows ✓ / To do for music, cadence source, your watch's setup and extras, matching your Settings, and the start/finish steps for your watch. |
| F5 | **Standing still** | Stop at a light for 20 s mid-run: no "Speed up" cue while standing. The summary range no longer starts at 0. |

### Release 1.0 checks (branch `release-1.0`)

| # | Check | How to tell |
|---|---|---|
| R1 | **Public build has no Spotify** | A build without `EXPO_PUBLIC_ENABLE_SPOTIFY=1`: the first screen shows only Apple Music and **Run without music**; Settings says "Connect Apple Music"; the Guide never mentions Spotify. A phone that was signed in to Spotify before opens signed out of it (no crash). (Settings and Guide simulator-verified; the first screen not yet.) |
| R2 | **Tester build keeps Spotify** | With `EXPO_PUBLIC_ENABLE_SPOTIFY=1` in `mobile/.env.local`: Spotify login and playback work as before, and Settings ends with "Tester build: Spotify enabled". |
| R3 | **Strava limited-beta message** | Only shows once Strava's athlete cap is reached (Strava answers 403, the server returns `athlete_limit`): connecting shows "Strava uploads are a limited beta for now…" instead of a generic error. Settings labels the section "Strava (limited beta)". |
| R4 | **New icons** | iPhone home screen, Settings › Notifications, Spotlight; the Watch's app grid and the iPhone Watch app; the Forerunner 55 app list: the lime music-note logo shows at every size (no old runner logo, no blank square). |
| R5 | **Watch app name** | The Watch's app grid and the iPhone Watch app › Available Apps show **Adagio** (it used to say "Adagio Watch Connection"). |

### Version 1.1 checks (branch `release-1.1`)

| # | Check | How to tell |
|---|---|---|
| V1 | **Get Adagio on your Garmin** | Settings › Cadence source › Garmin Watch: the button opens Adagio Running in the Connect IQ Store (or the Connect IQ app). With a watch that doesn't have Adagio, the red "isn't on this watch" line appears above it. (Simulator-verified: opens the live listing.) |
| V2 | **Dark mode follows the system** | Control Centre › Dark Mode on/off with Adagio open: every screen switches straight away (no restart): Home, Workout setup, live run, Now Playing, summary (map too), Guide, Settings, Pulse walkthrough, first screen. Nothing is unreadable: no dark text on dark, no white boxes left over. (Simulator-verified for all of these except Now Playing, the first screen and the map.) |
| V3 | **Pulse colours in dark mode** | Speed up / slow down / on target cards are the same blue / orange / green as in light mode, with the same white or black text. |
| V4 | **Apple Watch Pulse text** | Pulse Mode on, run too slow: the "−12 off target" number on the Watch is a lighter blue that's easy to read on the blue-tinted screen. |
| V5 | **iPhone VoiceOver** | VoiceOver on (Settings › Accessibility): set up in Settings (segments say "selected"), start a run, hear the cue banners, end the run, read the summary. Home: on a run, swipe up/down › Delete. Music run: Now Playing says "Skip song", "Pause workout", "End workout". See docs/accessibility.md. |
| V6 | **Apple Watch VoiceOver** | Watch VoiceOver on: a phone-started run; the Watch says "Speed up" when cued; stats read "171 spm"; Try cues buttons work. |
| V7 | **Apple Watch largest text** | Watch › Display & Brightness › Text Size max: stats and Start/Stop still readable; the screen scrolls. |
| V8 | **iPhone Voice Control** | Voice Control on: "Tap Start run", "Tap Settings", "Tap End run" work. |
| V9 | **Larger Text on device** | Settings › Accessibility › Display & Text Size › Larger Text, slider all the way right. Go through Home, Workout setup (also Intervals), a music run's Now Playing, a live run, the summary, Settings, Guide and the Pulse walkthrough: no word split mid-word, nothing cut off with "…", everything reachable by scrolling. Repeat in dark mode. |

**Results (2026-11-13, Darren's iPhone 17, release build 1.1.0 (2)):** all passed except V7, which was skipped. Rayan checks V7 on his Watch through TestFlight. Found during V9 and fixed in `d8d9935` before the final check: one-word titles and "Continuous" (Metronome) breaking mid-word, and switches sticking out of their cards on iOS 26.

#### A0 · At home, no running (~25 min)

| Checks | What to do |
|---|---|
| P0 ✅ | Already passed: the build signed with the Time Sensitive Notifications capability on 2026-10-18. |
| Cold backend (§1 extra) | Open Adagio after 20+ min idle: straight to Home, no long spinner. |
| P2, P3, P6, P7 | Home's Pulse Mode card → Turn on → walkthrough (iPhone patterns), Feel it on each, the practice quiz, then change settings, force-quit, reopen. |
| P26, P27, P28 (dot) | VoiceOver on: walkthrough + Settings read sensibly. Larger Text near max. Reduce Motion on → beat dot hidden. |
| P1 | Log out → **Run without music** → set up a run screen opens → Settings › Connect Spotify or Apple Music → log back in. |
| P20 (part 1) | Cadence source **iPhone**, Pulse Mode on, start a Run without music → the notification prompt appears once → **Allow**. End it. Repeat with source **None**: no prompt. |
| G6, G5, G18 / P18 | Open Adagio on the watch → Back within a minute = closes, nothing saved. Open again, wait 1 min+, Back → Resume. Watch vibration off → "Vibration is off" shows (needs Pulse Mode on and a phone workout running). Turn vibration back on. |
| G1 (indoors half), G8 | Garmin source, start a phone workout indoors: "Waiting for GPS" on the watch. Ignore the "Open Adagio?" prompt 3× → after ~90 s the phone says the watch didn't open + **Try again**. |
| P4 (Garmin) | Garmin workout running: Settings › Pulse Mode › Show me the patterns → Garmin → Feel it plays on the **watch**. |
| S1–S4, S13, S17 | Strava connect, untick-permission, disconnect, cancel, reconnect. Auto-upload toggle off. Open an old (pre-Oct-4) run: can't upload. |
| Location denied (§1 extra) | Location off → non-Garmin workout shows "Location is off" note → turn it back on. |

#### A1 · Outing 1: Garmin runs (~55 min total)

| Run | Setup | Checks |
|---|---|---|
| **1** (10 min) | **Spotify + Garmin**, Pulse Mode **off**, Intervals 5x, phone locked in pocket. Drift off target; also hold a steady too-slow jog for ~20 s. | Matrix **Spotify × Garmin** (A–E, H) · P30 regression (start, pause, skip, songs change per interval, End → summary) · P32 steady cadence still cues · P33 banner (check Home tab before locking) · G1 (outdoor half) · G3 / G7 (end from phone saves) · G2 (map in Garmin Connect afterwards) · S16 (no upload button; check Strava via Garmin Connect) · G9 |
| **2** (10 min) | **Run without music + Garmin**, Pulse Mode **on**, metronome **Guide beats**, Intervals 5x, phone locked. | P14, P15 (incl. new interval = 3 taps), P16, P17 (guide beats) · phone itself never vibrates · P20 part 2 (no notification prompt for a Garmin run) · P29 summary (Run complete, Pulse cue counts, pulse icon on Home) · end on the watch: Back → **Save** (G3) |
| **3** (30 min) | **Run without music + Garmin**, Pulse Mode on, metronome **Continuous** (first 15 min every other step, then turn on **Beat on every step** at a stop). Note watch battery % before/after. | P17 (continuous), P19 battery · count beats for 30 s (≈ target ÷ 4, then ÷ 2) · G4: at the end, Back → **Discard** if you don't want this one saved, otherwise Save |

#### A2 · Outing 2: iPhone-only runs (~50 min total)

Cadence source **iPhone (HealthKit)** for runs 4–6. Strava connected.

| Run | Setup | Checks |
|---|---|---|
| **4** (10 min) | **Apple Music + iPhone**, Pulse Mode **off**, Intervals 5x, phone locked. Silent switch **on**. | Matrix **Apple Music × iPhone** (A–G; C = Apple Music pauses ~2 s per cue) · silent-switch cues still audible (§1 extra) · S5–S12 (upload button, name, description, cadence ~170 not ~85, route, device name, View on Strava, no double upload) |
| **5** (15 min) | **Run without music + iPhone**, Pulse Mode on, Guide beats, **Keep screen on** on. First 5 min: phone in hand/armband, screen on. Then lock it. At ~10 min turn on **Do Not Disturb**; at ~12 min switch to **Fitness** Focus. Before starting, turn **Auto-upload** on. | P21, P24, P25 (switch to Continuous for a minute while screen on) · P22, P23 · P29 + S14 (music-free run auto-uploads; description has no songs line) |
| **6** (10 min) | **Spotify + iPhone**, Pulse Mode on (Guide beats), screen on for the first few min, then locked. Halfway, turn on **Spoken cues too**. | P31 (compact colour card on Now Playing, vibration, no spoken cues, then both) · matrix **Spotify × iPhone** (A–G) |
| After | Back home: Airplane Mode on, open run 6 → Upload → error → Retry after Airplane Mode off. | S15 |

#### A3 · Short top-ups (5 min each, walking is fine, any time)

| Setup | Checks |
|---|---|
| **Apple Music + Garmin**, Pulse Mode on | Matrix **Apple Music × Garmin** · P31 with Apple Music |
| **Spotify + None** | Matrix **Spotify × None** (A, E, F, G; no cues expected) |
| **Apple Music + None** | Matrix **Apple Music × None** |

### Session B: Rayan's iPhone 14 + Apple Watch SE 3 (later)

**Before:** tell me when both are plugged in so I can install the `pulse-mode` builds (the
Watch app changed: haptics, colour screen, Try cues). Cadence source **Apple Watch**. Use
whichever music service Rayan's phone is signed in to.

#### B0 · At home

| Checks | What to do |
|---|---|
| P5 | On the Watch: Adagio → **Try cues** → all 5 feel different. |
| P4 (Apple Watch) | Start a workout from the phone (Watch auto-starts) → Settings › Pulse Mode › Show me the patterns → Apple Watch → Feel it plays on the **Watch**. |
| P20 (watch) | Pulse Mode on, start a workout: the Watch connects within 30 s, so **no** notification prompt. |

#### B1 · One outing (~55 min total)

| Run | Setup | Checks |
|---|---|---|
| **7** (10 min) | **Music + Apple Watch**, Pulse Mode **off**, Intervals 5x, phone locked. | Matrix **(service) × Apple Watch** (A–I; I = route map in Fitness) · H end from phone · S5–S9 with a Watch-recorded run |
| **8** (10 min) | **Run without music + Apple Watch**, Pulse Mode on, **Guide beats**, Intervals 5x, phone locked, wrist down. | P8, P9, P10, P13 · phone never vibrates |
| **9** (30 min) | **Run without music + Apple Watch**, Pulse Mode on, **Continuous** (every other step, then every step). Note Watch battery. | P11, P12 (compare the heart-rate graph in Fitness with run 8) |
| Extra | If Rayan has the other music service too | Matrix for that row × Apple Watch |

---

## 1. Phone locked (background modes)

Goal: confirm Adagio keeps working **with the phone locked in a pocket**, for every
music source × cadence source, and capture what App Review will want to see.
Background modes under test: `audio`, `bluetooth-central`, `location`.

### Before you go

- [x] **Your iPhone**: Release build from `pulse-mode` installed 2026-10-18 (includes the
      background work; no Metro needed).
- [ ] **Rayan's iPhone + Apple Watch** get the same build in Session B (ask me when they're plugged in).
- [x] **Garmin Forerunner 55**: Pulse Mode `Adagio.prg` installed 2026-10-18.
- [ ] Settings → Location for Adagio = **While Using**. Bluetooth on. Not in Low Power Mode.
- [ ] Hosted backend awake: open Adagio a minute before you start (first request after
      ~15 idle minutes takes ~1 min).
- [ ] For nudge tests, pick a target you'll naturally miss (e.g. 190 spm while jogging
      easy), so cues fire.
- [ ] Optional: a second phone or a friend to film the locked phone + watch for the
      App Review demo video. Screen recording stops when the phone locks.

### How to run each test (≈ 8–10 minutes)

1. Set the cadence source in Settings, pick a playlist, start the workout
   (use **Intervals → 5x intervals** so segments change every minute).
2. Confirm on screen that cadence and/or GPS are live, then **lock the phone** and put
   it in your pocket.
3. Run/jog. Drift off target on purpose a couple of times.
4. Unlock after ~6 minutes, look at the live card, then **End workout**.

### What to check

| # | Check | How to tell |
|---|---|---|
| A | Music keeps playing while locked | You hear it the whole time |
| B | Nudges fire while locked | You hear "Pick up / Ease off the pace a bit" |
| C | Music quiets during a nudge | Spotify: volume drops. Apple Music: pauses ~2 s, then resumes |
| D | Cadence kept updating while locked | Summary **Readings** ≈ minutes × 60 (Apple Watch) or × 20 (Garmin). Far fewer = it stopped |
| E | Interval segments switched while locked | Summary **Songs played** changes around each minute mark; on unlock the segment counter isn't stuck |
| F | GPS route recorded (non-Garmin) | Summary map line is continuous, no straight-line jumps across the locked period |
| G | Distance looks right | Summary distance vs. a known route / watch / Strava |
| H | End from phone ends the watch | Garmin app closes / Apple Watch shows "Not tracking" |
| I | Watch route saved (Apple Watch only) | Fitness app → the workout shows a map |

### Test matrix

Mark each cell ✅ / ❌ / ⚠️ with the failing letters (e.g. "❌ B, D").

| Music \ Cadence source | Garmin | Apple Watch | iPhone (HealthKit) | None |
|---|---|---|---|---|
| **Spotify** | | | | |
| **Apple Music** | | | | |

Expected going in (what the background modes should cover):

- **Apple Music, any source:** everything, because Apple Music playback keeps Adagio running.
- **Spotify + Garmin:** watch messages wake Adagio, so B and D should work. F doesn't apply (no phone GPS with Garmin).
- **Spotify + Apple Watch / iPhone / None:** phone GPS (`location`) keeps Adagio running, so all checks should work.
  If something fails here, note whether the blue location indicator was showing.

### Extra one-off checks

- [ ] **Location denied:** turn Adagio's location off, start a non-Garmin workout. Now Playing
      shows the "Location is off" note; the workout still works without a route.
- [ ] **Apple Music ducking mode:** if C sounds wrong, tell me; the pause/duck switch is
      `appleMusicNudgeDucking` in `mobile/src/featureFlags.ts`.
- [ ] **Cold backend:** after 20+ minutes idle, open Adagio. It should go straight to Home
      (no long spinner) since the startup fix.
- [ ] **Silent switch on:** nudges should still be audible.

---

## 2. Strava

Prerequisites:
- [ ] Strava subscription active (required for API apps since 2026-06-30).
- [x] In Strava's API settings, athlete capacity raised to **10** (done 2026-10-18, after
      Rayan's first Connect got "403: limit of connected athletes exceeded").
- [ ] Adagio build from 2026-10-04 or later on the phone (already installed on yours).

### Connect / disconnect

| # | Check | How to tell |
|---|---|---|
| S1 | **Connect** works | Settings → Strava → orange **Connect with Strava** → sign in → Authorize. You return to Settings showing "Connected · *your name*". |
| S2 | Upload permission required | Connect again but **untick** "upload activities" on Strava's page → Adagio says it needs that permission and stays disconnected. |
| S3 | **Disconnect** works | Settings → Disconnect Strava → confirm. Section goes back to the Connect button; on strava.com → Settings → My Apps, Adagio is gone. Then reconnect for the rest. |
| S4 | Cancel is harmless | Tap Connect, then close the sign-in sheet → back in Settings, no error. |

### Upload (needs a short *outdoor* GPS run or walk, ≥ 5 min, non-Garmin source)

Use cadence source **iPhone**, **Apple Watch** or **None** (Garmin runs are never uploaded).

| # | Check | How to tell |
|---|---|---|
| S5 | **Upload button** | Summary → Strava → **Upload to Strava** → "Uploading…" → "Uploaded to Strava" + **View on Strava**. |
| S6 | **Name** | Activity title on Strava is **"Run with Adagio"**, type Run. |
| S7 | **Description** | First line **"Recorded with Adagio 🎵"**, then avg cadence and song count. |
| S8 | **Cadence** | Strava shows cadence around **160–180 spm** (your real cadence), **not ~85**. If it's ~85, Strava isn't doubling the file's per-leg value. Report it. |
| S9 | **Route** | Strava's map matches the route on Adagio's summary map; distance and time are close. |
| S10 | **Device name** | Note what Strava shows as the device ("Adagio", nothing, or something else). Screenshot it. |
| S11 | **View on Strava** | The link opens the activity (Strava app or browser). |
| S12 | **No double upload** | Tap Upload again on the same run (if offered) or reopen it from Home → shows "Uploaded/Already on Strava", no second activity on Strava. |

### Auto-upload and failures

| # | Check | How to tell |
|---|---|---|
| S13 | Auto-upload **off by default** | Fresh connect: the toggle is off; finishing a run does **not** upload until you tap the button. |
| S14 | Auto-upload on | Turn it on, finish another GPS run → it uploads by itself (summary shows Uploading… → Uploaded). |
| S15 | Offline retry | Turn on Airplane Mode, tap Upload → error + **Retry upload**; turn Airplane Mode off, tap Retry → uploads. |
| S16 | Garmin run | End a Garmin workout → summary says Garmin runs reach Strava through Garmin Connect; no upload button. If Garmin Connect ↔ Strava is linked, the run appears on Strava once (check its title). |
| S17 | Old run | A run from before 2026-10-04 says it can't be uploaded (recorded before Strava uploads). |

---

## 3. Garmin watch app release

Before testing: sideload the **latest** watch build. It changed on 2026-10-04 (GPS, Save/Discard,
Waiting for GPS). Ask me to build and copy it while the Forerunner 55 is plugged in. The phone
needs the 2026-10-04 build too (re-ask cap).

### On the watch (Forerunner 55)

| # | Check | How to tell |
|---|---|---|
| G1 | **Waiting for GPS** | Start Adagio indoors: a yellow "Waiting for GPS" line where pace goes (no pace difference shown). Go outside: it switches to your pace within a minute or so. |
| G2 | **GPS route recorded** | After a saved outdoor run, Garmin Connect shows "Run with Adagio" with a **map**, distance and pace (now using explicit location). |
| G3 | **Save** | Run more than 1 min → Back → "End run" menu → **Save** → app closes; the run is in Garmin Connect. |
| G4 | **Discard** | Run more than 1 min → Back → **Discard** → nothing new in Garmin Connect. |
| G5 | **Resume** | Back → **Resume** (or Back again) → returns to the workout, still recording. |
| G6 | **Short run** | Open Adagio, press Back within a minute → app closes, **nothing saved**. |
| G7 | **End from phone** | End the workout in the iPhone app after more than 1 min → the watch app closes and the run is saved. |
| G8 | **Phone stops re-asking** | Start a Garmin workout on the phone with the watch app closed, ignore the "Open Adagio?" prompt 3 times → after about 90 s the phone shows "Your Garmin didn't open Adagio…" with **Try again** and the prompts stop. Try again → a new prompt. Opening Adagio on the watch by hand also connects. |
| G9 | **Phone still connects normally** | Accept the first prompt → cadence and pace arrive on the phone as before. |

### After the store listing is approved

| # | Check | How to tell |
|---|---|---|
| G10 | **Install from the store** | First delete the sideloaded `Adagio.prg` from `GARMIN/APPS/`. In the Connect IQ Store app on the phone, find Adagio → Install → it appears on the watch. The store version shows the location permission at install. |
| G11 | **Store version works with the phone** | Repeat G1, G3 and G9 with the store-installed app (same app ID, so the phone link still works). |
| G12 | **Listing looks right** | Icon, hero image, 5 screenshots, description, device list and privacy/support links on the store page. |
| G13 | **In-app store link** | (Built after approval) Settings → Garmin → "Get Adagio on your Garmin" opens the listing. |

---

## 4. Pulse Mode

Vibration and colour cues, no sound needed. Design: [pulse-mode.md](pulse-mode.md).
Built on the **`pulse-mode` branch**, so install a build from that branch for these checks;
`main` doesn't have it yet. It merges only after you approve, because the music workout
screen was refactored onto a shared engine. That's why the regression checks in P30–P33
matter.

### Before you go

- [x] **Your iPhone**: `pulse-mode` Release build installed 2026-10-18; it signed with the
      **Time Sensitive Notifications** capability (P0 passed).
- [ ] **Rayan's iPhone + Apple Watch**: install in Session B (the Watch app changed:
      haptics, colour screen, Try cues).
- [x] **Forerunner 55**: Pulse Mode `Adagio.prg` copied to `GARMIN/APPS/` and verified 2026-10-18.
- [ ] Settings › Pulse Mode **on**. Pick a target you'll miss on purpose (e.g. 190 spm on an
      easy jog, then sprint a bit), so every cue fires.
- [ ] iPhone **Settings › Sounds & Haptics**: System Haptics on. Watch: haptics/vibration on.

### Setup, walkthrough, settings (phone, indoors)

| # | Check | How to tell |
|---|---|---|
| P0 | **Device build signs** ✅ 2026-10-18 | The Release build signed with `com.apple.developer.usernotifications.time-sensitive` (checked in the signed app) and installed on your iPhone. |
| P1 | **Run without music login** | Settings → Log out → Login screen shows **Run without music** under the music buttons → tap it → you're in. Workout tab opens straight on "Set up run" (no playlists). Settings shows "Running without music" → **Connect Spotify or Apple Music** takes you back to Login. (Then log back in to your music.) |
| P2 | **Walkthrough** | Home's Pulse Mode card → **Turn on** → 5-step walkthrough. Every page readable, nothing cut off, Back/Next/Done work. Turning Pulse Mode on in Settings the first time also opens it. |
| P3 | **Feel it on iPhone** | In the walkthrough with the iPhone patterns showing: each Feel it is clearly different: Speed up (2 taps), Slow down (long buzz), Back on target (soft), New interval (3 taps), Beat (short). |
| P4 | **Feel it on the watch** | During a workout, open Settings › Pulse Mode › Show me the patterns → Feel it plays on the **watch** and says "Played on your Apple Watch / Garmin". |
| P5 | **Apple Watch Try cues** | On the Watch, open Adagio → **Try cues** → each of the 5 feels distinct (rising, falling, success, start, click). |
| P6 | **Practice quiz** | Step 5: Feel a cue → pick a meaning → right/wrong shows with the answer. |
| P7 | **Settings stick** | Change metronome / toggles, force-quit Adagio, reopen → same settings. |

### Apple Watch run (phone locked in a pocket, wrist down)

| # | Check | How to tell |
|---|---|---|
| P8 | **Cues on the wrist** | Speed up = rising buzz, slow down = falling buzz, back on target = success tap, all felt mid-run with the wrist down. The **iPhone does not vibrate**. |
| P9 | **Watch screen** | Raise your wrist: blue ⬆ SPEED UP / orange ⬇ SLOW DOWN / green ✓ ON TARGET card, plus the cue text for a few seconds. Readable in sunlight? |
| P10 | **Guide beats** | Metronome = Guide beats: right after each speed up / slow down cue, 8 clicks at about half your target (every other step). Steady, not lumpy? |
| P11 | **Continuous metronome** | Metronome = Continuous: count beats for 30 s, which should be ≈ target ÷ 4 (e.g. 170 → ~42). Then turn on "Beat on every step" → double. Note battery used per 30 min. |
| P12 | **Heart-rate gaps** | After a Continuous run, open Fitness → that workout → Heart Rate. Note any gaps (Apple pauses heart rate while the motor runs). Compare with a Guide-beats run. |
| P13 | **Intervals** | 5x intervals: each segment change gives a "start" tap + "Interval 2 of 5…" banner on the phone; the metronome follows the new target. |

### Garmin run (Forerunner 55)

| # | Check | How to tell |
|---|---|---|
| P14 | **Two taps vs long buzz** | Mid-run, can you tell **speed up (2 quick taps)** from **slow down (1 long buzz)** without looking? (Garmin says Forerunners may ignore vibration patterns; ours are separate buzzes, so they should work.) |
| P15 | **Other cues** | Back on target = one medium tap; new interval = 3 quick taps. |
| P16 | **Colour screen** | Whole screen turns dark blue (SPEED UP + ▲) / orange (SLOW DOWN + ▼) / green (ON TARGET); cue word shows on the top line for 5 s. Readable outdoors? |
| P17 | **Beats steady** | Guide beats and Continuous: even rhythm? Does a cue arriving mid-beat cut it off or garble it? |
| P18 | **Vibration off** | Watch Settings → System → Sounds & Alerts → Vibration off → the screen shows "Vibration is off" at the bottom; no crash. Turn it back on. |
| P19 | **Battery** | Note the watch battery drop over a 30-min run with Continuous on vs off. |

### iPhone only (cadence source iPhone HealthKit, no watch)

| # | Check | How to tell |
|---|---|---|
| P20 | **Permission prompt timing** | First Pulse run with iPhone cadence: "Adagio Would Like to Send You Notifications" appears once. A watch run where the watch connects normally **never** shows it. A run with cadence source None doesn't either. |
| P21 | **Screen on: felt?** | Phone in hand / armband, screen on: are the vibrations noticeable while running? (No official data; this is the big unknown.) |
| P22 | **Locked: notification cues** | Lock the phone: off-pace cues arrive as Lock Screen notifications ("⬆ Speed up · 160 → target 170 spm") with a buzz. Felt in a pocket / armband? Only the latest one stays on the Lock Screen; they're gone after the workout ends. |
| P23 | **Focus modes** | Turn on **Do Not Disturb**, then separately **Fitness** Focus: cues still come through (time-sensitive). iOS may ask once whether to allow time-sensitive notifications from Adagio; choose Allow. Settings › Notifications › Adagio shows a **Time Sensitive Notifications** switch. |
| P24 | **Keep screen on** | Pulse Mode › Keep screen on during runs: screen doesn't auto-lock during the run, and auto-lock works again afterwards. |
| P25 | **Phone metronome** | Continuous metronome with the screen on: steady beat; it stops while locked and resumes when you unlock. |

### Accessibility

| # | Check | How to tell |
|---|---|---|
| P26 | **VoiceOver** | With VoiceOver on, each cue banner is read out ("Speed up. 160 → target 170 spm"), and the colour panel reads its state. |
| P27 | **Big text** | Settings › Accessibility › Larger Text near max: Run screen, banner, walkthrough still readable, nothing overlaps badly. |
| P28 | **No flashing** | The colour changes once per zone change, not every second near the edge of your range, and never flashes. With Reduce Motion or Dim Flashing Lights on, the small beat dot disappears. |
| P29 | **Music-free summary** | After a Run without music: "Run complete", no Songs, a **Pulse Mode cues** box with counts; Home shows a pulse icon and "Pulse Mode". Strava upload works and the description has no songs line. |

### Regression: music runs after the refactor

| # | Check | How to tell |
|---|---|---|
| P30 | **Pulse Mode off = as before** | Spotify and Apple Music runs behave exactly as before: start/auto-start, pause, skip, intervals switch songs, End → summary with songs, Strava upload, Apple Watch / Garmin auto-start and End. New: each spoken cue also shows as a banner. |
| P31 | **Pulse Mode on + music** | Pulse Mode on with Spotify: vibrations + compact colour card at the top of Now Playing, **no spoken cues** (music isn't ducked). Turn on "Spoken cues too" → both. |
| P32 | **Steady cadence still cues** | (A fix made while building this.) With Garmin, hold a steady too-slow jog: a cue still fires after ~3 readings (it used to stall when the number didn't change). |
| P33 | **Workout banner** | Leave the workout screen mid-run (Home tab): the "workout in progress" banner shows the playlist name, or "Run without music". |

---

## Report back

After each session, send me results per run (A0–A3, then B0–B1), or the filled matrix
(section 1), S1–S17, G1–G13, P0–P33, R1–R5 and V1–V9, plus anything odd. Session A results can come in
before Session B happens.
Screenshots of summaries help, especially **Readings** counts and maps, and the Strava
activity page (title, description, cadence, device). I'll fix what fails, then write the
App Review notes and demo-video script from what passed.

---

## Version 1.2 checks (added by the overnight build, 2026-11-16; branch `release/1.2`)

Nothing below could be checked in the simulator: it has no Taptic Engine, no Watch link and no music.

| # | Check | How to tell |
|---|---|---|
| B1 | **iPhone beat is steady** | Pulse Mode on, Metronome Continuous, no watch, screen on, 170 spm, 5 minutes: taps feel even, with no stutter when the screen is busy (scroll Settings while it runs). |
| B2 | **No drift** | Same, 30 minutes next to any metronome app at the same BPM: still together at the end. |
| B3 | **Beat follows the music** | Apple Music run with the metronome on: the pill says "with the music"; taps stay with the song for a whole track instead of sliding. Turn the setting off: taps go back to the exact target. |
| B4 | **Tap to the beat** | During B3, tap the pill, tap along 6–8 times: "Synced", and the taps land on the song's beat. |
| B5 | **Timing nudge** | Slide to +100 and −100 ms: the beat clearly moves later / earlier. Find the value that feels right with your headphones and report it. |
| B6 | **Metronome sound (beta)** | Turn it on: a soft tick on each beat, in time with the vibration; music keeps playing (Apple Music in Adagio, and Spotify or YouTube Music in the background); it carries on with the phone locked; a spoken cue doesn't kill it. Try wired, speaker and Bluetooth. |
| B7 | **Tempo change mid-run** | Interval run 160 → 180: the beat changes at a beat with no double tap or gap. |
| B8 | **Apple Watch beat** | Continuous on the Watch: steady; no stutter every few seconds (it used to restart whenever the phone re-sent the target). |
| B9 | **Watch follows the phone** | Apple Music run with an Apple Watch: Watch taps keep time with the song; Tap to the beat on the phone moves the Watch's taps within about 5 s; the nudge moves them too. Note how far off they feel before nudging (that is the clock difference). |
| B10 | **Garmin beat** | Forerunner 55, Continuous, 170 spm, 30 minutes next to a metronome app: still together at the end (it used to run slow). Recorded cadence is not disturbed. |
| B11 | **Indicator** | "Metronome on · 170" on the run screen and Now Playing; "Guide beats" for a few seconds after a speed up / slow down cue; VoiceOver reads it. |
| B12 | **Back from the background** | Lock the phone for a minute and unlock: the taps resume without a burst. |

| # | Check (VoiceOver on, version 1.2) | How to tell |
|---|---|---|
| A1 | **Headings** | Rotor set to Headings: swipe down jumps Settings section to section (Music, Matching, Cadence source, Pulse Mode, Strava), and through the Guide and summary. |
| A2 | **Escape** | Two-finger Z closes the Pulse walkthrough and the Beat timing sheet. |
| A3 | **Magic Tap** | Two-finger double-tap on the run screen and Now Playing pauses, again resumes. |
| A4 | **No double speech** | Pulse Mode off (spoken cues) with VoiceOver on: each cue is spoken once, by VoiceOver. |
| A5 | **Read status** | Run screen: focus the elapsed time, double-tap: hears elapsed, cadence against target, distance. |
| A6 | **New controls** | The "Metronome on" pill, Tap pad, Timing nudge slider (swipe up/down changes it by 5 ms) and cadence hero all read sensibly. Summary map reads as one item. |

---

## Version 1.3 checks (added by the overnight build, 2026-11-17; branch `release/1.3`)

| # | Check | How to tell |
|---|---|---|
| L1 | **Import songs** | Home › My music files › Add songs from Files: pick MP3 and M4A files (try one from iCloud Drive). They appear, "Finding the beat…" turns into a BPM within a few seconds. An Apple Music download is refused cleanly. |
| L2 | **Tempo is right** | For 5 songs whose BPM you know (or tap along with a metronome app): the BPM shown is right, or exactly half/double. Fix one by tapping it and typing a tempo. |
| L3 | **Plays at your cadence** | Start run at 170: the song's beat matches a metronome app at 170 (or 85). No chipmunk pitch. Skip works. Lock screen shows the song; headphone pause/next work; a phone call pauses it; unplugging headphones pauses it. |
| L4 | **Beat on the music** | With Pulse Mode › Metronome › Continuous: the vibration lands on the song's beats from the first beat, for the whole song, without tapping anything. (Bluetooth headphones: note how far off it feels.) |
| L5 | **Spoken cue** | Pulse Mode off: a "pick up the pace" cue lowers the music, speaks, and the music comes back. |
| F1 | **Footfall sync, music** | My music files › Footfall sync on, phone in a pocket: within about 10 s the card says "locked to your steps" and beats land on your feet. Speed changes aren't audible as lurches. Stop running: it lets go within 2 s. Try an armband (expected to be worse). |
| F2 | **Footfall sync, beat** | Companion run, Pulse Mode › Continuous + Footfall sync: the vibration drifts onto your steps and stays. |
| F3 | **Battery** | A 30-minute run with footfall sync on vs. off: compare battery used. |
| S1 | **Pair a footpod** | Settings › Cadence source › Bluetooth sensor › Search: the pod appears, Connect works, live spm shows. A pod already connected to its own app fails with the "one connection" message. |
| S2 | **Run with the pod** | A 20-minute run, phone locked in a pocket: cadence and cues the whole way. Walk out of range and back: it reconnects by itself. |
| S3 | **COROS treadmill** | (If you can borrow a COROS watch) Indoor Run › Virtual Run: does it appear as a sensor and send cadence? |
| K1 | **Bike mode** | With a crank sensor: Workout › Cycling, target 85 rpm: live RPM, "Spin faster" / "Ease off" cues, no cues while coasting to a stop. |
| W1 | **Structured workout** | Home › Workouts › Cadence Builder › Start: each step is spoken as it starts, the bar fills, targets change with the steps. Edit a copy, save, force-quit, reopen: it's still there. |
| P1 | **Paste import** | (Needs the backend deployed and Apple Music connected) Home › Import a playlist › Paste 10 songs: most are found, tempos shown, "Use these songs", then start at a cadence and they play. |
| P2 | **YouTube import** | (Needs `YOUTUBE_API_KEY` on the server) Paste a public YouTube Music playlist link: match report, YouTube branding and Terms link shown. A private link gives a clear message. |
| C1 | **Companion mode** | Start YouTube Music or Spotify, then a Companion run: cues duck the music briefly, the metronome sound (if on) mixes in, the music keeps playing with the phone locked. |

---

## Version 2.0 checks (added by the overnight build, 2026-11-17; branch `release/2.0`)

| # | Check | How to tell |
|---|---|---|
| N1 | **New look** | Home, Plan, History, Settings and the first-run intro in light and dark mode, and at the largest text size: nothing cut off, tab labels readable. |
| N2 | **Plan** | Plan › Find a plan › 5K › Start today: the week shows, "Start" runs today's session, walk breaks have no cadence cues, and after the run the session is ticked. Force-quit and reopen: the plan is still there. Check the Today card changes after midnight. |
| N3 | **Distance steps** | A workout with a "400 m" step: the step ends when the distance is covered (GPS or watch distance), not by the clock. |
| N4 | **Analysis** | After a real run: the summary's cadence chart and time-in-zone look right against what you remember. History › Trends after several runs. |
| N5 | **Smart cues** | A 20-minute run drifting off target on purpose: nothing in the first minute, each cue at most twice, "back on target" when you return. Compare with Settings › Coaching › Smarter cues off. |
| N6 | **Heart-rate ceiling** | With a Bluetooth strap paired and a ceiling set: "ease off" when you go above it, no "speed up" cues while above. |
| N7 | **Bike** | A ride with a crank sensor: no cues while coasting, the five cycling workouts start, and the ride uploads to Strava as a Ride (needs the backend deployed). |
| N8 | **Accounts (demo)** | Development build with `EXPO_PUBLIC_DEMO_ACCOUNTS=1`: Welcome, sign up, sign out, delete account, "Continue without an account", all with VoiceOver and at the largest text size. Runs stay on the phone after sign-out and delete. |
| N9 | **Sign in with Apple** | (After the account holder enables the capability and an account service exists) the Apple sheet appears, cancel is quiet, sign-in completes. |
| N10 | **Footfall sync v2** | As F1/F2, plus: changing pace, a walk break, and stopping at a kerb. Does it let go and re-lock cleanly? |

---

## Version 2.0 "Move Your Way" checks (added 2026-12-13; branch `release/2.0-move`)

None of these have been done on a real device. The simulator has no step counting, no motion sensor, no haptics, no pool and no bike.

### Needs a device (iPhone, Apple Watch or Garmin)

| # | Check | How to tell |
|---|---|---|
| M1 | **First-run introduction** | Fresh install: six steps, the pitch reads in full, Skip works on every step, "Simple" makes the next steps larger. Updating from 1.x also shows it once. |
| M2 | **Measure my rhythm** | Move › Walking › Measure my rhythm, phone in a pocket (and again with an Apple Watch, and a Garmin): after 2 minutes the number looks like your real steps a minute. Stop early: it still gives a number or says why not. |
| M3 | **Tap in time** | Cadence source None: Measure my rhythm › Tap in time while walking. The number is close to the watch's. |
| M4 | **A 10-minute walk** | No cue in the first 90 seconds. Walk too fast on purpose: "Nice and easy. Slow down a little." once, and not again for about 50 seconds. Back in range: "Great rhythm." The voice is slow and clear. |
| M5 | **Ceiling** | Set "Never coach me above" just over your rhythm, add a nudge of 5: the target on screen never goes past the ceiling, and no "quicker" cue asks for more. |
| M6 | **Planned time** | At 10 minutes Adagio says the time is up, and the walk carries on until you tap Stop. |
| M7 | **Stop always saves** | Stop after 1 minute: the walk is in History. Force-quit mid-walk: note what happens (the run screen's behaviour is the same engine). |
| M8 | **Feel the beat** | Walking with "Feel the beat": taps on the watch or phone at your rhythm, no sound, phone locked. |
| M9 | **Music matched to a walk** | Apple Music playlist with a target near 100: songs are found (half or double time), and cues duck the music. |
| M10 | **My files on a walk** | "My music files" from a walk: each song plays at exactly your steps a minute. |
| M11 | **Simple view** | Settings › Simple view: Home is three buttons; a walk can be started, paused and stopped with VoiceOver on and at the largest text size. Buttons are easy to hit. |
| M12 | **Recovery** | The tick box is needed once. "Feeling unwell? Stop now" ends the session at once, shows the message, and the session is saved. No "quicker" cue ever. |
| M13 | **Share with my care team** | The preview matches History; Share opens the share sheet; the spreadsheet file opens in Numbers. Nothing is sent before you pick where. |
| M14 | **Strength tempo** | Sit to stand, 3-1-1: the taps and words land on the seconds, the rest is counted in "3, 2, 1", Pause holds the count, Stop saves. With the phone on silent the taps still come. |
| M15 | **Gentle plans** | Follow "Gentle start": three walks tick it off; the "add 2 minutes?" question appears only then; "Stay the same" keeps it; next week uses the answer. |
| M16 | **Heart-rate limit, gentle** | With a strap and a limit set: "Let's ease off and slow down." when above it. |
| M17 | **Mood check-in (development build only)** | `EXPO_PUBLIC_ENABLE_MOOD=1`, switch on in Settings: the question is optional before and after; "Low" shows the support line and the 988 link opens. Confirm it is absent from a release build. |

### Needs a bike

| # | Check | How to tell |
|---|---|---|
| B1 | **Gentle ride, pedal sensor** | Move › Cycling › Gentle, indoors: target near 60, gentle cues, no cues while coasting. |
| B2 | **Phone-on-leg estimate** | No sensor, "Estimate my pedal speed with this iPhone", phone in a snug thigh pocket, indoor bike: compare the number with a real sensor or a 15-second count at 50, 60, 70 and 90. Note how long it takes to settle and whether it ever shows a number while you are still. Try a loose pocket. |
| B3 | **Estimate outdoors** | The same on the road: is it usable at all, or should it be offered indoors only? |
| B4 | **Indoor has no GPS** | An indoor ride asks for no location and saves no route; an outdoor ride saves one. |
| B5 | **Standard ride from Move** | Cycling › Standard: the original ride summary appears and the ride can go to Strava. |

### Needs a pool

| # | Check | How to tell |
|---|---|---|
| W1 | **Apple Watch swim** | Open Adagio on the Watch › Swim, 25 m pool: Water Lock comes on, lengths and strokes are counted, the wrist taps at the stroke rhythm you chose. Compare lengths and strokes with a count by eye for 8 lengths. |
| W2 | **Taps under water** | Can you feel the stroke taps while swimming? At which rhythms? |
| W3 | **Rest timer** | Stop at the wall: the rest count starts by itself and the taps stop; pushing off starts them again. |
| W4 | **Swim reaches the phone** | Save on the Watch with the phone in the locker: the swim appears in Adagio (Move › Swimming and History) once the phone is near, once only, with the right start time. |
| W5 | **Garmin swim** | The same on a Garmin (which models offer Swim, and which count strokes, is in `docs/overnight/2.0-move/notes/garmin-swim.md`). |
| W6 | **Garmin swim reaches the phone** | The swim summary message arrives on the iPhone. The simulator cannot check this (it can only fake a phone through Android). |
| W7 | **Swim playlist** | With your own files imported: the list for your stroke rhythm sounds right in the water on waterproof headphones. |
| W8 | **Open water** | (Apple Watch) distance looks right against a known course. Never test alone. |
| W9 | **Garmin: what it counts** | (Adds to W5.) On the Garmin, lengths are marked by pressing BACK and strokes are not measured. Check: the "Swim?" line shows in the first minute and opens the Pool swim menu (hold MENU, hold BACK, or hold the screen, depending on the watch); BACK marks a length once (not twice on a double press); the wrist taps can be felt and told apart (stroke beat, length, last length, rest, push off). |
| W10 | **Garmin: what the watch reports** | After a swim, the second summary page ("WATCH DATA") shows whether the watch filled in its own distance, cadence and SWOLF. Write down what it shows, and how the saved swim looks in Garmin Connect. |
| W11 | **Garmin: runners see no change** | Open Adagio on the Garmin for a run as before: nothing different except the dim "Swim?" line in the first minute. |

### Added after the 2.0 simulator pass (13 December 2026)

| # | Check | How to tell |
|---|---|---|
| M18 | **"Feeling unwell? Stop now" on a phone** | Move › Recovery › Start session, then the red button: the session ends at once with no question, the screen says what to do, "I’m okay. Close" opens a summary that says "Your session is saved. Rest for as long as you need." (no "Well done"), and the session is in History. With VoiceOver on, the message is read out. |
| M19 | **Largest text on a real phone** | Settings › Accessibility › Larger Text at the top setting: Home shows the first activity without scrolling, a walk shows the number with Pause and Stop both fully readable, the strength count scrolls and nothing hides under the buttons. Repeat with Simple view on: all three Home buttons fit. |
| M20 | **Text size changed during a session** | Change the text size from Control Centre in the middle of a walk: the time cards redraw correctly (in the simulator they once came back empty before a fix). |
| M21 | **Voice loudness by ear** | Settings › Voice loudness: Quiet, Medium and Full sound clearly different with music playing, and the music still dips while Adagio speaks. |
| B6 | **A ride starts on Gentle** | On a fresh install, Move › Cycling opens with Gentle ticked. Choose Standard, leave and come back: Standard is still ticked. |
| W12 | **Apple Watch pool list** | The 13 pool checks in `docs/overnight/2.0-move/notes/watch-swim.md`, starting with whether the 8-second "resting" gap is right for real stroke readings. |
| M22 | **Running is unchanged** | Do one ordinary run the way you did on 1.x (Move › Running, same playlist and watch): the screens, the cues, the summary and Strava all behave as before. |
