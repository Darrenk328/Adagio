# Overnight progress (read this first after a restart)

Plan: `~/Downloads/OVERNIGHT.md` (copied to `docs/overnight/OVERNIGHT.md`). Report: `~/Developer/Adagio-OVERNIGHT-REPORT.md`.
Started 2026-11-16 22:58 (local). `overnight-start` tag = main @ 80aa42b. Nothing pushed, main untouched.

## Worktrees
- `~/Developer/Adagio-1.2` → `release/1.2` (from main)

## Done
- Setup: tag, release/1.2 worktree, deps installed (npm, pods, backend), local .env + Garmin keys copied (gitignored), version 1.2.0 (1).

- 1.2-A iOS 15 minimum: done, committed.
- 1.2-F (README, .env.example, secrets scan): done by a helper agent, merged (e851a0c). STATUS row still to fill in.
- 1.2-B so far: `mobile/modules/adagio-core` (BeatSchedule, BeatLookahead, BeatMath; 18 tests pass with `swift test`), committed.

- 1.2-B beat clock: done and committed (iPhone runner, Watch follow, Garmin fixes, nudge, tap sheet, indicator, notes, checklist B1–B12). Still to do for B: the alt branch `alt/1.2/beat-offset/auto-onset` once the beat-detect agent reports.
- BLE agent finished: `wip/1.3/ble-sensors` @ a2df1f8 (57 tests; native module uncompiled).

## Next
- 1.2-C launch screen + intro (3 alts), 1.2-D UI polish (2 alts), 1.2-E VoiceOver. Metro for 1.2 runs on port 8081 from `~/Developer/Adagio-1.2/mobile` (start with `npx expo start --port 8081 < /dev/null`, NOT with CI=1); simulator iPhone 17 = 09E752BF-96AF-4C01-B5BA-CC96F50DF96B.

## Helper agents started 23:15 (pure logic for 1.3; each in its own worktree, branching from release/1.2)
Shared rules file: scratchpad `agent-preamble.md`. Each writes `docs/overnight/notes/<task>.md`. Merge their branches into release/1.3 when 1.3 starts.
| Task | Worktree | Branch(es) |
|---|---|---|
| Beat detection | `~/Developer/Adagio-wt-beatdetect` | `alt/1.3/beat-detect/onset-autocorr`, `alt/1.3/beat-detect/library` |
| Footfall sync | `~/Developer/Adagio-wt-footfall` | `wip/1.3/footfall-core`, `alt/1.3/footfall/pll`, `alt/1.3/footfall/snap`, `wip/1.3/footfall-recommended` |
| BLE sensors (RSC/CSC parsers + native module, uncompiled) | `~/Developer/Adagio-wt-ble` | `wip/1.3/ble-sensors` |
| Playlist import logic + backend routes + Jest setup | `~/Developer/Adagio-wt-playlist` | `wip/1.3/playlist-import-logic` |
Note: the playlist agent owns the Jest setup for `mobile/` (`npm test`, `npm run typecheck`). Don't add Jest separately on release/1.2.

## Disk space (important)
At 23:35 the disk filled up (460 GB disk, only ~0.1 GB free; it was nearly full before tonight). Bash stopped working until I emptied a log with the Write tool. Freed 8.7 GB by deleting my own old build caches in `~/Developer/Adagio/mobile/ios/build/` (archive-dd, device-rdbg, device-debug, sim, watchcheck, watchsim). Kept: `archive/` (uploaded builds) and `device/` (the Spotify tester build).
Rule for the rest of the night: after finishing a release, delete `mobile/ios/build/sim/Build/Intermediates.noindex` in that worktree (keep `Products`), and delete finished agents' `.build` folders. Check `df -h /System/Volumes/Data` before each native build (needs ~5 GB).
- Playlist agent finished: `wip/1.3/playlist-import-logic` @ fe15a9f (189 Jest + 48 backend tests; owns Jest setup).
- 1.2-C done (launch screen + intro, 3 alts). Now on 1.2-D: writing `mobile/src/theme/design.ts` + `components/CadenceHero.tsx`.

## 1.2 FINISHED 23:55 (release/1.2). All agents finished.
- Footfall agent: merge `wip/1.3/footfall-recommended` (= PLL, 3c40b69). Beat detect: merge `alt/1.3/beat-detect/onset-autocorr` (f2b05e8). BLE: `wip/1.3/ble-sensors` (a2df1f8). Playlist: `wip/1.3/playlist-import-logic` (fe15a9f).
- After adding files to a pod, run `LANG=en_US.UTF-8 pod install` before xcodebuild.
- Next: create release/1.3 worktree, merge the four branches, version 1.3.0, then 1.3-A..G.

