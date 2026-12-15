/**
 * Compile-time feature switches. Flip a flag here, nowhere else.
 */
export const FEATURES = {
  /**
   * Cycling workouts (RPM targets). Off until there's a real cycling-RPM
   * cadence source: every live source today (Garmin watch app, Apple Watch,
   * iPhone HealthKit) reports running steps per minute, so a cycling
   * workout would compare steps/min against an RPM target and nudge
   * nonsense. The cycling code (RPM units, presets, interval targets) is
   * kept intact behind this flag.
   *
   * While false, WorkoutSetupScreen (the only place a workout's activity is
   * chosen) forces 'running' for everything it creates: single workouts,
   * interval workouts and presets. History only reopens read-only summaries,
   * so it can't start one either.
   */
  cycling: false,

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
} as const;
