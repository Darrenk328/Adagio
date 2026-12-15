# Adagio: Project State Report

*Generated 2026-10-03 from the code and git history. Updated after merging `apple-music-integration` into `main` (merge commit `d443bc4`), again on 2026-10-04 after the cleanup batch (bugs fixed are marked **FIXED** with their commit), on 2026-10-04 for Pulse Mode, and on 2026-11-13 for the 1.0 release (both stores live).*

## Release status (2026-11-13)

| What | Status |
|---|---|
| iPhone app **Adagio Running** 1.0.0 (build 1), Apple Watch app inside | ✅ Live on the App Store: <https://apps.apple.com/us/app/adagio-running/id6833734454> |
| Garmin watch app **Adagio Running** 1.0.0 (30 devices) | ✅ Live on the Connect IQ Store: <https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab> |
| TestFlight, App Review, Connect IQ review | ✅ Done |
| Spotify | Hidden in public builds (`EXPO_PUBLIC_ENABLE_SPOTIFY`); tester builds only. Spotify's extended quota is organisations-only. |
| Strava | Limited beta (athlete cap until Strava reviews the app) |
| Version 1.1 | 1.1.0 (build 2) merged into `main` and uploaded to TestFlight (2026-11-13): store links, dark mode, accessibility (VoiceOver, Larger Text), Spotify tip, number-pad Done key. iPhone checks V1–V9 passed except V7; Rayan checks the Watch (V7) through TestFlight, then submit for review. |

Adagio is an iOS app that matches songs from a runner's (or cyclist's) playlist to a target cadence, plays them, and coaches the runner live using cadence from a watch. It has four parts: a React Native/Expo iPhone app, a small Node/Express backend, a watchOS companion app, and a Garmin Connect IQ watch app.

**How statuses were assigned.** Every status below comes from reading the code and the commit messages. "Verified" means a commit message records that test. A hands-on test that was never written into a commit is **not** counted, so some items marked "no test recorded" may well have been tested by hand. The one exception: rows marked **(developer-confirmed 2026-10-03)** were upgraded on the developer's report of testing on his own real devices (Apple Music, the Apple Watch app, and voice nudges on a real Garmin + Spotify run).

| Legend | Meaning |
|---|---|
| ✅ Device | Built, and a commit records verification on real hardware |
| 🟦 Simulator | Built, and a commit records verification in the iOS Simulator only |
| 🟨 No test recorded | Built (code present and compiles), but no test is recorded in git |
| 🟧 Partial | Some of the feature exists, but not all of it |
| ⬜ Not started | No code |

---

## 1. Features

### Core matching

| Feature | Status | Evidence / notes |
|---|---|---|
| Cadence matching | 🟦 Simulator | `backend/src/services/matching.js`. A track matches if its BPM, ×2 or ÷2 falls within target ± tolerance, sorted by closeness. Verified against a real 163-track playlist (`8e64507`, `a5ca4dc`). |
| Tolerance cascading | 🟦 Simulator | `backend/src/routes/match.js`. Widens ±tol → ×2 → ×3 → ×4 until 8 matches are found. Widened matches are tagged `matchTier: 'widened'`. Commit `a5ca4dc` records 4 → more matches on the same playlist. |
| BPM lookup cascade | 🟨 No test recorded | `backend/src/services/bpmLookup.js` tries GetSongBPM → GetSongBPM with a cleaned title/artist → TheAudioDB (raw, then cleaned) → ReccoBeats (Spotify IDs only). Results are cached in memory. Added in `897d400`. |
| Running mode | 🟦 Simulator | `WorkoutSetupScreen.tsx`, SPM units, default 170. |
| Cycling mode | ⏸️ Disabled behind a flag | Same screen, RPM units, default 90, cadence input only (no pace). Verified in `cd7371b`. **Turned off in `8f94dc0`:** the Cycling tab shows "Coming soon" and `FEATURES.cycling` (`src/featureFlags.ts`) forces running everywhere, because no live cadence source reports cycling RPM. All cycling code is kept. Verified in the Simulator (tab inert, presets use running targets). |
| Pace input (mi/km) | 🟦 Simulator | `utils/paceToCadence.ts` interpolates a published pace→cadence reference table. km paces are converted to mile-equivalent first. Commit `1932905` records 7:30/mi → 172 spm. |

