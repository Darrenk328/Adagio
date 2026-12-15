# 1.2 decisions

One entry per decision: what I chose, the other options, why, and how hard it is to change later.

## 1.2-A · iOS 15 minimum

- **What I chose:** raised the iPhone minimum from iOS 13.4 to **15.0** everywhere: the Xcode project (4 settings), the Podfile default, `Podfile.properties.json`, and all seven local native modules' podspecs. The Watch app's own watchOS minimum is unchanged.
- **Why:** Apple's ITMS-90068 email. From April 2027, uploads must target iOS 15 or later.
- **Who this drops:** people on iOS 13.4–14. Apple Music already needed iOS 15/16, and Pulse Mode's Apple Watch features need far newer, so in practice very few (if any) real users.
- **Not done through `expo-build-properties`:** the plan suggested it, but that plugin only takes effect through `expo prebuild`, which is blocked in this repo (it would delete the Watch target, see CLAUDE.md). I edited the native files directly instead. `Podfile.properties.json` now carries `ios.deploymentTarget`, which is the same value the plugin would have written.
- **Dead code removed:** `#available(iOS 14/15)` checks that are now always true (Apple Music authorisation, location authorisation, HealthKit, time-sensitive notifications). The iOS 16 checks for the Apple Music library stay, because iOS 15 devices still need them.
- **How hard to change later:** easy (a number in a few files), but there's no reason to go back.
- **Build note for the whole night:** the plan's `xcodebuild … -sdk iphonesimulator` fails here, because it forces the embedded Watch app onto the iPhone SDK ("AppIcon did not have any applicable content"). I use `-destination 'generic/platform=iOS Simulator'` instead, which builds the iPhone app **and** the Watch app for their simulators.



## 1.2-F Open-source readiness (README, .env examples, secrets scan)

Branch `wip/1.2/hack-club-readiness`. Docs only; no app code changed.

- **Licence wording.** There is no LICENSE file, so the README says "No licence file yet,
  so all rights are reserved until one is added". I did not pick a licence.
  *Other options:* add MIT (a common choice) or Apache-2.0. *Why not:* it is a
  legal choice that belongs to the owner (and account holder, as account holder), and the repo
  bundles Spotify's and Garmin's SDK frameworks, which a licence must exclude.
  *Changing later:* easy, add a LICENSE file and replace one README section.
  **Needs the owner.**
- **Screenshots: reused store assets, no placeholders.** The repo already has iPhone, Apple
  Watch and Garmin store screenshots, so the README links those by relative path instead
  of adding a `docs/screenshots/` folder. *Downside:* the iPhone images are full size
  (1320×2868), shown at 220 px wide with HTML `<img>` tags. *Changing later:* easy.
- **Mermaid diagram** rather than ASCII, because GitHub renders it. *Changing later:* easy.
- **`.env.example` values are all empty.** `backend/.env.example` used to carry a default
  port and redirect URI, and `mobile/.env.example` a Mac hostname. The task asked for
  names only, so the defaults moved into the comments and the hostname became
  `<your-mac>.local`. `cp .env.example .env` still works: every empty optional value falls
  back to its default in code, except `SPOTIFY_REDIRECT_URI`, which has no default and
  must be filled in (`adagio://callback`) by anyone using Spotify.
  Added the names the code reads that were missing: the Strava ones, `PUBLIC_BASE_URL`,
  `SUPPORT_EMAIL`, `PUBLISHER_NAME`, `CORS_ORIGINS`, `EXPO_PUBLIC_ENABLE_SPOTIFY`.
- **README run command for the iPhone app** is `npx expo start --dev-client` plus an Xcode
  build, copied from `mobile/README.md`. I did not run it overnight. The README warns that
  `npm run ios` can trigger prebuild and says to build from Xcode.
- **Privacy and support links** point at the hosted backend (`/privacy`, `/support`). The
  README's three-line privacy summary is my wording based on `backend/src/routes/legal.js`;
  the route is the real policy.
