import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import * as SecureStore from 'expo-secure-store';
import { refreshAccessToken, setAuthHandlers } from '../api/client';
import * as AppleMusic from '../../modules/apple-music';
import { FEATURES } from '../featureFlags';

// Apple Music has no equivalent of Spotify's accessToken: MusicKit holds
// authorization on-device (see modules/apple-music), there's nothing to
// exchange or refresh. So "logged in" here means EITHER a Spotify token
// OR an authorized MusicKit status — musicSource tells the rest of the
// app (playlist/track fetching, playback controls) which one is active,
// since those still need very different code paths per service.
//
// 'none' = the runner chose "Run without music" on the Login screen: no
// service connected, but they're in. Workouts then skip playlists and go
// straight to RunScreen (Pulse Mode's music-free path).
// 'local' = the runner's own files (modules/local-music). It is chosen per
// run, not at sign-in, so AuthContext itself never holds it.
export type MusicSource = 'spotify' | 'appleMusic' | 'local' | 'none' | null;

type AuthState = {
  accessToken: string | null;
  musicSource: MusicSource;
  isLoading: boolean;
  sessionExpiredMessage: string | null;
  login: (accessToken: string, refreshToken?: string, expiresIn?: number) => Promise<void>;
  loginWithAppleMusic: () => Promise<{ success: boolean; error?: string }>;
  /** "Run without music": in, with musicSource 'none'. Remembered across launches. */
  continueWithoutMusic: () => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | undefined>(undefined);

const ACCESS_TOKEN_KEY = 'adagio_access_token';
const REFRESH_TOKEN_KEY = 'adagio_refresh_token';
// Unix ms when the stored access token expires (Spotify: ~1 h after issue).
const ACCESS_EXPIRES_AT_KEY = 'adagio_access_token_expires_at';
// Treat a token this close to expiry as already expired, so a launch never
// starts a session on a token that dies a minute later.
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;
// Set by "Run without music"; cleared by logging in to a service or out.
const MUSIC_FREE_KEY = 'adagio_music_free';

async function storeTokens(accessToken: string, refreshToken?: string, expiresIn?: number) {
  await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken);
  if (refreshToken) await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
  if (expiresIn) {
    await SecureStore.setItemAsync(ACCESS_EXPIRES_AT_KEY, String(Date.now() + expiresIn * 1000));
  } else {
    // Unknown lifetime: don't let an old expiry vouch for this token.
    await SecureStore.deleteItemAsync(ACCESS_EXPIRES_AT_KEY);
  }
}

