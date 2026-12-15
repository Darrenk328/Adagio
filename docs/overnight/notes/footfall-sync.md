# Footfall sync v1: making beats land on your feet

Branches (all local, nothing pushed):

| Branch | What is on it |
|---|---|
| `wip/1.3/footfall-core` | Footstrike detector, phase tracker, shared sync types, simulator. No controller. |
| `alt/1.3/footfall/pll` | Core + the **PLL** controller (steers the playback rate gently, all the time). |
| `alt/1.3/footfall/snap` | Core + the **snap** controller (line up once, hold, re-snap when it drifts). |
| `wip/1.3/footfall-recommended` | Same commit as `alt/1.3/footfall/pll`. **Merge this one.** |

Everything is pure Swift (Foundation only) in `mobile/modules/adagio-core/ios/src/Footfall/`,
tested with `cd mobile/modules/adagio-core/ios && swift test`. **No new dependencies.**
Nothing is wired into the app yet: that is the lead's job, and the last section says exactly how.

## What I built

1. **`FootstrikeDetector`** (`FootstrikeDetector.swift`). Feed it accelerometer samples
   (`t` in host-clock seconds, `x y z` in g). It takes the size of the acceleration, removes
   gravity and the slow arm-swing wave, smooths a little, and picks peaks that are tall enough
   and not too soon after the last one. The peak time is worked out *between* samples, so it is
   finer than the 10-20 ms sample spacing. It works the same at 50 Hz, 100 Hz and with batches,
   because it uses time stamps, not sample counts. Each strike comes with a cadence and a 0-1 confidence.
2. **`FootfallPhaseTracker`** (`FootfallPhaseTracker.swift`). Fits a straight line through the
   last 12 strikes (strike number against time). The slope is the step time; the line says
   where the next foot will land. It throws away doubled strikes, counts a double-length gap as two
   steps, ignores single outliers, and starts again after four outliers in a row or a 2.5 s pause.
3. **Shared sync pieces** (`FootfallSync.swift`): the `FootfallSyncController` protocol,
   `SyncCommand`, `SyncLimits` (±3%, at most 3% change per second, lock = within 30 ms),
   `RateShaper` (clamp + slew limit), `LockDetector`, `FootfallBeatMapping` (a beat every step or
   every other step) and `FootfallObserver` (the part both controllers share: step time, phase
   error, the rate that matches the cadence, and "is a lock even possible").
4. **`FootfallSimulator`** (test target). A pretend runner, sensor and player with seeded
   randomness: timing jitter, the runner's own uneven steps, slow cadence drift, a sudden cadence
   change, missed and doubled strikes, sensor latency, a beat tempo that is off by up to ±2.5%
   (or more, to test giving up) and a random starting phase. It applies the controller's commands
   to the pretend beat grid and records the true beat-vs-foot error at every footfall. It can
   also make fake accelerometer data and run it through the real detector.
5. **Two controllers**, one per alt branch: `PLLFootfallController` and `SnapFootfallController`.

## Sign rules (the same everywhere)

- **Phase error** = footstrike time minus nearest beat time. Positive = the foot landed *after*
  the beat. Negative = the foot landed *before* the beat.
- **Rate** = playback-speed multiplier. 1.0 = untouched, 1.02 = 2% faster.
- **Phase jump** = seconds to move the whole beat grid. Positive = later.

## PLL vs snap: the numbers

12 seeds per scenario, 60 s runs (75 s for E). "Error" is always the *true* footfall against the
beat (what you would feel), not what the noisy sensor reported. "Lock" = every footfall for 4 s
in a row is within 30 ms of a beat. Time is counted from the very first footfall, so it includes
the ~1.5 s it takes to see five steps and learn the cadence. The runner's own steps are uneven by
4 ms per step on top of the sensor jitter, and the pretend runner never adjusts to the beat (a
real one does), so real life should be a bit kinder.

The PLL behaves the same in music and grid mode (it only ever changes the rate), so it has one column.

### Time to lock, median / worst (seconds)

