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
import { warmUpBackend } from './src/api/client';

export default function App() {
  useEffect(() => {
    warmUpBackend();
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
                    <StatusBar style="auto" />
                    <AppNavigator />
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