async function clearTokens() {
  await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
  await SecureStore.deleteItemAsync(ACCESS_EXPIRES_AT_KEY);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [musicSource, setMusicSource] = useState<MusicSource>(null);
  // Starts true: on launch we don't know yet whether a stored session exists.
  const [isLoading, setIsLoading] = useState(true);
  // Set when a mid-session token refresh fails (refresh token itself is
  // dead) — shown as a banner on LoginScreen so it's clear why the user
  // landed back there instead of it looking like a silent, unexplained logout.
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState<string | null>(null);

  const login = useCallback(async (token: string, refreshToken?: string, expiresIn?: number) => {
    setSessionExpiredMessage(null);
    setIsLoading(true);
    try {
      await storeTokens(token, refreshToken, expiresIn);
      await SecureStore.deleteItemAsync(MUSIC_FREE_KEY);
      setAccessToken(token);
      setMusicSource('spotify');
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Shows MusicKit's system prompt. A prior denial will NOT re-prompt —
  // iOS only asks once — so a repeat call here just returns that same
  // 'denied' status again; the caller has to send the user to Settings.
  const loginWithAppleMusic = useCallback(async () => {
    const status = await AppleMusic.authorize();
    if (status === 'authorized') {
      await SecureStore.deleteItemAsync(MUSIC_FREE_KEY);
      setMusicSource('appleMusic');
      return { success: true };
    }
    const errors: Record<string, string> = {
      denied: 'Apple Music access denied. Enable it in Settings › Privacy › Media & Apple Music.',
      restricted: 'Apple Music access is restricted on this device.',
      notDetermined: 'Apple Music authorization was dismissed.',
      unavailable: 'Apple Music requires iOS 16 or later.',
    };
    return { success: false, error: errors[status] ?? `Unknown Apple Music authorization status: ${status}.` };
  }, []);

  const continueWithoutMusic = useCallback(async () => {
    setSessionExpiredMessage(null);
    await SecureStore.setItemAsync(MUSIC_FREE_KEY, '1');
    setMusicSource('none');
  }, []);

  const logout = useCallback(async () => {
    setSessionExpiredMessage(null);
    await clearTokens();
    await SecureStore.deleteItemAsync(MUSIC_FREE_KEY);
    setAccessToken(null);
    // Not clearing MusicKit's own authorization (there's no API to do
    // that — it's an OS-level grant, revoked only from iOS Settings) —
    // just stop treating this session as logged in via it.
    setMusicSource(null);
  }, []);

  // Registers this context as api/client.ts's bridge back into React state
  // for its central 401-handling interceptor — lets that module trigger a
  // refresh (and persist/apply the result, or fall back to a clear
  // "session expired" state) without importing this context directly.
  useEffect(() => {
    setAuthHandlers({
      getRefreshToken: () => SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
      onTokenRefreshed: async (newAccessToken, newRefreshToken, expiresIn) => {
        await storeTokens(newAccessToken, newRefreshToken, expiresIn);
        setAccessToken(newAccessToken);
        setMusicSource('spotify');
      },
      onSessionExpired: async () => {
        await clearTokens();
        setAccessToken(null);
        setMusicSource(null);
        setSessionExpiredMessage('Your session expired — please log in again.');
      },
    });
  }, []);

  // On launch, restore a previous session. If the stored access token is
  // still good for 5+ minutes, use it straight away: no network call, so
  // launch never waits on the backend (on Render's free plan a sleeping
  // backend takes ~1 min to wake). Otherwise refresh it with the stored
  // refresh token. Either way, a token that's revoked early is caught by the
  // 401 interceptor in api/client.ts, which refreshes and retries.
  //
  // Apple Music needs no restore step to speak of: MusicKit's grant is an
  // OS-level permission, not something this app stores or can expire on
  // its own — currentAuthorizationStatus() just reads back whatever the
  // user already decided, possibly in a previous session entirely.
  useEffect(() => {
    (async () => {
      // Music-free first, so a connected service below takes precedence.
      if ((await SecureStore.getItemAsync(MUSIC_FREE_KEY).catch(() => null)) === '1') {
        setMusicSource('none');
      }
      if (AppleMusic.currentAuthorizationStatus() === 'authorized') {
        setMusicSource('appleMusic');
      }

      try {
        // Public builds have no Spotify (FEATURES.spotify): ignore a
        // leftover Spotify session from a tester build.
        if (!FEATURES.spotify) return;
        const storedRefreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
        if (!storedRefreshToken) return;

        const [storedAccessToken, storedExpiresAt] = await Promise.all([
          SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
          SecureStore.getItemAsync(ACCESS_EXPIRES_AT_KEY),
        ]);
        if (storedAccessToken && storedExpiresAt && Number(storedExpiresAt) - Date.now() > EXPIRY_MARGIN_MS) {
          setAccessToken(storedAccessToken);
          setMusicSource('spotify');
          return;
        }

        const tokens = await refreshAccessToken(storedRefreshToken);
        await storeTokens(tokens.access_token, tokens.refresh_token, tokens.expires_in);
        setAccessToken(tokens.access_token);
        setMusicSource('spotify');
      } catch {
        // Refresh token expired/revoked — fall back to requiring a fresh
        // login, unless Apple Music or music-free is already covering us (set above).
        await clearTokens();
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  return (
    <AuthContext.Provider value={{
        accessToken,
        musicSource,
        isLoading,
        sessionExpiredMessage,
        login,
        loginWithAppleMusic,
        continueWithoutMusic,
        logout,
      }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
