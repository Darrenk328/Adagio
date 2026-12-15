# 2.0 "The platform" — status

✅ on release · 🟡 on release, needs device check · 🔴 on wip branch · ⏭ skipped / left as a plan

2.0 is **prototype quality**: it works in the simulator, the logic is tested, the structure is clean, but it is not ready for the App Store. Everything below is on `release/2.0` unless it says otherwise.

| Feature | Status | Notes |
|---|---|---|
| 2.0-A Accounts | 🟡 built, **switched off** | Welcome, sign in, sign up, forgot password, profile, delete account, "Continue without an account". No account service exists, so a normal build shows none of it; `EXPO_PUBLIC_DEMO_ACCOUNTS=1` (dev) shows it on a labelled mock (`screens/account-welcome.png`). Three service adapters on `alt/2.0/auth/*`. Needs the account holder to create a service account before it can be real. |
| 2.0-A Sign in with Apple | 🟡 compiles, off | Native module written and plugged in. Button stays hidden until the capability is enabled in the Apple Developer account (the entitlement is deliberately not added). Never run against Apple. |
| 2.0-A Own account + sync server | 🟡 tested, off | 120 server tests. Answers "not configured" without a database and secrets. Needs an adult security review. Not deployed. |
| 2.0-A Local-first sync | 🟡 written, **not connected** | `mobile/src/sync/` is written and tested (121 tests) but the app does not use it yet (`SYNC_ENABLED = false`, provider not mounted). Connecting it needs an account service first. |
| 2.0-B Training plans | 🟡 | Plan tab, plan picker (Cadence Builder, 5K, 10K, half), week and month views, today's session on Home, runs tick sessions off. Checked in the simulator (`screens/calm-plan.png`). **Not reviewed by a coach.** |
| 2.0-B Run analysis + trends | 🟡 | Cadence chart, time in zone and drift on the summary; History › Trends. Checked in the simulator with made-up runs (`screens/calm-run-analysis.png`, `calm-trends.png`). |
| 2.0-B Smart live coaching | 🟡 | Quiet first minute, no nagging, optional heart-rate ceiling from a Bluetooth strap. Rules are tested; never heard on a run. |
| 2.0-C Redesign | ✅ / 🟡 | New Home, History, Plan tab, first-run intro, shared design tokens. Two looks on `alt/2.0/ui/calm` (picked) and `alt/2.0/ui/energetic`. Checked at the largest text size in the simulator; needs a look on a real phone. |
| 2.0-D Footfall sync v2 | 🟡 experimental, off by default | The v2 controller drives both the music and the beat. In simulation: locks a little faster than v1, gives up cleanly when the tempo is out of reach, recognises walk breaks and stops and re-locks (35 new tests, 146 Swift tests in all). **Garmin:** the phone side of footfall haptics is written and tested (`RemoteBeatSync.swift`); the watch was not changed, and the design needs link-delay measurements on a real watch first (`docs/overnight/notes/footfall-v2.md`). Never tried on a moving person. |
| 2.0-E Bike out of beta | 🟡 | Coasting-aware cues, five cycling workouts, Strava ride upload (server side, not deployed). Needs a crank sensor. |
| Workout engine | 🟡 | Distance-based steps, "easy" steps with no cues, tolerance per step. |
| 2.0-F YouTube signed-in import, Amazon via an aggregator, COROS API | ⏭ | Plans only, in `DECISIONS.md`. Each needs an approval or an account we don't have. |

## Tests and builds (final, 02:00)
- App: typecheck clean, **1,229** Jest tests pass.
- Swift (beat clock, beat detection, footfall, sensors): **146** pass.
- Backend: **206** pass; it starts, `/health` answers, account routes answer "not configured".
- iPhone + Watch build for the simulator: succeeds. The app launches and every changed screen was opened (screenshots in `screens/`).
- Garmin: compiles (its only change tonight came from 1.2).
- Not run: anything on a real phone or watch.

## Known gaps
- Accounts and sync cannot be real until the account holder creates a service account (see `ALTERNATIVES.md`).
- Training plans need a coach's eye before anyone follows them.
- Heart rate comes from Bluetooth straps only (not the Apple Watch or Garmin).
- Coaching follows cadence or pace, not both at once.
- The goal race in a plan is a marked rest day, not a session.
- After a phone call, local music does not restart by itself.
