# 1.3 decisions

One entry per decision: what I chose, the other options, why, and how hard it is to change later. The helper agents' own detailed notes are in `docs/overnight/notes/` (beat-detect, footfall-sync, ble-sensors, playlist-import, playlist-import-ui, bike-mode, structured-workouts).

## How 1.3 was built
Seven pieces of logic were written in parallel by helper agents on their own branches (pure code, proven with tests, no simulator), while I wrote the native modules, wired everything into the app and checked it in the simulator. All branches merged without conflicts.

## 1.3-A · Local music
- **A new native module, `mobile/modules/local-music`**: file picker → copy into the app → analysis → library → player.
- **Files are copied into Adagio** (Application Support, excluded from iCloud backup). *Other option:* keep links to the originals. *Why:* links to files in other apps break; copies always play. *Cost:* storage, shown on the screen. Easy to change.
- **Beat detector: our own** (onset strength + autocorrelation), not a library. See ALTERNATIVES.
- **The whole song is analysed** (not a 90-second excerpt): it takes about 15 ms, and the beat grid then covers the whole song.
- **Speed limit for matching: ±8%** of a song's own speed (and half/double tempo counts: an 86 BPM song fits 170). *Why:* beyond about 8% stretched music starts to sound wrong. One constant (`DEFAULT_MAX_STRETCH`).
- **Songs play at exactly the target cadence.** That is the point of local files: the beat is *on* your target, not just near it.
- **The beat clock follows the song's real beats** (haptics and metronome sound), including through every speed change.
- **Local music is chosen per run** ("My music files" on Home), not at sign-in, so it works whatever music service is connected.
- **Spoken cues lower Adagio's own volume** instead of asking iOS to duck (iOS can't duck an app's own player, and trying interrupts the song).
- **No intervals with local music yet**; single target only. Medium effort to add.
- **A crash found and fixed by testing with real files:** audio nodes were disconnected before being attached.
- **No new dependency:** the file picker is native code in the module (it also serves CSV import).

## 1.3-B · Footfall sync
- **Controller: PLL** (smooth speed changes), not "snap". See ALTERNATIVES.
- **Two modes:** local music changes the *song's* speed (±3%, at most 3% per second); Apple Music and companion mode change the *beat's* timing only.
- **Sensor: the iPhone's accelerometer, 100 Hz.** The plan said "Apple Watch first". I did not build the Watch path: the Watch would have to stream motion data or footstrike times to the phone during the workout, and the delay and jitter of that link is exactly what footfall sync can't tolerate without measuring it on real devices. *How hard later:* medium. The detector already runs on the Watch's processor type; what's missing is the link and its timing calibration.
- **Off by default, labelled "experimental"**, in two places: "My music files" (music) and Settings › Pulse Mode › Metronome (beat).
- **If you stop**, the speed eases back to normal after 2 seconds without steps.
- **Honest limit:** every number is from a simulation with made-up steps. Nobody has run with it.

## 1.3-C · Companion mode
- It is the existing music-free run, renamed "Use any music app, or none" at sign-in and "Companion run" on the setup screen, with honest copy: "Song matching needs Apple Music or your own files."
- Old history entries keep their old title ("Run without music").

