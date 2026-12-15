import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator, BottomTabBar } from '@react-navigation/bottom-tabs';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { colors, useThemePalette } from '../theme/colors';
import WorkoutBanner from '../workout/WorkoutBanner';

import HomeScreen from '../screens/HomeScreen';
import WorkoutStack, { type WorkoutStackParamList } from './WorkoutStack';
import SettingsScreen from '../screens/SettingsScreen';
import GuideScreen from '../screens/GuideScreen';

export type MainTabParamList = {
  Home: undefined;
  Workout: NavigatorScreenParams<WorkoutStackParamList> | undefined;
  Guide: undefined;
  Settings: undefined;
};

type IconName = keyof typeof Ionicons.glyphMap;
const TAB_ICON: Record<keyof MainTabParamList, { active: IconName; inactive: IconName }> = {
  Home: { active: 'home', inactive: 'home-outline' },
  Workout: { active: 'walk', inactive: 'walk-outline' },
  Guide: { active: 'book', inactive: 'book-outline' },
  Settings: { active: 'settings', inactive: 'settings-outline' },
};

const Tab = createBottomTabNavigator<MainTabParamList>();

export default function MainTabs() {
  const p = useThemePalette(); // the tab bar needs plain colour strings
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        // accentText, not lime: lime on white is 1.6:1 (accentText is 5.2:1 light, 13.5:1 dark).
        tabBarActiveTintColor: p.accentText,
        tabBarInactiveTintColor: p.textMuted,
        tabBarStyle: { backgroundColor: p.background, borderTopColor: p.border },
        // Labels grow with Larger Text, up to 1.35x (the largest regular size):
        // beyond that "Settings" no longer fits a quarter of the bar and
        // got truncated. Icons stay, and VoiceOver reads every label.
        tabBarLabel: ({ color, children }) => (
          <Text style={{ color, fontSize: 12, fontWeight: '600' }} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            {children}
          </Text>
        ),
        tabBarIcon: ({ color, focused, size }) => (
          <Ionicons name={focused ? TAB_ICON[route.name].active : TAB_ICON[route.name].inactive} size={size} color={color} />
        ),
      })}
      // Renders the persistent "workout in progress" banner directly above
      // the real tab bar (rather than as an absolutely-positioned overlay
      // elsewhere) so it inherits the tab bar's own safe-area handling for
      // free and never has to guess the tab bar's height.
      tabBar={(props) => (
        <View style={{ backgroundColor: colors.background }}>
          <WorkoutBanner />
          <BottomTabBar {...props} />
        </View>
      )}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Workout" component={WorkoutStack} />
      {/* Setup checklist + how to start/end a workout. */}
      <Tab.Screen name="Guide" component={GuideScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}
