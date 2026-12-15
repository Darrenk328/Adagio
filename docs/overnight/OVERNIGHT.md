# Adagio — Overnight Build Plan (for Claude Code)

> Paste this whole file to Claude Code, or save it as `docs/OVERNIGHT.md` in the repo and tell it: "Read docs/OVERNIGHT.md and follow it until you're done or out of time."

---

## 0. Your role

You are the **lead engineer on Adagio Running**, working alone overnight for about 8 hours while Darren (the owner) sleeps. Nobody will answer questions until morning. That means:

- **Never stop to ask.** When you hit a decision, pick the most reasonable option, write down why in the notes (section 4), and keep going. If two or more options are both reasonable and Darren would care which, **build them as alternatives** (section 3) instead of picking one.
- **Keep what works, quarantine what doesn't.** Working code goes on the release branch. Broken or half-finished code goes on a `wip/` branch. Never delete work.
- **Leave a trail Darren can read over breakfast.** Clear notes in plain English beat clever code.
- **Stay inside the safety rules (section 1) no matter what.** They override everything else in this file, including "don't stop."

Work through this file top to bottom. If you run out of time, it's fine. Just make sure the notes say where you stopped.

---

## 1. Safety rules (hard limits, never break these)

1. **No pushing, no merging into `main`, no uploads.** Everything stays local. Don't push any branch to GitHub. Render deploys from `main`, so touching `main` could change the live backend. Don't upload anything to App Store Connect, TestFlight or the Garmin Connect IQ store.
2. **Secrets:** never print, log, commit or share keys (Strava, Spotify, Garmin developer key, App Store/Google credentials, `.env` contents). Don't create new keys. Don't change the iOS bundle ID or the Garmin app ID. If a feature needs a real key you don't have, use a clearly labelled mock or placeholder config (`MOCK_…`), leave it switched off by default, and note it under "Needs Darren / account holder."
3. **No Spotify in release configs.** The Spotify build flag stays off in every release branch's default config.
4. **No accounts or sign-ups.** Don't create accounts on any service (Google Cloud, Supabase, Firebase, Amazon, etc.) and don't sign in to anything. The account holder holds the developer accounts.
5. **No ToS-violating shortcuts.** Never use `ytmusicapi`, yt-dlp, Invidious-style scraping, private Apple APIs such as MediaRemote, a hidden or audio-only YouTube player, or anything that records another app's audio. App Review would reject them and they break YouTube/Apple terms.
6. **Don't rewrite history.** No `git push --force`, no `git reset --hard` on branches that have work, no deleting branches. Commit often instead.
7. **Don't touch `docs/phase3-real-run-checklist.md`** except to *add* new checks at the end.
8. **New dependencies are allowed** if they're widely used and maintained. Log every one you add in the release's `DECISIONS.md`, with the reason.
9. If something would need a real device, a real account or money to finish, build as far as possible, then stop that feature and log it. Don't fake that it works.

---

## 2. Setup: three products, side by side

Darren wants to open 1.2, 1.3 and 2.0 tomorrow **as if they were three separate apps.** Use git worktrees so each one is its own folder.

```bash
cd ~/Developer/Adagio
git status                      # must be clean; if not, commit the existing changes to a branch called wip/pre-overnight-snapshot first
git checkout main && git pull --ff-only || true   # pull only; never push
git tag overnight-start          # local tag marking where tonight began

git branch release/1.2 main
git worktree add ../Adagio-1.2 release/1.2
```

Make the next worktrees **only after the previous release is finished**, because each builds on the one before:

```bash
git branch release/1.3 release/1.2 && git worktree add ../Adagio-1.3 release/1.3
git branch release/2.0 release/1.3 && git worktree add ../Adagio-2.0 release/2.0
```

Inside each worktree:
- Run a fresh dependency install (`npm install` / `npx pod-install` as the project normally does).
- Set the version in `app.json` / the Xcode targets (1.2.0, 1.3.0, 2.0.0, build number 1) so each folder clearly identifies itself.
- **Display name for dev builds only:** if the project supports a dev/release config split, give the dev build a display name of "Adagio 1.2", "Adagio 1.3" or "Adagio 2.0" so Darren can tell the simulators apart. Don't change the bundle ID. If there's no clean way to do this, skip it and note it.