| Scenario | PLL | Snap, music mode | Snap, grid mode |
|---|---|---|---|
| A clean: 10 ms jitter, tempo +0.5% | 4.7 / 8.1 | 5.8 / 8.5 | **2.8 / 3.5** |
| B typical: 25 ms, tempo -2%, 5% missed + 5% doubled | **3.4** / 9.5 | 4.8 / 9.1 | 4.8 / **8.8** |
| C rough: 40 ms, tempo +2.5%, 5% missed + doubled | 13.9 / 26.1 | 24.9 / 43.1 | **12.0 / 21.1** |
| D slow drift: 25 ms, +3 spm per minute | 5.3 / **8.4** | 6.5 / 10.2 | **4.0** / 9.5 |
| E sudden 168->176 spm at 30 s (first lock) | 6.1 / 16.4 | 7.1 / 18.5 | **4.6 / 13.2** |
| F beat every other step: 25 ms, tempo +1.5% | 5.5 / **7.8** | 9.5 / 13.8 | **4.1** / 12.3 |
| Tempo already matched, 10 ms | 4.6 / **7.4** | 5.1 / **7.4** | **3.0** / 12.3 |
| Tempo already matched, 25 ms | **5.1 / 7.4** | 6.4 / 15.5 | **5.1** / 14.8 |
| Tempo already matched, 40 ms | **6.7 / 11.7** | 8.3 / 22.2 | 7.2 / 20.8 |
| Started in phase, 25 ms | 0 / 0 | 0 / 0 | 0 / 0 |

### RMS error after lock, median / worst (ms), and the share of footfalls inside 30 ms

| Scenario | PLL | Snap, music mode | Snap, grid mode |
|---|---|---|---|
| A clean | **12.0 / 14.4** (99%) | 16.4 / 18.7 (94%) | 14.0 / 16.9 (97%) |
| B typical | **13.7 / 17.4** (97%) | 15.6 / 20.0 (93%) | 16.6 / 19.6 (94%) |
| C rough | 17.8 / **21.2** (90%) | **16.1** / 25.5 (94%) | 19.3 / 23.8 (88%) |
| D slow drift | **15.5 / 17.8** (95%) | 18.0 / 21.6 (88%) | 17.2 / 20.3 (92%) |
| E sudden change (includes the time spent re-locking) | 34.5 / 39.6 (80%) | 38.8 / 56.2 (76%) | **31.1 / 36.4** (83%) |
| F every other step | **15.8 / 19.1** (95%) | 16.9 / 20.1 (94%) | 17.4 / 19.6 (93%) |
| Matched, 10 ms | **10.8 / 14.0** (100%) | 15.2 / 18.7 (95%) | 14.6 / 16.3 (97%) |
| Matched, 25 ms | **13.0 / 16.6** (98%) | 14.7 / 19.9 (94%) | 16.3 / 19.3 (94%) |
| Matched, 40 ms | **19.4 / 23.5** (84%) | 22.3 / 27.4 (81%) | 20.7 / 23.7 (87%) |
| Started in phase, 25 ms | **15.8 / 21.0** (93%) | 18.4 / 21.9 (91%) | 17.7 / 22.6 (90%) |

So: **40 ms of sensor jitter does stay under 30 ms RMS** (about 18-23 ms), but only 84-90% of
single footfalls are inside 30 ms. That is what the tests assert, not "always under 30".

### Rate use, smoothness and jumps

| Metric | PLL | Snap, music mode | Snap, grid mode |
|---|---|---|---|
| Largest rate change from 1.0 | 3.00% (the limit) | 3.00% (the limit) | 1.4-3.0% |
| Fastest rate change | 3.00% per second (the limit, never more) | 3.00% per second | 3.00% per second |
| Rate wobble once locked (RMS change from one step to the next) | 0.22% at 10 ms jitter, 0.47% at 25 ms, 0.63% at 40 ms | 0.30-0.61% | **0.02-0.09%** |
| Phase jumps | **never** | **never** | the first is up to half a beat (177 ms); then one of roughly 25-45 ms every 5-10 s. That is 4-12 per minute, 16 in the sudden-change run |
| After a sudden 168->176 change, time to lock again | tests assert median < 16 s, worst < 22 s | median < 20 s, worst < 32 s | median < 15 s, worst < 20 s |
| `locked` flag is on (share of the run) | 87-89% typical, 66% in C | 83-88% typical, 43% in C | 90-93% typical, 81% in C |

