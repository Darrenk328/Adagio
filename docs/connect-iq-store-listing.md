# Connect IQ Store: submission guide and listing text

Everything needed to publish the Adagio watch app. Fields marked **⟨TO FILL⟩** need an
answer before submitting.

**Status (2026-11-13):** ✅ Live on the Connect IQ Store: https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab. The iPhone app is live on the
App Store: https://apps.apple.com/us/app/adagio-running/id6833734454.

## Who publishes

Garmin's developer agreement requires the account holder to be **18 or older**, so a
**account holder registers the developer account, accepts the agreement, and is the developer of
record** (legally responsible for the listing). Darren can prepare and update the listing
with the account holder's permission while signed in to that account.

- **Publisher name shown on the store:** use **"Adagio"** as the developer/company display
  name if the profile allows a brand name. If Garmin requires a legal name, use the
  account holder's name. The listing text below never names a person, so it works either way.
- Set the same name on Render so the privacy and support pages match:
  Render → your Adagio service (adagio-darren) → **Environment** → `PUBLISHER_NAME` = that name, and
  `SUPPORT_EMAIL` = `adagiorunning.support@gmail.com` (both set on Render, 2026-10-04).

## Steps for the account holder (about 15 minutes, then up to 72 hours for review)

1. **Garmin account.** Sign in to (or create) a Garmin account at
   [connect.garmin.com](https://connect.garmin.com). This can be the account holder's existing account.
2. **Register as a developer.** Go to **[apps-developer.garmin.com](https://apps-developer.garmin.com)**
   and sign in with that account. Garmin moved the developer dashboard there in Nov 2025.
   - Fill in the developer profile: **display name** (see "Publisher name" above),
     **contact/support email** = `adagiorunning.support@gmail.com`, country.
   - Read and accept the **Connect IQ Developer Agreement**.
   - Garmin reviews the registration. Wait for the approval email.
3. **Free app, so no payment setup.** Skip merchant onboarding ($100/yr, only for paid apps)
   and EU trader verification (only for apps that take payments, tips or donations).
4. **Submit the app** (after Darren hands over the files):
   - Dashboard → **Submit an App** → upload `garmin-watch/bin/Adagio.iq`.
   - After it validates, fill in the fields from **Listing text** below and upload:
     - Store icon: `garmin-watch/store-assets/output/store-icon-500.png`
     - Hero image: `garmin-watch/store-assets/output/hero-1440x720.png`
     - Screenshots: `garmin-watch/store-assets/output/screenshot-*.jpg` (5)
   - Price: **Free**. Submit for review.
5. **Review:** Garmin says reviews finish within **72 hours** except around holidays. They email
   approval, or the specific reasons for a rejection, which can be fixed and resubmitted. While it's
   pending, the account owner can already preview and download the app.
6. **After approval:** send Darren the listing's store link (or its app ID) so the iPhone app can
   link straight to it.

**Updates later:** every update must use the same app ID (already in `manifest.xml`) and be
signed with the **same developer key** (`garmin-watch/keys/`, backed up in
`~/Documents/Adagio-Garmin-Signing-Key-BACKUP`). Garmin rejects an update signed with a
different key, and a lost key means the listing can never be updated.

## Listing text

**App name:** Adagio Running (matches the App Store name; "Adagio" was taken there). The watch's
own app list still shows "Adagio" (`resources/strings/strings.xml`).

**Type:** Device app (watch app). **Price:** Free.

**Category:** the closest fitness/running category in the dashboard ⟨check options⟩.

**Short description / tagline:**
> Live running cadence and pace, and a GPS run saved to Garmin Connect. Pairs with the Adagio Running iPhone app for music matched to your cadence.

**Description:**
> Adagio shows your running cadence (steps per minute) live on your wrist and records your run with GPS.
>
> ON THE WATCH
> • Live cadence in big, glanceable numbers
> • Pace in minutes per mile or per km
> • "Waiting for GPS" until your position is locked
> • Saves your run to Garmin Connect as "Run with Adagio", with GPS route, distance and pace. If Garmin Connect is linked to Strava, it's sent there too.
> • When you finish: Save, Discard or Resume. Runs under one minute are discarded automatically.
>
> WITH THE ADAGIO RUNNING IPHONE APP
> • Picks songs from your Apple Music playlists that match your target cadence (or run without music)
> • Shows your target cadence and target pace on the watch, in green when you're on target and red when you're off
> • Spoken coaching cues when you drift off target
> • Pulse Mode: vibration cues on the watch (two taps = speed up, one long buzz = slow down) and a full-screen colour change (blue = speed up, orange = slow down), so you can follow your cadence without sound
> • Start from your phone: the watch asks to open Adagio. End from your phone: the watch saves the run.
>
> REQUIREMENTS
> • A compatible Garmin watch, paired with the Garmin Connect app
> • For music, targets and coaching: the Adagio Running app for iPhone, available on the App Store: https://apps.apple.com/us/app/adagio-running/id6833734454
> • GPS features need an outdoor view of the sky
>
> PERMISSIONS
> • Location (GPS): records your route, distance and pace during a run
> • Fitness recording: saves your run to Garmin Connect
> • Communication: exchanges live cadence and targets with the Adagio Running iPhone app
>
> Support: adagiorunning.support@gmail.com · https://adagio-darren.onrender.com/support
> Privacy: https://adagio-darren.onrender.com/privacy

**What's new (1.0):** First release.

**Listing updated for the live iPhone app (2026-11-13):** the Requirements line now links the
App Store. Paste the new Description into the Connect IQ dashboard (editing the description
needs no new build).

**Privacy policy URL:** https://adagio-darren.onrender.com/privacy
**Support URL:** https://adagio-darren.onrender.com/support
**Support email:** adagiorunning.support@gmail.com

**Compatible devices** (all in `manifest.xml`, each checked in the Connect IQ simulator):
Forerunner 55, 165, 165 Music, 255, 255 Music, 255S, 255S Music, 265, 265S, 570 (42 / 47 mm), 955,
965, 970 · fēnix 7, 7S, 7X, 7 Pro · fēnix 8 (43 / 47 mm AMOLED, 47 mm Solar) · fēnix E ·
epix Pro (47 mm) · Venu 3, 3S, Venu 4 (41 / 45 mm), Venu X1 · vivoactive 5, 6.

## Decided: publish after the iPhone app is on TestFlight

The watch app works on its own, but its music, targets and coaching need the iPhone app, so it's
submitted once the iPhone app is on TestFlight. At that point, fill in the App Store / TestFlight
line in the description, run `store-assets/make_store_assets.sh` with the final logo, build
`bin/Adagio.iq`, and follow "Steps for the account holder" from step 4.