### Workouts

| Feature | Status | Evidence / notes |
|---|---|---|
| Single workouts | 🟦 Simulator | `15c210d`, `771bb1a` |
| Interval workouts (builder, presets, reorder) | 🟦 Simulator | `components/IntervalBuilder.tsx`, `utils/intervalPresets.ts`. Reorder uses up/down buttons (`f40a7fe`, replacing drag-and-drop). |
| Segment auto-transition | 🟦 Simulator | `NowPlayingScreen.tsx` (`transitionToSegment`) re-matches the playlist for each segment's target when the segment timer ends. Verified with shortened 10 s presets (`f548673`). |
| End Workout → summary screen | 🟨 No test recorded | `WorkoutSummaryScreen.tsx`: duration, targets, cadence average/range/% on pace, watch pace/distance/steps, songs played (`454555d`). |
| Workout history (Home "Recent", delete) | 🟨 No test recorded | `workout/WorkoutHistoryContext.tsx` saves a JSON file on the phone (max 50). Swipe or long-press to delete (`01ec2d7`, `1a19102`). Stored on the phone only, not synced. |

### Playback

| Feature | Status | Evidence / notes |
|---|---|---|
| Pause / resume / skip (Spotify) | 🟦 Simulator | Spotify Connect Web API via the backend's `/playback/*` routes (`15c210d`) |
| Pause / resume / skip (Apple Music) | ✅ Device (developer-confirmed 2026-10-03) | Native MusicKit `ApplicationMusicPlayer` (`modules/apple-music`). Commit `897d400` records an on-device fix. |
| Timers (elapsed and per-segment countdown) | 🟦 Simulator | One ticking clock in `NowPlayingScreen.tsx` |
| No-device handling | 🟨 No test recorded | Backend: if Spotify reports no active device, plays on an idle-but-open device by ID. App: if Spotify isn't running, opens it via Spotify's iOS SDK and retries the queue. Shows separate "Opening Spotify…", "Spotify isn't installed" and "Couldn't start Spotify" screens (`41c29ef`). The original "no active device" screen was Simulator-verified (`15c210d`). |

### App shell and auth

| Feature | Status | Evidence / notes |
|---|---|---|
| Bottom tabs (Home / Workout / Settings) | 🟦 Simulator | `navigation/MainTabs.tsx` (`b5d53f8`) |
| Workout-in-progress banner | 🟦 Simulator | `workout/WorkoutBanner.tsx` above the tab bar. Tapping it returns to Now Playing (`5fc8344`). |
| Token persistence | 🟦 Simulator | `auth/AuthContext.tsx`. Spotify access and refresh tokens are kept in `expo-secure-store` and refreshed on launch. Apple Music restores from MusicKit's authorization status (`8e64507`). |
| Session-expiry handling | ✅ Device (per commit) | `api/client.ts` axios interceptor: a 401 triggers one shared refresh and a retry. If refresh fails, credentials are cleared and the login screen shows a banner. Commit `0d35b2e` records three scenarios tested with temporary hooks, including "PASS confirmed via on-device alert". |

### Garmin integration

