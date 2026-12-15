# Beat detection on the phone (1.3 alternatives)

Goal: give the app a song's tempo **and** where its beats fall, worked out on
the device from the audio samples, so haptics can tick along with the music.

Two branches:

| Branch | What is on it |
|---|---|
| `alt/1.3/beat-detect/onset-autocorr` | Our own detector, written from scratch in Swift. **Recommended.** |
| `alt/1.3/beat-detect/library` | Same code, plus the written evaluation of open-source libraries and the benchmark used to measure the best one. No library was added (reasons below). |

## What was built (both branches)

All in `mobile/modules/adagio-core/ios/`:

- `src/BeatDetector.swift`
  - `BeatAnalysis { bpm, confidence, firstBeat, beatTimes, alternatives }`, plus `period` and
    `beatTime(n)` so a grid found in a 90 s excerpt can be carried on to the end of the song.
  - `BeatDetector.analyse(samples:sampleRate:)`: mono `[Float]` in, `BeatAnalysis` out.
  - `BeatDetector.onsetEnvelope(...)` and `BeatDetector.analyse(envelope:tempoHint:)`: the two
    halves separately. `tempoHint` lets the tempo come from somewhere else (a library, song
    metadata, the runner tapping) while we still find the exact tempo and the beat positions.
  - `BeatDetector.Options`: tempo range (50-220) and which tempo wins a tie (default 120).
- `src/AudioDecoding.swift`: `AudioDecoding.monoSamples(url:targetRate:start:duration:)` reads a
  local file with `AVAudioFile` into mono samples at 11025 Hz. Inside `#if canImport(AVFoundation)`.
  Only checked by compiling; it has no unit test and has never read a real file.
- Tests: `Tests/AdagioCoreTests/BeatDetectorTests.swift` (the tests) and `BeatSynth.swift`
  (makes fake click and drum tracks at an exactly known tempo).

### How it works, in plain words

1. **Onset envelope.** Split the sound into 4 pitch bands with 3 cheap filters (no FFT). About
   200 times a second, measure how much louder each band just got. Drum hits become spikes.
2. **Rough tempo.** Slide the envelope against a copy of itself. It lines up best when the shift
   is one beat. Two penalties stop the classic mistakes: "half the real tempo" and
   "two thirds of the real tempo" (120 reported as 80).
3. **Exact tempo.** Step 2 is good to about 0.2 %, which is 0.3 s off after 3 minutes. So the
   tempo is then fitted against every onset in the whole clip. This is the step that matters
   for haptics.
4. **Phase.** Fold all onsets onto one beat length; where they pile up is the beat.
5. **Polish.** Straight-line fit through the onsets that sit on the grid.
6. **First beat.** Skip grid lines in a quiet intro until one has a real hit on it.

The grid has one constant tempo (fine for anything made with a drum machine or click track).

## Test results

`cd mobile/modules/adagio-core/ios && swift test` gives **39 tests, 0 failures** (18 old + 21 new),
about 40 s, nearly all of it making 3-minute fake songs in unoptimised test mode.

Measured on 64 fake tracks (4 patterns x 8 tempos x with/without hiss), each analysed from a
90 s excerpt (printed by `testPrintAccuracyTable`):

| What | Target | Measured (worst case) |
|---|---|---|
| Tempo error | within 0.5 % | 0.001 % |
| First beat error | under 25 ms | 2.2 ms |
| Grid error at 3:00, analysing only the first 90 s | under 40 ms | 2.3 ms |
| Tracks at the nominal tempo | | 62 of 64 |
| Time for a 90 s excerpt (Mac, release build) | well under 1 s | 6.7 ms |
| Time for a 4-minute song (Mac, release build) | | 15 ms |
| Same, unoptimised test build | | about 150 ms |

Tempos tested: 82.5, 100, 120, 128, 150.3, 170, 174, 180. Patterns: click on every beat,
accented clicks, kick + off-beat hi-hat, kick/snare/hi-hat. Also tested: hiss, a 3.3 s quiet
intro, a beat at exactly time 0, a drummer who is up to 10 ms early or late, 8 kHz / 22.05 kHz /
44.1 kHz input, 1000x quieter input, silence (confidence 0, no beats), pure noise (confidence
under 0.2), a steady tone, empty and 1-sample input.

