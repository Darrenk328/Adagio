import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import LaunchIntro from '../intro/LaunchIntro';
import MoveOnboarding from '../onboarding/MoveOnboarding';
import { useActivityProfile } from '../activity/ActivityProfileContext';
import * as SecureStore from 'expo-secure-store';

const INTRO_KEY = 'adagio_intro_seen';
/** Development only: show the intro on every launch, even when already set up. */
const DEMO_INTRO = __DEV__ && process.env.EXPO_PUBLIC_DEMO_INTRO === '1';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { colors, useThemePalette } from '../theme/colors';
import { useAuth } from '../auth/AuthContext';
import { WorkoutSessionProvider } from '../workout/WorkoutSessionContext';
import { navigationRef } from './navigationRef';

import LoginScreen from '../screens/LoginScreen';
import MainTabs from './MainTabs';
import GarminWatchStart from '../workout/GarminWatchStart';
import { AccountGate, useAccount } from '../account';
import { PRIVACY_URL } from '../config';
import { Linking } from 'react-native';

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
  const { accessToken, musicSource, isLoading: authLoading } = useAuth();
  // null = not read yet. Shown once; EXPO_PUBLIC_DEMO_INTRO=1 (development only) shows it every launch.
  const [introSeen, setIntroSeen] = useState<boolean | null>(null);
  useEffect(() => {
    if (DEMO_INTRO) return setIntroSeen(false);
    SecureStore.getItemAsync(INTRO_KEY)
      .then((value) => setIntroSeen(value === '1'))
      .catch(() => setIntroSeen(true));
  }, []);
  const finishIntro = () => {
    setIntroSeen(true);
    void SecureStore.setItemAsync(INTRO_KEY, '1').catch(() => {});
  };
  // Accounts are optional, and hidden completely in a build with no account service.
  const { backendConfigured: accountsOn } = useAccount();
  // The 2.0 introduction is shown once to everyone, people updating from 1.x included.
  const { profile, isLoading: profileLoading } = useActivityProfile();
  const isLoading = authLoading || introSeen === null || profileLoading;
  // Spotify needs a token; Apple Music and "Run without music" don't.
  const isLoggedIn = Boolean(accessToken) || musicSource === 'appleMusic' || musicSource === 'none';

  const main = isLoggedIn ? (
    <>
      <MainTabs />
      {/* Run started on the Garmin first: ask on the phone. */}
      <GarminWatchStart />
    </>
  ) : (
    <LoginScreen />
  );

  // Restoring a stored session on launch — avoid flashing the Login screen
  // before we know whether a valid refresh token is already saved.
  // The logo intro covers this while it loads (no spinner on a white screen).
  return (
    <>
      {isLoading ? (
        <View style={styles.loadingContainer} />
      ) : (
        <NavigationContainer ref={navigationRef} theme={navTheme}>
          <WorkoutSessionProvider>
            {!profile.onboardingDone || DEMO_INTRO ? (
              // Once only: the introduction (what Adagio is, activities, Simple view, device, wellness note),
              // then the account and music choices.
              <MoveOnboarding onDone={finishIntro} />
            ) : accountsOn ? (
              // Sign in, create an account, or "Continue without an account".
              <AccountGate onOpenPrivacyPolicy={() => void Linking.openURL(PRIVACY_URL)}>{main}</AccountGate>
            ) : (
              main
            )}
          </WorkoutSessionProvider>
        </NavigationContainer>
      )}
      <LaunchIntro ready={!isLoading} />
    </>
  );
}

const styles = StyleSheet.create({
  loadingContainer: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
});
