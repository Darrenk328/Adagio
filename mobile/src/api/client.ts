import axios, { AxiosRequestConfig } from 'axios';
import { BACKEND_URL } from '../config';

export const backend = axios.create({ baseURL: BACKEND_URL });

/**
 * Fire-and-forget request that wakes the hosted backend. Render's free plan
 * sleeps after 15 idle minutes and takes about a minute to wake, so this runs
 * at app launch: by the time the runner has picked a playlist it's usually up.
 */
export function warmUpBackend(): void {
  backend.get('/health', { timeout: 90_000 }).catch(() => {});
}

// --- Central 401 handling ---------------------------------------------
//
// Every function below takes `accessToken` as an explicit argument and
// builds its own Authorization header — there's no single place that
// "owns" the current token for requests. AuthContext is that owner (it
// holds the token in React state + SecureStore), so this module exposes a
// small bridge it registers into once on mount, letting this file trigger
// a refresh and update AuthContext's state without importing React/context
// here directly.
type AuthHandlers = {
  getRefreshToken: () => Promise<string | null>;
  onTokenRefreshed: (accessToken: string, refreshToken?: string, expiresIn?: number) => Promise<void>;
  onSessionExpired: () => Promise<void>;
};

let authHandlers: AuthHandlers | null = null;

export function setAuthHandlers(handlers: AuthHandlers) {
  authHandlers = handlers;
}

interface RetryableRequestConfig extends AxiosRequestConfig {
  _retry?: boolean;
}

// Concurrent 401s (e.g. NowPlaying firing several playback calls near-
// simultaneously) share this single in-flight refresh rather than each
// firing their own — important since Spotify rotates the refresh token,
// so two parallel refresh calls could race and invalidate each other.
// Cleared via .finally() once settled (success or failure) so a *later*
// expiry later in the session gets a fresh attempt, not a stale promise.
let refreshPromise: Promise<string> | null = null;