## 1.3-D · Playlist import
- **One import screen holds the songs in memory** (not in navigation), so leaving really drops them, YouTube titles included.
- **What is saved** is only the result: Apple Music catalogue songs (id, title, artist, tempo). Titles read from YouTube are never written to the phone or the server.
- **Imported playlists are saved on the phone** (newest 30) and re-checked with Apple Music by id before playing.
- **New native Apple Music functions:** look up by ISRC, text search, look up by id.
- **Matching order:** your own files first, then ISRC, then a text search with a fuzzy score; doubtful matches wait under "Check these" until you tap Keep.
- **Exportify's "Tempo" column is ignored** (it is Spotify's number, which Spotify no longer allows new apps to use).
- **Backend routes added but not deployed** (`/import/status`, `/import/match`, `/import/youtube`), with a rate limit. They go live only when `main` is deployed.
- **New dev-only dependencies:** `jest`, `ts-jest`, `@types/jest` (the app's first test runner: `npm test`, `npm run typecheck`).

## 1.3-E · Bluetooth sensors
- **A new cadence source**, "Bluetooth sensor (beta)", next to Garmin / Apple Watch / iPhone, with a pairing panel inside Settings (no separate screen needed).
- **Per-foot pods:** a pod that reports one foot (about 88) is recognised after 3 readings and doubled.
- **Remembered sensors reconnect by themselves.** The Bluetooth permission prompt only appears when you first search or connect.
- **Info.plist:** the Bluetooth permission text still mentions only Garmin. It should be updated before release (noted in "Needs Darren").

## 1.3-F · Bike mode
- **Switched on as a beta** (`FEATURES.cycling = true`): the Running / Cycling control that was already in the code, hidden, is now live, marked "Beta".
- **A ride is "a workout measured in RPM".** Cue words ("Spin faster." / "Ease off."), banner titles and the "not moving" threshold (20 rpm instead of 60) follow from that.
- **Default music matching: 2×** (a beat per pedal stroke). See ALTERNATIVES.
- **Strava upload is blocked for rides**, with a clear reason, because uploads are built as runs today.
- **Not wired yet:** the coasting filter (built and tested), ride wording on the summary and Home, RPM read aloud properly by VoiceOver. The agent's full list is in `notes/bike-mode.md`.

## 1.3-G · Structured workouts
- Steps are warm-up / work / recovery / cool-down, by time or distance, with a cadence target or "easy"; repeats are a wrapper around a few steps.
- **Sample workouts are built from your usual cadence** (default 170, since the app has no "usual cadence" setting yet).
- **They run on the existing interval engine**, so everything else (cues, Pulse Mode, summary) just works. The price: **distance steps can't run yet**, and "easy" steps borrow the usual cadence as their target.
- **Each new step is spoken** ("Interval 2 of 6. 1 minute at 179 steps per minute."), or announced by VoiceOver.

## Development switches (development builds only; they do nothing in a release build)
`EXPO_PUBLIC_DEMO_RUN=1` made-up live cadence · `EXPO_PUBLIC_DEMO_LOCAL=1` made-up song list · `EXPO_PUBLIC_DEMO_SENSORS=1` made-up Bluetooth sensors · `EXPO_PUBLIC_DEMO_IMPORT=1` made-up Apple Music catalogue for import.

## Review pass (01:05): fixes after a second read of the music player and sensors

A fresh reviewer read the native music player, footfall sync and Bluetooth code. Fixed on `release/1.3` (which also has the 1.2 review fixes):

- **Pause / resume:** the player now re-queues the song from the position you last *heard*. Before, the beat taps slipped by the headphone delay on every pause (about 0.2 s with Bluetooth), and a phone call could make the app skip the song.
- **Next song started at the last song's speed** for a moment. Each song now starts at its own exact speed.
- **Half-tempo songs tapped every other step** whatever Settings said (an 86 BPM song at 170 spm). The taps now follow the matched tempo and the "every step / every other step" setting.
- **Music player and metronome click** shared the audio session badly (each reconfigured it under the other). They now know about each other.
- **Footfall sync:** the speed no longer snaps back after a short stop; switching it off restores the beat timing; the motion sensor stops while paused.
- **Footpods:** a per-foot pod that never sets the optional "running" flag was read as half the real cadence. Speed and cadence now decide. Standing still shows 0 instead of the last running number. A remembered sensor that fails to connect is retried.
- Lock-screen progress and speed stay correct.

Not changed (noted for later): the music does not restart by itself after a phone call (you press play); a heart-rate strap on its own counts as "sensor connected".

## Second review pass (01:40)

A second reviewer read playlist import and structured workouts, and another re-checked my earlier fixes.

- **Workouts:** a bike workout started from the library ran as a *run* (steps per minute, running cues, Strava "Run"). Fixed. The first step was never spoken ("Warm up, 5 minutes…"). Fixed. A failed save looked like a success, and the 101st saved workout silently pushed out the oldest. Both now tell you.
- **Playlist import:** a song called "Clean", "Video" or "Lyrics" lost its title; "Stand by Me" was split at "by"; a failed save threw away the whole match report; a damaged saved import could crash the list. All fixed. YouTube titles are now never kept on the server, including when you tap "search again".
- **Server:** the tempo look-up had no limit on its queue or its memory and no time limit on outside requests, and it remembered a temporary failure as "this song has no tempo" for ever. Fixed (64 server tests).
- **Music player:** with "every other step", the tap could swap feet each time the player reported in (a mistake in my first fix). Fixed.
- **Accessibility:** results and errors on the new screens were silent with VoiceOver on iPhone. They are now announced; see the 2.0 notes for the full list.

**Known and not fixed in 1.3:**
- A large YouTube playlist (hundreds of songs) will time out, because the server matches it in one go. It needs matching in batches.
- "Easy, no target" workout steps are still coached against your base cadence in 1.3. This is fixed in 2.0, where the engine understands easy steps.
- The library uses 170 as everyone's base cadence; there is no setting for it yet.
