# Publishing Adagio on the App Store: step-by-step guide

This guide is for the Apple Developer account holder. Apple needs the
account holder to create the app, agree to Apple's terms and submit it. Darren has prepared everything else: the app, its icons, screenshots and all the
text to paste in.

**Time needed:** about 1 hour spread over a few days.
- Steps 1–4 take about 20 minutes.
- After the upload, Apple processes the build (about 30 minutes).
- Testing on our phones takes a few days.
- Steps 8–12 take about 30 minutes.
- Apple's review usually takes 1–2 days.

**What you need:**
- The Apple ID that holds the Apple Developer Program membership (team `7PAD4V6565`).
- A phone number and email address for Apple's review team, in case they have a question.
- The Mac with the Adagio project. All the text to paste lives in
  `docs/app-store-listing.md`, called **"the listing"** below.

Whenever a step says **"paste from the listing"**, open that file and copy the matching part.

---

## Step 1: Sign in and accept agreements

1. Go to **[appstoreconnect.apple.com](https://appstoreconnect.apple.com)** and sign in with
   the developer Apple ID.
2. If a banner at the top asks you to review or accept an agreement, open it and accept.
   Apple blocks uploads until the latest agreement is accepted.
3. Adagio is **free**, so you **don't** need the Paid Apps agreement, banking or tax forms.
   Skip anything about payments.

## Step 2: EU "trader" status (one time)

The EU's Digital Services Act requires App Store Connect to ask whether the developer is a
"trader".

1. Click **Business** on the App Store Connect home page.
2. Find **Digital Services Act / Trader status**, then choose an answer:
   - **Not a trader** is usual for an individual offering a free hobby app with no income.
     The app can still be offered in the EU.
   - **Trader** means your address, phone number and email are shown publicly on the EU
     App Store.
3. If unsure, choose **Not a trader**. You can also leave out EU countries in Step 9.

## Step 3: Create the app record

1. Click **Apps**, then the **+** button (top left), then **New App**.
2. Fill in:
   - **Platforms:** iOS. The Apple Watch app comes inside the iPhone app automatically, so
     don't tick anything else.
   - **Name:** `Adagio Running` ("Adagio" was taken). ✅ Done 2026-11-11. On the home screen
     the app is still called "Adagio": that name comes from the app itself, not this field.
   - **Primary Language:** English (U.S.)
   - **Bundle ID:** choose **`com.darrenkapturski.Adagio`** from the list.
     - Don't choose the ones ending in `.watchkitapp`.
     - If `com.darrenkapturski.Adagio` isn't listed, tell Darren. It gets registered the first
       time the app is built for upload.
   - **SKU:** `adagio-ios-1` (a private reference; customers never see it).
   - **User Access:** Full Access.
3. Click **Create**.

## Step 4: Upload the app (Darren does this with you)

The app file is uploaded from the Mac. Choose one of these:

- **Option A: Darren and Claude upload it.**
  - The Mac's Xcode must be signed in to an Apple ID on the developer team. Check under
    Xcode › Settings › Accounts.
  - Say "go ahead" and Darren runs the upload. Nothing is uploaded without your OK.
- **Option B: you upload it in Xcode.**
  1. Open `mobile/ios/Adagio.xcworkspace`.
  2. At the top, choose the scheme **Adagio** and the device **Any iOS Device (arm64)**.
  3. Click **Product › Archive** and wait a few minutes.
  4. When the Organizer window opens, click **Distribute App**, then **App Store Connect**,
     then **Upload**.

**Before either option**, Darren checks that the Spotify tester setting is off: the file
`mobile/.env.local` must not contain `EXPO_PUBLIC_ENABLE_SPOTIFY=1`. A build uploaded with it
on would show a Spotify button that the public can't use.

Apple emails you when the build has finished processing, usually within 30 minutes. The app
already declares that it only uses standard encryption, so there are no export questions.

## Step 5: Test with TestFlight (recommended)

TestFlight lets us test the exact App Store version on our phones before the public sees it.

1. In the app, open the **TestFlight** tab. Build **1.0.0 (1)** appears there after processing.
2. Add testers:
   - **Internal testing** (instant) works for anyone already listed under
     **Users and Access**: click **+** next to Internal Testing, create a group, and add them.
   - **External testing** works for anyone else, such as Rayan:
     1. Click **+** next to External Testing and create a group named "Family".
     2. Add their email addresses, then add build 1.
     3. Apple does a short beta review, usually within a day, the first time only.
3. Testers install the free **TestFlight** app from the App Store and accept the email invite.
4. We test runs for a few days. If something needs fixing, Darren uploads build 2 and it
   appears here the same way.

## Step 6: Garmin watch app (during TestFlight)

Darren's Garmin watch app is published separately on Garmin's Connect IQ Store, using the
Garmin developer account you already registered. Follow
`docs/connect-iq-store-listing.md`, "Steps for the account holder", from step 4. Garmin's review takes
up to 3 days, so start it while we test.

## Step 7: Confirm the app is ready

Wait for Darren to confirm that testing went well before continuing.

## Step 8: App Information

In the left column, under **General**, click **App Information**:

| Field | What to enter |
|---|---|
| Subtitle | `Music matched to your stride` |
| Category | Primary: **Health & Fitness**. Secondary: **Music** |
| Content Rights | Click **Set Up Content Rights**. Answer **Yes, it contains, shows or accesses third-party content**, then tick **I have the necessary rights**. Adagio plays the user's own Apple Music through Apple's music service. |
| Age Rating | Click **Set Up Age Rating** (see below) |

**Age rating questionnaire:**
- Adagio has no violence, mature themes, gambling, user-generated content, chat, web
  browsing, ads or in-app purchases, so answer **None / No** to those.
- If it asks about **health, wellness or medical topics**: Adagio gives running coaching
  (steps per minute, pace) but **no medical information or treatment advice**. Answer on that
  basis.
- Apple calculates the rating itself; we expect **4+**.

Click **Save** (top right).

## Step 9: Pricing and Availability

1. Click **Pricing and Availability** in the left column.
2. **Price:** choose **Free** (USD 0.00).
3. **Availability:** all countries is fine. If you chose not to fill in EU trader status, you
   can leave out EU countries here.
4. Click **Save**.

## Step 10: App Privacy

1. Click **App Privacy** in the left column.
2. **Privacy Policy URL:** `https://adagio-darren.onrender.com/privacy`
3. Click **Get Started** and answer using the listing's **"App Privacy"** section.
   - In short: **Yes**, data is collected.
   - **Precise Location**, **Fitness** and **Other Data** are used only for App Functionality.
   - None of it is used for tracking.
   - Location and Fitness are linked to the user only because they go to the user's own
     Strava account.
4. Click **Publish** when done.

## Step 11: The version page (1.0)

In the left column, under **iOS App**, click **1.0 Prepare for Submission**.

1. **Previews and Screenshots:**
   - **iPhone (6.9" Display):** drag in the six files from
     `mobile/store-assets/app-store/`, in order `1-…` to `6-…`. Smaller iPhone sizes reuse
     these automatically.
   - **Apple Watch:** drag in the Watch screenshots from `mobile/store-assets/app-store/watch/`.
2. **Promotional Text**, **Description**, **Keywords:** paste from the listing.
3. **Support URL:** `https://adagio-darren.onrender.com/support`. Leave **Marketing URL** empty.
4. **Version:** `1.0.0`. **Copyright:** `2026 Adagio`.
5. **Build:** click **Add Build** and choose **1.0.0 (1)**, or the newest build Darren tells you.
6. **App Review Information:**
   - **Sign-in required:** **untick** it. Adagio has no accounts.
   - **Contact information:** your name, phone number and email. Apple only uses these if a
     reviewer has a question.
   - **Notes:** paste the listing's **"Notes for App Review"** section.
7. **Version Release:** choose **Manually release this version**. Then you decide when it
   goes live after approval, ideally once Darren has the Garmin store link.
8. Click **Save**.

## Step 12: Submit for review

1. Click **Add for Review** (top right).
2. If App Store Connect lists anything still missing, it links straight to the field. Fill it
   in and try again.
3. Click **Submit to App Review**.

The status changes to **Waiting for Review**, then **In Review**. Apple usually finishes
within 1–2 days and emails you either way.

## If Apple rejects it

This is common for first apps and easy to fix:
1. Open the app in App Store Connect and read the message under **App Review**.
2. Forward the message to Darren, who fixes the issue (and uploads a new build if needed).
3. Reply to Apple there or click **Resubmit**.

## After approval

1. The status becomes **Pending Developer Release**. Click **Release This Version** when
   Darren is ready.
2. It appears on the App Store within a few hours. Send Darren the App Store link (the
   **View on App Store** link on the app's page) so it can be added to the Garmin listing.

## Things to keep safe

- The developer Apple ID and its two-factor device: every future update needs them.
- The Garmin signing key backup (`~/Documents/Adagio-Garmin-Signing-Key-BACKUP`). Without it,
  the Garmin app can never be updated.
- The Apple Developer Program renews yearly. If it lapses, the app disappears from the App
  Store until it's renewed.