function getRefreshedAccessToken(): Promise<string> {
  if (!refreshPromise) {
    const attempt = (async () => {
      if (!authHandlers) throw new Error('Auth handlers not configured');
      const storedRefreshToken = await authHandlers.getRefreshToken();
      if (!storedRefreshToken) throw new Error('No refresh token available');

      const tokens = await refreshAccessToken(storedRefreshToken);
      await authHandlers.onTokenRefreshed(tokens.access_token, tokens.refresh_token, tokens.expires_in);
      return tokens.access_token;
    })();

    refreshPromise = attempt.finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

backend.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest: RetryableRequestConfig | undefined = error.config;

    // Don't try to "refresh and retry" a failing /auth/refresh or
    // /auth/token call itself — a 401 from /auth/refresh IS the refresh
    // failing (dead refresh token), and retrying it would loop forever.
    const isAuthEndpoint =
      originalRequest?.url?.includes('/auth/refresh') || originalRequest?.url?.includes('/auth/token');

    if (error.response?.status === 401 && originalRequest && !isAuthEndpoint && !originalRequest._retry) {
      originalRequest._retry = true;
      try {
        const newAccessToken = await getRefreshedAccessToken();
        originalRequest.headers = { ...originalRequest.headers, Authorization: `Bearer ${newAccessToken}` };
        return backend(originalRequest); // transparent retry — caller never sees the 401
      } catch {
        // Refresh itself failed — the session is genuinely over.
        if (authHandlers) await authHandlers.onSessionExpired();
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  },
);

export type Playlist = {
  id: string;
  name: string;
  imageUrl: string | null;
  trackCount: number;
};

export type Track = {
  id: string;
  title: string;
  artist: string;
  artistId: string | null;
  albumArtUrl: string | null;
  bpm: number | null;
};

export type MatchedTrack = Track & {
  effectiveBpm: number;
  distance: number;
  // 'exact' = within the originally requested tolerance; 'widened' = only
  // matched because the backend cascaded to a wider tolerance.
  matchTier: 'exact' | 'widened';
};

export type MatchResult = { matches: MatchedTrack[]; tolerance: number };

export type TokenResponse = { access_token: string; refresh_token?: string; expires_in: number };

export async function exchangeCodeForToken(code: string) {
  const { data } = await backend.post<TokenResponse>('/auth/token', { code });
  return data;
}

export async function refreshAccessToken(refreshToken: string) {
  const { data } = await backend.post<TokenResponse>('/auth/refresh', { refreshToken });
  return data;
}

export async function fetchPlaylists(accessToken: string) {
  const { data } = await backend.get<Playlist[]>('/playlists', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return data;
}

export async function fetchPlaylistTracks(accessToken: string, playlistId: string) {
  const { data } = await backend.get<Track[]>(`/playlists/${playlistId}/tracks`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return data;
}

export async function matchTracks(tracks: Track[], cadence: number, tolerance: number) {
  // Send only what matching needs. Apple Music tracks carry their album art
  // as an inline base64 image (~5-10 KB each), which would blow past the
  // server's request-size limit on bigger playlists and waste cellular data.
  // The art is re-attached from the originals below.
  const slim = tracks.map(({ id, title, artist, bpm }) => ({ id, title, artist, bpm }));
  const { data } = await backend.post<MatchResult>('/match', { tracks: slim, cadence, tolerance });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return {
    ...data,
    matches: data.matches.map((m) => ({ ...byId.get(m.id), ...m }) as MatchedTrack),
  };
}

export type PlaybackState = {
  isPlaying: boolean;
  device: { id: string; name: string; volumePercent: number | null } | null;
  progressMs: number | null;
  item: { id: string; name: string } | null;
} | null;

// Thrown by the playback functions below when Spotify has no active
// device — i.e. the user doesn't have Spotify open anywhere right now.
export class NoActiveDeviceError extends Error {
  constructor() {
    super('No active Spotify device found');
    this.name = 'NoActiveDeviceError';
  }
}

function authHeader(accessToken: string) {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

// Playback calls get a time limit: a hung request used to leave the
// controls (and End) stuck.
const PLAYBACK_TIMEOUT = { timeout: 10_000 };

async function callPlaybackEndpoint<T>(request: () => Promise<{ data: T }>): Promise<T> {
  try {
    const { data } = await request();
    return data;
  } catch (err: any) {
    if (err?.response?.status === 409 && err.response.data?.error === 'NO_ACTIVE_DEVICE') {
      throw new NoActiveDeviceError();
    }
    throw err;
  }
}

export function getPlaybackState(accessToken: string) {
  return callPlaybackEndpoint<PlaybackState>(() => backend.get('/playback/state', { ...authHeader(accessToken), ...PLAYBACK_TIMEOUT }));
}

export function startPlayback(accessToken: string, trackIds: string[]) {
  return callPlaybackEndpoint(() => backend.post('/playback/play', { trackIds }, { ...authHeader(accessToken), ...PLAYBACK_TIMEOUT }));
}

export function pausePlayback(accessToken: string) {
  return callPlaybackEndpoint(() => backend.post('/playback/pause', {}, { ...authHeader(accessToken), ...PLAYBACK_TIMEOUT }));
}

export function resumePlayback(accessToken: string) {
  return callPlaybackEndpoint(() => backend.post('/playback/resume', {}, { ...authHeader(accessToken), ...PLAYBACK_TIMEOUT }));
}

// Spotify's own API, called directly from the phone (no backend endpoint
// for it yet; the backend deploys from main). Adds one track to the end of
// the user's Spotify queue without interrupting what's playing. Plain
// axios: the backend client's 401 handling doesn't apply here.
const spotifyApi = axios.create({ baseURL: 'https://api.spotify.com/v1', timeout: 10_000 });

/**
 * Replaces what Spotify is playing with `trackIds`, starting at the first
 * one `positionMs` in (so the song that's already playing carries on from
 * where it is). Direct Spotify call, like addToSpotifyQueue.
 */
export async function playSpotifyTracksAt(accessToken: string, trackIds: string[], positionMs: number): Promise<void> {
  await spotifyApi.put(
    '/me/player/play',
    {
      uris: trackIds.map((id) => `spotify:track:${id}`),
      offset: { position: 0 },
      position_ms: Math.max(0, Math.round(positionMs)),
    },
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
}

export async function addToSpotifyQueue(accessToken: string, trackId: string): Promise<void> {
  await spotifyApi.post('/me/player/queue', null, {
    params: { uri: `spotify:track:${trackId}` },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export function skipToNextTrack(accessToken: string) {
  return callPlaybackEndpoint(() => backend.post('/playback/next', {}, { ...authHeader(accessToken), ...PLAYBACK_TIMEOUT }));
}

export function setPlaybackVolume(accessToken: string, volumePercent: number) {
  return callPlaybackEndpoint(() => backend.post('/playback/volume', { volumePercent }, authHeader(accessToken)));
}
