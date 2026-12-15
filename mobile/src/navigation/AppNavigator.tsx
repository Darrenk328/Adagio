import React, { useMemo } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { colors, useThemePalette } from '../theme/colors';
import { useAuth } from '../auth/AuthContext';
import { WorkoutSessionProvider } from '../workout/WorkoutSessionContext';
import { navigationRef } from './navigationRef';

import LoginScreen from '../screens/LoginScreen';
import MainTabs from './MainTabs';
import GarminWatchStart from '../workout/GarminWatchStart';

export default function AppNavigator() {
  // React Navigation needs plain colour strings, so its theme follows the
  // system appearance through a hook rather than the dynamic `colors`.
  const p = useThemePalette();
  const dark = p.background === '#000000';
  const navTheme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: { ...base.colors, background: p.background, card: p.background, text: p.text, primary: p.accentText, border: p.border },
    };
  }, [dark, p]);
  const { accessToken, musicSource, isLoading } = useAuth();
  // Spotify needs a token; Apple Music and "Run without music" don't.
  const isLoggedIn = Boolean(accessToken) || musicSource === 'appleMusic' || musicSource === 'none';

  // Restoring a stored session on launch — avoid flashing the Login screen
  // before we know whether a valid refresh token is already saved.
  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator color={colors.accentText} />
      </View>
    );
  }

  return (
    <NavigationContainer ref={navigationRef} theme={navTheme}>
      <WorkoutSessionProvider>
        {isLoggedIn ? (
          <>
            <MainTabs />
            {/* Run started on the Garmin first: ask on the phone. */}
            <GarminWatchStart />
          </>
        ) : (
          <LoginScreen />
        )}
      </WorkoutSessionProvider>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loadingContainer: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
});