### Branch names
| Kind | Name | Example |
|---|---|---|
| Release (working code only) | `release/<ver>` | `release/1.2` |
| Broken / unfinished | `wip/<ver>/<feature>` | `wip/1.3/footfall-sync` |
| Alternative to choose from | `alt/<ver>/<feature>/<option>` | `alt/1.2/launch-screen/pulse-ring` |

### What "works" means (the bar a feature must pass to stay on `release/`)
- TypeScript type-check passes, lint passes, and existing tests pass.
- New logic has unit tests, especially timing math, BPM matching and footfall sync.
- The iOS app **and** the Watch app build for the simulator (`xcodebuild … -sdk iphonesimulator`).
- The Garmin app compiles with the Connect IQ SDK, if you changed it.
- The backend starts locally and its tests pass, if you changed it.
- The app launches in the simulator and the changed screens render. Take a simulator screenshot and save it to `docs/overnight/<ver>/screens/`.
- Anything that can only be checked on a real phone, watch or run is marked **"needs device check"** in the notes and added to the end of `docs/phase3-real-run-checklist.md`.

If a feature fails the bar and you can't fix it in reasonable time (about 30–40 minutes of trying), do this:
1. Commit it to `wip/<ver>/<feature>`.
2. Return the release branch to its last working commit (`git checkout release/<ver>`; the wip work lives on its own branch).
3. Write what's broken and your best guess at the fix in the notes.
4. Move on.

---

## 3. Alternatives: "build both, let Darren choose"

When a feature has more than one good answer, build each option on its own `alt/` branch, made from the release branch at that moment. Then:
- Put the **option you recommend** on the release branch as well, so each product is complete and runnable.
- Write a short comparison in that release's `ALTERNATIVES.md`: what each option is, a screenshot, pros, cons, your pick and why, and the command to try it (`git checkout alt/...` inside that worktree).
- Keep alternatives small. Two or three options each, and only where marked **[ALT]** below or where you hit a real fork yourself.

---

## 4. Notes Darren reads in the morning

Create `docs/overnight/` on each release branch with:

- `docs/overnight/<ver>/DECISIONS.md`: every decision you made on your own: **what you chose, the other options, why, and how hard it is to change later.** Plain English, one short entry per decision.
- `docs/overnight/<ver>/ALTERNATIVES.md`: see section 3.
- `docs/overnight/<ver>/STATUS.md`: a table with one row per feature: ✅ on release / 🟡 on release, needs device check / 🔴 on wip branch / ⏭ skipped. Include the reason and a link to the branch.
- `docs/overnight/<ver>/screens/`: simulator screenshots.