| Part | Status | Evidence / notes |
|---|---|---|
| Connect IQ watch app (`garmin-watch/`) | ✅ Device | Monkey C. Records an outdoor run with GPS, saves it as "Run with Adagio", streams cadence to the phone. Commit `ed8d2a2`: "Verified on a real Forerunner 55: run appears in Garmin Connect with distance/pace while cadence streams to the phone at the same time." |
| Watch on-screen workout display (target, Δ, pace, target pace) | 🟨 No test recorded | `AdagioCadenceView.mc` + `AdagioState.mc` (`83fec45`). Compiles for fr55. |
| Native module (`modules/garmin-cadence`) | ✅ Device | Uses Garmin's ConnectIQ iOS SDK. Device pick through Garmin Connect, cadence events. Covered by the `ed8d2a2` hardware test. |
| Remembered device, auto-open prompt, phone → watch setup, end from phone, pace on phone | 🟨 No test recorded | `f09118a`, `83fec45`. Garmin requires a one-press confirmation on the watch; it can't launch an app silently. |
| LiveCadenceContext | ✅ Device | `cadence/LiveCadenceContext.tsx`, the single source-agnostic hook (none / garmin / healthkit / appleWatch). |
| Voice nudges | ✅ Device (developer-confirmed 2026-10-03) | `cadence/useCadenceNudges.ts`: speaks after 3 consecutive off-target readings, at most every 25 s. Confirmed firing correctly on a real run with Garmin + Spotify. Not tested with the Apple Watch or iPhone sources. **Now also for Apple Music** (`5c64781`, no longer needs a Spotify login). Apple Music nudges are awaiting a real-run test. |
| Volume ducking during nudges | 🟨 No test recorded | Reworked in `5c64781` (new `modules/audio-ducking`). The app's audio session (`.playback` / `.voicePrompt` / `.duckOthers`) ducks music playing on the phone and lets the cue play on silent. Spotify on another device still uses the Spotify Connect volume drop. Apple Music uses the audio session by default, or pause-and-resume via `FEATURES.appleMusicNudgeDucking = 'pause'`; a real run decides which works with MusicKit's in-app player. The earlier Garmin + Spotify run (old Connect-volume version) didn't confirm the volume drop. Simulator: the duck → speak → un-duck sequence runs without errors. |
| **End-to-end in Adagio on real hardware?** | **Yes, for cadence streaming, run saving and voice nudges** | `ed8d2a2` records it on a real Forerunner 55 inside Adagio, not only in the standalone prototype. The prototype lives in a separate repo (`garmin-cadence-prototype`) and isn't part of this one. Voice nudges were confirmed on a real Garmin + Spotify run (developer-confirmed 2026-10-03). The newer Garmin features (watch display, auto-open, end from phone) have no recorded hardware test. |

### Apple Music

| Part | Status | Evidence / notes |
|---|---|---|
| Native module (`modules/apple-music`) | ✅ Device (developer-confirmed 2026-10-03) | MusicKit: `authorize`, `fetchPlaylists`, `fetchPlaylistTracks`, `play`, `pause`, `resume`, `skipToNext`, `currentAuthorizationStatus`. Album art via `MusicDataRequest`. iOS 15+/16+ APIs are gated behind availability checks. |
| Login choice, playlist picker, matching | ✅ Device (developer-confirmed 2026-10-03) | `897d400` (on-device `PlaylistNotFoundError` fix), `0abbd68` (album art). Apple Music tracks are BPM-enriched on the backend's `/match`. |
| Voice nudges + ducking for Apple Music | 🟨 No test recorded | **FIXED in code (`5c64781`)**, previously bug #1. Awaiting a real run with Apple Music (screen on, Adagio open) to confirm the cue is heard and whether the music ducks or needs the pause fallback. |

### Built but not on the requested list

| Feature | Status | Evidence / notes |
|---|---|---|
| Apple Watch cadence (watchOS companion app, mirrored `HKWorkoutSession`) | ✅ Device (developer-confirmed 2026-10-03) | `1d74edd`: "Verified end to end on a real Apple Watch SE 3 paired to an iPhone 14". Follow-up device fixes in `2119ef4`, `0e164eb`, `a50793e`. |
| Watch display (spm, steps, Δ, pace in mi/km, target pace) and phone pace row | ✅ Device (developer-confirmed 2026-10-03) | `f222a62`, `7505907` |
| Start the Watch workout from the phone, Watch reconnect, end from phone | ✅ Device (developer-confirmed 2026-10-03) | `HKHealthStore.startWatchApp` + `WKApplicationDelegate.handle(_:)` (`1a19102`, `71db1dd`) |
| iPhone-estimated cadence (HealthKit, no watch) | 🟨 No test recorded | `b7b8d7f` says "Untested end-to-end". `a6777de` records a compile success only. |
| Live cadence card on Now Playing | ✅ Device | `12c28e2` (Apple Watch on device) |
| Workout-scoped Garmin run saving with GPS | ✅ Device | `ed8d2a2` |

### Pulse Mode (merged into `main` 2026-10-18, released in 1.0)

Vibration and colour cadence cues with no sound needed, for Deaf and hard-of-hearing runners; works with or without music. Design: [`docs/pulse-mode.md`](docs/pulse-mode.md). Real-device checks: checklist §4 (P0–P33).

