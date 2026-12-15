import { Router } from 'express';

// Public privacy policy and support pages (linked from the Connect IQ Store
// listing, Strava's app review and, later, the App Store). Contact details
// come from the host's environment so they can change without a deploy:
//   SUPPORT_EMAIL   e.g. the Adagio support address
//   PUBLISHER_NAME  the developer-of-record name shown in the stores
// Keep this text in sync with what the apps actually do.

const router = Router();
const EFFECTIVE_DATE = 'October 4, 2026';

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function contact() {
  const email = process.env.SUPPORT_EMAIL;
  return email
    ? `<a href="mailto:${esc(email)}">${esc(email)}</a>`
    : '<em>(support email not configured yet)</em>';
}

function publisher() {
  return esc(process.env.PUBLISHER_NAME || 'Adagio');
}

function page(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Adagio</title>
<style>
  body { font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1a1a1a; background: #fff; margin: 0; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { font-size: 30px; margin: 0 0 4px; } h2 { font-size: 19px; margin-top: 32px; }
  .muted { color: #6b6b6b; } a { color: #1a1a1a; }
  li { margin: 4px 0; }
</style></head>
<body><main>${body}</main></body></html>`;
}

router.get('/privacy', (_req, res) => {
  res.type('html').send(
    page(
      'Privacy Policy',
      `
<h1>Adagio Privacy Policy</h1>
<p class="muted">Effective ${EFFECTIVE_DATE}. Published by ${publisher()}.</p>

<p>Adagio matches music to your running cadence and coaches you during runs. It consists of an iPhone app,
a companion app for Garmin watches, an Apple Watch app, and a small server that looks up song tempos.
This policy explains what data those parts use and where it goes. Adagio has no ads, no analytics or
tracking SDKs, and never sells your data.</p>

<h2>Data that stays on your devices</h2>
<ul>
  <li><b>Workouts.</b> Workout summaries (duration, cadence readings, pace, distance, GPS route, songs played)
      are stored on your iPhone only. Deleting a workout in the app, or deleting the app, removes them.</li>
  <li><b>Location.</b> During a run the iPhone (and, for Apple Watch runs, the watch) uses GPS to record your
      route, distance and pace, including with the phone locked. Location is used only during workouts and is
      not sent to our server except as part of a Strava upload you start (see below).</li>
  <li><b>Health data.</b> With your permission Adagio reads and writes workout, step, distance and running-speed
      data in Apple Health to measure cadence and save your runs. Health data is not sent to our server, not used
      for advertising, and not shared with third parties.</li>
  <li><b>Sign-ins.</b> Spotify and Strava sign-in tokens are kept in your iPhone's secure storage.</li>
  <li><b>Notifications.</b> If you use Pulse Mode without a watch, Adagio shows coaching cues as notifications
      on your iPhone while it's locked. They're created on the phone during a workout; nothing is sent to our
      server or to a push service.</li>
</ul>

<h2>Garmin watch app</h2>
<ul>
  <li>The Adagio Connect IQ app records your run on the watch and saves it to your Garmin Connect account, where
      Garmin's own privacy policy applies. If you have linked Garmin Connect to other services (such as Strava),
      Garmin sends the run to them.</li>
  <li>While a workout is running, the watch sends cadence, speed and distance to the Adagio iPhone app over
      Bluetooth, and the iPhone sends your target back. The watch app does not send data to our server.</li>
  <li>The app uses the watch's location to record your route.</li>
</ul>

<h2>Our server</h2>
<ul>
  <li>To find song tempos, the iPhone app sends song titles, artist names and track IDs from the playlist you pick
      to our server, which looks them up with music-tempo services (GetSongBPM, TheAudioDB, ReccoBeats). Tempo
      results are cached by song, not by person.</li>
  <li>If you use Spotify, requests to Spotify (playlists, playback controls) pass through our server with your
      Spotify token. We don't store your token or your Spotify data.</li>
  <li>Like most web services, our hosting provider processes IP addresses to deliver requests, and we use them in
      memory for rate limiting. Server logs contain request counts and settings (such as the target cadence), not
      your playlists or location.</li>
</ul>

<h2>Strava (optional)</h2>
<ul>
  <li>If you connect Strava, uploading a run sends its GPS route, times, distance and cadence to Strava through our
      server, which builds the file and forwards it without storing it. To avoid duplicates, Adagio checks your own
      recent Strava activities around the run's start time.</li>
  <li>You can disconnect Strava in Adagio's Settings at any time, which revokes Adagio's access. Strava's privacy
      policy applies to data on Strava.</li>
</ul>

<h2>Spotify and Apple Music</h2>
<p>Adagio reads your playlists and controls playback through Spotify or Apple Music with your permission. Their own
privacy policies apply to your accounts with them.</p>

<h2>Your choices</h2>
<ul>
  <li>Location, Health, Bluetooth and Apple Music access can be turned off in iPhone Settings → Adagio.</li>
  <li>Workouts can be deleted in the app; uninstalling the app deletes all of its local data.</li>
  <li>Disconnect Strava in Settings; log out of Spotify in Settings.</li>
  <li>Adagio is not directed at children under 13.</li>
</ul>

<h2>Changes and contact</h2>
<p>If this policy changes, the effective date above will change. Questions or requests: ${contact()}.</p>
`,
    ),
  );
});

router.get('/support', (_req, res) => {
  res.type('html').send(
    page(
      'Support',
      `
<h1>Adagio Support</h1>
<p class="muted">Published by ${publisher()}.</p>
<p>Email ${contact()} with questions, bug reports or feature requests. We aim to reply within a few days.
Please include your phone model, watch model (if any) and what you were doing when the problem happened.</p>
<h2>Common questions</h2>
<ul>
  <li><b>The Garmin watch doesn't connect.</b> Make sure the Adagio Connect IQ app is installed on the watch, the
      watch is paired in Garmin Connect, and you picked it in Adagio → Settings → Garmin Watch.</li>
  <li><b>"Waiting for GPS" on the watch.</b> Stand still outdoors with a clear view of the sky for a moment.</li>
  <li><b>Ending a short run discards it.</b> Runs under one minute aren't saved; anything longer offers Save or Discard.</li>
</ul>
<p><a href="/privacy">Privacy Policy</a></p>
`,
    ),
  );
});

export default router;
