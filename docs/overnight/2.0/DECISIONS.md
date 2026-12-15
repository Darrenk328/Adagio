# 2.0 decisions

2.0 is prototype quality: working, tested where it is logic, clean structure, not store-ready. One entry per decision: what I chose, the other options, why, and how hard it is to change later. Helper agents' detailed notes are in `docs/overnight/notes/` (accounts, own-backend-and-sync, training-plans, analysis-and-coaching, footfall-v2).

## 2.0-C · Redesign
- **One switch for the whole look:** `mobile/src/theme/direction.ts` (`ACTIVE_DIRECTION`). Spacing, corners, type weights, card style, the Home hero and button shape all follow it through `design.ts` and the shared components in `components/ui`. Screens never check the direction themselves.
- **New Home:** one clear start button, this week's numbers, a grid of the other ways to run, the last three runs.
- **New History tab** (runs by month). **Guide** is no longer a tab; it opens from Home and Settings. Tabs are now Home · Plan · Workout · History · Settings.
- **Settings** uses the shared card and label styles.
- *How hard to change later:* easy; that was the point of the switch.

## 2.0-E · Bike mode out of beta
- Cues are **coasting-aware**: none while freewheeling or stopped, none for the first 5 seconds back on the pedals, RPM smoothed over 5 readings.
- **Five cycling workouts** (Spin-ups, Steady Spin, Cadence Ladder, Low and High, Long Easy Ride), cadence-based, 50–120 rpm.
- **Strava ride upload: yes.** The existing upload code took it cleanly: the server now writes a ride as `Biking` with crank RPM (not halved like run cadence) and uploads it as a Ride. 5 new server tests. Not deployed.
- Still running-only: pace targets, the Garmin and Apple Watch apps (bike cadence comes from a crank sensor only).

## 2.0-A · Accounts and sync
- **Accounts are built but switched off.** `release/2.0` has no account service, so a normal build shows no account screens at all and behaves exactly as before. Reason: a service account must be created by the account holder, and showing "create an account" screens backed by a demo would mislead people.
- **To see the screens:** start Metro with `EXPO_PUBLIC_DEMO_ACCOUNTS=1` (development builds only). That uses a MOCK that keeps accounts on the phone and says so on screen ("Demo accounts").
- **Flow when on:** first-run intro → Welcome (Sign in with Apple, email, or **Continue without an account**) → the music choice → the app. Settings gets an **Account** row (profile, sign out, delete account).
- **Nothing ever requires an account.** Only sync and backup would use one.
- **Signing out or deleting an account never removes runs from the phone.**
- **Which service:** three adapters exist; see `ALTERNATIVES.md`. Recommended: Supabase.
- **Sign in with Apple:** a native module is written, compiles, and is plugged into the account screens, with the nonce handled properly. **The entitlement is NOT added**, because adding it before the capability is enabled in the Apple Developer account breaks signing for every device build. One constant (`APPLE_SIGN_IN_CAPABILITY_ENABLED` in `account/appleNative.ts`) turns the button on once the account holder has enabled it. Google sign-in is not built.
- **Our own account and sync server** is written and tested (`backend/src/routes/account.js`, `sync.js`; 120 tests) but answers "not configured" until a database and secrets exist. It has not had an adult security review and must not be switched on without one.
- **Sync** (`mobile/src/sync/`) is local-first: the phone's copy is the truth, changes queue up offline and merge later. It is written and tested but **not connected to the app** (`SYNC_ENABLED = false`, provider not mounted). Open question for you and the account holder: should GPS routes sync at all?
- **Dependencies added:** none.
- *How hard to change later:* the service is one line; the screens don't know which one is behind them.

## 2.0-B · Training plans
- **Plan tab** (new, second tab): your plan's weeks and sessions, or the plan picker. **Home** shows today's session, or "Find a plan".
- **Plans:** Cadence Builder (4–6 weeks), 5K (run/walk for beginners, or 6 weeks), 10K, half marathon; beginner and intermediate; 2–5 days a week. All measured in minutes and coached by cadence.
- **A finished run ticks off today's session** if it is on the same day and at least half the planned time.
- **Walk breaks have no cadence cues:** the workout engine now understands "easy" steps (no target), steps measured by distance, and a tolerance per step.
- **The plans have not been reviewed by a coach.** They follow common rules (small weekly increases, a lighter week every fourth, a taper) and carry a "not medical advice" note, but a coach should read them before anyone trains by them.
- The goal race itself is not a session; the last day is a rest day marked "Goal day".

## 2.0-B · Run analysis, trends and live coaching
- **Summary screen:** cadence over time with the target zone, time in / above / below zone, and drift across the run.
- **History › Trends:** eight weeks of cadence, time in zone, minutes and run count, personal bests, and up to three plain-English findings. Noise thresholds stop it reading meaning into small wobbles.
- **Smart cues (Settings › Coaching, on by default):** no cues in the first minute, each cue at most twice until you are back in range, at least 25 seconds apart. Switching it off gives the 1.x behaviour. *Why on by default:* it is the 2.0 behaviour to judge. *Risk:* every threshold is a first guess and none has been felt on a real run.
- **Heart-rate ceiling (optional):** with a Bluetooth strap, "ease off" above a number you type, and "speed up" cues are held back while you are over it. I chose one number you pick over zones worked out from age: it asks for less personal data and makes no medical-sounding claim. The zone maths (`coaching/zones.ts`) exists and is tested if you want zones later.
- **Not built:** heart rate from the Apple Watch or Garmin (native work; needs real watches). Coaching still follows cadence **or** pace, not both at once, as in 1.x.

