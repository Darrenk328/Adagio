# Strava integration

Status as of 2026-10-04: built. Connecting and uploading need a real Strava account test.

## What Adagio does

| Run recorded with | How it reaches Strava | Credit |
|---|---|---|
| **Garmin** (Adagio Connect IQ app) | Garmin Connect's own Strava sync. Adagio never uploads Garmin runs, so there are no duplicates. | Whatever Garmin's sync sends. The "Run with Adagio" title may not survive (unconfirmed). |
| **Apple Watch / iPhone / no cadence source** with phone GPS | Adagio uploads a TCX file through Strava's upload API | Name "Run with Adagio". The description starts "Recorded with Adagio 🎵" (the backend guarantees this line). |
| No GPS route (treadmill), or recorded before 2026-10-04 | Not uploaded. The summary explains why. | — |

- **Upload:** an **Upload to Strava** button on the summary. Settings has an optional **Auto-upload runs** toggle, **off by default**.
- **Which route:** the phone's GPS route, with a timestamp and altitude per point. The Apple Watch's own route is saved to Apple Health and Fitness only.
- **Duplicates:**
  - Before uploading, the backend checks for an existing activity on the athlete's Strava account starting within 2 minutes. If there is one, it links that activity instead of uploading.
  - A "duplicate of activity N" error from Strava is treated the same way.
  - `external_id = adagio-<workoutId>`, so retries can't double-upload.
- **Secrets:**
  - `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` are read only from the backend environment (`backend/.env` locally, Render's Environment settings in production). They are never sent to the app or logged.
  - Athlete tokens live in the phone's SecureStore.

## Flow

1. Settings → **Connect with Strava** opens `GET /strava/connect?state=…` in an in-app auth session (ASWebAuthenticationSession). That redirects to Strava's consent page with scopes `activity:write,activity:read_all`.
2. Strava redirects to `https://adagio-darren.onrender.com/strava/callback` (the callback domain). The backend exchanges the code using the client secret, then redirects to `adagio://strava-auth#access_token=…`. Only the in-app auth session receives this URL.
3. The app checks `state` and stores the tokens. It refreshes through `POST /strava/refresh`.
4. Upload: `POST /strava/upload` (Bearer athlete token) with the route and cadence samples. The backend builds a gzipped TCX file and sends it to `POST /uploads`. Then `GET /strava/uploads/:id` is polled until done.
5. Disconnect: `POST /strava/deauthorize`, then the tokens are deleted on the phone.

Code: `backend/src/routes/strava.js`, `backend/src/services/stravaApi.js`, `backend/src/services/tcx.js`, `mobile/src/strava/StravaContext.tsx`, `mobile/src/api/strava.ts`.

## Research findings (official Strava sources, checked 2026-10-04)

**App credit on uploaded activities**
- Strava documents no "via <app name>" label for API uploads. Nothing official says the uploading app's name is shown.
- Strava reads a device name from the file (TCX `<Creator><Name>`, which we set to "Adagio"). It shows that name only for devices on its known list. Getting "Adagio" listed means submitting Strava's device-mapping form.
- **So the name and description are the credit we control.** Every upload carries "Recorded with Adagio".
- The athlete's My Apps settings presumably list the app under its registered name (inferred).

**Access and limits** (API Policy effective 2026-06-01)
- A Strava subscription is required to run an API app. It became required for existing apps on 2026-06-30.
- New apps can connect **1 athlete**. You can raise that to **10** yourself in the API settings dashboard.
- More than 10 needs a Developer Program review: screenshots of the Connect button and of every place Strava data appears, brand compliance, and a GDPR-ready privacy policy. Strava only raises limits for apps approaching capacity, and there's no review-time commitment.
- Rate limits: 200 requests per 15 min and 2,000 per day by default (read calls 100 / 1,000). They double after the self-upgrade to 10 athletes.

**Data rules**
- Strava data may only be shown to the athlete who owns it.
- Cached Strava data can be kept for 7 days at most.
- Deleted data must be removed within 48 hours. On revocation, remove everything within 30 days.
- No AI/ML use of Strava data.
- Uploads are expressly allowed.

**Brand**
- Use the official "Connect with Strava" button (48 px tall @1x) linking to Strava OAuth.
- "Powered by Strava" may appear, but no more prominently than Adagio's own branding.
- Links back to Strava read **"View on Strava"** (bold / #FC5200).
- "Strava" must not appear in the app's name.

**Uploads**
- `POST /uploads` takes `file` and `data_type` (fit, tcx or gpx, each optionally gz), plus optional `name`, `description`, `sport_type` and `external_id`. It needs `activity:write`.
- Mean processing time is under 2 s. Poll at most once per second.

**Duplicates**
- Strava doesn't allow duplicate activities. Its exact matching rule is undocumented; community reports point to start time.
- Strava's Apple Health sync imports only Apple's own Workout-app workouts. Adagio's HealthKit workouts never sync from Health to Strava.

**TCX**
- Strava reads time, position, altitude, distance, heart rate, and `RunCadence` (per-leg, so steps/min ÷ 2).
- It uses the file's elevation only for devices known to have a barometer; otherwise it recomputes elevation.

**Coming in 2027**
- New API base `api-v3.strava.com`, with tokens sent in headers only.
- `POST /oauth/revoke` replaces `/oauth/deauthorize` on 2027-06-01.
- `STRAVA_API_BASE` and `STRAVA_OAUTH_BASE` in `stravaApi.js` are env-overridable for this.

## Open items

- [ ] **First real test:** connect your Strava account in Settings, record a short GPS run, tap Upload. Check:
  - the cadence shows as steps/min, not halved,
  - the description and name,
  - what device name Strava shows.
- [ ] Raise the app's athlete capacity to 10 (Strava API settings) for Rayan and testers.
- [ ] Before more than 10 users: write and host a privacy policy, then submit the Developer Program review.
- [ ] Optional: Strava device-mapping request so "Adagio" shows as the device.
- [ ] Not built, outside the approved limits: heart rate from the Apple Watch in uploads (needs a Watch app change), and adding credit to Garmin-synced activities.