| Feature | Status | Evidence / notes |
|---|---|---|
| Shared workout engine (`useWorkoutEngine`) behind Now Playing and the new Run screen | 🟦 Simulator | Refactor of tested music runs: regression checks P30–P33 |
| Run without music (Login / playlist list → Setup → Run screen, `musicSource: 'none'`) | 🟦 Simulator | |
| One cue decision for speech, haptics and on-screen banner (`cadenceCoach.ts`), back-on-target cue, counts every reading | 🟦 Simulator | Verified with simulated cadence: all three cues fired, including from a steady repeated value |
| Colour states (blue/orange/green with arrow + word), cue banner, beat dot | 🟦 Simulator | Phone and Garmin (fr55 simulator) checked; Apple Watch builds, not run |
| Apple Watch haptics (`WKHapticType`), guide beats / metronome, Try cues | 🟨 No test recorded | Builds; Audio background mode added to the Watch app |
| Garmin vibration cues, guide beats / metronome, "Vibration is off" | 🟨 No test recorded | Builds for fr55, fenix7, venu3, fr965, venux1 |
| iPhone fallback: Core Haptics (screen on), time-sensitive Lock Screen notifications (locked), keep-screen-on | 🟨 No test recorded | New `pulse-feedback` module; time-sensitive entitlement added |
| Settings section + visual walkthrough with Feel it and practice quiz, Home card | 🟦 Simulator | |

---

## 2. Architecture

### Tech stack

- **Mobile:** React Native 0.74.5, Expo SDK 51 (bare workflow with a committed `ios/`), TypeScript, React Navigation 6 (bottom tabs + native stack), axios, expo-auth-session, expo-secure-store, expo-file-system, expo-speech.
- **Native:** Swift local Expo modules (Expo Modules API) plus a SwiftUI watchOS app.
- **Backend:** Node.js (ES modules), Express 4, axios, dotenv, cors. No database.
- **Garmin:** Monkey C, Connect IQ SDK, minimum API level 3.2.0, targets 30 devices (Forerunner 55 to Venu X1, see `manifest.xml`).
- **External APIs:** Spotify Web API (OAuth plus Connect playback), GetSongBPM, TheAudioDB, ReccoBeats, Apple MusicKit, HealthKit, Garmin ConnectIQ SDK, Spotify iOS SDK (App Remote).

### Folder structure

```
.
├── backend/                     Node/Express API (port from .env)
│   └── src/
│       ├── server.js            mounts /auth /playlists /match /playback
│       ├── routes/              auth.js, playlists.js, match.js, playback.js
│       └── services/            spotify.js, spotifyPlayback.js, bpmLookup.js, matching.js
├── garmin-watch/                Connect IQ watch app (Monkey C)
│   ├── manifest.xml             app id, fr55, Fit/FitContributor/Communications
│   └── source/                  AdagioApp, AdagioCadenceView, AdagioState, AdagioTransmitListener
└── mobile/                      Expo / React Native app
    ├── App.tsx                  provider tree
    ├── app.json                 Expo config + config plugins
    ├── plugins/                 withGarminCadence.js, withSpotifyRemote.js (Info.plist edits)
    ├── modules/                 local native modules (Swift)
    │   ├── apple-music/         MusicKit
    │   ├── garmin-cadence/      ConnectIQ SDK (vendored xcframework)
    │   ├── audio-ducking/       AVAudioSession setup so voice cues duck music
    │   ├── healthkit-cadence/   HealthKit, Watch mirroring, WatchConnectivity
    │   └── spotify-remote/      Spotify iOS SDK (vendored xcframework)
    ├── watch-app/               tracked mirror of the watchOS target's Swift + README
    ├── ios/                     Xcode project incl. the watchOS target (Pods/ and build/ ignored)
    └── src/
        ├── api/client.ts        backend client, 401 refresh interceptor, playback calls
        ├── auth/                AuthContext
        ├── settings/            SettingsContext (tolerance, cadence source)
        ├── cadence/             LiveCadenceContext, useCadenceNudges
        ├── workout/             WorkoutSessionContext, WorkoutBanner, WorkoutHistoryContext
        ├── navigation/          AppNavigator, MainTabs, WorkoutStack, navigationRef
        ├── screens/             9 screens (below)
        ├── components/          IntervalBuilder
        └── utils/ types/ theme/ config.ts featureFlags.ts (cycling, Apple Music ducking mode)
```

