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
import HistoryScreen from '../screens/HistoryScreen';
import PlanTab from './PlanTab';

export type MainTabParamList = {
  Home: undefined;
  /** Training plan: today's session, the weeks, and the plan picker. */
  Plan: undefined;
  Workout: NavigatorScreenParams<WorkoutStackParamList> | undefined;
  History: undefined;
  /** Still a screen, but no longer a tab: opened from Home and Settings. */
  Guide: undefined;
  Settings: undefined;
};

type IconName = keyof typeof Ionicons.glyphMap;
const TAB_ICON: Record<keyof MainTabParamList, { active: IconName; inactive: IconName }> = {
  Home: { active: 'home', inactive: 'home-outline' },
  Plan: { active: 'calendar', inactive: 'calendar-outline' },
  Workout: { active: 'walk', inactive: 'walk-outline' },
  History: { active: 'time', inactive: 'time-outline' },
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
        // Labels grow with Larger Text, up to 1.2x:
        // beyond that "Settings" no longer fits a fifth of the bar and
        // got truncated. Icons stay, and VoiceOver reads every label.
        tabBarLabel: ({ color, children }) => (
          <Text style={{ color, fontSize: 12, fontWeight: '600' }} numberOfLines={1} maxFontSizeMultiplier={1.2}>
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
      <Tab.Screen name="Plan" component={PlanTab} />
      <Tab.Screen name="Workout" component={WorkoutStack} options={{ title: 'Move' }} />
      <Tab.Screen name="History" component={HistoryScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
      {/* Setup checklist + how to start/end a workout. Reached from Home and
          Settings; it has no tab button of its own in 2.0. */}
      <Tab.Screen name="Guide" component={GuideScreen} options={{ tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }} />
    </Tab.Navigator>
  );
}
