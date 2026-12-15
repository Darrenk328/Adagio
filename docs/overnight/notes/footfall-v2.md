# Footfall sync v2: faster lock, a clean give-up, hills and walk breaks, and a plan for the Garmin

Branch: `wip/2.0/footfall-v2` (local only, from `release/2.0`). Everything is pure Swift in
`mobile/modules/adagio-core/ios/src/Footfall/`, proven with `cd mobile/modules/adagio-core/ios && swift test`.
**No new dependencies. Nothing in the native modules or in `garmin-watch/` was edited.**

Read `footfall-sync.md` (v1) first if you have not: the sign rules, the simulator and the
"what must be measured on a real device" list there all still apply.

## The short version

| v1 limit | What v2 does | Honest result (simulator) |
|---|---|---|
| 1. Slow to lock in hard cases | Starts from the fitted line instead of waiting three more strikes, listens less to each strike when the sensor is noisy, is smarter about going "the long way round", and runs the slow correction before lock | **Music mode: a little faster, not a lot** (it is a physics limit: 175 ms at 3% takes 5.8 s). Typical 4.8 s against 5.3 s. With 40 ms jitter: 5.8 s against 7.2 s (worst 15 s against 22 s). Rough case C: 11.7 s against 12.4 s, worst 23 s against 45 s |
| 4. No "hybrid" for the metronome | Grid mode can do **one** phase jump, then carries on as a PLL | **About 2 s** to lock instead of 5 s (1.8 s at 10 ms jitter, 2.3 s at 25 ms, 4.8 s at 40 ms) |
| 2. Between 3.0% and 3.3% it neither locked nor gave up | Four give-up rules and a stricter "try again" rule | Rate needed 0.2% or more outside the limit: gives up in every run and stays given up. 0.3% or more inside: locks and is never given up on. In the last 0.1% either side it can go either way, but it always ends up as one or the other |
| 3. Hills and pace changes | Detects a cadence change of more than 5%, a walk break, and a stop; drops lock at once, lets the rate glide to 1.0, re-locks | Surge (+8%): the rate is dragged 0.9% (10 ms jitter) / 1.5% (25 ms) instead of the full 3%. Walk break: recognised in every run. Stops: rate back at 1.0 within 3 s. Re-lock afterwards about 4-10 s in music mode, 2-6 s in grid mode |
| 5. No footfall-aligned haptics on the Garmin | Phone-side logic built and tested against a pretend watch; Monkey C written here, not installed | Works in the simulator (watch within about 5 ms of the phone's beat on a decent link, silent on a hopeless one). **Whether it feels right on a real Forerunner is not proven**: see the Garmin section |

One thing found on the way that you should know: **v1's "12 seeds" were close to one run repeated.**
`SeededRandom(seed: s)` starts s steps along one fixed list of random numbers, so seeds 1 and 3
share the same sensor noise, two numbers apart. v1's code and tests are unchanged (they still pass),
but the v2 tests add 16 seeds that really are independent (`FootfallSeeds`), and the tables below
use v1's 12 **plus** those 16 (28 runs per row). That is why some v1 numbers here look worse than
in the v1 notes (for example the rough case's worst time to lock: 45 s, not 26 s). Nothing got
worse; it was measured more honestly.

## What was built

| File | What it is |
|---|---|
| `src/Footfall/FootfallSyncV2.swift` | `FootfallSyncV2Controller` (same `FootfallSyncController` protocol as v1), the `FootfallSyncV2` one-line presets, and `FootfallSyncIdling` (an optional `idle(now:)` call) |
| `src/Footfall/RemoteBeatSync.swift` | The Garmin phone side: `RemoteBeatMessage`, `ClockOffsetEstimator`, `RemoteGridTracker`, `RemoteNudgePlanner`, and `RemoteHapticSync` which ties them together |
| `src/Footfall/FootfallSync.swift` (edited, 22 lines added) | `SyncCommand` gains `reason: Reason?` and `isReacquiring`. The old initialiser still works; `state` keeps its four values |
| `Tests/.../FootfallCourse.swift` | Simulator extensions: cadence plans, stops, idle calls, events, the new metrics, independent seeds |
| `Tests/.../FootfallSyncV2Tests.swift` | 17 tests: v1 and v2 side by side on v1's scenarios, the give-up band, the five courses |
| `Tests/.../RemoteBeatSyncTests.swift` | 14 tests: a pretend watch, a pretend Bluetooth link, the whole chain from feet to watch |
| `Tests/.../FootfallV2ReportTests.swift` | Prints every table and trace in this file: `FOOTFALL_REPORT=1 swift test --filter FootfallV2ReportTests` |
| `Tests/.../FootfallSimulator.swift` (edited, 2 lines) | One optional field on `Command` so traces can show what the sensor measured |

**Test results: 145 tests, 0 failures** (110 that were there before, all untouched and passing, plus 35 new).
The whole run takes about a minute and a half on this Mac (the new tests are about 50 s of it).

## How v2 works, in plain words

It is still a PLL: on every footstrike it measures how far the foot was from the beat and nudges
the playback rate, inside ±3% and never faster than 3% per second. Those two limits are unchanged.
What is new:

**A. Getting on the beat faster**
- *Start from the line.* By the time the cadence is known (five strikes) there is a straight line
  fitted through those strikes. v1 threw it away and then did nothing on the first new strike and
  half-strength on the next two. v2 uses the line as its first phase estimate and starts at full
  strength. That is the "better initial estimate before closing the loop".
- *Gain scheduling.* Far from the beat it pulls hard (30 ms of error asks for the full 3%). Inside
  30 ms it is already gentle, whether or not "locked" has been declared yet, with a smooth change in
  between. And how much each new strike is believed now depends on how noisy the sensor is
  (20% of each strike at 40 ms jitter, 35% with a clean one; v1 used a fixed 30%).
- *The slow "I" correction also runs just before lock.* In v1 a wrong tempo estimate could hold the
  beat 30-35 ms out for ten seconds: "nearly locked". This was the main cause of v1's slow worst cases at 40 ms.
- *The long way round.* A beat that is 100 ms early is also 250 ms late. If the tempo leaves only
  0.5% of speed-up room but 5.5% of slow-down room, the long way is three times quicker. v1 only
  considered it when more than 105 ms out. v2 considers it from 45 ms, but only if it is quicker
  even when the tempo estimate is somewhat wrong, and after a first lock it goes back to v1's rule
  (so a small slip never sends the music all the way round).
- *The one jump (grid mode only, optional).* When the controller first knows where the feet are, it
  moves the grid there in one go and then carries on as a normal PLL. It is allowed once per
  "getting on the beat": at the start, after a stop or walk break, and after a cadence change. Never while locked.

**B. Giving up cleanly.** The controller gives up (`.unlockable`, rate glides to exactly 1.0) when any of these is true:
1. the tempo needed is more than 2.5% outside the limits for 1.5 s (obvious, no need to wait);
2. it is more than 0.3% outside for 4 s in a row, with 20 strikes in the fit (v1's rule);
3. not locked, and the time spent more than 0.1% outside, minus the time spent inside, adds up to 6 s;
4. not locked, stuck at the rate limit, and the tempo within 0.2% of the limit, for 15 s.

Rule 3 is the one that closes v1's gap. While the beat really is on the feet, rules 3 and 4 wait: a
lock is better proof than any estimate. It tries again when the tempo has been at least 0.4%
inside the limits for 4 s (v1: 0.3% for 3 s). So there is a band: give up above about 3.1%, come
back below about 2.6%. In between, whatever it was doing, it keeps doing.

**C. Cadence changes.** Three more line fits and one safety net watch the steps:
- a **probe** (the last 8 strikes) is compared with a slow-moving "usual" step time. More than 5%
  different (and clearly more than the probe's own noise) on 3 strikes in a row = a cadence change:
  lock dropped at once, `state = .acquiring`, `reason = .cadenceChange`, rate glides to 1.0 at the
  slew limit, wait for 8 steady strikes at the new cadence, then lock again (or report `.unlockable` if the new cadence is out of reach);
- while the probe is *suspicious* (more than 3% different, or the error has been running away the
  same way for several strikes) the rate is **frozen**, so the music is not dragged after a change
  that is about to be thrown away anyway. A change that turns out to be under 5% is simply adopted
  and the loop carries on (v1's scenario E: 168 to 176 spm);
- **walk break**: fewer than 130 steps a minute *and* more than 10% from the beat. Reported as
  `state = .waiting`, `reason = .walkBreak`, rate at 1.0. (A wrist that only feels every other step,
  85 strikes a minute for a 170 runner, is not a walk: that still matches the beat.)
- **stopped**: no strike for 1.5 s. The controller only hears about this if the app calls
  `idle(now:)` from a timer; then it reports `.waiting` / `.strikesStopped` and brings the rate back itself.
- **resumed**: after a walk or a stop, `reason = .resumed` until the first lock, and it starts as
  soon as the cadence is known (five strikes) rather than waiting for it to settle;
- **the safety net**: the line fit in `FootfallPhaseTracker` can be fooled. When running turns into
  walking, every second or third walking step lands near the *old* line by chance and the fit never
  notices; and a fit that starts from a doubled strike can settle on a step time 15% wrong. So v2
  also watches the plain gaps between strikes and throws the fits away when they disagree. (This
  is a weakness in v1's tracker too. I did not change that file; v2 guards against it from outside.)

### What changed in the defaults

| Setting | v1 | v2 | Why |
|---|---|---|---|
| Rate limit / slew limit / lock window | ±3%, 3% per s, 30 ms | **same** | As asked: smoothness first in music mode |
| Share of each strike believed | 30% | 20-35% in music, 20-40% in grid, by sensor noise | Less wobble at 40 ms, as tight as v1 when clean |
| Track gain | 0.5 | 0.5 music, **0.7 grid** | A click can follow the feet more tightly than music should |
| Tempo smoothing | 2 s | 1 s | Faster after a change; the long fit is already steady |
| Outlier tolerance of the line fit | 25% of a step | 30% (v2's own fits only) | At 40 ms jitter 25% restarted the fit about four times in ten minutes |
| Give up / try again | 0.3% out for 4 s / 0.3% in for 3 s | see B / 0.4% in for 4 s | The clean band |
| Rate wobble once locked (music) | 0.22% / 0.47% / 0.62% at 10 / 25 / 40 ms | 0.25% / 0.44% / 0.47% | About the same; calmer when noisy |

Every number is a field of `FootfallSyncV2Controller.Config` with a comment. `PLLFootfallController` itself is untouched.

## Before and after: v1's own scenarios

28 runs per row. "Time to lock" = from the first footfall until every *true* footfall for 4 s is
within 30 ms of a beat. "RMS" = true foot-to-beat error from the first lock to the end.

### Music mode (rate only, never a jump)

| Scenario | v1: time to lock, median / worst (s) | v2 | v1: RMS after lock, median / worst (ms) | v2 | v1: rate wobble per step | v2 |
|---|---|---|---|---|---|---|
| A clean (10 ms jitter, tempo +0.5%) | 4.8 / 8.1 | 4.8 / 7.8 | 11.4 / 18.0 | 11.9 / 18.0 | 0.23% | 0.25% |
| B typical (25 ms, tempo -2%, 5% missed/doubled) | 4.6 / 13.0 | 4.2 / 13.1 | 14.5 / 17.8 | 14.8 / 19.8 | 0.44% | 0.42% |
| C rough (40 ms, tempo +2.5%, 5% missed/doubled) | 12.4 / 44.8 | 11.7 / 22.6 | 18.3 / 50.1 | 18.4 / 50.1 | 0.45% | 0.36% |
| D slow drift (25 ms, +3 spm per minute) | 5.3 / 11.3 | 5.1 / 12.0 | 14.9 / 22.2 | 15.0 / 24.3 | 0.48% | 0.45% |
| E sudden change 168->176 at 30 s (25 ms, beat 172) (RMS includes the change itself) | 7.7 / 16.4 | 6.1 / 18.6 | 34.5 / 47.6 | 44.0 / 61.9 | 0.40% | 0.43% |
| E: time to lock AGAIN after the change (s), and RMS from 55 s on (ms) | 14.0 / 22.4 | 11.3 / 19.2 | 13.8 / 21.7 | 13.4 / 22.4 | | |
| F beat every other step (25 ms, tempo +1.5%) | 5.8 / 11.7 | 5.5 / 10.3 | 14.3 / 22.2 | 14.8 / 23.4 | 0.46% | 0.45% |
| matched tempo, 10 ms | 4.9 / 8.4 | 4.6 / 8.1 | 11.4 / 16.2 | 11.8 / 16.8 | 0.22% | 0.25% |
| matched tempo, 25 ms | 5.3 / 9.2 | 4.8 / 8.1 | 14.9 / 17.6 | 15.3 / 18.4 | 0.47% | 0.44% |
| matched tempo, 40 ms | 7.2 / 22.3 | 5.8 / 14.8 | 21.2 / 67.6 | 19.7 / 26.9 | 0.62% | 0.47% |

Honest reading: in music mode v2 is **a bit faster and never clearly slower**, the worst cases are
much better where the sensor is noisy (C, matched 40 ms), accuracy is the same within a millisecond,
and wobble is about the same (a touch higher with a clean sensor, lower with a noisy one). It is not the big speed-up you might hope for, because the 3% limit decides most of it.

Scenario E needs a note. v2 gets back on the beat sooner (11.3 s against 14.0 s) but its "RMS
including the change" is worse (44 against 35 ms). That is the long way round: with the rate
needed now at +2.3%, there is only 0.7% of speed left on one side, so v2 lets the beat slip a
whole step the other way. For a few seconds the error is bigger; then it is over sooner.

### Grid mode (metronome / haptics) with the one jump: `FootfallSyncV2.grid(initialJump: true)`

v1's PLL behaves the same in both modes, so its columns repeat the music table.

| Scenario | v1: time to lock, median / worst (s) | v2 | v1: RMS after lock, median / worst (ms) | v2 | v1: rate wobble per step | v2 |
|---|---|---|---|---|---|---|
| A clean (10 ms jitter, tempo +0.5%) | 4.8 / 8.1 | 1.8 / 3.5 | 11.4 / 18.0 | 9.6 / 14.6 | 0.23% | 0.40% |
| B typical (25 ms, tempo -2%, 5% missed/doubled) | 4.6 / 13.0 | 2.3 / 10.2 | 14.5 / 17.8 | 14.1 / 17.5 | 0.44% | 0.54% |
| C rough (40 ms, tempo +2.5%, 5% missed/doubled) | 12.4 / 44.8 | 9.3 / 24.0 | 18.3 / 50.1 | 17.9 / 27.2 | 0.45% | 0.42% |
| D slow drift (25 ms, +3 spm per minute) | 5.3 / 11.3 | 1.8 / 7.7 | 14.9 / 22.2 | 14.0 / 22.5 | 0.48% | 0.59% |
| E sudden change 168->176 at 30 s (25 ms, beat 172) (RMS includes the change itself) | 7.7 / 16.4 | 3.8 / 12.2 | 34.5 / 47.6 | 35.1 / 46.3 | 0.40% | 0.49% |
| E: time to lock AGAIN after the change (s), and RMS from 55 s on (ms) | 14.0 / 22.4 | 8.5 / 14.7 | 13.8 / 21.7 | 12.4 / 20.8 | | |
| F beat every other step (25 ms, tempo +1.5%) | 5.8 / 11.7 | 1.8 / 7.8 | 14.3 / 22.2 | 13.9 / 21.2 | 0.46% | 0.58% |
| matched tempo, 10 ms | 4.9 / 8.4 | 1.8 / 2.5 | 11.4 / 16.2 | 9.5 / 13.2 | 0.22% | 0.40% |
| matched tempo, 25 ms | 5.3 / 9.2 | 2.3 / 6.7 | 14.9 / 17.6 | 14.2 / 17.9 | 0.47% | 0.58% |
| matched tempo, 40 ms | 7.2 / 22.3 | 4.8 / 15.9 | 21.2 / 67.6 | 19.4 / 25.9 | 0.62% | 0.61% |

The jump is up to half a beat (177 ms at 170 spm), once. It comes at about 1.5 s (the fifth strike) in the middle run, 2.2 s at worst (10 and 25 ms jitter). Wobble is higher than in music mode on purpose (track gain 0.7): it is a
click's timing moving by a millisecond or two, not music changing pitch.

Without the jump (`FootfallSyncV2.controller(mode: .grid)`, the safe default) grid mode locks about as fast as music mode.

### Error over time: the hybrid

25 ms jitter, tempo 1% off, first footfall 45% of a beat late. `*` is the true error.

v1:
```
  t(s)  error  -180ms           0           +180ms   rate    said
   0.0  +157ms   ...............|............*..   1.0000  -
   1.0  +158ms   ...............|............*..   1.0000  waiting
   2.0  +166ms   ...............|.............*.   1.0000  waiting
   3.0  -155ms   ..*............|...............   1.0187  acquiring
   4.0  -130ms   ....*..........|...............   1.0300  acquiring
   5.0   -74ms   .........*.....|...............   1.0300  acquiring
   6.0   -40ms   ............*..|...............   1.0184  acquiring
   7.0   -19ms   .............*.|...............   1.0003  acquiring
   8.0    +1ms   ...............*...............   1.0061  acquiring
   9.0   +14ms   ...............|*..............   0.9936  acquiring
  10.0    -8ms   ..............*|...............   1.0030  acquiring
  11.0   +10ms   ...............|*..............   1.0044  acquiring
  12.0   +21ms   ...............|.*.............   0.9978  acquiring
  13.0   +21ms   ...............|.*.............   0.9915  locked
  14.0   +20ms   ...............|.*.............   0.9831  locked
```

v2, grid mode with the one jump (169 ms, at 2.2 s: this run's fifth strike came late):
```
  t(s)  error  -180ms           0           +180ms   rate    said
   0.0  +157ms   ...............|............*..   1.0000  -
   1.0  +158ms   ...............|............*..   1.0000  waiting
   2.0  +166ms   ...............|.............*.   1.0000  waiting
   3.0   +13ms   ...............|*..............   0.9935  acquiring
   4.0   +13ms   ...............|*..............   0.9943  locked
   5.0   +26ms   ...............|.*.............   0.9831  locked
   6.0   +14ms   ...............|*..............   0.9807  locked
   7.0    +3ms   ...............*...............   0.9802  locked
   8.0    +7ms   ...............|*..............   0.9939  locked
   9.0   +13ms   ...............|*..............   0.9806  locked
  10.0   -19ms   .............*.|...............   0.9990  locked
  11.0    -4ms   ...............*...............   1.0056  locked
  12.0   +11ms   ...............|*..............   1.0013  locked
  13.0   +18ms   ...............|*..............   0.9953  locked
  14.0   +19ms   ...............|.*.............   0.9840  locked
```

(v2 in *music* mode on this same run locks at 13 s, the same as v1: it chose to close the 169 ms
directly, which is the 3% limit at work. Not every run is faster.)

## The give-up band

Music mode, 120 s runs, 28 runs per row. "Rate needed" is what the playback rate would have to be.
Outside 0.97-1.03 is out of reach.

| Jitter | Beat tempo off by | Rate needed | Runs that gave up | Gave up at: median / worst (s) | At 120 s: given up / locked (of 28) | Most give-up/retry flips in one run |
|---|---|---|---|---|---|---|
| 10 ms | +2.5% | 0.9756 | 0/28 | - | 0 / 28 | 0 |
| 10 ms | +2.7% | 0.9737 | 0/28 | - | 0 / 28 | 0 |
| 10 ms | +2.9% | 0.9718 | 7/28 | 70.0 / 95.5 | 0 / 28 | 2 |
| 10 ms | +3.1% | 0.9699 | 23/28 | 48.9 / 101.3 | 22 / 6 | 3 |
| 10 ms | +3.3% | 0.9681 | 28/28 | 18.4 / 50.1 | 28 / 0 | 3 |
| 10 ms | +3.6% | 0.9653 | 28/28 | 11.4 / 17.0 | 28 / 0 | 1 |
| 10 ms | +4.5% | 0.9569 | 28/28 | 11.0 / 12.1 | 28 / 0 | 1 |
| 10 ms | -2.5% | 1.0256 | 0/28 | - | 0 / 28 | 0 |
| 10 ms | -2.9% | 1.0299 | 19/28 | 39.6 / 108.8 | 19 / 8 | 3 |
| 10 ms | -3.1% | 1.0320 | 28/28 | 21.4 / 36.1 | 28 / 0 | 1 |
| 10 ms | -3.6% | 1.0373 | 28/28 | 11.0 / 16.7 | 28 / 0 | 1 |
| 25 ms | +2.5% | 0.9756 | 0/28 | - | 0 / 28 | 0 |
| 25 ms | +2.7% | 0.9737 | 0/28 | - | 0 / 28 | 0 |
| 25 ms | +2.9% | 0.9718 | 4/28 | 78.7 / 93.3 | 1 / 27 | 2 |
| 25 ms | +3.1% | 0.9699 | 25/28 | 46.0 / 88.4 | 22 / 6 | 3 |
| 25 ms | +3.3% | 0.9681 | 28/28 | 15.9 / 50.1 | 28 / 0 | 1 |
| 25 ms | +3.6% | 0.9653 | 28/28 | 11.8 / 18.1 | 28 / 0 | 1 |
| 25 ms | +4.5% | 0.9569 | 28/28 | 11.0 / 12.1 | 28 / 0 | 1 |
| 25 ms | -2.5% | 1.0256 | 0/28 | - | 0 / 28 | 0 |
| 25 ms | -2.9% | 1.0299 | 21/28 | 36.8 / 88.7 | 21 / 2 | 3 |
| 25 ms | -3.1% | 1.0320 | 28/28 | 20.2 / 64.0 | 28 / 0 | 3 |
| 25 ms | -3.6% | 1.0373 | 28/28 | 11.3 / 17.0 | 28 / 0 | 1 |
| 40 ms | +2.5% | 0.9756 | 0/28 | - | 0 / 26 | 0 |
| 40 ms | +2.7% | 0.9737 | 2/28 | 50.8 / 90.1 | 0 / 26 | 2 |
| 40 ms | +2.9% | 0.9718 | 10/28 | 55.4 / 93.4 | 5 / 22 | 4 |
| 40 ms | +3.1% | 0.9699 | 26/28 | 24.4 / 82.7 | 23 / 4 | 3 |
| 40 ms | +3.3% | 0.9681 | 28/28 | 16.0 / 44.9 | 26 / 1 | 3 |
| 40 ms | +3.6% | 0.9653 | 28/28 | 12.4 / 19.1 | 27 / 0 | 3 |
| 40 ms | +4.5% | 0.9569 | 28/28 | 11.4 / 16.3 | 27 / 0 | 3 |
| 40 ms | -2.5% | 1.0256 | 2/28 | 58.8 / 110.9 | 0 / 26 | 2 |
| 40 ms | -2.9% | 1.0299 | 23/28 | 28.6 / 118.7 | 19 / 1 | 3 |
| 40 ms | -3.1% | 1.0320 | 28/28 | 19.3 / 36.1 | 27 / 0 | 3 |
| 40 ms | -3.6% | 1.0373 | 28/28 | 12.7 / 17.8 | 27 / 0 | 3 |

How to read it. +3.3% and -3.1% both need a rate about 0.2% out of reach: every run gives up
(middle run at 15-21 s) and is still given up two minutes later; "3 flips" means it tried once
more and gave up again. +2.7% and ±2.5% are 0.3-0.4% inside: locked at the end in every run that
matters (at 40 ms, 26 of 28 are locked at the last strike; the other two are a strike away).
+3.1% and -2.9% are within 0.01% of the limit itself: no controller can know which side it is on,
and the runs split. What v2 guarantees there is that each run is always either locked or on its way to giving up.
For comparison, well outside (4.5%, 6%) v1 and v2 both give up at about 11 s.

## Hills, surges, walk breaks, traffic lights, drift

16 independent runs per row, three jitter levels, beat fixed at 170 (the pretend app does no
re-matching). 3% of strikes missed and 3% doubled. "Time to lock again" is counted from the moment
a lock becomes possible again; the number in brackets is how many runs did lock again before the
run ended. v1 has no `idle` call, so in the stops its rate simply stays where it was (in the app the watchdog handles that).

### Music mode

| Course | Jitter | Event | v1: time to lock again, median / worst (s) | v2 | v1: furthest the rate got from 1.0 while the cadence was moving away, median / worst | v2 |
|---|---|---|---|---|---|---|
| hill (-6% over 20 s, 60 s, back) | 10 ms | going up the hill (cadence falling) | - | - | 3.00% / 3.00% | 3.00% / 3.00% |
| hill (-6% over 20 s, 60 s, back) | 10 ms | after the hill (from the moment cadence is back) | 7.5 / 10.5 (16/16) | 6.8 / 12.3 (16/16) | - | - |
| surge (+8% for 30 s) | 10 ms | surge starts | - | - | 3.00% / 3.00% | 0.85% / 3.00% |
| surge (+8% for 30 s) | 10 ms | surge over | 8.9 / 14.3 (16/16) | 5.7 / 8.5 (16/16) | - | - |
| walk break (30 s at 115) | 10 ms | walk starts | - | - | 1.11% / 2.37% | 0.80% / 1.33% |
| walk break (30 s at 115) | 10 ms | running again | 5.8 / 8.5 (14/16) | 4.3 / 8.5 (16/16) | - | - |
| stop and go (15 s, 10 s) | 10 ms | after the 15 s stop | 4.0 / 7.5 (16/16) | 4.4 / 9.3 (16/16) | - | - |
| stop and go (15 s, 10 s) | 10 ms | after the 10 s stop | 5.1 / 8.9 (16/16) | 4.5 / 8.1 (16/16) | - | - |
| 10 min drift (168 -> 173) | 10 ms | RMS error from 20 s to the end (ms), median / worst | 11.5 / 13.2 | 11.7 / 13.6 | - | - |
| hill (-6% over 20 s, 60 s, back) | 25 ms | going up the hill (cadence falling) | - | - | 3.00% / 3.00% | 3.00% / 3.00% |
| hill (-6% over 20 s, 60 s, back) | 25 ms | after the hill (from the moment cadence is back) | 8.1 / 11.2 (16/16) | 6.2 / 16.1 (16/16) | - | - |
| surge (+8% for 30 s) | 25 ms | surge starts | - | - | 3.00% / 3.00% | 1.51% / 3.00% |
| surge (+8% for 30 s) | 25 ms | surge over | 8.1 / 24.1 (16/16) | 7.8 / 22.4 (16/16) | - | - |
| walk break (30 s at 115) | 25 ms | walk starts | - | - | 1.18% / 3.00% | 1.17% / 1.79% |
| walk break (30 s at 115) | 25 ms | running again | 5.1 / 28.2 (14/16) | 5.0 / 9.6 (16/16) | - | - |
| stop and go (15 s, 10 s) | 25 ms | after the 15 s stop | 4.8 / 11.0 (16/16) | 4.2 / 9.9 (16/16) | - | - |
| stop and go (15 s, 10 s) | 25 ms | after the 10 s stop | 6.2 / 8.4 (16/16) | 5.2 / 10.7 (16/16) | - | - |
| 10 min drift (168 -> 173) | 25 ms | RMS error from 20 s to the end (ms), median / worst | 14.4 / 16.2 | 14.6 / 16.5 | - | - |
| hill (-6% over 20 s, 60 s, back) | 40 ms | going up the hill (cadence falling) | - | - | 3.00% / 3.00% | 3.00% / 3.00% |
| hill (-6% over 20 s, 60 s, back) | 40 ms | after the hill (from the moment cadence is back) | 7.4 / 16.9 (16/16) | 5.8 / 11.5 (16/16) | - | - |
| surge (+8% for 30 s) | 40 ms | surge starts | - | - | 3.00% / 3.00% | 2.46% / 3.00% |
| surge (+8% for 30 s) | 40 ms | surge over | 9.4 / 30.1 (16/16) | 9.6 / 22.4 (16/16) | - | - |
| walk break (30 s at 115) | 40 ms | walk starts | - | - | 1.58% / 3.00% | 1.49% / 2.14% |
| walk break (30 s at 115) | 40 ms | running again | 6.4 / 23.3 (12/16) | 6.4 / 17.3 (16/16) | - | - |
| stop and go (15 s, 10 s) | 40 ms | after the 15 s stop | 6.5 / 19.8 (16/16) | 7.5 / 18.3 (16/16) | - | - |
| stop and go (15 s, 10 s) | 40 ms | after the 10 s stop | 7.9 / 14.7 (16/16) | 6.2 / 17.2 (16/16) | - | - |
| 10 min drift (168 -> 173) | 40 ms | RMS error from 20 s to the end (ms), median / worst | 22.4 / 93.5 | 20.9 / 26.8 | - | - |

### Grid mode with the jump

| Course | Jitter | Event | v1: time to lock again, median / worst (s) | v2 | v1: furthest the rate got from 1.0 while the cadence was moving away, median / worst | v2 |
|---|---|---|---|---|---|---|
| hill (-6% over 20 s, 60 s, back) | 10 ms | going up the hill (cadence falling) | - | - | 3.00% / 3.00% | 3.00% / 3.00% |
| hill (-6% over 20 s, 60 s, back) | 10 ms | after the hill (from the moment cadence is back) | 7.5 / 10.5 (16/16) | 2.9 / 7.4 (16/16) | - | - |
| surge (+8% for 30 s) | 10 ms | surge starts | - | - | 3.00% / 3.00% | 1.25% / 3.00% |
| surge (+8% for 30 s) | 10 ms | surge over | 8.9 / 14.3 (16/16) | 2.9 / 7.1 (16/16) | - | - |
| walk break (30 s at 115) | 10 ms | walk starts | - | - | 1.11% / 2.37% | 1.14% / 1.70% |
| walk break (30 s at 115) | 10 ms | running again | 5.8 / 8.5 (14/16) | 3.1 / 7.8 (16/16) | - | - |
| stop and go (15 s, 10 s) | 10 ms | after the 15 s stop | 4.0 / 7.5 (16/16) | 2.1 / 7.1 (16/16) | - | - |
| stop and go (15 s, 10 s) | 10 ms | after the 10 s stop | 5.1 / 8.9 (16/16) | 2.0 / 2.3 (16/16) | - | - |
| 10 min drift (168 -> 173) | 10 ms | RMS error from 20 s to the end (ms), median / worst | 11.5 / 13.2 | 10.0 / 11.1 | - | - |
| hill (-6% over 20 s, 60 s, back) | 25 ms | going up the hill (cadence falling) | - | - | 3.00% / 3.00% | 3.00% / 3.00% |
| hill (-6% over 20 s, 60 s, back) | 25 ms | after the hill (from the moment cadence is back) | 8.1 / 11.2 (16/16) | 3.3 / 8.4 (16/16) | - | - |
| surge (+8% for 30 s) | 25 ms | surge starts | - | - | 3.00% / 3.00% | 1.66% / 3.00% |
| surge (+8% for 30 s) | 25 ms | surge over | 8.1 / 24.1 (16/16) | 4.6 / 10.7 (16/16) | - | - |
| walk break (30 s at 115) | 25 ms | walk starts | - | - | 1.18% / 3.00% | 1.49% / 2.37% |
| walk break (30 s at 115) | 25 ms | running again | 5.1 / 28.2 (14/16) | 4.3 / 8.2 (16/16) | - | - |
| stop and go (15 s, 10 s) | 25 ms | after the 15 s stop | 4.8 / 11.0 (16/16) | 2.7 / 9.2 (16/16) | - | - |
| stop and go (15 s, 10 s) | 25 ms | after the 10 s stop | 6.2 / 8.4 (16/16) | 2.1 / 8.0 (16/16) | - | - |
| 10 min drift (168 -> 173) | 25 ms | RMS error from 20 s to the end (ms), median / worst | 14.4 / 16.2 | 13.7 / 16.4 | - | - |
| hill (-6% over 20 s, 60 s, back) | 40 ms | going up the hill (cadence falling) | - | - | 3.00% / 3.00% | 3.00% / 3.00% |
| hill (-6% over 20 s, 60 s, back) | 40 ms | after the hill (from the moment cadence is back) | 7.4 / 16.9 (16/16) | 2.8 / 10.5 (16/16) | - | - |
| surge (+8% for 30 s) | 40 ms | surge starts | - | - | 3.00% / 3.00% | 2.82% / 3.00% |
| surge (+8% for 30 s) | 40 ms | surge over | 9.4 / 30.1 (16/16) | 6.5 / 15.5 (16/16) | - | - |
| walk break (30 s at 115) | 40 ms | walk starts | - | - | 1.58% / 3.00% | 1.53% / 2.53% |
| walk break (30 s at 115) | 40 ms | running again | 6.4 / 23.3 (12/16) | 6.4 / 20.2 (16/16) | - | - |
| stop and go (15 s, 10 s) | 40 ms | after the 15 s stop | 6.5 / 19.8 (16/16) | 5.0 / 16.6 (16/16) | - | - |
| stop and go (15 s, 10 s) | 40 ms | after the 10 s stop | 7.9 / 14.7 (16/16) | 4.9 / 14.6 (16/16) | - | - |
| 10 min drift (168 -> 173) | 40 ms | RMS error from 20 s to the end (ms), median / worst | 22.4 / 93.5 | 20.0 / 23.3 | - | - |

Honest reading:
- **Surge** (+8% within 2 s): v1 chases it to the 3% limit every time. v2 freezes and lets go:
  0.9% at 10 ms jitter, 1.5% at 25 ms. **At 40 ms it is only a little better (2.5%)**: an 8% change
  takes about six strikes to tell from noise that size. The worst run still reaches 3% at every jitter level
  (runs where the lock was already shaky when the surge began). The lock is dropped 3.0-3.6 s after the surge starts (middle run; worst 4.3-5.9 s), and `cadenceChange` is reported about half a second later at 10 and 25 ms. At 40 ms the lock is dropped just as fast, but in most runs it is the give-up rules that act first and the reason arrives late.
- **Hill** (-6% over 20 s): this is slow enough to look exactly like ordinary drift until it
  passes 3%. Both controllers follow it to the limit (3%), then let go. v2 does not hunt on the hill, and afterwards the middle run is back on the beat a second or two sooner (its worst run is not better than v1's in music mode).
  I chose not to make v2 refuse slow changes: following a runner who slows by 2% is the whole point of the loop.
- **Walk break**: recognised in every run (48 of 48), rate back at 1.0, `walkBreak` reported.
  v1 sometimes "locks" onto walking by accident (every third walking step is near a beat) and
  failed to re-lock in 8 of 48 runs before the run ended; v2 re-locked in all 48.
- **Traffic lights**: with `idle` the rate is back at exactly 1.0 within 3 s of stopping. Starting
  again is about as fast as a fresh start (4-5 s music, 2-3 s grid with the jump).
- **Ten-minute drift**: followed without fuss. False alarms (a cadence change, walk break or
  safety-net restart that was not real) over 16 runs of ten minutes: **0 at 10 ms, 2 at 25 ms, 29 at 40 ms
  (nearly two per run)**. Each costs a few seconds of lock. v2 is still better than v1 over those ten
  minutes at 40 ms (21 ms RMS against 22; worst run 27 against 94, where v1's fit got stuck on a wrong step time).

### Error over time: a surge (music mode, 25 ms jitter)

v1 chases the surge to the limit for 10 s, then gives up:
```
  t(s)  error  -180ms           0           +180ms   rate    said
  36.0    -6ms   ..............*|...............   0.9952  locked
  38.0    -0ms   ...............*...............   0.9953  locked
  40.0    -5ms   ...............*...............   0.9893  locked
  42.0   -57ms   ..........*....|...............   1.0103  locked
  44.0  -139ms   ...*...........|...............   1.0300  acquiring
  46.0   +86ms   ...............|......*........   1.0300  acquiring
  48.0   -30ms   .............*.|...............   1.0300  acquiring
  50.0  -124ms   .....*.........|...............   1.0300  acquiring
  52.0  +122ms   ...............|.........*.....   1.0300  acquiring
  54.0   +21ms   ...............|.*.............   1.0115  unlockable
  56.0  -140ms   ...*...........|...............   1.0000  unlockable
  58.0   +61ms   ...............|....*..........   1.0000  unlockable
  60.0   -89ms   ........*......|...............   1.0000  unlockable
  62.0  +102ms   ...............|........*......   1.0000  unlockable
  64.0   -39ms   ............*..|...............   1.0000  unlockable
  66.0  +112ms   ...............|........*......   1.0000  unlockable
  68.0   -52ms   ...........*...|...............   1.0000  unlockable
  70.0  +138ms   ...............|...........*...   1.0000  unlockable
  72.0   +47ms   ...............|...*...........   1.0000  unlockable
  74.0   +43ms   ...............|...*...........   1.0217  acquiring
  76.0   +97ms   ...............|.......*.......   1.0198  acquiring
  78.0   +78ms   ...............|......*........   0.9715  acquiring
  80.0   +15ms   ...............|*..............   0.9979  acquiring
  82.0    +5ms   ...............*...............   1.0059  locked
  84.0   +23ms   ...............|.*.............   0.9944  locked
  86.0    +7ms   ...............|*..............   0.9968  locked
```

v2 freezes at 42 s, lets go at 44 s, and says why:
```
  t(s)  error  -180ms           0           +180ms   rate    said
  36.0   -10ms   ..............*|...............   0.9950  locked
  38.0    -3ms   ...............*...............   0.9961  locked
  40.0    -6ms   ..............*|...............   0.9885  locked
  42.0   -59ms   ..........*....|...............   1.0062  locked
  44.0  +170ms   ...............|.............*.   1.0000  acquiring (cadenceChange)
  46.0   +17ms   ...............|*..............   1.0000  unlockable (cadenceChange)
  48.0  -168ms   .*.............|...............   1.0000  unlockable (cadenceChange)
  50.0   +29ms   ...............|.*.............   1.0000  unlockable (cadenceChange)
  52.0  -130ms   ....*..........|...............   1.0000  unlockable (cadenceChange)
  54.0   +67ms   ...............|.....*.........   1.0000  unlockable (cadenceChange)
  56.0   -95ms   .......*.......|...............   1.0000  unlockable (cadenceChange)
  58.0  +106ms   ...............|........*......   1.0000  unlockable (cadenceChange)
  60.0   -44ms   ...........*...|...............   1.0000  unlockable (cadenceChange)
  62.0  +147ms   ...............|...........*...   1.0000  unlockable (cadenceChange)
  64.0    +6ms   ...............|*..............   1.0000  unlockable (cadenceChange)
  66.0  +157ms   ...............|............*..   1.0000  unlockable (cadenceChange)
  68.0    -7ms   ..............*|...............   1.0000  unlockable (cadenceChange)
  70.0  -170ms   .*.............|...............   1.0000  unlockable (cadenceChange)
  72.0   +92ms   ...............|.......*.......   1.0000  unlockable (cadenceChange)
  74.0   +79ms   ...............|......*........   1.0000  acquiring (cadenceChange)
  76.0   +46ms   ...............|...*...........   0.9700  acquiring (cadenceChange)
  78.0   +10ms   ...............|*..............   0.9980  acquiring (cadenceChange)
  80.0   -16ms   ..............*|...............   1.0108  acquiring (cadenceChange)
  82.0   -11ms   ..............*|...............   1.0093  locked
  84.0   +13ms   ...............|*..............   0.9966  locked
  86.0    +3ms   ...............*...............   0.9990  locked
```

### A walk break (v2)

```
  t(s)  error  -180ms           0           +180ms   rate    said
  36.0   -34ms   ............*..|...............   0.9935  locked
  38.0    +2ms   ...............*...............   1.0054  locked
  40.0   +12ms   ...............|*..............   0.9998  locked
  42.0  -137ms   ....*..........|...............   0.9880  locked
  44.0  +150ms   ...............|...........*...   0.9880  locked
  46.0  +134ms   ...............|..........*....   1.0000  waiting (walkBreak)
  48.0  +107ms   ...............|........*......   1.0000  waiting (walkBreak)
  50.0   +73ms   ...............|.....*.........   1.0000  waiting (walkBreak)
  52.0  -126ms   .....*.........|...............   1.0000  waiting (walkBreak)
  54.0  -157ms   ..*............|...............   1.0000  waiting (walkBreak)
  56.0  +171ms   ...............|.............*.   1.0000  waiting (walkBreak)
  58.0  +133ms   ...............|..........*....   1.0000  waiting (walkBreak)
  60.0  +105ms   ...............|........*......   1.0000  waiting (walkBreak)
  62.0   +81ms   ...............|......*........   1.0000  waiting (walkBreak)
  64.0  -120ms   .....*.........|...............   1.0000  waiting (walkBreak)
  66.0  -161ms   ..*............|...............   1.0000  waiting (walkBreak)
  68.0  +166ms   ...............|.............*.   1.0000  waiting (walkBreak)
  70.0  +139ms   ...............|...........*...   1.0000  waiting (walkBreak)
  72.0  -109ms   ......*........|...............   1.0000  waiting (walkBreak)
  74.0   -17ms   ..............*|...............   1.0000  waiting (walkBreak)
  76.0   -13ms   ..............*|...............   1.0028  acquiring (resumed)
  78.0   -22ms   .............*.|...............   1.0105  locked
  80.0   -14ms   ..............*|...............   1.0041  locked
  82.0   -13ms   ..............*|...............   1.0056  locked
  84.0   +11ms   ...............|*..............   1.0154  locked
```

### A traffic light (v2, with `idle` calls)

```
  t(s)  error  -180ms           0           +180ms   rate    said
  32.0   +27ms   ...............|.*.............   0.9989  locked
  34.0   +15ms   ...............|*..............   1.0028  locked
  36.0   +13ms   ...............|*..............   1.0009  locked  [no footfalls]
  38.0   +13ms   ...............|*..............   1.0000  waiTest Case '-[AdagioCoreTests.RemoteBeatSyncTests testUncertaintyGrowsWithAgeAndAWatchRestartIsNoticed]' passed (0.000 seconds).
Test Suite 'RemoteBeatSyncTests' passed at 2026-11-17 01:11:16.167.
	 Executed 14 tests, with 0 failures (0 unexpected) in 23.665 (23.667) seconds
Test Suite 'AdagioCorePackageTests.xctest' passed at 2026-11-17 01:11:16.167.
	 Executed 18 tests, with 0 failures (0 unexpected) in 81.422 (81.425) seconds
Test Suite 'Selected tests' passed at 2026-11-17 01:11:16.167.
	 Executed 18 tests, with 0 failures (0 unexpected) in 81.422 (81.429) seconds
ting (strikesStopped)  [no footfalls]
  40.0   +13ms   ...............|*..............   1.0000  waiting (strikesStopped)  [no footfalls]
  42.0   +13ms   ...............|*..............   1.0000  waiting (strikesStopped)  [no footfalls]
  44.0   -89ms   ........*......|...............   1.0000  waiting (strikesStopped)  [no footfalls]
  46.0   -89ms   ........*......|...............   1.0000  waiting (strikesStopped)  [no footfalls]
  48.0   -89ms   ........*......|...............   1.0000  waiting (strikesStopped)  [no footfalls]
  50.0   -89ms   ........*......|...............   1.0000  waiting (strikesStopped)
  52.0   -86ms   ........*......|...............   1.0158  acquiring (resumed)
  54.0   -45ms   ...........*...|...............   1.0117  acquiring (resumed)
  56.0   -27ms   .............*.|...............   1.0133  acquiring (resumed)
  58.0    +5ms   ...............*...............   1.0096  acquiring (resumed)
  60.0   +11ms   ...............|*..............   0.9964  locked
```

## Garmin: footfall-aligned haptics

### The problem

The watch buzzes on its own beat grid, timed by `System.getTimer()` (milliseconds since the watch
started). The phone knows where the feet are. A message between them takes tens to hundreds of
milliseconds and never the same twice, so "buzz now" messages are useless.

### The design

**The phone never sends beats. It sends grids.** A grid message says "from now on, beats are every
`p` ms, and one of them is at `a` on *your* timer". That sentence means the same thing whether it
arrives after 30 ms or 3 s, and if it is lost nothing breaks: the next one says it again.
I chose this over the `{ beatPeriodMs, phaseNudgeMs }` idea in the brief on purpose. A *relative* nudge
("move 20 ms later") is fine when it arrives, but if one is lost, or arrives twice, the phone's idea
of the watch's grid is wrong for ever after. An absolute grid cannot go wrong that way. The planner
still works out the nudge each grid amounts to (`lastNudge`), for the log and for the tests.

To write `a` the phone must know what the watch's timer reads. That is the clock offset:

1. **`ClockOffsetEstimator`**. Ping/pong round trips: phone sends at t0, watch stamps arrival t1
   and reply t2 with its own timer, phone gets the reply at t3. A message cannot arrive before it
   was sent, so the offset (watch minus phone) is between `t2 - t3` and `t1 - t0`. Every round trip
   gives two such walls; the tightest wall on each side wins, **each direction judged separately**.
   The estimate is the middle and the **uncertainty is half the gap: a hard limit, not a guess**.
   This is the NTP idea, but instead of taking the median of the round trips' midpoints (which is
   fooled when replies are slower than pings) it keeps the luckiest trip each way. Old walls are
   moved outward by 50 parts per million (3 ms a minute) for clock drift, and if new walls
   contradict old ones (the watch app restarted) the old ones are dropped.
2. **`RemoteGridTracker`**. The phone's model of the watch's grid. It is exact, because the phone
   only ever sets whole grids in watch time and the watch confirms each one (`ack`). Until the
   `ack` arrives the grid is "pending"; after 6 s without one it counts as lost and may be sent again.
   The `ack` carries watch time stamps too, so every grid message is also a free clock round trip.
3. **`RemoteNudgePlanner`**. Decides when a new grid is worth a message. It splits the error in two:
   - the part that comes from **the wanted beat having moved** (the runner drifted, the tempo
     changed). This is known exactly, clock or no clock. Sent when it passes 18 ms, or the tempo differs by 0.8%;
   - the part that comes from **the clock estimate having moved** since the last grid. This is
     only worth acting on when it is bigger than the *current uncertainty plus a 5 ms margin*:
     below that it is inside what cannot be measured, and chasing it would only shake the grid about.

   Never more than one grid every 4 s; never while one is unconfirmed; and **never at all while
   the uncertainty is above 40 ms**: a buzz that could be 60 ms off either way is worse than the watch's own steady beat.
   The wanted grid is averaged over the last 6 s before it is sent, so the watch gets the runner's
   steady rhythm, not the phone's last small correction.
4. **`RemoteHapticSync`** ties it together: six pings a second apart at the start (more, up to 30,
   while the clock is still too unsure), then one every 30 s.

What should the watch follow? **The phone's own beat grid** (the one `BeatClockRunner` owns and
footfall sync v2 keeps on the feet). So the watch buzzes with the phone's beat, which is on the
feet when the phone says `locked`. Pass `nil` as the target when not locked and the watch keeps its last grid.

### The exact messages

All are flat dictionaries, sent with the existing `ConnectIQ` send / `Communications.transmit`. The key `fs` marks them as footfall-sync messages.

| Direction | Message | Meaning |
|---|---|---|
| phone -> watch | `{ "fs": "ping", "id": 7 }` | "Tell me your time." `id` counts up |
| watch -> phone | `{ "fs": "pong", "id": 7, "rx": 5021337, "tx": 5021341 }` | `rx` = `System.getTimer()` when the ping arrived, `tx` = just before `transmit` |
| phone -> watch | `{ "fs": "grid", "seq": 3, "p": 352.94, "a": 5024001 }` | Beats every `p` ms (a fraction is fine), one beat at timer value `a`. **`a` is always a whole number**: Monkey C reads a fraction as a 32-bit Float, which cannot hold a big timer value exactly |
| watch -> phone | `{ "fs": "ack", "seq": 3, "rx": 5024100, "tx": 5024103 }` | "Grid 3 is in use." |
| phone -> watch | `{ "fs": "free" }` | "Go back to your own beat" (footfall sync off, run paused) |

Radio use: 6 to 30 small messages each way in the first half minute, then one ping every 30 s, plus
a grid whenever the beat has moved 18 ms. In the end-to-end test that is **one every 6 s** (24 in 150 s): the pretend runner's own rhythm wanders that much. That is a lot of radio for an hour's run; see the battery item below.

### The Monkey C the watch would need (NOT installed; for the lead to decide)

About 40 lines in `garmin-watch/source/AdagioPulse.mc`, plus three lines elsewhere. It reuses the
existing grid (`mBeatAnchor`, `mBeatPeriod`, `mBeatCount`, `mNextBeatAt`) and `schedule()`.

```monkeyc
// --- AdagioApp.mc, at the very top of onPhoneMessage(msg): take the time stamp before anything else.
//     var rx = System.getTimer();
// --- AdagioApp.mc, in handlePhoneMessage(data), before the other keys:
//     if (data["fs"] instanceof String && pulse != null) { pulse.handleFootfallSync(data, rx, mTransmitListener); return; }

// --- AdagioPulse.mc ---
private var mLastBuzzAt as Number = 0;     // add to buzz():  mLastBuzzAt = System.getTimer();
private var mSynced as Boolean = false;    // true while the phone's grid is in use

// "fs" messages from the phone. rx = System.getTimer() taken the moment the message arrived.
function handleFootfallSync(data as Dictionary, rx as Number, listener as Communications.ConnectionListener) as Void {
    var kind = data["fs"] as String;
    if (kind.equals("ping")) {
        Communications.transmit({ "fs" => "pong", "id" => data["id"], "rx" => rx, "tx" => System.getTimer() }, null, listener);
    } else if (kind.equals("grid")) {
        var p = (data["p"] as Numeric).toDouble();
        var a = (data["a"] as Numeric).toDouble();
        if (mNextBeatAt != null && p >= MIN_BEAT_MS) {      // only while the continuous metronome is running
            var now = System.getTimer();
            // The first beat of the new grid that is still ahead of us...
            var next = a + Math.ceil((now + 20 - a) / p) * p;
            // ...but never closer than 60% of a beat to the last buzz (no double tap).
            if (next - mLastBuzzAt < 0.6d * p) {
                next += p;
            }
            mBeatAnchor = next;
            mBeatPeriod = p;
            mBeatCount = 0;
            mNextBeatAt = (next + 0.5d).toNumber();
            mSynced = true;
            schedule();
        }
        // Always answer, so the phone knows (and gets a free clock sample).
        Communications.transmit({ "fs" => "ack", "seq" => data["seq"], "rx" => rx, "tx" => System.getTimer() }, null, listener);
    } else if (kind.equals("free")) {
        mSynced = false;
        updateMetronome();                                  // back to the target cadence's own tempo, no jump
    }
}

// --- AdagioPulse.updateMetronome(): the phone's grid wins while synced. In the "new tempo" branch add:
//     } else if (wanted && !mSynced && mBeatPeriod != null && (interval - mBeatPeriod).abs() > 0.001d) {
// --- AdagioPulse.stop(): add   mSynced = false;
```

Things to check when it is typed in for real: `System.getTimer()` is a 32-bit number that wraps
after 24.8 days of watch uptime (ignore, or reset the phone's estimator when `rx` goes backwards:
the estimator already notices that as contradicting walls); `Communications.transmit` queues
messages, so two pings in flight is fine but ten is not; and the phone side must not send `grid` unless the watch's metronome is set to "continuous".

### How the phone would use it (about ten lines in the Garmin bridge, not written into the app)

```swift
var watchSync = RemoteHapticSync()                     // keep on the beat queue
// four times a second (the beat timer already ticks):
let target = footfallLocked ? master : nil             // the phone's beat grid, only while locked
for message in watchSync.tick(target: target, now: now) { garmin.send(message.dictionary) }
// when the watch sends something (stamp `now` the moment it arrives, before any queue hop):
if let message = RemoteBeatMessage(dictionary: data) { watchSync.receive(message, now: arrivedAt) }
// footfall sync off / run paused:
if let message = watchSync.stop() { garmin.send(message.dictionary) }
```

### What the simulator says

A pretend watch (own clock zero, 20 ppm fast) and a pretend link. "Typical" is the brief's
80 ms mean / 40 ms jitter each way (25 ms at best). 20 independent runs each, 3 minutes.

| Link | Clock uncertainty (hard limit) | Real clock error | Watch synced | Watch beat against wanted beat, after 30 s | Grid messages in 3 min |
|---|---|---|---|---|---|
| Typical: 80 ± 40 ms each way | 30 ms after 6 pings, 25 ms after 12, 21 ms after 40 | 3.8 ms after 6 pings (worst 14), 1.0 ms after 40 | 20 of 20, first grid at 2.5 s (worst 12 s) | **4.3 ms RMS** (worst run 14 ms, worst single moment 16 ms): always inside the uncertainty | 1 (the first; no correction was ever needed) |
| Lopsided: 30 ms + 40 out, 60 ms + 150 back | about 53 ms | 24 ms | 1 of 20: **it stays silent**, because 53 ms is over the 40 ms limit | - | 0 |
| The same lopsided link, with the estimator told "nothing is faster than 25 ms" | 37 ms | 25 ms (the replies are slower than the pings, and the middle between the walls cannot know) | 20 of 20 | 22 ms RMS (worst run 33 ms): inside uncertainty + 5 ms | 1 |
| Hopeless: 250 ms at best, often 500+ | 278 ms | (7 ms, by luck: this pretend link is the same both ways) | **0 of 20: nothing is ever sent** | - | 0 |

It does not oscillate: there is no loop to oscillate. The watch measures nothing; the phone's
corrections depend only on its clock walls, which only ever tighten (apart from the slow drift
allowance), and the tests check that corrections never ping-pong. With a quarter of all messages lost it still settles (lost grids are re-sent after 6 s).

End to end (pretend runner, 25 ms sensor jitter -> v2 in grid mode on the phone -> this scheme -> pretend watch),
measured at every true footfall: **phone beat 12.6 ms RMS from the foot; watch beat 19.2 ms RMS** (worst run 30 ms).

### Will it feel right on a real Forerunner? My honest estimate

**Probably "roughly with the feet", not "tight". I would put the real foot-to-buzz error at 30-60 ms
out of the box, perhaps 20-30 ms after a one-off calibration, against about 13 ms for the phone's own haptics.** Why:

1. **The link is worse than the pretend one, and nobody has measured it.** A Connect IQ message goes
   phone app -> Garmin Connect app -> Bluetooth -> watch. My guess from how such links behave is 50-150 ms at
   best and often several hundred. The estimator's hard uncertainty is about half of (fastest trip out +
   fastest trip back), so with real numbers it will probably report 50-100 ms, and **the planner will
   then, correctly, send nothing.** To make it usable you must measure the fastest possible trip once
   per watch model and set `ClockOffsetEstimator.Config.minOneWayLatency` to it; that removes the known part.
2. **What cannot be removed: the two directions are not equally fast.** If the fastest trip out is
   40 ms and the fastest trip back is 90 ms, the estimate is off by 25 ms and nothing on the phone
   can see it. It is at least a *fixed* error, so a calibration offset (like the app's existing beat nudge setting) can take it out.
3. **The watch's timer is not exact.** `Timer.Timer` has a 50 ms minimum and fires when the watch
   gets round to it; the existing code already treats "within 20 ms" as on time. Expect ±10-20 ms of jitter per buzz that no clock sync can fix.
4. **The motor is slow to start.** A vibration motor takes very roughly 20-50 ms to be felt. Fixed, so it can be calibrated out too.
5. **Battery and message limits** on the watch are unknown for a ping every 30 s plus a grid about every 6 s for an hour.

Add them up: fixed parts (2 and 4) of maybe 30-60 ms that calibration can remove, and random parts
(1's leftover, 3) of maybe ±20-30 ms that it cannot. People notice a tap that is more than
roughly 30-50 ms off their step, so this lands right on the edge. **I would build a 20-line
prototype and measure items 1-3 of the list below before spending more on it.**

The other road, if this one disappoints: let the **watch feel the footsteps itself** with its own
accelerometer (`Sensor.registerSensorDataListener`, 25 Hz in one-second batches) and run a tiny
version of the PLL on the watch. One-second batches are fine for a PLL (it predicts ahead), and
there is no clock to sync at all. That is a bigger Monkey C job (a few hundred lines) and 25 Hz
is coarse, but it removes problems 1 and 2 completely.

## Decisions (and how hard they are to change)

| Decision | Other options | Why | Hard to change? |
|---|---|---|---|
| v2 is a new type; v1 is untouched | Edit `PLLFootfallController` | v1 stays as a fallback, and both can run in the same test | - |
| `SyncCommand.reason` (optional) instead of a fifth `state` | Add `.reacquiring` to `State` | Both native call sites `switch` over `state` with no `default`: a new case would stop them compiling | Easy to add a state later |
| A walk break and a stop report `state = .waiting` | `.unlockable` | "Unlockable" means "this song is the wrong tempo", which the UI may act on. A walk is not that | Easy: one line each |
| The grid jump is OFF in `FootfallSyncV2.controller(mode: .grid)` | On by default | `BeatClockRunner` ignores `command.phaseJump` today. A controller that believes it jumped when nothing moved would be worse than no jump | One argument: `FootfallSyncV2.grid(initialJump: true)` |
| The jump is allowed again after a stop, walk break or cadence change | Strictly once per run | The runner starts again at a random point in the beat; that is the same situation as the start | `Config.gridJump` logic, medium |
| A slow hill is followed to the 3% limit, then let go | Refuse any change faster than some rate | A slow change cannot be told from drift, and following small changes is the job | Medium |
| A cadence change under 5% is followed, not dropped | Drop lock for 3% too | As the brief says (5%, configurable: `cadenceChangeThreshold`). Costs: in v1's scenario E the rate is frozen about 2 s before the loop follows | One number |
| Going the long way round from 45 ms | v1's 105 ms | Halves the worst case when the tempo is near the limit (C: 45 s -> 23 s). Costs a few seconds of large error on the way (see E) | `wrapMinimum`, `wrapCaution` |
| Stops are only noticed through `idle(now:)` | A timer inside the controller | The controller is a plain struct with no clock of its own, like v1. The existing 2 s watchdogs in the app keep working if `idle` is never called | Easy |
| Garmin: absolute grids, not relative nudges | `{ beatPeriodMs, phaseNudgeMs }` | A lost or repeated message cannot leave the phone's model wrong | Medium (message format) |
| Garmin: hard-limit uncertainty, silent above 40 ms | Trust the estimate when it "looks" good | I can prove the hard limit; I cannot prove the link is the same both ways | Two numbers: `maxUsefulUncertainty`, `minOneWayLatency` |
| The simulator's old seeds are kept for v1's tests | Reseed everything | v1's test thresholds were tuned on them; changing them tonight would only make noise | Easy |

## The one-line changes in the native modules (not made; for the lead)

Both compile as they are: same `update` / `reset` calls, same four `state` values.

**Music** — `mobile/modules/local-music/ios/src/LocalPlayer.swift`, line 75:
```swift
-    private var controller = PLLFootfallController(mode: .music)
+    private var controller = FootfallSyncV2.controller(mode: .music)
```

**Metronome / haptics** — `mobile/modules/pulse-feedback/ios/src/BeatClockRunner.swift`, line 70:
```swift
-    private var controller = PLLFootfallController(mode: .grid)
+    private var controller = FootfallSyncV2.controller(mode: .grid)
```

That is all that is needed. Three optional extras, each small:

1. **The hybrid jump** (grid mode, about 2 s to lock instead of 5). In `BeatClockRunner.swift` use
   `FootfallSyncV2.grid(initialJump: true)` on line 70, and in `handleStrikeLocked`, straight after the `if abs(command.rate - footfallRate) > 1e-6 { ... }` block, add:
   ```swift
   if let jump = command.phaseJump, let moved = master { applyGridLocked(moved.shifted(by: jump)) }
   ```
   Do not switch the jump on without this line.
2. **Tell the UI why.** Next to `"state": ...` in both `report(...)` / `onFootfall?(...)` dictionaries:
   ```swift
   "reason": command.reason.map { "\($0)" } as Any,   // "cadenceChange", "walkBreak", "strikesStopped", "resumed" or nil
   ```
3. **Let the controller handle stops.** Both files already have a watchdog that waits 2 s and ramps
   the rate back by hand. It keeps working with v2. If you would rather have one place for it, the watchdog body can become:
   ```swift
   if let command = controller.idle(now: Self.now()) { /* apply command.rate exactly as in the strike handler */ }
   ```
   and the `resetFootfall()` call there can go (v2 starts again by itself on the next strike, and says `resumed`).

## What needs a real device

Everything in v1's list still stands (detector timing, wrist against pocket, audio latency, how rate changes sound). New for v2:

1. **Garmin link timing, both ways.** Log every ping: `bestRoundTrip`, the spread, and the
   estimator's `uncertainty`, on the real Forerunner and iPhone, screen on and off, phone in a pocket, during a run. This one number decides whether the Garmin scheme is worth building.
2. **Garmin: which direction is slower.** Needs an outside reference: film the phone's click and
   the watch's buzz at 240 fps (or tape one microphone across both) after a grid has been sent. The fixed offset you see is "half the difference between the directions, plus motor lag". That is the calibration number.
3. **Garmin: timer jitter.** In `onTimer`, log `System.getTimer()` minus the time it was meant to fire. I assumed ±10-20 ms.
4. **Garmin: message limits and battery** for a ping every 30 s and a grid about every 6 s over an hour. If that is too much, raise `RemoteNudgePlanner.Config.gridTolerance` and `minInterval`.
5. **False alarms with real jitter.** Run ten steady minutes with v2 and count `controller.stats`
   (`cadenceChanges`, `gapRestarts`, `walkBreaks`, `fitRestarts`). The simulator says none with a clean sensor and about two per ten minutes at 40 ms.
6. **A real hill, a real surge, a real walk break, a real traffic light.** Does `reason` say the right thing, and how long until the lock is back? The simulator's walker is tidy (115 steps a minute, same sensor noise); a real walk has weaker impacts, so check the detector's `minimumPeak` still sees them. If it sees nothing, v2 treats the walk as a stop, which is also fine.
7. **Listen to letting go.** When lock is dropped the rate glides to 1.0 at 3% per second. After a surge that can be a 1-2% change in under a second. Can you hear it? If yes, lower `SyncLimits.maxSlewPerSecond`.
8. **Listen to the long way round** (music mode, song tempo 2% or more off the cadence): the beat slides a whole step over 4-6 s. It is inside every limit, but nobody has heard it yet.
9. **Feel the jump** (grid mode with `initialJump: true`): one move of up to half a beat about 1.6 s after starting to run, and once after each stop.
10. **Wrist that feels every other step** together with the walk test: v2 says "walk" below 130 strikes a minute only when the beat is also more than 10% away. Unit-tested on made-up numbers only.

## Known limits, said plainly

- Music mode is not much faster to lock than v1 in ordinary conditions. The big wins are the grid jump, the noisy-sensor cases, the give-up band and the events.
- At 40 ms of sensor jitter v2 starts over for nothing about twice in ten minutes, and its surge handling is barely better than v1's.
- A slow hill is followed to the 3% limit before being let go.
- Within 0.1% of the ±3% limit the outcome is luck (but always one or the other).
- After a cadence change the lock is dropped for at least about 4 s even if the new cadence is reachable.
- The Garmin scheme is proven only against a pretend watch and a pretend link whose two directions are equally fast. On the real thing it will probably refuse to send until `minOneWayLatency` is measured and set.
- `FootfallPhaseTracker` can still settle on a wrong step time (v1 code, not changed). v2 catches it from outside within a few seconds; v1 does not.
