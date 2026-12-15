/**
 * Compile-time feature switches. Flip a flag here, nowhere else.
 */
export const FEATURES = {
  /**
   * Cycling workouts (RPM targets). A beta in 1.3; a full activity from 2.0
   * "Move Your Way" (indoor and outdoor, gentle and standard, plans, and a
   * phone-on-leg estimate for riders with no sensor). The Bluetooth
   * sensor cadence source (Settings › Cadence source) reads real crank RPM
   * from a Cycling Speed and Cadence sensor. The other sources (Garmin
   * watch app, Apple Watch, iPhone HealthKit) report running steps per
   * minute, so the setup screen tells the rider to pick the sensor.
   *
   * While false, WorkoutSetupScreen (the only place a workout's activity is
   * chosen) forces 'running' for everything it creates: single workouts,
   * interval workouts and presets. History only reopens read-only summaries,
   * so it can't start one either.
   */
  cycling: true,

  /**
   * How Apple Music is quietened while a voice nudge speaks.
   *
   * 'duckOthers': lower it through the audio session, like Spotify-on-phone.
   *   Uncertain: Adagio plays Apple Music with MusicKit's in-app
   *   ApplicationMusicPlayer, and if iOS treats that as Adagio's own audio,
   *   ducking "others" won't lower it (music stays at full volume under
   *   the cue).
   * 'pause': pause Apple Music for the ~2 s cue, then resume. Always works;
   *   ApplicationMusicPlayer has no volume control, so this is the only
   *   alternative.
   *
   * Default is 'pause': Apple's MusicKit docs say ApplicationMusicPlayer
   * keeps playing in the background only via the app's own audio background
   * mode, i.e. it is Adagio's own audio, which .duckOthers by definition
   * doesn't lower. Try 'duckOthers' on a real run if you want to confirm.
   */
  appleMusicNudgeDucking: 'pause' as 'duckOthers' | 'pause',

  /**
   * Spotify login and playback. OFF in the public App Store build: Spotify
   * only grants public ("extended quota") access to organisations, so in
   * Development Mode only users allowlisted in the Spotify dashboard can
   * log in. Everyone else gets Apple Music and "Run without music".
   *
   * Tester builds turn it on at build time: put
   *   EXPO_PUBLIC_ENABLE_SPOTIFY=1
   * in mobile/.env.local (or the build's environment) before building;
   * Expo inlines it into the JS bundle. Never submit a Spotify-enabled
   * build for App Review. Settings shows "Tester build" when it's on.
   */
  spotify: process.env.EXPO_PUBLIC_ENABLE_SPOTIFY === '1',

  /**
   * The optional mood check-in ("How do you feel?" before and after a
   * session; 2.0 Move Your Way, direction 6.7). OFF in every release
   * config. Even when a development build turns it on with
   *   EXPO_PUBLIC_ENABLE_MOOD=1
   * it stays off until the person switches it on in Settings, where the
   * support line and the 988 link are shown. Do not ship it on without a
   * review of the wording by a qualified professional.
   */
  moodCheckIn: typeof __DEV__ !== 'undefined' && __DEV__ && process.env.EXPO_PUBLIC_ENABLE_MOOD === '1',

  /**
   * iCloud run sync (src/sync/runSync.ts): each finished run's summary,
   * plus a one-time backfill of past runs, goes to the runner's private
   * CloudKit database for adagiorunning.com's "My runs" page.
   *
   * OFF until App Review confirms it's fine under guideline 5.1.3(ii)
   * ("may not store personal health information in iCloud"): the cadence
   * fields come from HealthKit step counts on iPhone and Apple Watch runs.
   * While off, the app makes no CloudKit calls at all.
   *
   * Test builds: put EXPO_PUBLIC_ENABLE_ICLOUD_SYNC=1 in mobile/.env.local
   * before building. To ship it, change this line to `true` (release
   * builds shouldn't rely on .env.local).
   */
  icloudSync: process.env.EXPO_PUBLIC_ENABLE_ICLOUD_SYNC === '1',
} as const;