### When the tempo is more than 3% away (4.5% and 6% out, 24 runs per controller and mode)

All of them pass the same test:

- The rate never leaves 0.97-1.03 and never moves faster than 3% per second.
- For the first ~11 s the controller can't be sure yet (it needs 20 strikes and then 4 more
  seconds to tell 4% from 3% through sensor jitter). In that time it makes one attempt and may
  sit at the limit. Rate turn-arounds in that time: at most 5 (PLL), 3 (snap music), 1 (snap grid).
- At about 11 s (worst 11.7 s) it gives up: `state == .unlockable`, `locked == false`, and the
  rate glides back to exactly 1.0 and stays there. Zero turn-arounds after 15 s.
- It tries again by itself once the tempo has been back inside the limits for 3 s.
- Honest edge: between 3.0% and 3.3% out it does *not* give up (that is inside the accuracy of
  the cadence measurement). It sits at the limit and the beat slides past slowly.

## Error over time

Scenario B (25 ms jitter, tempo 2% off, 5% missed + doubled strikes), seed 3, with the first
footfall placed 45% of a beat late (about the worst start). `*` is the true error on a ±180 ms ruler.

**PLL** (music or grid: identical). On the beat by 6 s, then it stays there:

```
  t(s)  error  -180ms           0           +180ms   rate   locked
   0.0  +162ms   ...............|.............*.   1.0000  no
   2.0  +109ms   ...............|........*......   0.9971  no
   4.0   +29ms   ...............|.*.............   0.9901  no
   6.0    -1ms   ...............*...............   1.0225  no
   8.0   +11ms   ...............|*..............   1.0168  yes
  10.0    +6ms   ...............*...............   1.0266  yes
  12.0   +19ms   ...............|.*.............   1.0175  yes
  14.0   +26ms   ...............|.*.............   1.0217  yes
  16.0   +11ms   ...............|*..............   1.0078  yes
  18.0    -9ms   ..............*|...............   1.0183  yes
  20.0   -25ms   .............*.|...............   1.0218  yes
  22.0   -18ms   ..............*|...............   1.0300  yes
  24.0    +4ms   ...............*...............   1.0235  yes
  26.0   +17ms   ...............|*..............   1.0195  yes
  28.0   +29ms   ...............|.*.............   1.0251  yes
  30.0   +13ms   ...............|*..............   1.0100  yes
```

**Snap, grid mode.** One jump at about 3.5 s, then small jumps whenever the error passes ~25 ms
(it creeps out to +48 ms at 14 s before the next jump pulls it back):

```
  t(s)  error  -180ms           0           +180ms   rate   locked
   0.0  +162ms   ...............|.............*.   1.0000  no
   2.0  +111ms   ...............|........*......   1.0084  no
   4.0   -33ms   ............*..|...............   1.0163  no
   6.0    -9ms   ..............*|...............   1.0239  no
   8.0   +11ms   ...............|*..............   1.0242  yes
  10.0    +9ms   ...............|*..............   1.0240  yes
  12.0   +28ms   ...............|.*.............   1.0235  yes
  14.0   +48ms   ...............|...*...........   1.0219  yes
  16.0   +20ms   ...............|.*.............   1.0201  yes
  18.0   +10ms   ...............|*..............   1.0191  yes
  20.0    -7ms   ..............*|...............   1.0186  yes
  22.0   -18ms   ..............*|...............   1.0198  yes
  24.0    -7ms   ..............*|...............   1.0215  yes
  26.0    +9ms   ...............|*..............   1.0220  yes
  28.0   +24ms   ...............|.*.............   1.0219  yes
  30.0   +21ms   ...............|.*.............   1.0199  yes
```

**Snap, music mode.** A rate burst instead of a jump; afterwards it coasts until the error is
past the threshold, so it spends more time near ±30 ms than the PLL does:

