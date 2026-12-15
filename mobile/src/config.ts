// The hosted backend (Render) is the default, so every build works away from
// home. To develop against the backend on your Mac instead, put
//   EXPO_PUBLIC_BACKEND_URL=http://<your-mac>.local:3000
// in mobile/.env.local (gitignored) and restart Metro with `-c`; Expo inlines
// EXPO_PUBLIC_* values when Metro starts. Delete that line to go back.
export const HOSTED_BACKEND_URL = 'https://adagio-darren.onrender.com';
/** The privacy policy page (served by the backend). */
export const PRIVACY_URL = `${HOSTED_BACKEND_URL}/privacy`;
export const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL || HOSTED_BACKEND_URL;

// Public store listings (both live since 1.0).
export const APP_STORE_URL = 'https://apps.apple.com/us/app/adagio-running/id6833734454';
export const CONNECT_IQ_STORE_URL = 'https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab';

export const SPOTIFY_CLIENT_ID =process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID ?? '';
export const SPOTIFY_REDIRECT_URI = 'adagio://callback';
export const SPOTIFY_SCOPES = [
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-email',
  // Needed for the Now Playing screen's playback controls (Spotify Connect
  // Web API — controls whatever device the user already has Spotify active
  // on, no in-app audio SDK).
  'user-modify-playback-state',
  'user-read-playback-state',
];