The 2 of 64 "misses" are kick + off-beat hi-hat at 82.5 BPM, reported as 165. That is an honest
tie (you can tap either), 82.5 is offered in `alternatives`, the real beats still sit on the
grid, and it is covered by the separately named test `testSlowDrumsUpToOctaveEquivalence`.
For a running app 165 is arguably the more useful answer anyway.

## Library evaluation (Part 2)

Rule: a new dependency must be widely used, maintained and MIT/BSD/Apache. Checked on
2026-11-16 (licence and activity from each project's GitHub page/API):

| Library | Licence | Gives beats? | State | Verdict |
|---|---|---|---|---|
| aubio | GPL-3 | yes | maintained | Not allowed (GPL) |
| Essentia | AGPL-3 | yes | maintained | Not allowed (AGPL) |
| BTrack (Adam Stark) | GPL-3 (checked) | yes | 431 stars, active | Not allowed (GPL) |
| MiniBPM | GPL-2 (commercial licence sold) | tempo only | quiet | Not allowed |
| SoundTouch BPMDetect | LGPL-2.1 | tempo only | maintained | Not allowed (LGPL) |
| qm-dsp, MusicBeatDetector | GPL | yes | | Not allowed |
| Superpowered | commercial | yes | | Not allowed |
| TempiBeatDetection | MIT | tempo only | repo no longer found at its old address; unmaintained | No |
| Beat-and-Tempo-Tracking (M. Krzyzaniak) | MIT | yes (live, causal) | plain C, 175 stars, last change Aug 2024 | Not maintained; built for live input, so its beats lag and its tempo wanders. Not tried. |
| libsonare | Apache-2.0 | yes | C++, 32 stars, very new, a whole audio toolkit | Too new and far too big for one feature. Not tried. |
| BeatIt (tillt) | MIT | yes (neural network) | 2 stars | Not widely used; needs an ML model. Not tried. |
| libtempo | MIT | tempo | dead since 2018 | No |
| **spfk-tempo** (Ryan Francesconi) | **MIT (LICENSE file checked)** | **No, tempo only** | Swift + Accelerate, very active (v1.3.2, changed this week), 8 stars, one author, about 6 months old | Closest fit. Measured below. Not adopted. |

### spfk-tempo, measured

It built first time as a Swift package (82 s clean build), so I measured it in a throwaway
package outside the app: its tempo, and its tempo fed into our phase finder through
`tempoHint`. Same 64 tracks. The benchmark source is on the library branch in
`docs/overnight/notes/beat-detect-library-bench/`.

| | Ours (`onset-autocorr`) | spfk-tempo 1.3.2 | spfk-tempo tempo + our phase finder |
|---|---|---|---|
| Right tempo (within 0.5 %) | **62 / 64** | 39 / 64 | 40 / 64 |
| Double/half tempo | 2 | 14 | 14 |
| Plain wrong | **0** | 11 (all of 150.3 BPM came back as 100.2 or 50.1; noisy 82.5 clicks as 81.3 / 158) | 10 |
| Tempo precision when right | 0.001 % | 0.14 % | 0.001 % (our fit fixes it) |
| Grid drift at 3:00 from that tempo | 2.3 ms | up to 246 ms | 2.2 ms |
| Beat positions / first beat | yes | **no** | yes (ours) |
| Silence and noise | confidence 0 | returns 0 (good) | |
| Speed, 90 s at 11 kHz, release | **5-7 ms** | 77 ms (263 ms at 44.1 kHz) | 82 ms |
| Licence | ours | MIT | MIT |
| Maintenance | us | active, but one person, 8 stars | |
| Size | 2 files, about 500 lines, no dependencies | 12 packages (27 MB of source checked out): spfk-audio-base, spfk-base, spfk-filesystem, swift-collections, swift-async-algorithms, swift-numerics, swift-subprocess, swift-system, ... plus a C++ time-stretch engine we do not need | |
| Needs | iOS 15, any Swift 5.9+ | **iOS 16+, Swift 6.2+** (our pod is iOS 15.0) | |

Feeding it 44.1 kHz audio instead of 11 kHz made no real difference (41 right, 13 octave, 10 wrong).

Fair warning: these are fake tracks. spfk-tempo is tuned on real music and may do better there;
ours has never heard a real song (see below).

### Why it was not added

1. It only gives a tempo. The beat positions, the exact tempo and the first beat would still be
   our code, so it would replace about 60 lines (the rough tempo guess) and nothing else.
2. On this test set its rough guess is worse than ours, most of all at 150-180 BPM, which is
   exactly running cadence.
3. It is not "widely used" (8 stars, one author), which the dependency rule requires.
4. It needs iOS 16 and Swift 6.2; the app targets iOS 15. And it drags in 11 other packages.

### If the owner wants it anyway

The hook already exists, so it is a small job:

- SwiftPM (`Package.swift`): raise `platforms` to `.macOS(.v13), .iOS(.v16)`, add
  `.package(url: "https://github.com/ryanfrancesconi/spfk-tempo", exact: "1.3.2")` and the product
  `SPFKTempo` to the `AdagioCore` target.
- Adapter (put it inside `#if canImport(SPFKTempo)` so the pod still builds without it):
  ```swift
  let rough = BpmDetection(sampleRate: Float(rate), options: .init(bpmRange: 50...220))
      .estimateTempoOfSamples(samples)
  let env = BeatDetector.onsetEnvelope(samples: samples, sampleRate: rate)
  return rough > 0 ? BeatDetector.analyse(envelope: env, tempoHint: rough) : .none
  ```
- CocoaPods: spfk-tempo has no podspec, and a pod cannot depend on a Swift package. Either add
  the package to the Xcode project with an Expo config plugin (and raise the deployment target
  to iOS 16 in `app.json`, the Podfile and `AdagioCore.podspec`), or copy its
  `Sources/SPFKTempo/BpmDetection/*.swift` files (MIT, keep the licence text) into the pod and
  remove their two `SPFKAudioBase` imports. Copying is the less painful route.

## Recommendation

Use `alt/1.3/beat-detect/onset-autocorr`. It is more accurate on everything we can measure, 10x
faster, has no dependencies, and is the only option that gives beat positions at all.

## Decisions

| Decision | Other options | Why | How hard to change |
|---|---|---|---|
| No FFT; 4 bands from one-pole filters | Spectral flux with vDSP FFT | Simple, fast, builds anywhere. Enough for drums. | Easy: only `onsetEnvelope` changes; everything after works on the envelope. Worth trying if real songs with soft or no drums do badly. |
| Constant-tempo grid | Follow tempo changes beat by beat | A constant grid cannot wobble, and the haptics need steady. | Medium. Would be a new function next to `analyse`. |
| Ties go to the tempo nearest 120 (`Options.preferredBPM`) | Prefer 150-190 for runners | The task asked for a neutral 70-200 weighting. | Trivial: set `preferredBPM = 170`. `BeatMath`'s existing "nearest octave to cadence" logic can also pick from `alternatives`. |
| `firstBeat` skips a quiet intro; `beatTimes` starts there | Start the grid at time 0 | "Where does the beat come in" is what the app needs. | Trivial. `beatTime(n)` takes negative n if you want the earlier lines. |
| `confidence` = how well the music repeats beat after beat | | Simple and gives 0 for silence and noise. | The scale is a guess: see below. |
| Accelerate used for one loop, with a plain-Swift fallback | | Speed in test builds. | n/a |
| spfk-tempo not added | Add it for the rough tempo | See above. | Small, steps above. |

Dependencies added: **none** (on either branch).

## Not done / needs a real device or real music

- **Never run on a real song.** I may not download music, so everything above is fake drums.
  Real songs have vocals, soft intros, swing, live drummers. First thing to try: 10 songs with a
  known BPM. Expect double/half answers sometimes (use `alternatives`), and expect the
  `confidence` numbers to need rescaling: fake tracks all score 1.0, real music will be lower and
  I do not know yet what number means "trust it".
- **Live drummers drift.** One constant tempo over 3 minutes will slide off a band that speeds
  up. Electronic and pop music made to a click are fine. A cheap fix later: analyse the song in
  overlapping 30 s windows and re-anchor.
- **Triplet / shuffle / 6-8 music** is not tested and the "two thirds" penalty may misjudge it.
- `AudioDecoding` needs a try with real mp3/m4a files on a phone. Files with DRM (Apple Music
  streaming tracks) cannot be read at all; that is an Apple rule, not a bug.
- Speed on a phone was not measured. 7 ms on a Mac suggests well under 100 ms on an iPhone.
- `beatTimes` are seconds from the start of the samples you passed in. If you analyse an
  excerpt, add its start time (`AudioDecoding.Decoded.startTime`), and add the audio output
  latency before scheduling haptics.
