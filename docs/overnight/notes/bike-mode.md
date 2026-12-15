# Bike mode (beta): the JS/TS side

Branch: `wip/1.3/bike-mode` (from `release/1.3`). Alternatives: `alt/1.3/bike/rpm-1x`, `alt/1.3/bike/rpm-2x`. Nothing pushed.

Nothing here is switched on. `FEATURES.cycling` is still `false`, and no existing file was edited: everything is new files under `mobile/src/sport/`. The lead wires it in (list at the bottom).

## What's built

| File | What it is |
|---|---|
| `sport.ts` | `Sport = 'run' \| 'bike'` and one table, `SPORT_CONFIG`, with everything that differs: unit ("spm"/"rpm"), spoken unit, default target (170 / 85), range (120–220 / 50–130), tolerance (5 / 5), presets, spoken cues, banner titles, Pulse zone words, icons, allowed cadence sources, Strava and TCX sport names. Plus small helpers (`clampTarget`, `formatCadence`, `sourceWorksForSport`, `sportFromUnit`...). |
| `bikeMatching.ts` | rpm → music tempo (`musicTempoForRpm`), the `/match` request (`matchRequestForRpm`), half/double candidates (`tempoCandidates`), beat period (`bikeBeatPeriodMs`, `bikeMusicBeatPeriodMs`), and the one-sentence explanation (`explainBikeMatching`). |
| `defaultBikeMatchMode.ts` | One constant: `DEFAULT_BIKE_MATCH_MODE`. The only code line that differs between the two alt branches. |
| `coastingAwareCadence.ts` | Reducer between the crank sensor and the coach: no cues while coasting, 5 s of pedalling before cues resume, median-of-5 smoothing. |
| `sportSettings.ts` | The saved settings type, defaults, `parseSportSettings`, `mergeSportSettings`, `effectiveSport` (pure). |
| `SportSettingsContext.tsx` | Provider + `useSportSettings()`. Saved in SecureStore under `adagio_sport_settings`, same pattern as Pulse. |
| `SportPicker.tsx` | Run / Bike segmented control for the start screen. |
| `BikeSettingsSection.tsx` | Settings card: "Music follows" + default RPM target. |
| `__tests__/*.test.ts` | 5 test files. |

No dependencies added.

## Test results

`cd mobile && npx tsc --noEmit -p . && npx jest`: tsc clean, **13 suites, 252 tests, all pass** (63 of them new, in `src/sport/__tests__`; 189 were there before).

The React components (`SportPicker`, `BikeSettingsSection`, the context) are type-checked only. They have never been rendered: no simulator was allowed. **Look at them on a device/simulator before shipping**, at normal and Accessibility text sizes, light and dark.

## How to wire it (lead)

**Provider** (App.tsx, next to `PulseSettingsProvider`; it needs nothing above it):

```tsx
import { SportSettingsProvider } from './src/sport/SportSettingsContext';
<SportSettingsProvider>{/* the rest of the app */}</SportSettingsProvider>
```

**SportPicker** props: `value: Sport`, `onChange(sport)`, `hasBikeSensor: boolean`, `onOpenSensors()`.

```tsx
const { sport, setSport } = useSportSettings();          // sport is forced to 'run' while FEATURES.cycling is off
const hasBikeSensor = bleState.sensors.some((s) => s.remembered && s.kinds.includes('bike'));
{FEATURES.cycling && (
  <SportPicker value={sport} onChange={setSport} hasBikeSensor={hasBikeSensor}
               onOpenSensors={() => navigation.navigate('Sensors')} />
)}
```

**BikeSettingsSection** takes no props. Put it in the Settings scroll view (it brings its own `KeyboardDoneBar`, id `bikeSettingsDoneBar`):

```tsx
import BikeSettingsSection from '../sport/BikeSettingsSection';
{FEATURES.cycling && <BikeSettingsSection />}
```

**Matching** (ResultsScreen / the interval start), for a ride:

```ts
const { sportSettings } = useSportSettings();
const req = matchRequestForRpm(targetRpm, toleranceRpm, sportSettings.bikeMatchMode);
const result = await matchTracks(tracks, req.cadence, req.tolerance);
```

**Coaching** (engine), for a ride:

```ts
const bikeRef = useRef(initialBikeCadenceState());
// on each onCyclingCadence event:
bikeRef.current = bikeCadenceReducer(bikeRef.current, { rpm: e.rpm, coasting: e.coasting }, Date.now());
// show bikeRef.current.displayRpm; coach with cueRpm:
metric = bikeRef.current.cueRpm != null ? { value: bikeRef.current.cueRpm, target, tolerance } : null;
```

`metric = null` already makes `useCadenceNudges` reset its streaks, which is exactly what coasting needs. Words: `SPORT_CONFIG[sport].spokenCues[cue]`, `.bannerTitles[cue]`, `.zoneWords[zone]`.

**Beat** (Pulse metronome), for a ride: `bikeBeatPeriodMs(targetRpm, mode)`, or `bikeMusicBeatPeriodMs(songBpm, targetRpm, mode)` while "Beat follows the music" is on and the song tempo is known. My suggestion: on the bike, ignore Pulse's "Beat on every step" switch and let "Music follows" decide (per stroke or per turn), so there is one setting, not two that fight.

## Decisions