- **Secrets scan was manual** because `gitleaks` is not installed and installing was off
  limits. Result: nothing found. See `SECRETS-SCAN.md`. Left for the owner: whether the
  personal Gmail support address in `docs/connect-iq-store-listing.md` should stay, and
  whether to turn on GitHub secret scanning.
- **Not touched:** `.gitignore` (suggested adding `*.pem` / `*.der`), the stale "Run it"
  line in `mobile/README.md` that names only two env variables, repo settings.

## 1.2-B · Beat clock v1

### Why the vibrations drifted (what I found)
1. **Rounded beat length (iPhone and Garmin).** The beat interval was rounded to whole milliseconds (`Math.round` on the phone, `.toNumber()` on the Garmin). At 170 spm the real interval is 352.94 ms; 353 ms runs **0.3 s late over a 30-minute run**.
2. **Garmin added up lateness.** Each beat was scheduled as "now + interval", so every late timer tick pushed all later beats back. The tempo ran slow, by a different amount each run.
3. **Apple Watch restarted its beat.** Every time the phone re-sent the target (it does that often), the Watch stopped its timer and started again with an immediate beat. That is a stutter, not drift, but it feels like the beat "jumping".
4. **The beat ignored the music.** The metronome ran at the target cadence (say 170) while the matched song might be 168 BPM. Two tempos that close slide in and out of step about every 30 seconds. This is the biggest part of "the vibrations drift from the music".
5. **No shared starting point.** Nothing lined a beat up with where the song's beats actually are, and nothing allowed for delays (Bluetooth headphones are about 0.15–0.25 s late).
6. **Timers on the main thread.** Each tap was fired from a timer on the app's main thread, so a busy screen made individual taps a few ms late (jitter, not drift).

