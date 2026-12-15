# 1.3 alternatives

Each option is a branch; the recommended one is on `release/1.3`. Details and full numbers are in `docs/overnight/notes/`.

## Beat detection (1.3-A)
| Option | Branch | Result | For | Against |
|---|---|---|---|---|
| **Our own detector** (my pick, on release) | `alt/1.3/beat-detect/onset-autocorr` | 62 of 64 test tracks exactly right (the other 2 at double tempo, which matching accepts); tempo error 0.001%; first beat within 2 ms; 7 ms per 90 s | Gives beat *positions*, not just tempo; no dependency; fast; ours to tune | Only tested on generated tracks and two test files so far |
| A library | `alt/1.3/beat-detect/library` | Best candidate (`spfk-tempo`, MIT): 39 of 64 right, tempo only (no beats), needs iOS 16 and 11 other packages. Others are GPL/LGPL, which a closed-source App Store app can't use | — | Less accurate here, no beat positions, heavier |

## Footfall sync controller (1.3-B)
| Option | Branch | Result (simulation) | For | Against |
|---|---|---|---|---|
| **PLL: smooth speed changes** (my pick, on release) | `alt/1.3/footfall/pll` | Locks in about 5 s; holds 11–16 ms; never jumps | Music never lurches; steadier | A little slower to lock |
| Snap: wait, jump once, hold | `alt/1.3/footfall/snap` | Locks in about 3 s for the beat grid; holds 15–18 ms; re-jumps 4–12 times a minute | Faster first lock for haptics | Audible/feelable jumps; no advantage for music |

A blend (PLL plus one first jump for the beat grid) would probably be best of both; not built.

## Bike: what the music follows (1.3-F)
| Option | Branch | What it means at 85 rpm | For | Against |
|---|---|---|---|---|
| **2×: a beat per pedal stroke** (my pick, on release) | `alt/1.3/bike/rpm-2x` | 170 beats a minute | Same rule as running (a beat per foot); a 170 running playlist works as it is; a quicker beat is easier to lock to | Can feel busy above about 95 rpm |
| 1×: a beat per revolution | `alt/1.3/bike/rpm-1x` | 85 beats a minute | Calmer | A slow beat is harder to follow |

Both find nearly the same songs (the matcher already accepts half and double tempo); the choice is mostly how the beat feels. It is a setting either way (Settings › Cadence source › Bluetooth sensor › Bike).