And one top-level file at **`~/Developer/Adagio-OVERNIGHT-REPORT.md`** (outside the repos, so it's easy to find):
1. A five-line summary: what got done, what didn't, and the single most important thing to look at first.
2. How to open each product (folder, command to run it, which simulator).
3. A list of every branch you made, grouped by release and kind.
4. **"Needs Darren / account holder":** anything that needs a decision, an account, a key, money or a real device.
5. Time log: when you started and finished each release.

Also keep `docs/overnight/PROGRESS.md` updated after **every** feature (what's done, what's next). If your context gets compacted or the session restarts, read that file first and continue from there.

---

## 5. Background facts (already researched, don't re-research)

- **Apple email ITMS-90068:** the app targets iOS 13.4. From April 2027, uploads must target iOS 15.0 or later.
- **YouTube Music and Amazon Music can't be played inside Adagio.** There's no official API for playing them. YouTube's rules forbid background or audio-only playback and changing the audio. Amazon's music API is closed beta and isn't taking new developers. **Don't try to play them.** What *is* allowed:
  - **Companion mode:** the user plays music in any app, and Adagio mixes its cues, metronome and haptics on top (audio session `.playback` + `.mixWithOthers` / `.duckOthers`). Coaching is driven by measured cadence, not the song.
  - **YouTube playlist import from a pasted link:** read public or unlisted playlists with the YouTube Data API using an **API key only** (`playlistItems.list`). Then match each track by title and artist using Deezer's public search (which gives ISRC + BPM), then Apple Music catalog lookup by ISRC (`filter[isrc]`), with a title search as fallback. Show a match report ("38/45 found"). Delete YouTube data after matching. Show YouTube branding and a link to YouTube's Terms of Service.
  - **Amazon Music:** a guided handoff screen that explains how to move a playlist into Apple Music with Soundiiz or TuneMyMusic, then pick it in Adagio.
- **COROS** doesn't allow third-party watch apps. The live route is a **Bluetooth footpod** (standard Running Speed and Cadence BLE profile, `0x1814`).
- **Bike mode:** standard Cycling Speed and Cadence BLE profile (`0x1816`).
- **Beat grids:** no streaming service provides beat positions. Exact footfall sync with ±3% speed nudging is only possible for **local files** analyzed on the device. For Apple Music, footfall sync applies to the **metronome and haptics**, not the song.
- **BPM sources:** GetSongBPM (needs a visible backlink to getsongbpm.com, or the account is suspended) and Deezer's `bpm` field. Don't rely on Spotify audio-features (shut off for new apps since Nov 2024).
- **Sign-in rules:** if Google sign-in is offered, Sign in with Apple must be too. Any app with accounts must offer account deletion inside the app.

---

## 6. Release 1.2: "Tight timing"  (time budget: about 2.5 hours)

Worktree: `../Adagio-1.2`, branch `release/1.2`. Do these in order.

**1.2-A. iOS 15 minimum (the Apple email).**
- Raise the deployment target to iOS 15.0 everywhere: Expo config (`expo-build-properties` `ios.deploymentTarget`), the Podfile, the iPhone app target, the native Swift modules and any extension targets. Leave the Watch target's own watchOS minimum alone unless it fails to build.
- Rebuild, fix anything that breaks, and remove `#available` checks that are now always true.
- Note in DECISIONS that this drops iOS 13.4–14 users.

**1.2-B. Beat clock v1 (fixes vibrations drifting from the music).**
- Find out why haptics drift today. Likely causes: JavaScript `setInterval` timers, BPM only with no beat offset, and no allowance for Bluetooth/Watch delay. Write what you find in DECISIONS.
- Build a native Swift `BeatClock` module that:
  - schedules ticks against the audio playback timeline / host time (`mach_absolute_time`, `AVAudioTime`), not JavaScript timers;
  - takes a BPM plus a beat offset (the time of the first beat);
  - drives the iPhone haptics, the metronome click, and the messages sent to the Watch and Garmin;
  - applies a **latency offset** for each output (phone haptic, Watch, Garmin, Bluetooth headphones).
- Add **"Timing nudge"** in Settings: a slider from −150 to +150 ms, plus a **"Tap to the beat"** helper that sets the beat offset from the user's taps.
- Add a **"Metronome on"** indicator on the run screen.
- Unit-test the scheduling math: no drift over 30 simulated minutes, and correct handling of BPM changes mid-run.
- Mark "needs device check": does the vibration actually feel in time with the music?
- **[ALT] 1.2-B-alt:** build two ways to find a song's beat offset: (a) **tap-to-align** only, which is simple and reliable; (b) **automatic onset detection** on the first seconds of audio, where the audio can be decoded. Recommend one.

**1.2-C. New launch screen and logo intro.**
- Replace the plain white screen with a spinner. Use a static launch screen that matches the app's colours **and respects dark mode**, then a short animated intro (≤1.2 s, skippable, skipped entirely when Reduce Motion is on).
- **[ALT]** Build three intros on `alt/1.2/launch-screen/<name>`:
  - `pulse-ring`: the logo with a ring that pulses at about 170 BPM;
  - `footsteps`: footprints walking across in rhythm, ending on the logo;
  - `waveform`: an audio waveform that settles into the logo.
  
  Put your favourite on the release branch. Don't replace the actual App Store icon file; just describe any icon ideas in ALTERNATIVES.

**1.2-D. UI polish, part 1.**
- Create a small design-system file (colours for light and dark, type scale, spacing, corner radii, card style) and apply it to the **run screen** first, then the home screen.
- Keep every existing VoiceOver label and the Larger Text behaviour working. Don't regress accessibility.
- **[ALT]** Two run-screen directions: `alt/1.2/run-screen/big-number` (huge cadence number, minimal) and `alt/1.2/run-screen/gauge` (a dial showing cadence against the target zone). Recommend one.

**1.2-E. Remaining VoiceOver work.** Use whatever `docs/plan-2.0.md` on the `plan-2.0` branch lists as remaining. Read that file for reference only; don't merge that branch.

**1.2-F. Open-source readiness (don't make anything public).**
- Write a proper `README.md`: what Adagio is, screenshots, the four parts, how to run each one (Expo app, Watch app, Garmin app, backend), which keys a developer needs to supply (by **name only**, e.g. `GETSONGBPM_API_KEY`), and the honest status of Spotify (tester-only) and Strava (beta).
- Add a `.env.example` with names only, no values.
- **Secrets scan:** scan the whole git history (`git log -p`, or `gitleaks` if it's installed) for anything that looks like a key. **Don't print the secret itself.** In the report, list only the file, the commit and the kind of key, so Darren and his account holder can rotate it before the repo goes public.

Finish 1.2: make sure STATUS, DECISIONS and ALTERNATIVES are complete, commit, and log the time.

---

## 7. Release 1.3: "Your music, your sensors"  (time budget: about 3 hours)

Create the worktree from the finished `release/1.2` (section 2). Do these in order.

**1.3-A. Local music library.**
- Import audio files from the Files app (document picker). Copy them into the app's storage and keep a small library database.
- Analyse each file on the device: **BPM and beat positions (beat grid)**. Do this off the main thread and cache the results.
- Play local files through `AVAudioEngine` + `AVAudioUnitTimePitch`, so Adagio controls the speed exactly without changing pitch.
- Plug local songs into the existing tempo matching and the beat clock.
- **[ALT]** BPM/beat detection: `alt/1.3/beat-detect/onset-autocorr` (a simple onset-strength + autocorrelation detector written by you) and `alt/1.3/beat-detect/library` (a maintained open-source beat tracker, if one with a compatible licence fits iOS; check the licence and note it). Unit-test both against a few generated click tracks with known BPMs. Recommend the more accurate one.

**1.3-B. Footfall sync v1 (local music only, experimental toggle).**
- Detect footstrikes from accelerometer peaks: Apple Watch first, iPhone in pocket as fallback. Record the exact time of each one.
- For each beat, measure the phase error between the beat and the nearest footstrike. Correct it by nudging the playback rate within **±3%** (smoothly), so beats land on footfalls.
- For Apple Music and companion mode, apply the same phase lock to the **metronome and haptics** only.
- Build a **simulation test harness**: fake footstrikes at a given cadence with jitter, fake beats, and check that the error converges below about 30 ms within a few seconds and stays stable.
- **[ALT]** Two controllers: `alt/1.3/footfall/pll` (a smooth phase-locked-loop rate controller) and `alt/1.3/footfall/snap` (wait for a lock, then a single small phase jump, then hold the rate). Compare them in the simulation and recommend one.
- Turned off by default and labelled "Experimental." Needs device check.

**1.3-C. Companion mode ("use your own music app").**
- A run option where no music plays in Adagio. Cues, metronome and haptics mix over whatever the user plays (YouTube Music, Amazon Music, podcasts). Coaching comes from measured cadence.
- Copy must be honest, for example: "Works alongside any music app. Song matching needs Apple Music or your own files."

**1.3-D. Playlist import.**
- **CSV and pasted lists** ("Artist – Title" per line) → match to Apple Music, or to the local library first.
- **YouTube Music playlist from a pasted link**, exactly as in section 5. The API key comes from config (`YOUTUBE_API_KEY`). If it's missing, the feature shows "Not configured yet" and the code is still complete and tested with mock responses. Add YouTube branding, a link to YouTube's Terms, and delete YouTube data after matching.
- **Amazon Music guided handoff screen** (section 5).
- Matching pipeline: Deezer search → ISRC + BPM → Apple Music `filter[isrc]`, with a title/artist fuzzy search as fallback. Then show a match report screen.
- The backend may proxy the YouTube and Deezer calls if that keeps keys off the phone. Add routes and tests, but **don't deploy**.

**1.3-E. Bluetooth footpods (the COROS route).**
- Use CoreBluetooth to scan for, connect to and read the Running Speed and Cadence profile (`0x1814`). Add a "Sensors" screen to pair a pod, and use the pod as a cadence source alongside Garmin, Apple Watch and iPhone.
- Test the parsing with fixed byte samples. Pairing needs a device check.

**1.3-F. Bike mode (beta).**
- Read cadence from the Cycling Speed and Cadence profile (`0x1816`) and work out RPM from crank revolutions and event times, handling counter rollover.
- Match music to RPM, or to 2× RPM (a setting). Use cycling cues ("spin faster", "ease off").
- Add a sport picker on the start screen: Run / Bike.
- **[ALT]** Music matching: `alt/1.3/bike/rpm-1x` against `alt/1.3/bike/rpm-2x` as the default. Recommend one.

**1.3-G. Structured workouts (basic).**
- A workout made of steps (warm-up, intervals, cool-down), each with a duration or distance and a cadence target. Spoken cues when steps change, and a progress bar on the run screen.
- Five built-in sample workouts, plus a simple editor.

Finish 1.3: notes, commit, log the time.

---

## 8. Release 2.0: "Train with Adagio"  (time budget: about 2.5 hours, prototype quality is fine)

Create the worktree from the finished `release/1.3`. 2.0 is big, so aim for **working prototypes with clean structure**, not store-ready polish. Mark everything clearly in STATUS.

**2.0-A. Accounts (Apple, Google, email), built behind an `AuthProvider` interface.**
- Screens: welcome / sign in / sign up / forgot password / profile / **delete account** (required by Apple).
- **"Continue without an account"** must stay possible. Every existing feature has to keep working signed out.
- Sign in with Apple uses the native `AuthenticationServices` flow. Google needs a client ID, so use config plus a mock.
- **[ALT]** Backends, each behind the same interface: `alt/2.0/auth/supabase` (hosted auth + database), `alt/2.0/auth/firebase`, and `alt/2.0/auth/own-backend` (extend the existing Node backend on Render with Postgres and JWTs). All use **mock / local mode only**; don't create projects or accounts. On the release branch, use whichever you recommend, running against a local mock.
- In ALTERNATIVES, compare cost, privacy (some users may be under 18), how much the account holder has to set up, and lock-in.
- Sync later: build a local-first data store (runs, settings, plans) with a sync layer that is off until a real backend is configured.

**2.0-B. Training plans and coaching.**
- Plans built from 1.3's structured workouts: a **Cadence Builder** (raise cadence about 3–5% over 4–6 weeks), and **5K, 10K and half marathon** plans for beginner and intermediate runners.
- A calendar/week view, today's workout, and marking a workout done or skipped.
- Live coaching: cadence (existing), plus pace and heart-rate zones when data is available. Keep the cues short and limited (no more than one every 20–30 s).
- Post-run analysis: a cadence-over-time chart, time in the target zone, a "cadence drift" stat (does cadence drop as you tire?), and trends over weeks.
- Keep the health wording safe: no medical claims, and include a "listen to your body / stop if pain" note.

**2.0-C. Full UI redesign.**
- Build on the 1.2 design system: onboarding, home, history, plans, settings.
- **[ALT]** Two visual directions on `alt/2.0/ui/<name>`, with screenshots of the same five screens in each: `calm` (minimal, lots of space, the "adagio" feel) and `energetic` (bold colour, big type, sporty). Put your favourite on the release branch.

**2.0-D. Footfall sync v2.**
- Use the controller that won in 1.3, and add faster locking, handling of hills and pace changes (re-lock when cadence changes by more than 5%), and footfall-aligned haptics sent to Garmin.
- Extend the simulation tests.

**2.0-E. Bike mode out of beta.** Cycling workouts. Strava ride upload only if the existing Strava code supports it cleanly; otherwise note it and skip.

**2.0-F. Leave stubs only (don't build), and write each one up as a short plan in DECISIONS:**
- Signed-in YouTube library import (needs Google sensitive-scope verification by the account holder's Google Cloud project).
- Amazon import through an aggregator such as MusicAPI.com (paid; terms need checking).
- COROS run import through their API (needs approval).

Finish 2.0: notes, commit, log the time.

---

## 9. If you finish early

In this order:
1. Go back to any `wip/` branches and try again to fix them.
2. Write more tests around timing and footfall sync.
3. Accessibility check on all new screens (VoiceOver labels, Larger Text, contrast in both light and dark mode).
4. Make the morning report better: clearer screenshots, a short "try this first" walkthrough for each product.

## 10. Before you stop (even if time runs out mid-task)

1. Commit everything, either to a release branch if it passes the bar or to a `wip/` branch.
2. Check that every worktree's release branch builds.
3. Write `~/Developer/Adagio-OVERNIGHT-REPORT.md` (section 4). This file matters most: write it before you run out of time, and update it as you go.
4. Run `git status` in every worktree and make sure it's clean. Confirm nothing was pushed and `main` is unchanged since the `overnight-start` tag.