1. **One table instead of `if bike` everywhere** (`SPORT_CONFIG`). Other option: keep the old `Activity = 'running' | 'cycling'` type and its scattered constants. Chose the table because the old way already had the unit/default/copy in five files. Easy to change: it's data. `sportFromLegacyActivity` and `config.legacyActivity` bridge to the old names (IntervalBuilder and intervalPresets still use them).
2. **Bike default target is 85**, as the task says. The dormant code in `WorkoutSetupScreen.tsx:24` says 90. The lead should use `sportSettings.bikeDefaultTargetRpm` there.
3. **Tolerance is doubled in 2× mode** (`matchRequestForRpm`): the rider types "±5 rpm", so at 2× the request is 170 ± 10 BPM. Otherwise 2× would quietly be twice as strict as 1×. Other option: send the tolerance as typed. One line to change.
4. **Coasting = the sensor's flag, OR rpm below 20.** The sensor already reports 0 under about 20 rpm. Any coasting reading wipes the smoothing window, so old readings never mix into the new stretch.
5. **5 seconds of pedalling before cues resume** (`resumeAfterMs`). Covers the spin-up from a stop light. With the coach's own "3 readings in a row" rule the earliest cue after a stop is about 7 s in (tested). Other values are one constant away; needs a real ride to tune.
6. **Median of the last 5 readings.** One wild reading is ignored; a real change shows after 3 readings (about 3 s at one event a second). The number on screen uses the same smoothing and shows 0 while coasting.
7. **A silence of more than 5 s restarts the stretch** (sensor dropped out). `bikeCadenceTick` clears a frozen number; call it from a 1 s timer if the native side ever stops sending.
8. **The reducer returns a new state** (doesn't mutate), unlike `cadenceCoach.ts`. It's kept in a ref either way.
9. **`sport` from the context is forced to `'run'` while `FEATURES.cycling` is off**, so a saved "bike" can't leak into a build that hides it.
10. **Bad saved values are fixed one by one** (unknown sport → run, target 300 → 130), not by throwing the whole blob away.
11. **The octave maths from `pulse/beat.ts` is copied (4 lines) into `bikeMatching.ts`**, because `beat.ts` imports the Pulse context (React Native + SecureStore) and Jest here runs plain Node. If `musicBeatPeriodMs` is ever moved to a pure file, import it instead.
12. **Selected state is never colour-only**: SportPicker swaps outline icon → filled icon; the settings radio list uses radio-on/off icons. Both use `accessibilityRole="radio"` + `checked`.
13. **"Music follows" is a vertical radio list, not a segmented control**: the labels ("Your pedal strokes (2×)") are too long to sit side by side.

## 1× or 2×? (the two alt branches)

- `alt/1.3/bike/rpm-1x`: default `'1x'`, one beat per full turn of the crank.
- `alt/1.3/bike/rpm-2x`: default `'2x'`, one beat per pedal stroke (each foot).

They differ in exactly two files: `defaultBikeMatchMode.ts` (the constant) and its test. The rider can change it in Settings either way.

### A finding that matters first: the songs are (almost) the same

The backend matcher (`backend/src/services/matching.js:17`) already accepts a song at its own tempo, double, or half. So asking for 85 and asking for 170 find the same songs, as long as the tolerance is scaled too (decision 3). There's a test for this: for 70, 85 and 95 rpm, every song tempo from 60 to 220 BPM is accepted by both modes or by neither. The only difference is at the far ends: 1× also accepts very slow songs (e.g. 45–50 BPM at 95 rpm), 2× accepts 320+ BPM, which doesn't exist.

So the default does NOT really decide which songs you get. It decides **the number shown, how the beat feels, and how the songs are described**.

### Concrete examples (tolerance ±5 rpm)

| Target | 1× asks for | 2× asks for | Song tempos accepted (both) | How many typical songs |
|---|---|---|---|---|
| 70 rpm | 70 ± 5 | 140 ± 10 | 65–75 and 130–150 | Good. 130–150 is the fast end of pop/dance; 65–75 catches slow songs and half-time hip-hop. |
| 85 rpm | 85 ± 5 | 170 ± 10 | 80–90 and 160–180 | Thinner in a normal pop library: 80–90 is just under the busy 90–130 band. But 160–180 is exactly what running playlists hold, so **a playlist built for running at 170 spm works unchanged for riding at 85 rpm**. |
| 95 rpm | 95 ± 5 | 190 ± 10 | 90–100 and 180–200 | Good. 90–100 is the bottom of the busy pop band; 180–200 is rare. |

(The "how many" column is reasoning from the well-known shape of music tempos: most pop/dance sits about 90–130 BPM, running playlists about 150–180. It is not measured on a real library.)

How the beat feels (metronome / Pulse taps, and what you lock on to in the song):

| Target | 1× beat | 2× beat |
|---|---|---|
| 70 rpm | every 857 ms | every 429 ms |
| 85 rpm | every 706 ms | every 353 ms |
| 95 rpm | every 632 ms | every 316 ms |

- **1×**: one tap per crank turn, so always the same foot. Calm, but slow: at 0.6–0.9 s apart it's hard to tell if you are a little ahead or behind, and it feels lopsided (one leg "owns" the beat). Simple to explain: "85 rpm, 85 BPM".
- **2×**: a tap for every push, left-right-left-right. This is how running works in Adagio already (spm counts both feet), and a faster beat is easier to lock on to. The cost: at 95+ rpm it's 190+ taps a minute, which is busy as a vibration.

### Recommendation: **2×** (and `wip/1.3/bike-mode` carries it)

1. It's the same idea as running, so the app has one rule: one beat per foot. 85 rpm = 170 "steps".
2. The numbers land where the rest of the app already lives (150–190), so a runner's playlists, the Results screen's tempo labels and the explanation text all make sense without new thinking.
3. A beat every 0.35 s is easier to pedal to than one every 0.7 s.
4. Song choice doesn't suffer either way (see the finding above).

When 1× is better: riders who find 190 taps a minute too much at high rpm, or who think in "rpm = BPM". That is why it stays as a setting. How hard to change: one line (`defaultBikeMatchMode.ts`) plus its test; riders who already picked a mode keep it.

## Every place to touch to switch cycling on for real

Found by reading the code on `release/1.3`. Paths are from the repo root.

**The switch**
- `mobile/src/featureFlags.ts:18` — `cycling: false`. Update the comment above it (lines 5–17): there is now a real source.

**Cadence source (lead is already on this)**
- `mobile/src/settings/SettingsContext.tsx:16` and `:33` — add `'bleSensor'` to `CadenceSource` and `isCadenceSource`. `sport.ts` already names it (`SportCadenceSource`); once the real type has it, that local type can be replaced by an import.
- `mobile/src/cadence/LiveCadenceContext.tsx` — subscribe to `onCyclingCadence`, run it through `bikeCadenceReducer`.
- `mobile/src/pulse/patterns.ts:63` (`deviceForSource`) and `mobile/src/pulse/usePulseFeedback.ts:54` — a `'bleSensor'` source has no watch: haptics come from the iPhone.
- `mobile/src/screens/GuideScreen.tsx:53-75,114` — `sourceLabel` and the steps need a `'bleSensor'` entry.
- `mobile/src/screens/WorkoutSummaryScreen.tsx:217` — `SOURCE_LABEL[cadenceSource]`.

**Setup screen** (`mobile/src/screens/WorkoutSetupScreen.tsx`)
- `:21-24` — local `Activity`, `UNIT`, `DEFAULT_CADENCE` (bike says 90; should be `bikeDefaultTargetRpm`). Replace with `Sport` + `SPORT_CONFIG`.
- `:35-39` — `selectedActivity` state and the flag guard → `useSportSettings().sport` / `setSport`.
- `:58-62` — `handleActivityChange` (also forces cadence input for cycling; keep that).
- `:192-213` — the dormant Running/Cycling control with "Coming soon" → replace with `<SportPicker>`. Styles `modeTabDisabled`/`comingSoon` at `:373-376` then go.
- `:88-113`, `:123-127`, `:150-158` — the three `navigation.navigate` calls: add `sport`. Also `:142` `matchTracks(tracks, segments[0].target, defaultTolerance)` → `matchRequestForRpm` for a ride.
- `:323`, `:330` — "Target RPM" label and "e.g. 90" placeholder → `config.targetLabel`, `config.defaultTarget`.
- `:171`, `:337` — "Run without music" / "Start run" → "ride" for bike.
- Bike + no usable source: block Start or warn (`sourceWorksForSport('bike', cadenceSource)`).

**Route params** (`mobile/src/navigation/WorkoutStack.tsx`)
- `:34` (Results), `:48` (NowPlaying), `:60` (Run), `:91` (`WorkoutSummaryParams`) — add `sport?: Sport` next to `unit`. Optional, so old history records still load; read old ones with `sportFromUnit(record.unit)`.
- `:132`, `:137` — titles "Set up run", "Run".

**Matching**
- `mobile/src/screens/ResultsScreen.tsx:35` — `matchTracks(tracks, cadence, tolerance)`.
- `mobile/src/screens/NowPlayingScreen.tsx:295` — re-match when a segment starts.
- `mobile/src/screens/PlaylistTracksScreen.tsx:87` — "or 170 / 85 spm" label is running-only.
- `mobile/src/api/client.ts:147` and `backend/src/services/matching.js:13` need **no change**: the request is just a tempo and a tolerance.

**Engine** (`mobile/src/workout/useWorkoutEngine.ts`)
- `:49-59`, `:93-94` — `Params`: add `sport`.
- `:142` — `useRunTracking(cadenceSource !== 'garmin' && started)`: phone GPS; fine for a ride, keep.
- `:167` — `unitLabel` → `config.unitLabel`.
- `:186` — `currentCadence >= MIN_RUNNING_CADENCE` (60). **A bike target of 50–59 rpm would never get a cue.** For a ride use `cueRpm != null` from the reducer instead.
- `:204-205` — banner titles 'Speed up' / 'Slow down' → `config.bannerTitles`.
- `:444-455` — pushes the target to the watch; skip for a ride (source is the crank sensor).
- `:535-540` — the summary object: add `sport`.
- `mobile/src/cadence/useCadenceNudges.ts:68` — the spoken words → `config.spokenCues[cue]` (needs `sport` or the two strings as a param).

**Run screens**
- `mobile/src/screens/RunScreen.tsx:25,82,95,97,230,234,240` — "Run without music", "End run?", "Pause run"... → `config.workoutNoun`. `:72` `beatIntervalMs(...)` → `bikeBeatPeriodMs` for a ride.
- `mobile/src/screens/NowPlayingScreen.tsx:524,586,622` — `unit ?? 'spm'`; `:360` "Run discarded".
- `mobile/src/pulse/usePulseFeedback.ts:71` and `mobile/src/pulse/beat.ts:38` — `resolveBeat` uses `beatIntervalMs(target, everyStep)`; a ride needs `bikeBeatPeriodMs` / `bikeMusicBeatPeriodMs`.
- `mobile/src/pulse/PulseVisuals.tsx:31-33` — zone words → `config.zoneWords`; `:161` unit.
- `mobile/src/pulse/patterns.ts:28-29` — 'Speed up' / 'Slow down' labels.
- `mobile/src/components/CadenceHero.tsx:40` and `mobile/src/workout/runStatus.ts:31` — `unit === 'spm' ? 'steps per minute' : unit` reads "rpm" letter by letter in VoiceOver → `config.spokenUnit`. (Note: Setup passes the unit in capitals, "SPM", so that check may never match today.)

**Summary and history**
- `mobile/src/workout/WorkoutHistoryContext.tsx:19` — `WorkoutRecord = WorkoutSummaryParams & …`, so `sport` is saved as soon as it's in the params. No migration needed.
- `mobile/src/screens/WorkoutSummaryScreen.tsx:47,97` — `summarizeRun` and the `MIN_RUNNING_CADENCE` filter (a 55 rpm ride would count as "not moving"; use `config.minActiveCadence`). Check it doesn't estimate distance from steps for a ride. `:214-218` "Run · iPhone GPS"; `:259-260` cue-count labels; `:336` "upload this run".
- `mobile/src/screens/HomeScreen.tsx:44` — same 60 filter for the Recent list average; `:107-114` taglines and "Start a run"; `:187` "Opens the run summary". Show the bike icon on ride rows.
- `mobile/src/screens/LoginScreen.tsx:72` — tagline already switches on the flag.
- `mobile/src/screens/SettingsScreen.tsx:267,291,333` — "`{currentCadence} spm`" live readouts; add `<BikeSettingsSection />`.

**Intervals**
- `mobile/src/components/IntervalBuilder.tsx:12,15,257` and `mobile/src/utils/intervalPresets.ts:3,11,21-22` — still take `'running' | 'cycling'`; pass `config.legacyActivity`. Bike presets there (70/95/65, 100/70) already exist.

**Strava**
- `mobile/src/strava/StravaContext.tsx:283` — `name: 'Run with Adagio'` → `config.stravaName`; add `sport` to the upload body (`:277-285`). `:101-107` — description: the 60 filter, "spm", "matched to my running cadence".
- `mobile/src/api/strava.ts:64-69` — the `UploadPayload` type for `startStravaUpload`: add `sport`.
- `backend/src/routes/strava.js:137` (read `sport` from the body), `:162-163` (pass it to `buildTcx` / `uploadTcx`, default name).
- `backend/src/services/stravaApi.js:112` — `sport_type` is hard-coded `'Run'` → `'Ride'` for a ride (`config.stravaSportType`).
- `backend/src/services/tcx.js:95` — `Sport="Running"` → `"Biking"`; `:81` writes `RunCadence` as spm ÷ 2. For a ride write the plain `<Cadence>` element with rpm as it is (not halved).
- `backend/src/routes/legal.js:51` — the public description says "running cadence".

**Not for the bike** (leave as running-only): pace input and `utils/paceToCadence.ts`, the Garmin and Apple Watch apps, `workout/GarminWatchStart.tsx`.

## Needs a real device

- Everything visual (the two components have never been drawn).
- The coasting numbers (5 s resume, 20 rpm floor, median of 5): tuned by thought and tests, not by a ride.
- Whether 2× haptics feel too busy above ~95 rpm.
- The whole pipeline end to end, once the lead adds the `'bleSensor'` source: the native Bluetooth module has never run on hardware (see `ble-sensors.md`).
