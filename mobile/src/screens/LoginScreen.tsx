import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as AuthSession from 'expo-auth-session';
import { colors, fixed } from '../theme/colors';
import { primaryButton, primaryButtonText, type } from '../theme/design';
import { SINGLE_LINE_TITLE } from '../theme/useTextSize';
import { FEATURES } from '../featureFlags';
import { SPOTIFY_CLIENT_ID, SPOTIFY_REDIRECT_URI, SPOTIFY_SCOPES } from '../config';
import { exchangeCodeForToken } from '../api/client';
import { useAuth } from '../auth/AuthContext';

WebBrowser.maybeCompleteAuthSession();

const discovery = {
  authorizationEndpoint: 'https://accounts.spotify.com/authorize',
  tokenEndpoint: 'https://accounts.spotify.com/api/token',
};

export default function LoginScreen() {
  const { login, loginWithAppleMusic, continueWithoutMusic, sessionExpiredMessage } = useAuth();
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnectingAppleMusic, setIsConnectingAppleMusic] = useState(false);

  const [request, , promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: SPOTIFY_CLIENT_ID,
      scopes: SPOTIFY_SCOPES,
      redirectUri: SPOTIFY_REDIRECT_URI,
      responseType: AuthSession.ResponseType.Code,
      usePKCE: false, // code exchange happens on our backend, which holds the client secret
    },
    discovery,
  );

  const handleLogin = async () => {
    setIsConnecting(true);
    try {
      const result = await promptAsync();
      if (result.type !== 'success' || !result.params.code) {
        if (result.type !== 'cancel') Alert.alert('Login failed', 'Could not get an authorization code from Spotify.');
        return;
      }

      const tokens = await exchangeCodeForToken(result.params.code);
      await login(tokens.access_token, tokens.refresh_token, tokens.expires_in);
    } catch (err) {
      console.error(err);
      Alert.alert('Login failed', 'Something went wrong connecting to Spotify.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleAppleMusicLogin = async () => {
    setIsConnectingAppleMusic(true);
    try {
      const result = await loginWithAppleMusic();
      if (!result.success && result.error) {
        Alert.alert('Apple Music', result.error);
      }
    } catch (err) {
      console.error(err);
      Alert.alert('Login failed', 'Something went wrong connecting to Apple Music.');
    } finally {
      setIsConnectingAppleMusic(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text accessibilityRole="header" style={styles.title} {...SINGLE_LINE_TITLE}>Adagio</Text>
      <Text style={styles.subtitle}>{'Choose your music. Adagio matches it to your rhythm.'}</Text>

      {sessionExpiredMessage && (
        <View style={styles.sessionExpiredBanner}>
          <Text style={styles.sessionExpiredText}>{sessionExpiredMessage}</Text>
        </View>
      )}

      {/* Spotify only in tester builds (featureFlags.ts: FEATURES.spotify). */}
      {FEATURES.spotify && (
      <Pressable accessibilityRole="button"
        style={[styles.button, !request && styles.buttonDisabled]}
        onPress={handleLogin}
        disabled={!request || isConnecting}
      >
        {isConnecting ? (
          <ActivityIndicator color={colors.primaryText} />
        ) : (
          <Text style={styles.buttonText}>Connect with Spotify</Text>
        )}
      </Pressable>
      )}

      <Pressable accessibilityRole="button"
        style={[styles.button, styles.appleMusicButton]}
        onPress={handleAppleMusicLogin}
        disabled={isConnectingAppleMusic}
      >
        {isConnectingAppleMusic ? (
          <ActivityIndicator color={colors.primaryText} />
        ) : (
          <Text style={styles.buttonText}>Connect with Apple Music</Text>
        )}
      </Pressable>

      {/* Music-free path: Pulse Mode's vibration and colour cues work
          without any music service. */}
      <Pressable accessibilityRole="button"
        style={[styles.button, styles.noMusicButton]}
        onPress={() => void continueWithoutMusic()}
        accessibilityHint="Use Adagio alongside any music app, or with no music"
      >
        <Text style={[styles.buttonText, styles.noMusicText]}>Use any music app, or none</Text>
      </Pressable>
      <Text style={styles.noMusicHint}>
        Companion mode: play YouTube Music, Amazon Music, Spotify or a podcast in its own app, and Adagio adds its
        cues, metronome and vibrations on top. Song matching needs Apple Music or your own files. You can connect{' '}
        {FEATURES.spotify ? 'music' : 'Apple Music'} later in Settings.
      </Text>
      {/* Spotify isn't in the public build (its public access is organisations-only),
          but its music plays fine alongside a music-free run: spoken cues just
          duck it, and Pulse Mode's vibrations don't touch audio. */}
      {!FEATURES.spotify && (
        <Text style={styles.spotifyTip}>Using Spotify? Play it as usual and choose Run without music for coaching.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: { ...type.display, fontSize: 40, marginBottom: 8 },
  subtitle: { fontSize: 16, color: colors.textMuted, marginBottom: 48, textAlign: 'center' },
  sessionExpiredBanner: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 24,
    width: '100%',
  },
  sessionExpiredText: { color: colors.text, fontSize: 14, textAlign: 'center' },
  button: { ...primaryButton, width: '100%' },
  buttonDisabled: { opacity: 0.5 },
  appleMusicButton: { backgroundColor: fixed.appleMusicRed, marginTop: 12 },
  noMusicButton: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.text, marginTop: 28 },
  spotifyTip: { fontSize: 14, color: colors.textMuted, textAlign: 'center', marginTop: 14, lineHeight: 20, fontWeight: '600' },
  noMusicHint: { fontSize: 14, color: colors.textMuted, textAlign: 'center', marginTop: 10, lineHeight: 20 },
  buttonText: { ...primaryButtonText },
  // Outlined button on the page background: follows light/dark text.
  noMusicText: { color: colors.text },
});
