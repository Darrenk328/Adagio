# 1.2 alternatives

Each option is a branch; the recommended one is also on `release/1.2`. To try one: `cd ~/Developer/Adagio-1.2 && git checkout <branch>` (then `git checkout release/1.2` to go back).

## Launch intro (1.2-C)

All three start from the same launch screen (logo centred on white, or black in dark mode), last about one second, can be skipped with a tap, and don't play at all with Reduce Motion on. Each variant is one file: `mobile/src/intro/IntroAnimation.tsx`.

| Option | Branch | What it is | For | Against |
|---|---|---|---|---|
| **Pulse ring** (my pick, on release) | `alt/1.2/launch-screen/pulse-ring` | Three rings pulse out from the logo at 170 beats a minute. ![](screens/intro-pulse-ring.png) | Says "cadence beat" straight away; matches Pulse Mode's name; calm; the cheapest to draw | The plainest of the three |
| Waveform | `alt/1.2/launch-screen/waveform` | Sound bars either side of the logo bounce, then settle flat. ![](screens/intro-waveform.png) | Looks the most polished; says "music" | Says music more than running; busier |
| Footsteps | `alt/1.2/launch-screen/footsteps` | Footprints walk in from the left, one per beat, to the logo. ![](screens/intro-footsteps.png) | Says "running" most clearly | The small footprint icons look a bit clip-art next to the logo; only on one side |

**Why pulse ring:** it is the one that is about cadence, which is what Adagio is. Waveform is a close second if you'd rather lead with music.

**To try one:** `cd ~/Developer/Adagio-1.2 && git checkout alt/1.2/launch-screen/waveform`, reload the app (Metro picks up the change; no rebuild needed), then `git checkout release/1.2` to go back.

**App icon ideas (not changed, only ideas):** a dark-mode icon variant (white note on near-black with lime lines) and a tinted variant for iOS 18+ icon tinting; both would reuse the same shapes.

## Run screen (1.2-D)

Both show the same things (live cadence, target, where you are against it in words and an arrow) and read the same in VoiceOver. Each is one component: `mobile/src/components/CadenceHero.tsx`. With Pulse Mode's Screen colours on, the full-colour Pulse panel is shown instead of either.

| Option | Branch | What it is | For | Against |
|---|---|---|---|---|
| **Big number** (my pick, on release) | `alt/1.2/run-screen/big-number` | The cadence at 104pt with one status line. ![](screens/run-big-number.png) | Fastest to read mid-stride and at arm's length; least to go wrong at Larger Text; leaves more room below | Shows how far off you are only as a number |
| Gauge | `alt/1.2/run-screen/gauge` | A half-circle dial: green ticks are the target zone, the needle is you. ![](screens/run-gauge.png) | You see how far off and which way without reading; looks more like a sports instrument | Smaller number (72pt); taller card; the needle is one more moving thing (it stands still with Reduce Motion) |

**Why big number:** on a run you glance for half a second, and a huge number wins that. The gauge is the better-looking one, and a good candidate for the 2.0 redesign or as a setting.

**To try:** `cd ~/Developer/Adagio-1.2 && git checkout alt/1.2/run-screen/gauge`, reload, then `git checkout release/1.2`.

**To see either with numbers in the simulator** (which has no watch): start Metro with `EXPO_PUBLIC_DEMO_RUN=1 npx expo start --clear`. That development-only switch feeds a made-up cadence to the run screen. It does nothing in a release build.

## Finding a song's beat offset (1.2-B)

The beat clock knows a song's *tempo*. To land on the song's beats it also needs to know *where* the beats are.

| Option | Branch | What it is | For | Against |
|---|---|---|---|---|
| **Tap to align** (my pick, on release) | `alt/1.2/beat-offset/tap-to-align` | You tap along 4+ times; the beat shifts to your taps | Works with every music source, including Apple Music and other apps' music; simple; you are the judge of "in time" | Needs doing by hand, again for each song |
| Automatic onset detection | `alt/1.2/beat-offset/auto-onset` | The app analyses the audio and finds tempo and first beat itself (`PulseFeedback.analyseBeatOffset(fileUrl)`) | No effort; very accurate on test tracks (tempo error 0.001%, first beat within 2 ms, 7 ms to analyse 90 s) | **Only works on audio files the app can read.** Apple Music and every streaming app are protected, so in 1.2 there is nothing to feed it. Never run on a real song yet |

**Why tap to align for 1.2:** 1.2 has no local music, so the automatic one has no audio it is allowed to read. It becomes the right default in 1.3 for local files (it is the same detector 1.3 uses), with tap-to-align staying for Apple Music and companion mode. The branch builds (iPhone + Watch) and the function is in place, but nothing calls it yet.

