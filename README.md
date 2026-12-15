# Adagio

> **This branch (`release/2.0-move`) is Adagio 2.0, "Move Your Way".** It is not released. Versions 1.x in the stores are "Adagio Running".

Adagio connects physical fitness and mental wellbeing through music, helping everyone, from older adults on a daily walk to people building strength after an injury or hospital stay, move more and enjoy it.

Adagio is an app for iPhone, Apple Watch and Garmin watches. It learns your own comfortable
rhythm (steps, pedal turns or swim strokes a minute), matches music to it, and coaches gently
with voice, wrist taps and colour. It is a general wellness app, not a medical device.

- **iPhone + Apple Watch (1.x):** [Adagio Running on the App Store](https://apps.apple.com/us/app/adagio-running/id6833734454)
- **Garmin watches (1.x):** [Adagio Running on the Connect IQ Store](https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab)

## What 2.0 adds

| Activity | What Adagio does |
|---|---|
| **Walking** | Measures your comfortable rhythm in a 2-minute walk, keeps you around it, and never coaches above the limit you set. |
| **Cycling** | Indoors or outdoors, gentle or standard. Works with a pedal sensor, or estimates pedal speed from the iPhone on your leg. |
| **Swimming** | Your Apple Watch counts strokes and lengths and taps your wrist to your stroke rhythm. On a Garmin you mark each length with a button and get the same wrist taps. Not yet tested in a pool. |
| **Strength** | A slow count for each repetition (3-1-1), with seated exercises. It keeps the count; it does not teach the movement. |
| **Recovery** | Very gentle sessions with a "Feeling unwell? Stop now" button and an optional summary to share with your care team. |
| **Running** | Everything from 1.x, unchanged and locked by tests. |

Also new: **Simple view** (very large text, one main button a screen), **gentle plans** that only
grow when you say yes, and a rewritten first-run introduction.

- The direction this was built from: [docs/DIRECTION-2.0.md](docs/DIRECTION-2.0.md)
- What is done, what needs a device, a pool, a bike or a professional: [docs/overnight/2.0-move/STATUS.md](docs/overnight/2.0-move/STATUS.md)
- Every gentle default, awaiting review by a licensed physical therapist: [mobile/src/safety/gentleDefaults.ts](mobile/src/safety/gentleDefaults.ts)

## What running does (from 1.x)

- **Live cadence** from an Apple Watch, a Garmin watch, or the iPhone's own motion sensors.
- **Cues you can hear, feel and see:** spoken nudges, vibration patterns, and full-screen
  colours (blue = speed up, orange = slow down, green = on target).
- **Pulse Mode:** coaching by vibration and colour only, with no sound needed. Built for
  Deaf and hard-of-hearing runners. See [docs/pulse-mode.md](docs/pulse-mode.md).
- **Music matched to your steps:** songs from your Apple Music playlists, picked by tempo
  (BPM) to fit your target cadence.
- **Run without music:** skip playlists completely and just get the coaching.
- **Single and interval workouts**, with presets and a target per interval.
- **Run summary and history:** average cadence, time on target, pace, distance and route.
- **Strava upload** (limited beta, see [Honest status](#honest-status)).
- **Dark mode, VoiceOver and Larger Text** support.

## Screenshots

iPhone (App Store screenshots, in [`mobile/store-assets/app-store/`](mobile/store-assets/app-store)):

| Speed up cue | Run summary | Pulse cues |
|---|---|---|
| <img src="mobile/store-assets/app-store/1-run-speed-up.png" width="220" alt="Run screen showing a blue Speed Up cue"> | <img src="mobile/store-assets/app-store/2-summary.png" width="220" alt="Run summary screen"> | <img src="mobile/store-assets/app-store/3-pulse-cues.png" width="220" alt="Pulse Mode vibration patterns"> |

| On target | Set up a run | Guide |
|---|---|---|
| <img src="mobile/store-assets/app-store/4-run-on-target.png" width="220" alt="Run screen showing green On Target"> | <img src="mobile/store-assets/app-store/5-set-up-run.png" width="220" alt="Workout setup screen"> | <img src="mobile/store-assets/app-store/6-guide.png" width="220" alt="In-app guide"> |

Apple Watch ([`mobile/store-assets/app-store/watch/`](mobile/store-assets/app-store/watch)):

<img src="mobile/store-assets/app-store/watch/1-speed-up.png" width="150" alt="Apple Watch showing a Speed Up cue"> <img src="mobile/store-assets/app-store/watch/2-try-cues.png" width="150" alt="Apple Watch Try Cues screen"> <img src="mobile/store-assets/app-store/watch/3-try-cues-more.png" width="150" alt="Apple Watch Try Cues screen, more patterns">

Garmin ([`garmin-watch/store-assets/output/`](garmin-watch/store-assets/output)):

<img src="garmin-watch/store-assets/output/screenshot-1-forerunner-55.png" width="180" alt="Adagio on a Garmin Forerunner 55"> <img src="garmin-watch/store-assets/output/screenshot-2-forerunner-965.png" width="180" alt="Adagio on a Garmin Forerunner 965"> <img src="garmin-watch/store-assets/output/screenshot-4-venu-3.png" width="180" alt="Adagio on a Garmin Venu 3">

## The four parts

| Part | Folder | Built with |
|---|---|---|
| iPhone app | [`mobile/`](mobile) | Expo SDK 51 / React Native 0.74, TypeScript, plus local native Swift modules in `mobile/modules/` |
| Apple Watch app | [`mobile/ios/Adagio Watch Connection Watch App/`](mobile/ios) (mirrored in [`mobile/watch-app/`](mobile/watch-app)) | Swift, HealthKit. An Xcode target inside the iPhone app's project |
| Garmin watch app | [`garmin-watch/`](garmin-watch) | Monkey C, Connect IQ SDK |
| Backend | [`backend/`](backend) | Node.js 22, Express. Deployed on Render from `main` |

```mermaid
flowchart LR
    AW["Apple Watch app<br/>(Swift, HealthKit workout)"]
    GW["Garmin watch app<br/>(Monkey C, Connect IQ)"]
    Phone["iPhone app<br/>(Expo / React Native)"]
    BE["Backend<br/>(Node / Express on Render)"]
    Ext["GetSongBPM, Spotify,<br/>Strava APIs"]
    AM["Apple Music<br/>(MusicKit, on the phone)"]

    AW <-->|"mirrored workout:<br/>cadence up, cues down"| Phone
    GW <-->|"Bluetooth:<br/>cadence up, target and stop down"| Phone
    Phone <-->|"HTTPS: song matching,<br/>Strava upload, OAuth"| BE
    BE <--> Ext
    Phone <--> AM
```

The watches talk only to the phone, never to the backend. The backend exists because some
things can't safely live on a phone: client secrets for the Spotify and Strava sign-in
exchange, and the BPM lookup API key. It has no database and stores no runs. Your run
history stays on your phone.

## Running it yourself

You need a Mac with Xcode for the iPhone and Watch apps, Node.js 22 for the backend, and
the Connect IQ SDK for the Garmin app. Each part can be built on its own.

### Backend

```bash
cd backend
cp .env.example .env    # fill in the keys you have (see "Keys you need")
npm install
npm run dev             # http://localhost:3000, restarts when files change
```

`npm start` runs it without the file watcher. `GET /health` should answer `{"ok":true}`.

### iPhone app

The app uses its own native modules, so it does **not** run in Expo Go. You build it with
Xcode.

```bash
cd mobile
cp .env.example .env                         # every value is optional
npm install                                  # also installs the prebuild guard
cd ios && LANG=en_US.UTF-8 pod install && cd ..
npx expo start --dev-client                  # starts Metro
```

Then open `mobile/ios/Adagio.xcworkspace` in Xcode (the workspace, not the `.xcodeproj`),
choose the **Adagio** scheme and your device, and press Run. To build on your own device
you will need to change the signing team and bundle IDs to your own.

By default the app talks to the hosted backend. To use a backend on your Mac, set
`EXPO_PUBLIC_BACKEND_URL` in `mobile/.env.local` and restart Metro with `-c`.

> **`expo prebuild` is switched off in this repo, on purpose.** `mobile/ios/` is committed
> and contains a hand-built Apple Watch target. `npx expo prebuild` regenerates `ios/` and
> would delete it (`--clean` deletes the whole folder first). The command is blocked three
> ways; please don't work around them. Make native changes in Xcode instead. The full
> explanation and recovery steps are in [CLAUDE.md](CLAUDE.md) under "Never run".
> `npm run ios` (`expo run:ios`) can also trigger prebuild if `ios/` is missing, so use
> Xcode to build.

More detail: [mobile/README.md](mobile/README.md).

### Apple Watch app

There is nothing separate to build. The Watch app is a target in the same Xcode workspace,
and the **Adagio** scheme builds it and embeds it in the iPhone app. Run the iPhone app on
a phone with a paired Apple Watch and the Watch app installs with it.

The Swift source lives in two places: `mobile/ios/Adagio Watch Connection Watch App/` (what
Xcode builds) and `mobile/watch-app/` (a mirror). If you edit one, copy the change to the
other. See [mobile/watch-app/README.md](mobile/watch-app/README.md).

### Garmin watch app

Install the [Connect IQ SDK](https://developer.garmin.com/connect-iq/sdk/) and a Java
runtime, and create your own developer signing key (the project's key is not in the repo).

```bash
cd garmin-watch
monkeyc -f monkey.jungle -d fr55 -o bin/Adagio.prg -y keys/developer_key.der -w
```

`-d fr55` builds for a Forerunner 55; use any device id from `manifest.xml` (30 watches are
supported). To try it on a real watch, copy `bin/Adagio.prg` into `GARMIN/APPS/` over USB.
See [garmin-watch/README.md](garmin-watch/README.md) for the store build and the details.

## Keys you need

The repo contains no keys. You supply your own, by putting them in files that git ignores.
The full lists, with a comment for each name, are in
[`backend/.env.example`](backend/.env.example) and [`mobile/.env.example`](mobile/.env.example).

**Backend (`backend/.env`)**

| Name | Needed for | Required? |
|---|---|---|
| `GETSONGBPM_API_KEY` | Tempo lookups for song matching ([getsongbpm.com/api](https://getsongbpm.com/api)) | Yes, for music matching |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI` | Spotify sign-in (tester builds) | Only for Spotify |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Strava connect and upload | Only for Strava |
| `PUBLIC_BASE_URL`, `STRAVA_OAUTH_BASE`, `STRAVA_API_BASE` | Overrides for the Strava callback and API hosts | Optional |
| `SUPPORT_EMAIL`, `PUBLISHER_NAME` | Contact details on the `/privacy` and `/support` pages | Optional |
| `PORT`, `CORS_ORIGINS` | Server port (default 3000) and allowed browser origins (default none) | Optional |

**iPhone app (`mobile/.env` or `mobile/.env.local`)**

| Name | Needed for | Required? |
|---|---|---|
| `EXPO_PUBLIC_BACKEND_URL` | Pointing the app at your own backend | Optional |
| `EXPO_PUBLIC_ENABLE_SPOTIFY` | Set to `1` to show Spotify (tester builds only) | Optional |
| `EXPO_PUBLIC_SPOTIFY_CLIENT_ID` | Spotify sign-in, same value as the backend's client ID | Only for Spotify |

Anything named `EXPO_PUBLIC_*` is built into the app and can be read by anyone who has it,
so real secrets only ever go in the backend.

**Garmin app:** a developer signing key at `garmin-watch/keys/developer_key.der`
(gitignored). Make your own with the Connect IQ SDK tools.

**Apple:** an Apple Developer account for signing, with the HealthKit and MusicKit
capabilities. Apple Music itself needs no key in this repo.

## Honest status

- **Apple Music** is the public music source. "Run without music" uses Pulse Mode cues.
- **Spotify is tester-only.** Spotify gives public ("extended quota") access only to
  organisations, so Spotify is hidden in store builds behind the `EXPO_PUBLIC_ENABLE_SPOTIFY`
  build flag ([`mobile/src/featureFlags.ts`](mobile/src/featureFlags.ts)). It only works
  for accounts added by hand in the Spotify developer dashboard.
- **Strava upload is a limited beta.** Strava caps how many athletes a new app can connect
  until it reviews the app. Past the cap, people see a "limited beta" message and their
  runs stay saved in Adagio. Garmin runs reach Strava through Garmin Connect's own sync
  instead. See [docs/strava-integration.md](docs/strava-integration.md).
- **Cycling mode** is built but switched off, because no cadence source reports cycling RPM yet.
- **Things that need real devices.** The iOS Simulator can't do these, so they are tested
  by hand on real hardware:
  - Apple Watch workouts, cadence and haptics (needs a paired iPhone and Apple Watch)
  - Garmin cadence over Bluetooth (needs a real Garmin watch and the Garmin Connect app)
  - Vibration patterns, GPS routes, Apple Music playback and VoiceOver
- **There are no automated tests yet.** [PROJECT_STATE.md](PROJECT_STATE.md) lists what was
  checked on a device, what was checked only in the Simulator, and what is untested.

## Accessibility

Adagio is meant to work for runners who can't hear the cues, and for runners who can't see
the screen.

- **No alert is audio-only.** Every cue also appears as large text and a colour, and can be
  felt as a vibration pattern on the watch or phone (Pulse Mode).
- **Colours never flash** and are always paired with a word and an arrow, so they don't
  rely on colour alone.
- **VoiceOver** labels, roles and announcements on every screen, on iPhone and Apple Watch.
- **Larger Text** up to the biggest accessibility size: side-by-side layouts stack and
  words wrap whole.
- **Dark mode** with checked contrast.

What was tested, how, and what still needs a real-device check:
[docs/accessibility.md](docs/accessibility.md).

## Privacy

- Run history, routes and settings are stored on your phone. The backend has no database.
- Strava and Spotify sign-in tokens are kept in the iPhone's secure storage.
- The backend passes song titles and artists to BPM lookup services, and passes a run to
  Strava only when you ask it to upload.

The full privacy policy is served by the backend's `/privacy` route
([`backend/src/routes/legal.js`](backend/src/routes/legal.js)):
<https://adagio-darren.onrender.com/privacy>. Support page:
<https://adagio-darren.onrender.com/support>.

## More documentation

- [PROJECT_STATE.md](PROJECT_STATE.md): every feature and how well it has been tested
- [docs/pulse-mode.md](docs/pulse-mode.md): vibration and colour cues
- [docs/strava-integration.md](docs/strava-integration.md): how Strava upload works
- [docs/accessibility.md](docs/accessibility.md): VoiceOver and Larger Text
- [docs/app-store-listing.md](docs/app-store-listing.md) and
  [docs/connect-iq-store-listing.md](docs/connect-iq-store-listing.md): store listings
- [CLAUDE.md](CLAUDE.md): rules for working in this repo (start with "Never run")

## Licence

No licence file yet, so all rights are reserved until one is added. You are welcome to read
the code and learn from it, but there is no permission yet to copy, change or redistribute
it. Choosing a licence is an open decision for the owner.

The Spotify iOS SDK and Garmin Connect IQ SDK frameworks included under `mobile/modules/`
belong to Spotify and Garmin and stay under their own terms. Strava logos in
`mobile/assets/strava/` are Strava's and are used under its brand guidelines.
