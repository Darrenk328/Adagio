# App Store submission guide: Adagio 1.0.0 (build 1)

**Live (2026-11-13):** [App Store](https://apps.apple.com/us/app/adagio-running/id6833734454) · [Connect IQ Store](https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab).

Everything to paste into App Store Connect, the answers to Apple's questions, and notes for
the App Review team. The account holder (Apple Developer Program, team
`7PAD4V6565`) creates the app record and submits; the click-by-click version is
[app-store-connect-account-guide.md](app-store-connect-account-guide.md). Items marked
**⟨TO DO⟩** are still open.

## What v1 ships with

- **Music:** Apple Music, or **Run without music**. Spotify is hidden in the public build
  (see below).
- **Cadence sources:** Apple Watch, Garmin watch (separate Connect IQ app), or the iPhone's
  motion sensors.
- **Strava:** included as a **limited beta**. Strava caps how many athletes a new app can
  connect until it reviews the app. Past the cap, people see a clear "limited beta" message and
  their runs stay saved in Adagio. The listing never promises Strava to everyone.

### Spotify: tester builds only

Spotify only grants public ("extended quota") access to organisations, so a public Spotify
build isn't possible. Spotify is behind a build flag:

- **Public / TestFlight / App Store builds:** `EXPO_PUBLIC_ENABLE_SPOTIFY` unset. No Spotify
  button anywhere, and old Spotify sessions are ignored.
- **Tester builds** (Darren and testers added in the Spotify developer dashboard): put
  `EXPO_PUBLIC_ENABLE_SPOTIFY=1` in `mobile/.env.local` and install over the cable. Settings
  then shows "Tester build: Spotify enabled".
- **Never archive or upload with the flag on.** Before archiving, check that `mobile/.env.local`
  doesn't set it. TestFlight builds go to App Review as-is.

## Before submitting (checklist)

- [x] **App icons:** iPhone and Watch icon sets, Garmin launcher icons, store icon and hero all
      use the v1 logo (`garmin-watch/store-assets/adagio-icon-1024.png`: white beamed notes on
      four track lines, Adagio yellow-to-lime). It's redrawn as smooth shapes by
      `garmin-watch/store-assets/tools/DrawLogo.swift` from `logo-source-1000x662.png`.
- [x] **Spotify** hidden in the public build (above).
- [x] **Strava** limited-beta message; the listing doesn't promise it.
- [x] **iPhone screenshots** (6.9", 1320×2868): `mobile/store-assets/app-store/1-…6-*.png`.
- [x] **Apple Watch screenshots** (368×448, Rayan's Watch): `mobile/store-assets/app-store/watch/1-…3-*.png`.
      Optional before submitting: retake with an ON TARGET shot from a real jog (list below).
- [x] **Bundle IDs** confirmed (below). Version 1.0.0, build 1.
- [x] **Watch app name** shows as "Adagio" on the watch (was "Adagio Watch Connection").
- [ ] **TestFlight first** (recommended): upload build 1, test on both phones, then submit.
      Real-device checks still open: [phase3-real-run-checklist.md](phase3-real-run-checklist.md).
- [x] **Garmin watch app** published on the Connect IQ Store (https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab) ([connect-iq-store-listing.md](connect-iq-store-listing.md)).

## Bundle IDs (confirmed in the Xcode project, 2026-10-18)

| What | Bundle ID | Ships? |
|---|---|---|
| iPhone app (`Adagio` target) | `com.darrenkapturski.Adagio` | Yes. Use this for the app record. |
| Watch app (`Adagio Watch Connection Watch App` target, embedded in the iPhone app) | `com.darrenkapturski.Adagio.watchkitapp` | Yes, inside the iPhone app. No separate record. (Was `…watchkitapp.watchkitapp` until 2026-11-11; App Store Connect only accepts one component beyond the iPhone app's ID.) |
| `Adagio Watch Connection` (unused Xcode template stub) | `com.darrenkapturski.Adagio.unused-watch-stub` | No. It isn't in the Adagio scheme or embedded anywhere. |

The Watch app's `WKCompanionAppBundleIdentifier` is `com.darrenkapturski.Adagio`. Xcode's
automatic signing registers both shipping IDs on team `7PAD4V6565`. In App Store Connect, pick
`com.darrenkapturski.Adagio` from the Bundle ID list. If it isn't listed, register it at
developer.apple.com › Identifiers first.

## App record

| Field | Value |
|---|---|
| Name (App Store) | **Adagio Running** (app record created 2026-11-11; "Adagio" was taken) |
| Name under the icon | Adagio (`CFBundleDisplayName` on the iPhone and Watch apps; the Garmin watch's app list also says Adagio) |
| Subtitle (30) | Music matched to your stride |
| Bundle ID | com.darrenkapturski.Adagio |
| SKU | adagio-ios-1 |
| Primary language | English (U.S.) |
| Primary category | Health & Fitness |
| Secondary category | Music |
| Price | Free (no in-app purchases) |
| Support URL | https://adagio-darren.onrender.com/support |
| Privacy Policy URL | https://adagio-darren.onrender.com/privacy |
| Copyright | 2026 Adagio |
| Age rating | Expected 4+ (answer the questionnaire honestly; see the account holder guide) |

**Promotional text (170):**
> Run to your rhythm. Adagio coaches your running cadence with voice, vibration or colour cues, on your iPhone, Apple Watch or Garmin, with Apple Music or no music at all.

**Keywords (100):**
`running,cadence,bpm,pace,run,music,tempo,interval,metronome,apple watch,garmin,coach,steps,stride`

**Description:**
> Adagio coaches your running cadence and keeps you on target.
>
> Set a target cadence or pace and start running. Drift off target and Adagio tells you: a spoken cue, a vibration, or a full-screen colour change. With Apple Music, it plays the songs from your playlist whose tempo matches your stride.
>
> LIVE COACHING
> • Live cadence from your Apple Watch, a Garmin watch, or your iPhone's motion sensors
> • Set your target by cadence or by pace, or build interval workouts with a new target for every segment
> • Spoken cues when you need to speed up or slow down
> • Distance, pace and your route on a map, from GPS
>
> PULSE MODE: COACHING YOU CAN FEEL
> • Vibration cues on your watch or phone, and full-screen colour states, with no sound needed
> • Designed with Deaf and hard-of-hearing runners in mind
> • Optional metronome to lock in your cadence
>
> MUSIC MATCHED TO YOUR STRIDE
> • Connect Apple Music and Adagio picks the songs in your playlist that match your target steps per minute
> • Or run without music: all the coaching still works
>
> YOUR WATCH
> • Apple Watch: starts with your workout, shows cadence and pace, and saves the run with its route to Fitness and Health
> • Garmin: the free Adagio Running watch app (from the Connect IQ Store) shows live cadence and pace and saves your run to Garmin Connect
>
> AFTER THE RUN
> • Summary with cadence, time on target, pace, distance and route
> • Strava uploads are in limited beta while Strava reviews Adagio, so spots are limited
>
> Adagio has no ads and no tracking. Workouts stay on your iPhone.

**What's New (1.0.0):** First release.

## Screenshots

**iPhone 6.9" (1320×2868)**, in this order, from `mobile/store-assets/app-store/`:

1. `1-run-speed-up.png`: live run, blue SPEED UP state with its cue banner
2. `2-summary.png`: run summary (cadence, time on target, route map)
3. `3-pulse-cues.png`: Pulse Mode cue patterns with "Feel it" buttons
4. `4-run-on-target.png`: live run, green ON TARGET state
5. `5-set-up-run.png`: run setup (cadence or pace target)
6. `6-guide.png`: the in-app Guide

App Store Connect scales these down for smaller iPhones, so only this size is needed. The
captures use **Run without music**, so no Spotify UI appears.

**Apple Watch (368×448)**, in this order, from `mobile/store-assets/app-store/watch/`:

1. `1-speed-up.png`: blue SPEED UP card with live cadence
2. `2-try-cues.png`: Try cues list (Speed up, Slow down, Back on target)
3. `3-try-cues-more.png`: Try cues, scrolled (New interval, Metronome beat)

Apple needs at least one. Screenshots can only change with a new version once the app is
live, so if Rayan can, retake before submitting: an ON TARGET shot (W1) and a SPEED UP shot
from a real jog (the current one shows a walking-in-place test pace). How to take them, on
Rayan's Watch (SE 3, 44 mm → 368×448, an accepted size):

1. **Turn on screenshots:** on Rayan's iPhone open the **Watch** app › **General** ›
   **Enable Screenshots** (on).
2. Set up as for a real run: Settings › Cadence source › **Apple Watch**, Pulse Mode **on**
   with **Screen colours** on, target **By cadence** (e.g. 165).
3. Take each shot by **pressing the side button and the Digital Crown together**. The screen
   flashes and the shot appears in the iPhone's Photos app a few seconds later.
   - **W1, on target:** start a run on the phone (the Watch starts by itself). Jog or walk
     briskly until the green **ON TARGET** card shows, with spm, steps and pace filled in.
   - **W2, speed up:** slow to a walk until the blue **SPEED UP** card appears (and the
     "Speed up" cue text). Take it while the cue text is still showing.
   - **W3, slow down** (optional): quick short steps until the orange **SLOW DOWN** card shows.
   - **W4, Try cues:** after stopping the run, tap **Try cues** and take the list of cues.
   - **W5, pace** (optional): a run set up **By pace**, showing the pace line with its target.
4. AirDrop them to the Mac and save in `mobile/store-assets/app-store/watch/`. Upload 1 to 10.

## App Privacy ("nutrition label")

Adagio has no analytics, ads or tracking SDKs, and keeps workouts on the phone. Data only
leaves the phone when the runner asks for it, or to look up song tempos. Suggested answers,
erring on the side of disclosure; the account holder confirms them:

- **Do you or your third-party partners collect data from this app?** Yes.
- **Location: Precise Location.** Used for App Functionality. Leaves the phone only in a
  Strava upload the runner starts. It passes through Adagio's server to their own Strava account
  and isn't stored. Linked to the user: Yes (their Strava account). Used for tracking: No.
- **Health & Fitness: Fitness** (cadence, distance, pace in Strava uploads). App
  Functionality. Linked: Yes. Tracking: No.
- **Other Data: playlist song titles and artists** are sent to Adagio's server to look up
  tempos (Apple Music users only). Not stored per person; the tempo cache is per song. App
  Functionality, Not linked, No tracking.
- **Not collected:** contact info, identifiers, purchases, browsing, diagnostics.
- Apple Music / Garmin / Strava data stay with those services under their own policies.

## Export compliance

Adagio only uses standard HTTPS (Apple's built-in encryption), so it qualifies for the
exemption: answer "No" to non-exempt encryption. `ITSAppUsesNonExemptEncryption = NO` is in
Info.plist, so App Store Connect won't ask again for each build.

## Notes for App Review (paste into "Notes")

> **How to test without accounts or a watch:** on the first screen tap **Run without music**. In **Settings › Cadence source** choose **iPhone (HealthKit)** and tap **Request HealthKit Access**. On the **Workout** tab tap **Set up run**, keep the default target, and tap **Start run**. Walk or jog with the phone; live cadence, GPS distance and coaching cues appear (Pulse Mode in Settings adds vibration and colour cues). Tap the red **Stop** button for the summary. The **Guide** tab explains setup.
>
> **Music (optional):** Apple Music works with any Apple Music subscription (Settings › Connect Apple Music). No account with Adagio is needed.
>
> **Watches (optional):** the Apple Watch app is included and starts automatically with a phone workout. Garmin support needs the free Adagio Running watch app from the Connect IQ Store and a Garmin watch.
>
> **Strava (optional, limited beta):** Strava limits how many athletes a new app can connect until Strava reviews it. If that limit is reached, Adagio shows a "limited beta" message and runs stay saved in the app.
>
> **Background modes, all used during an active workout only:**
> - *Audio:* plays Apple Music and speaks coaching cues while the phone is locked.
> - *Location:* records the run's route, distance and pace with the phone locked (When In Use permission; the blue indicator shows).
> - *Bluetooth (central):* keeps receiving live cadence from a connected Garmin watch with the phone locked.
>
> **HealthKit:** reads step and workout data to measure live cadence, and saves the workout (with route) to Health. Health data is never sent to our server or used for advertising.
>
> **Time-sensitive notifications:** used only for Pulse Mode coaching cues during an active workout with the phone locked (no watch), so Focus modes don't silence a runner's live cues. Also one "Garmin run started" notification when a run is started on a Garmin watch.

## Uploading the build

Step by step for the account holder: [app-store-connect-account-guide.md](app-store-connect-account-guide.md).
In short: create the app record, upload build 1 (Xcode archive, Spotify flag **off**), test in
TestFlight, publish the Garmin app, fill in the fields above, attach screenshots, and Submit
for Review.