## 2.0-F · Left as plans (not built)

### Signed-in YouTube library import
- **What it would add:** pick from *your own* YouTube Music playlists (including private ones) instead of pasting a public link.
- **Why not built:** it needs Google sign-in with a YouTube scope. Google classes those as "sensitive": the Google Cloud project (the account holder's) must pass brand verification, with a written reason per scope and a demo video. And adding Google sign-in means Sign in with Apple must be offered too.
- **Plan:** (1) account holder creates the Google Cloud project and OAuth consent screen; (2) request `youtube.readonly` only; (3) token stays on the phone, calls go straight to YouTube; (4) reuse the whole existing match pipeline: only the "where the titles come from" step is new; (5) same rules as today: titles never stored, YouTube branding and Terms link shown.
- **Effort after approval:** about 3–4 days. **Wait:** Google's review, 1–2 weeks or more.

### Amazon Music import through an aggregator (for example MusicAPI.com)
- **What it would add:** read an Amazon Music playlist directly, instead of the guided hand-off.
- **Why not built:** Amazon's own API is closed to new developers. An aggregator is a paid third-party service that asks users to sign in to Amazon through it. Its terms, its price, how it handles Amazon passwords, and whether Amazon permits it all need checking by an adult before any user's account goes through it.
- **Plan:** only if those checks pass: a server-side integration (the key must never be in the app), feeding the same match pipeline. Otherwise keep the hand-off screen, which is honest and free.
- **My view:** not worth it yet. The hand-off covers the need.

### COROS run import through their API
- **What it would add:** after a run recorded on a COROS watch, pull it into Adagio's history and analysis.
- **Why not built:** the COROS Partner API needs an application by a registered company with an established user base, and gives post-run data only (no live cadence; the Bluetooth footpod route in 1.3 is the live answer).
- **Plan:** (1) apply (form + email to api@coros.com) when Adagio qualifies; (2) OAuth connect in Settings, like Strava; (3) a webhook on the backend receives finished workouts; (4) parse the FIT file, **doubling the cadence** (FIT stores one foot); (5) show it in History with the same analysis.
- **Effort after approval:** about 5–6 days.

## Review pass (01:30)

Fresh reviewers read the live-run code, the switched-off account server and every new screen. Everything they confirmed is fixed on `release/2.0`:

- **Live run (9 fixes):** a distance step could get stuck with no GPS signal (treadmill); ground covered while paused counted towards a step; the step bar and the cues could disagree; a dropped heart-rate strap could block "speed up" cues for the rest of the run; easy steps still showed and sent a target.
- **Account server (off, never deployed):** no critical holes and the off switch is sound. One serious flaw fixed: someone could pre-claim another person's email through Sign in with Apple and later read that person's synced runs. Eight smaller fixes (limits, tokens, error handling). 190 server tests.
  - *A consequence to know:* an email is only trusted once a sign-in proves it. Password sign-up has no email check yet, so the first password reset (or first Apple/Google sign-in) on such an account clears its **server** copy of synced data. Runs on the phone are never touched and sync back up. **Do not offer password sign-up until email verification exists.** The checklist at the top of `backend/src/routes/account.js` lists what must be true before this is switched on. It still needs an adult's review.
- **Accessibility (all new screens):** results and errors are now announced by VoiceOver (they were silent on iPhone), nothing is read twice, units are spoken in full, the intro scrolls at the largest text size, long titles no longer break mid-word, and rows stack when text is large. None of this has been heard with VoiceOver on a real phone: check N1 and N8.
- **Footfall sync v2** is what `release/2.0` uses (music and beat). In simulation it locks slightly faster than v1, gives up cleanly when the tempo is out of reach, and handles walk breaks and stops. The Garmin version is designed and its phone side is written and tested, but nothing was changed on the watch (see `docs/overnight/notes/footfall-v2.md`).

## Second review pass (01:45)

- **Analysis:** easy steps (warm-up, walk breaks, recoveries) were being scored against a target, so a perfectly run interval session could read "24% in zone". They are now left out; a step's own tolerance is used; a step measured by distance is analysed over the time it really took.
- **Recording:** a perfectly steady cadence was saved as "no readings" (only *changes* were saved). Fixed: the steadiest running is no longer thrown away.
- **Plans:** a session was ticked by any run on the same day (even a bike ride, or the wrong day's session started late). Now only a run started from that session ticks it, and only if it lasted at least half the planned time. Other runs can still be ticked by hand with "Mark done".
- **Plan saving** is now one write at a time through a temporary file, and a plan file that can't be read is never overwritten.
- **Summary screen:** easy steps say "Easy", distance steps show metres.

**Sync (still not connected): design problems to fix before it is ever switched on.** One over-size record blocks all later syncing; a first sync that is interrupted could delete runs everywhere ("remove what's missing" is too eager); a plan syncs as one lump, so two devices can overwrite each other; "newest wins" trusts each phone's clock; runs made signed-out are adopted by whoever signs in first. Treat sync as a design sketch with tests, not a feature.

**Third check (02:00).** A reviewer re-read the second-pass fixes and found four more mistakes in mine (interval timing in the analysis; a damaged plan file could still be overwritten). Fixed, with tests. Lesson for reading this code: each round of review found real problems, including in the fixes, and none of it has run on a device. Expect more.