```
  t(s)  error  -180ms           0           +180ms   rate   locked
   0.0  +162ms   ...............|.............*.   1.0000  no
   2.0  +111ms   ...............|........*......   1.0084  no
   4.0   +67ms   ...............|.....*.........   0.9806  no
   6.0    +1ms   ...............*...............   1.0167  no
   8.0   +15ms   ...............|*..............   1.0242  yes
  10.0   +13ms   ...............|*..............   1.0240  yes
  12.0   +32ms   ...............|..*............   1.0235  yes
  14.0   +32ms   ...............|..*............   1.0184  yes
  16.0   +29ms   ...............|.*.............   1.0201  yes
  18.0    +2ms   ...............*...............   1.0125  yes
  20.0   -24ms   .............*.|...............   1.0186  yes
  22.0   -28ms   .............*.|...............   1.0300  yes
  24.0    +1ms   ...............*...............   1.0281  yes
  26.0   +17ms   ...............|*..............   1.0220  yes
  28.0   +33ms   ...............|..*............   1.0219  yes
  30.0   +27ms   ...............|.*.............   1.0103  yes
```

**PLL, sudden cadence change** 168 -> 176 spm at 30 s (the beat is at 172, so the rate needed
flips from -2.3% to +2.3%). The lock is lost for about 15 s and then found again:

```
  t(s)  error  -180ms           0           +180ms   rate   locked
   0.0  +157ms   ...............|............*..   1.0000  no
   3.0  -161ms   ..*............|...............   0.9848  no
   6.0   -52ms   ...........*...|...............   1.0093  no
   9.0    -8ms   ..............*|...............   0.9812  no
  12.0   +11ms   ...............|*..............   0.9842  yes
  15.0   +31ms   ...............|..*............   0.9771  yes
  18.0    -1ms   ...............*...............   0.9729  yes
  21.0   -21ms   .............*.|...............   0.9843  yes
  24.0   -12ms   ..............*|...............   0.9827  yes
  27.0   +17ms   ...............|*..............   0.9808  yes
  30.0   +17ms   ...............|*..............   0.9700  yes
  33.0  -108ms   ......*........|...............   0.9968  yes
  36.0   -89ms   ........*......|...............   1.0300  no
  39.0   -59ms   ..........*....|...............   1.0211  no
  42.0   -29ms   .............*.|...............   1.0300  no
  45.0   -21ms   .............*.|...............   1.0266  no
  48.0   -12ms   ..............*|...............   1.0279  yes
  51.0    +0ms   ...............*...............   1.0227  yes
  54.0    -3ms   ...............*...............   1.0300  yes
  57.0    +7ms   ...............|*..............   1.0247  yes
  60.0   +11ms   ...............|*..............   1.0233  yes
```

## Recommendation: the PLL (`wip/1.3/footfall-recommended` = `alt/1.3/footfall/pll`)

1. **Best accuracy once locked** in 8 of 10 scenarios (typically 11-16 ms RMS against 15-18 ms).
   Snap lets the error wander out to its threshold before acting; the PLL corrects all the time.
2. **It never jumps**, so one controller is safe for both music and the metronome/haptics.
   Snap in grid mode moves the beat 4-12 times a minute. Each move is small, but a metronome
   click that shifts every few seconds is exactly the "something feels off" we want to avoid.
3. **For music, snap has no advantage.** Its "burst" is just a PLL that switches itself off
   between bursts: about the same rate wobble, worse accuracy, slower to lock.
4. **Most predictable worst case** when the tempo is already matched (the real music case):
   worst time to lock 7.4-11.7 s, against 7-22 s for snap.

Where snap is honestly better: **the first lock in grid mode** (2.8 s against 4.7 s in the clean
case) because a jump is instant and a 3% rate change is not, and its rate is far calmer between jumps.