### Screens

| Screen | Role |
|---|---|
| LoginScreen | Choose Spotify (OAuth) or Apple Music (MusicKit), or Run without music (`pulse-mode` branch) |
| HomeScreen | Start a workout, Recent workouts list |
| SettingsScreen | Music account, default tolerance, cadence source (None / Garmin / iPhone / Apple Watch) with status and reconnect |
| PlaylistPickerScreen → PlaylistTracksScreen | Browse playlists and tracks |
| WorkoutSetupScreen | Running/Cycling, Single/Intervals, cadence or pace (mi/km), tolerance |
| ResultsScreen | Matched songs (exact vs widened) |
| NowPlayingScreen | Playback, timers, segments, live cadence card, auto-starting the watch and Spotify, End Workout (on `pulse-mode`: workout logic moved to `useWorkoutEngine`) |
| RunScreen (`pulse-mode`) | A run without music: Pulse Mode colour state, intervals, GPS, watch, End |
| WorkoutSummaryScreen | Post-workout stats and songs. Also opened from Home history. |

Navigation: `AppNavigator` shows `LoginScreen` or `MainTabs`. `MainTabs` holds Home, Workout (a stack) and Settings. The Workout stack is PlaylistPicker → PlaylistTracks → WorkoutSetup → Results → NowPlaying → WorkoutSummary.

### Contexts (provider order in `App.tsx`)

`AuthProvider` → `SettingsProvider` → `LiveCadenceProvider` → `WorkoutHistoryProvider` → `AppNavigator`, with `WorkoutSessionProvider` inside the navigator.

- **AuthContext:** Spotify tokens (SecureStore) or Apple Music authorization; `musicSource`; session-expiry message.
- **SettingsContext:** `defaultTolerance` and `cadenceSource`, saved in SecureStore.
- **LiveCadenceContext:** one interface over all cadence sources: status, cadence, steps, speed, start/stop, push the target to the watch, end workout, watch status and reconnect.
- **WorkoutSessionContext:** drives the in-progress banner.
- **WorkoutHistoryContext:** saved workouts (JSON file on the phone).

### Backend routes

| Route | Purpose |
|---|---|
| `POST /auth/token`, `POST /auth/refresh` | Spotify OAuth code exchange and refresh (keeps the client secret server-side) |
| `GET /playlists`, `GET /playlists/:id/tracks` | Spotify playlists, tracks enriched with BPM |
| `POST /match` | Match tracks to a cadence with the tolerance cascade (BPM-enriches Apple Music tracks too) |
| `GET /playback/state`, `POST /playback/play` `/pause` `/resume` `/next` `/volume` | Spotify Connect control. `play` falls back to an idle device by ID. |

The backend has no database. The BPM cache is in memory and resets on restart.

### How the pieces connect

- **Spotify:** phone ↔ backend ↔ Spotify Web API. The phone sends the user's token on each request. If Spotify isn't running, the phone opens it via `spotify-remote`, and the backend then targets that device.
- **Apple Music:** handled entirely on the phone by `apple-music`. Only BPM matching goes through the backend (`/match`).
- **Garmin:** Forerunner app ⇄ Garmin Connect app ⇄ ConnectIQ SDK in `garmin-cadence` ⇄ LiveCadenceContext. The watch sends `{cadence, speedMps, distance, hasTarget}` every 3 s. The phone sends the target, unit and target pace, or `{command: "stop"}`.
- **Apple Watch:** the watchOS app owns an `HKWorkoutSession` mirrored to the phone. It sends `{cadence, steps, speedMps}` about once a second over the mirrored session. The phone sends the target or stop. The phone can launch the Watch app with `startWatchApp`.
- **iPhone-only:** `healthkit-cadence` runs a phone-owned workout session and derives cadence from step counts.

---

## 3. Git state

- **Remote:** `origin` = `https://github.com/Darrenk328/Adagio-Darren.git` (**public** repository)
- **Branches:**
  - `main` (current): merge commit `d443bc4`, a `--no-ff` merge of `apple-music-integration` (full history kept, no squash), followed by this report, the 2026-10-04 cleanup batch (`9cefd6a`, `a2a1259`, `67fb65b`, `8f94dc0`, `6dfbe5b`), Apple Music nudges (`5c64781`) and this update. All pushed to `origin/main`.
  - `apple-music-integration`: `c7c8382`, pushed. Fully merged into `main`; `main` has moved on since.
  - `origin/HEAD` → `origin/main`.
