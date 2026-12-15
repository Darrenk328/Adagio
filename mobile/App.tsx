import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from './src/auth/AuthContext';
import { SettingsProvider } from './src/settings/SettingsContext';
import { LiveCadenceProvider } from './src/cadence/LiveCadenceContext';
import { WorkoutHistoryProvider } from './src/workout/WorkoutHistoryContext';
import { StravaProvider } from './src/strava/StravaContext';
import { PulseSettingsProvider } from './src/pulse/PulseSettingsContext';
import AppNavigator from './src/navigation/AppNavigator';
import { SportSettingsProvider } from './src/sport/SportSettingsContext';
import { WorkoutLibraryProvider } from './src/workouts';
import { PlansProvider } from './src/plans';
import { AccountProvider, accountBackend } from './src/account';
import { warmUpBackend } from './src/api/client';
import { startRunSync } from './src/sync/runSync';
import { ActivityProfileProvider } from './src/activity/ActivityProfileContext';
import { MovePlanProvider } from './src/activity/MovePlanContext';
import SwimInbox from './src/swim/SwimInbox';

export default function App() {
  useEffect(() => {
    warmUpBackend();
    startRunSync(); // uploads any runs still waiting for iCloud
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <SettingsProvider>
            <LiveCadenceProvider>
              <PulseSettingsProvider>
                <WorkoutHistoryProvider>
                  <StravaProvider>
                    <SportSettingsProvider>
                      <WorkoutLibraryProvider>
                        <PlansProvider>
                          <AccountProvider backend={accountBackend}>
                            <ActivityProfileProvider>
                              <MovePlanProvider>
                                <SwimInbox />
                                <StatusBar style="auto" />
                                <AppNavigator />
                              </MovePlanProvider>
                            </ActivityProfileProvider>
                          </AccountProvider>
                        </PlansProvider>
                      </WorkoutLibraryProvider>
                    </SportSettingsProvider>
                  </StravaProvider>
                </WorkoutHistoryProvider>
              </PulseSettingsProvider>
            </LiveCadenceProvider>
          </SettingsProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