## 1.3 started 23:57 (worktree ~/Developer/Adagio-1.3, branch release/1.3)
- Merged 4 agent branches cleanly; 109 swift + 189 jest + 48 backend tests pass; version 1.3.0; first native build running.
- 00:05 launched 3 UI/logic agents (rules in scratchpad agent-preamble.md, they symlink node_modules, no native builds):
  - `wip/1.3/structured-workouts` in ~/Developer/Adagio-wt-workouts (1.3-G)
  - `wip/1.3/bike-mode` (+ `alt/1.3/bike/rpm-1x`, `rpm-2x`) in ~/Developer/Adagio-wt-bike (1.3-F)
  - `wip/1.3/playlist-import-ui` in ~/Developer/Adagio-wt-importui (1.3-D screens; needs a CatalogResolver from me + a file picker `pickCsvFile`)
- I am building: `mobile/modules/local-music` (native: import via UIDocumentPicker, library JSON, BeatDetector analysis, AVAudioEngine+TimePitch player, footfall runner with CMMotionManager + PLLFootfallController), then JS: musicSource 'local', local matching, Sensors screen + 'bleSensor' cadence source (1.3-E), companion mode (1.3-C), then wire agents' screens.

## 1.3 FINISHED 00:12 (release/1.3 @ final verification commit). 110 swift / 550 jest / 48 backend pass; iPhone+Watch+Garmin build.
- All 1.3 agent branches merged. Notes in docs/overnight/1.3/ and docs/overnight/notes/.
- Simulator test tracks live in the iPhone 17 sim's app container (LocalMusic/T164.m4a, T86.m4a).
- Demo env flags: EXPO_PUBLIC_DEMO_RUN / DEMO_LOCAL / DEMO_SENSORS / DEMO_IMPORT (dev only).
- Next: release/2.0 worktree from release/1.3. 2.0-A accounts (3 alts), B training plans, C UI redesign (2 alts), D footfall v2, E bike out of beta, F stubs.

## 2.0 started 00:15 (worktree ~/Developer/Adagio-2.0, branch release/2.0)
Agents launched 00:20 (base release/2.0, symlink ~/Developer/Adagio-2.0/mobile/node_modules):
| Task | Worktree | Branches |
|---|---|---|
| Accounts client + 3 alts | ~/Developer/Adagio-wt-accounts | `wip/2.0/accounts-client`, `alt/2.0/auth/{supabase,firebase,own-backend}` |
| Account server + local-first sync | ~/Developer/Adagio-wt-sync | `wip/2.0/own-backend-and-sync` |
| Training plans | ~/Developer/Adagio-wt-plans | `wip/2.0/training-plans` |
| Analysis + live coaching | ~/Developer/Adagio-wt-analysis | `wip/2.0/analysis-and-coaching` |
| Footfall v2 (Swift) | ~/Developer/Adagio-wt-footfall2 | `wip/2.0/footfall-v2` |
New accounts code lives in `mobile/src/account/` (NOT `auth/`, which is the music service).
Lead (me): 2.0-C redesign (2 alts calm/energetic), 2.0-E bike out of beta, native Sign in with Apple module (no entitlement on release: it would break device signing until the account holder enables the capability), 2.0-F stubs in DECISIONS, wiring.

## 2.0 FINISHED 02:00 (release/2.0). ALL THREE RELEASES DONE.
- All five 2.0 agent branches merged and wired. Alternatives: `alt/2.0/ui/{calm,energetic}`, `alt/2.0/auth/{supabase,firebase,own-backend}`.
- After the features: three rounds of read-only review by fresh agents (beat clock, music player and sensors, live-run code, account server, accessibility, playlist import, workouts, plans, analysis, then re-checks of the fixes). About 70 confirmed problems fixed across the three releases; fixes were made on the earliest release they apply to and merged forward (1.2 → 1.3 → 2.0).
- Final numbers. 1.2: 19 Swift tests, builds, Garmin compiles. 1.3: 111 Swift / 565 Jest / 64 backend, builds. 2.0: 146 Swift / 1,229 Jest / 206 backend, builds.
- Nothing pushed. `main` == `overnight-start`. Morning report: `~/Developer/Adagio-OVERNIGHT-REPORT.md`.