- **Pre-merge verification (2026-10-03):** `tsc --noEmit` clean. All 9 backend files parse, and the server boots and answers `/health`. The Garmin watch app builds for fr55. A clean `xcodebuild` of the iPhone app with the Watch app embedded succeeds with 0 errors and 4 warnings: three Swift 6 concurrency notices and one duplicate-library linker notice.
- **`pulse-mode`** (2026-10-04): Pulse Mode, branched from `main` at `26143a7`. Pushed for backup; merge only after the developer approves following the real-device test.
- **Uncommitted:** nothing. This report is committed on `main`. No stashes, no tags.
- **History:** 49 commits plus the merge commit, 2026-08-24 → 2026-10-04 (counting this update).
- **Deliberately not in git** (gitignored): `backend/.env`, `mobile/.env`, `garmin-watch/keys/` (Garmin signing key), `garmin-watch/bin/` (build output), `mobile/ios/Pods/`, `mobile/ios/build/`, `mobile/ios/.xcode.env.local`, `node_modules/`.

---

## 4. Known bugs, rough edges, and debug code

### Bugs and gaps

0. **NEW, the next fix: the app is suspended when the phone locks.** The iPhone app declares no `UIBackgroundModes`. With the screen locked or Adagio in the background, iOS suspends it within seconds: nudges stop, Garmin cadence stops arriving, and Spotify interval workouts stop switching segments. Planned next: background audio, Bluetooth background access for Garmin, and checks on the Apple Watch and HealthKit sessions.
1. ~~Voice nudges never fire for Apple Music users.~~ **FIXED in `5c64781`**: nudges no longer need a Spotify login, and ducking works through the audio session (see the ducking row). Awaiting a real-run test.
2. ~~Cycling mode vs live cadence.~~ **FIXED in `8f94dc0`** by disabling cycling behind `FEATURES.cycling` until a real cycling-RPM source exists.
3. ~~Workout distance is estimated even though the Garmin watch sends real distance.~~ **FIXED in `6dfbe5b`**: the summary uses the watch's distance (last minus first reading) and falls back to the speed estimate, labelled "(est.)", only when there isn't one. Verified in the Simulator with seeded workouts.
4. **Spotify auto-start restarts the first song.** The SDK starts track 1, then the full queue replaces it from the beginning. It may also need the bundle ID registered in the Spotify Developer Dashboard (not verifiable from code).

### Rough edges and platform limits

5. **Watch and HealthKit cadence require iOS 26+** (`#available(iOS 26.0, *)` throughout `healthkit-cadence`), and the watchOS target's deployment target is **26.5**. Older phones and watches get no cadence, and the UI shows no message explaining why.
6. ~~Garmin app targets only the Forerunner 55~~ **FIXED:** 30 devices in `manifest.xml`, published on the Connect IQ Store (1.0).
7. ~~The backend runs only on the developer's Mac.~~ **FIXED:** hosted on Render (`https://adagio-darren.onrender.com`), auto-deployed from `main`.
8. ~~Dev-only iOS network settings~~ **FIXED before 1.0:** `NSAllowsArbitraryLoads` is `false`; only `NSAllowsLocalNetworking` is on (for Metro / a Mac backend on the LAN).
9. **`npx expo prebuild` (with or without `--clean`) would delete the watchOS target.** There's no config plugin that generates the target, so prebuild is now **blocked** in the repo (`c7c8382`: config plugin + a `postinstall` patch of `@expo/cli` + an npm script; see `CLAUDE.md` → "Never run"). The Watch app's Swift still exists twice (`mobile/ios/Adagio Watch Connection Watch App/` and `mobile/watch-app/`) and must be kept in sync by hand.
10. **BPM data:** TheAudioDB uses its public, rate-limited test key (`"2"`). The BPM cache is in memory only. Coverage depends on third-party databases.
11. **No automated tests and no lint config** in the repo.
12. ~~Unused dependency `react-native-draggable-flatlist`.~~ **FIXED in `9cefd6a`** (removed; the app still builds).
13. **Workout history is stored on the phone only** (JSON file, capped at 50). No backup or sync.
14. **Garmin auto-open** shows a confirmation prompt on the watch and re-asks every 30 s until connected (by design, but noticeable).