**Suggested follow-up (not built tonight, maybe 30 lines):** in `.grid` mode only, let the PLL do
*one* phase jump right at the start (the snap controller's first snap) and then carry on as a
normal PLL. That gives the fast start the research says matters most (start in phase) without
the repeated jumps. Both pieces exist and are tested; it is a matter of joining them.

"Converges within a few seconds", in plain numbers: **about 5 s median, 7-10 s worst** in normal
conditions, counted from the first footfall. Music mode can't be much faster: a beat that starts
half a step out (175 ms) needs 175 / 0.03 = 5.8 s at the full 3%, plus 1.5 s to learn the cadence.
When the tempo is 2.5% off *and* the sensor has 40 ms jitter (scenario C) it is 14 s median, 26 s worst.

## Decisions I made (and how hard they are to change)

| Decision | Other options | Why | Hard to change? |
|---|---|---|---|
| Slew limit 3% per second | 1-2% per second (gentler, slower lock) | The full ±3% can be reached in 1 s. Nobody has listened to it yet | One number: `SyncLimits.maxSlewPerSecond` |
| "Rate 1.0" means the tempo the grid would have if the controller did nothing. The controller works it out as `beats.period * lastRate` | Pass the untouched period in separately | Keeps the protocol exactly as asked; song changes need no special call | Medium: it is part of the protocol's contract |
| With a beat every other step, footfalls lock to beats *and* half-way points | Lock one named foot to the beat | One accelerometer can't tell left from right | Easy: `FootfallBeatMapping` |
| The cadence match is blended with "the tempo is already right" until about 12 strikes are in | Trust the measurement at once | Five noisy strikes can be 2% wrong, which pushed an in-phase start *out* of phase | Easy: `FootfallObserver.matchPriorSpread` |
| Give up only after 20 strikes + 4 s outside ±3.3% | Give up at once | At 40 ms jitter a quick estimate flips in and out of "impossible" | Easy: three numbers in `FootfallObserver` |
| PLL gains: 1.0 while catching, 0.5 once locked, error smoothing 0.3 | Lower gains = calmer rate, worse accuracy | Best trade found in sweeps of about 70 settings | Easy: `PLLFootfallController.Gains` |
| Simulator lives in the test target | In `src/` | It should never ship in the app | Easy |
| Detector undoes its own filter delay assuming a landing bump of about 5 Hz | Calibrate from recordings | No real data tonight | Must be re-checked on a device (below) |

Two process notes. The merge commit on the PLL branch ("Merge branch 'wip/1.3/footfall-core'...")
was made with `git merge --no-edit`, so its message lacks the Co-Authored-By line; I left it
rather than rewrite history. And the Mac's disk filled up for a few minutes in the night
(128 MB free, something outside this worktree); nothing of mine was lost, but worth a look.

## Test results

| Branch | Tests | Result |
|---|---|---|
| `wip/1.3/footfall-core` | 38 (18 that were already there + 20 new) | all pass |
| `alt/1.3/footfall/pll` | 48 (core + 10 PLL) | all pass |
| `alt/1.3/footfall/snap` | 51 (core + 13 snap) | all pass |

Detector on fake accelerometer data (pocket; 100, 150, 170, 200 spm; 50 and 100 Hz): every step
found, no extras, timing offset under 6 ms, timing spread under 4 ms. On the fake wrist (arm swing
added): offset and spread under 8 ms. Batches of 25 give exactly the same strikes as single samples.
**These are numbers for a made-up signal. A real wrist will be worse.**

To print the tables and traces again: `FOOTFALL_REPORT=1 swift test --filter testPrintReport`.

## What must be measured on a real watch / phone

1. **Is the detector's strike time right?** Record the accelerometer on the wrist and in the
   pocket while running against a reference (best: a foot pod or 240 fps video of the feet;
   cheapest: run exactly on a metronome and compare). We need the constant offset (trim it with
   `FootstrikeDetector.Config.impactFrequency`, or simply add a number to `strike.time`) and the
   jitter (the simulator assumed 10, 25 and 40 ms).
2. **Does the wrist feel landings at all, or only arm swing?** If only the swing shows, the
   detector reports half the cadence. The controllers are written to handle that
   (`stepsPerBeat == 0.5`) but it has only been unit-tested, never run on real data. Also check
   `minimumPeak` (0.25 g) when walking.
3. **Sample timing.** Are `CMAccelerometerData.timestamp` values really on the same clock as
   `CACurrentMediaTime()` on the watch, how big are the batches, and how late do they arrive
   (the simulator assumed 80-120 ms)? Sending strikes from watch to phone adds much more delay,
   and the time stamps must then be translated between the two devices' clocks. That is not built.
4. **How the rate changes sound.** AVAudioUnitTimePitch nudged by about 0.5% three times a
   second, and ramping 3% in one second: can you hear it? If yes, lower `maxSlewPerSecond` and
   `trackGain` and re-run the tests to see what it costs.
5. **Audio latency.** The music's beat grid must say when beats are *heard* (Bluetooth
   headphones add 150-250 ms). That offset belongs in the grid the app passes in.