JavaScript timers were *not* the cause on the phone: the metronome already used a native timer. Only the 0.9 s wait before guide beats is a JS timer, and it still is (it isn't a rhythm).

### What I built
- **One beat grid, shared by everything** (`mobile/modules/adagio-core`, pure Swift, 19 unit tests run with `swift test`). A beat's time is always `anchor + n × period`, with the period never rounded, so it can't drift. A tempo change takes over at the next beat with no jump.
- **iPhone:** a look-ahead scheduler (`BeatClockRunner`). A coarse timer wakes every 25 ms and hands each beat to Core Haptics about 0.2 s early, placed on the haptic engine's own clock. A late timer or busy screen no longer moves the tap.
- **Beat follows the music** (new setting, on by default): while Adagio plays a song with a known tempo, the beat uses the song's tempo (at half or double speed if that is closer to what you asked for), so the two can't slide apart.
- **Tap to the beat:** tap the new "Metronome on" pill during a run, then tap along 4+ times. The beat keeps its tempo and shifts to land on your taps.
- **Timing nudge:** −150 to +150 ms, in Settings and in the same sheet.
- **Metronome sound (beta, off by default):** a soft tick placed on the audio clock. It allows for the delay iOS reports for the current audio route (Bluetooth headphones included), and it keeps going with the phone locked, which vibration can't.
- **Apple Watch:** each beat now fires at an absolute time on the same grid code, and a repeated target no longer restarts the beat. When the phone has a beat running, it sends its grid to the Watch (on the wall clock both share) and **the Watch follows it**, so Watch taps follow the music, Tap to the beat and the nudge too.
- **Garmin:** the two drift bugs above are fixed. It still runs its own beat at the target cadence.
- **"Metronome on" indicator** on the run screen and Now Playing ("Guide beats" while a guide burst plays). VoiceOver reads "Metronome on, 170 beats per minute, following the music".

### Decisions
| Decision | Other options | Why | Change later? |
|---|---|---|---|
| Look-ahead scheduling, not one looping haptic pattern | A looping `CHHapticAdvancedPatternPlayer` | Tempo changes and tap alignment are simple and testable with look-ahead; loop timing at the seam is undocumented | Medium |
| Beat follows the music **on by default** | Keep the beat at the exact target | Two close tempos fighting is the main complaint. The song was already matched to within your tolerance | Easy (a setting) |
| The Watch follows the phone over the shared wall clock | Send "next beat in X ms" messages; or leave the Watch alone | Message delivery time varies too much; both devices' clocks are synced. The leftover constant error is what the nudge is for | Medium |
| Garmin does **not** follow the phone | Send it a grid too | A Garmin app can't read a precise shared clock (seconds only), so it would be guesswork | Hard without a new idea |
| Tap to the beat lives on the run screen (the pill), not in Settings | A Settings helper | You need the music or your steps to tap along to | Easy |
| A slider package: `@react-native-community/slider` 4.5.2 | Build a custom slider | The standard, maintained one; accessible out of the box | Easy |
| Latency allowances are constants (phone tap 5 ms, Watch tap 20 ms); the click uses iOS's reported route delay | Per-device calibration screen | Apple publishes no figures; the nudge covers the rest. Needs measuring on devices | Easy |

### Honest limits
- **Adagio can't hear where a streamed song's beats are** (Apple Music audio can't be read by apps). So the beat matches the song's *tempo* automatically, but its *position* needs Tap to the beat, again for each song. Song tempos from the lookup are whole numbers; if the true tempo is 127.6, the beat slips about 0.2 s a minute until you tap again. Exact, automatic sync only becomes possible with local files (1.3).
- The Watch-follows-phone link assumes the two clocks agree to within a few tens of ms. Unmeasured.
- Nothing here has been felt on a real device. See the new checks at the end of `docs/phase3-real-run-checklist.md`.

### Alternative still to build: finding the beat offset automatically
`alt/1.2/beat-offset/auto-onset` waits on the beat detector a helper agent is writing for 1.3. See ALTERNATIVES.md.

## 1.2-C · Launch screen and intro
- **Launch screen:** the logo (cut from the App Store icon with rounded corners, the icon file itself untouched) centred on a colour that is white in light mode and black in dark mode. The old one was a blank white image, whatever the mode.
- **No blink between launch screen and app:** the app keeps showing the launch picture until JavaScript has drawn its first frame (`AppDelegate.mm`), then the intro starts from the same picture.
- **The spinner is gone:** while the saved session loads, the intro covers the screen instead.
- **The intro never slows the app down:** it leaves as soon as its second is up *and* the app is ready, whichever is later; tap to skip; nothing moves with Reduce Motion on.
- **You may still see the old white launch screen once** on a phone or simulator that had an earlier build: iOS keeps a snapshot of the launch screen. Deleting the app and reinstalling clears it. New installs are fine.
- **How hard to change later:** easy. One file per animation; the storyboard for the still picture.

## 1.2-D · UI polish, part 1
- **Design system:** `mobile/src/theme/design.ts` holds spacing steps, corner radii, a type scale, the standard card, the muted card and the main button. Colours (light and dark) stay in `colors.ts`. Applied to the run screen and Home; other screens move over as they're touched (2.0-C does the rest).
- **Run screen:** a new cadence "hero" at the top when a cadence source is connected and Pulse's colour panel isn't showing. Notices and cards use the shared styles and even spacing.
- **Home:** same look as before, now built from the shared values (title weight a touch heavier, button text slightly larger).
- **Accessibility kept:** the hero is one VoiceOver item ("Cadence 172 steps per minute, target 170, on target"); status is words plus an arrow, never colour alone; text still grows with Larger Text (the huge number is capped at 1.3× and shrinks to fit); the dial's needle doesn't animate with Reduce Motion.
- **Demo cadence for development:** `EXPO_PUBLIC_DEMO_RUN=1` (development builds only) so the run screen can be worked on in the simulator.
- **How hard to change later:** easy; it's styling.

## 1.2-E · Remaining VoiceOver work
Taken from the list in `docs/plan-2.0.md` (branch `plan-2.0`, read only).

| Item | Done? |
|---|---|
| Headings, so the rotor can jump between sections | ✅ 26 screen titles and section labels now have the header role |
| Escape gesture (two-finger Z) | ✅ closes the Pulse walkthrough and the new Beat timing sheet |
| Magic Tap (two-finger double-tap) pauses / resumes | ✅ run screen and Now Playing |
| Route map on the summary | ✅ one labelled image ("Map of your route…") instead of loose map controls |
| No double speech | ✅ with VoiceOver on, Adagio's own voice stays quiet and VoiceOver announces the cue banner |
| Status on demand | ✅ run screen: the elapsed time is one item with a "Read status" action (elapsed, cadence against target, distance). Not yet on Now Playing |
| Focus after navigation | ⏭ skipped: needs a real device to judge where focus should land |
| New screens accessible from the start | ✅ metronome pill, timing sheet, slider and tap pad are labelled; the tap pad has the nudge slider as its non-timing alternative |
| Watch: throttle cue announcements | ✅ at most one every 3 s |
| Watch: check pause / end controls with VoiceOver | ⏭ needs a real Watch |

None of this can be heard in the simulator (it has no VoiceOver). New device checks are at the end of the checklist (A1–A6).

## Setup decisions
- **Three folders:** `~/Developer/Adagio-1.2`, `-1.3`, `-2.0` are git worktrees of the same repo, one branch each.
- **Dev build name:** Debug builds show as "Adagio 1.2" on the home screen (a build setting, `ADAGIO_DISPLAY_NAME`); Release builds are still "Adagio". The bundle ID is unchanged, so the three versions **replace each other on one simulator**. To see them side by side, use a different simulator for each (see the morning report).
- **Local secrets:** I copied the gitignored `mobile/.env`, `backend/.env` and `garmin-watch/keys/` from the main folder into this worktree so it builds. They are still gitignored; nothing was printed or committed.
- **Helper agents:** four pieces of 1.3's pure logic (beat detection, footfall sync, Bluetooth parsing, playlist import) were written in parallel by helper agents on their own branches while I built 1.2. Their notes are in `docs/overnight/notes/` from 1.3 on.
- **New dependency:** `@react-native-community/slider` 4.5.2 (Timing nudge slider).

## Review pass (01:00): fixes after a second read of the beat clock

A fresh reviewer read the beat-clock code with no knowledge of how I meant it to work. It found ten real problems; all are fixed on `release/1.2`.

- **Tap to the beat applied uneven taps**, then told you they were uneven. Now uneven taps are reported and not applied.
- **Fast songs silenced the Apple Watch.** A song tempo that worked out to less than 0.3 s between beats was refused by the Watch, which fell back to its own beat while the phone said "with the music". The beat now drops to the slower octave instead.
- **Switching the sound on, or the Watch connecting, restarted the beat at a random point.** It now keeps the old beat's timing (and your tap alignment).
- **The Watch dropped to its own tempo for a moment on every tempo or nudge change.** Fixed.
- **Guide beats could finish minutes later** after the phone had been locked. Fixed.
- A timer kept waking in the background with nothing to play; one already-queued tap could play after "stop"; the click's audio engine was left running after guide beats. All fixed.
- **Spoken cue + metronome sound + another app's music:** the end of a spoken cue released the audio session under the click. It now stays active and mixing while the click is on. *This one most needs a real phone* (check B-list: metronome sound on, Spotify playing, wait for a spoken cue: does the click carry on and the music come back to full volume?).
- Garmin: catching up after a stalled timer is now one division, not a loop.

Still a design risk, not a bug: the Watch follows the phone using each device's wall clock. If the two clocks differ, the Watch's beat is off by that amount, constantly. That is check B9.

**Second pass (01:40).** A reviewer re-read my fixes and found the "guide beats play late" fix missed two cases (metronome sound on; a burst asked for while already in the background). Both fixed and rebuilt. Still to prove on a phone: with the metronome sound on and another app's music playing, does that music come back to full volume after a spoken cue?