### TODO / debug code still in the repo

| File | Item |
|---|---|
| `backend/src/routes/match.js:20, :53` | Per-request match logs (kept intentionally as server logs, `9e43d18`) |
| Native `NSLog` / `System.println` | Failure-only logging in the Garmin, HealthKit, audio-ducking and watch code (reasonable to keep) |

**Removed (FIXED):** the `[bpm-coverage]` log in `playlists.js`, `diagnosticCounts` and the per-miss log in `bpmLookup.js`, and the granted-scope log in `auth.js` (all `67fb65b`). The raw error message on the Results screen is replaced by a friendly message with a Try again button (`a2a1259`, verified in the Simulator).

No `TODO` / `FIXME` / `XXX` / `HACK` markers exist in tracked source.

---

## 5. Security check

**Ignore rules (verified with `git check-ignore` and `git ls-files`):**

| File | Exists locally | Ignored | Tracked |
|---|---|---|---|
| `backend/.env` | yes | yes | no |
| `mobile/.env` | yes | yes | no |
| `garmin-watch/keys/developer_key.der` | yes | yes | no |
| `garmin-watch/keys/developer_key.pem` | yes | yes | no |
| `mobile/ios/.xcode.env.local` | yes | yes | no |

`.gitignore` also excludes `*.p8`, `*.p12`, `*.key`, `*.jks`, `*.mobileprovision`.

**Full-history search (all 42 commits, all branches, re-run after the merge):**

- **Sensitive file paths ever committed:** only `backend/.env.example` and `mobile/.env.example`. Their only non-empty values ever committed are `SPOTIFY_REDIRECT_URI` and `EXPO_PUBLIC_BACKEND_URL`, which aren't secrets.
- **Literal secret values:** each real value was read from the local `.env` files and the Garmin key, then searched for in every blob of every commit. **Not found** for `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `GETSONGBPM_API_KEY`, `STRAVA_CLIENT_SECRET` (present in the local `backend/.env` but not yet used by any code), `EXPO_PUBLIC_SPOTIFY_CLIENT_ID`, or the Garmin developer key body.
- **Pattern search:** no private-key headers (`BEGIN … PRIVATE KEY`), no Spotify access- or refresh-token-shaped strings, no `Bearer` literals, no Google/OpenAI-style keys, and no hardcoded `CLIENT_SECRET` / `API_KEY` assignments in any commit.
- **Non-secret identifiers that are public by design:** the Apple developer team ID in `project.pbxproj`, the Garmin app UUID in `manifest.xml` and `GarminCadenceModule.swift`, TheAudioDB's public test key `"2"`, and a private LAN IP inside a code comment in `Info.plist`.

**Conclusion:** no secrets are in the repository or its history. Because the repo is public, keep it that way.

---

## 6. Not started

| Item | Status | Notes |
|---|---|---|
| Mood check-in | ⬜ Not started | No code |
| GPS run tracking | 🟦 Simulator (updated 2026-10-04) | Built since this table was written: phone GPS route/distance/pace with background location, Apple Watch route saved to the workout, route map on the summary. Garmin records its own GPS. Real-device checks: checklist §1. |
| Strava upload | 🟦 Simulator (updated 2026-10-04) | Built since this table was written: connect/disconnect, upload button, optional auto-upload, for iPhone/Apple Watch GPS runs; Garmin runs use Garmin Connect's own sync. Checklist §2. |
| Garmin cycling RPM | ⬜ Not started | The watch app is running-only (`SPORT_RUNNING`) |
| Distance-based intervals | ⬜ Not started | `Segment` has `durationSec` only |
| Loudness filter | ⬜ Not started | No code |
| YouTube Music | ⬜ Not started | No code |
| Cross-service blending | ⬜ Not started | One `musicSource` at a time |
| Beat matching | ⬜ Not started | No code |
| Connect IQ Store publishing | ✅ Published (2026-11) | Live: <https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab>. See `docs/connect-iq-store-listing.md`. |