6. **Battery.** 50 Hz against 100 Hz accelerometer on the watch over a one-hour run. The maths
   here is tiny (a few dozen multiplications per sample); the sensor and the radio are the cost.
7. **Do real runners help?** The simulator's runner ignores the beat. Real runners drift toward
   it, which should make every number here better. Worth one honest test run.

## The API the lead engineer should call

```swift
import AdagioCore

// Once, when the run (or the song) starts. Keep all of this on ONE serial queue.
var detector = FootstrikeDetector()
var sync = PLLFootfallController(mode: .music)   // or .grid for metronome / haptics
var syncRate = 1.0                               // the rate currently applied

// For every batch from CMMotionManager (50-100 Hz, any batch size).
// sample.t = CMAccelerometerData.timestamp (already host-clock seconds); x, y, z in g.
for strike in detector.process(samples) {
    let now = ProcessInfo.processInfo.systemUptime
    let command = sync.update(footstrike: strike.time,   // when the foot landed, NOT when the data arrived
                              beats: beats,              // the beat grid as it is playing right now
                              now: now)

    // Music (local files):
    timePitch.rate = Float(baseRate * command.rate)      // baseRate = the app's own cadence matching
    // Keep the app's grid of where beats are HEARD in step with what was just done:
    beats = command.applied(to: beats, previousRate: syncRate, now: now)
    syncRate = command.rate

    // Metronome / haptics (Apple Music, companion mode) instead:
    //   lookahead.setPeriod(untouchedPeriod / command.rate, now: now)
    //   if let jump = command.phaseJump { lookahead.shift(by: jump) }   // the PLL never sets this
    //   beats = lookahead.schedule

    ui.show(locked: command.locked, errorMs: command.phaseError * 1000, state: command.state)
}
```

**Inputs**
- `footstrike time`: host-clock seconds of the landing (`Footstrike.time`). Add a fixed
  calibration offset here if device testing finds one.
- `beats`: a `BeatSchedule` on the host clock, with the previous command already applied.
  Its period may be about one step or about two steps long; the controller works out which.
- `now`: host-clock seconds at the moment of the call.

**Output: `SyncCommand`**
- `rate`: always 0.97...1.03, never moving faster than 3% per second. Apply it straight away.
- `phaseJump`: seconds to shift the grid (positive = later), or nil. Always nil from the PLL.
- `locked`, `phaseError` (seconds, smoothed, foot minus beat), `state`
  (`.waiting` / `.acquiring` / `.locked` / `.unlockable`), `stepsPerBeat` (1, 2 or 0.5).

**Rules**
- **Threading:** the detector and the controller are plain structs with no locks. Call them from
  one serial queue (the CoreMotion handler queue is fine). The work per call is tiny (a few dozen
  multiplications, no I/O), so nothing blocks. Hop to the audio/main thread only to set the rate
  and update the UI.
- **Apply every command before the next call.** The controller assumes the grid it is handed
  already has its last rate in it.
- **The controller only speaks when a foot lands.** If the runner stops, no more commands come
  and the rate stays where it was. The app must handle that itself: if there is no footstrike
  for about 2 s, call `sync.reset()` and `detector.reset()` and ramp `timePitch.rate` back to `baseRate`.
- Call `sync.reset()` on pause, on a new song, and when the user changes the target cadence by hand.
- If `state == .unlockable`, the song is more than 3% away from the cadence: the app's own tempo
  matching (`baseRate`) should move, or the UI should say "no lock". The controller comes back by itself.
- In grid mode `BeatLookahead.setPeriod` changes tempo at the next beat rather than mid-beat.
  That is fine: the controller measures against the grid it is given, so it sees and absorbs the
  tiny difference.
