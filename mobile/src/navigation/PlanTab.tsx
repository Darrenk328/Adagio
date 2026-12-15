import React, { useCallback, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { space, type } from '../theme/design';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NavigationProp } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { useWorkoutSession } from '../workout/WorkoutSessionContext';
import { useSettings } from '../settings/SettingsContext';
import { toSegments, useWorkoutLibrary } from '../workouts';
import { PlanOverviewScreen, PlanPickerScreen, usePlans, type PlanSession, type TrainingPlan } from '../plans';
import type { MainTabParamList } from './MainTabs';
import { LinkRow } from '../components/ui';
import { useMovePlan } from '../activity/MovePlanContext';

/**
 * Starts a plan session as a normal structured run on the Workout tab.
 * Shared by the Plan tab and the Today card on Home.
 */
export function useStartPlanSession(navigation: NavigationProp<MainTabParamList>) {
  const { defaultTolerance } = useSettings();
  const { workoutActive } = useWorkoutSession();
  return useCallback(
    (session: PlanSession, plan: TrainingPlan) => {
      if (!session.workout) return;
      if (workoutActive) {
        Alert.alert('A workout is already going', 'Finish or end your current workout first.');
        return;
      }
      const result = toSegments(session.workout, { easyCadence: plan.baseCadence });
      if (!result.ok) {
        Alert.alert('Can’t start this session yet', result.message);
        return;
      }
      navigation.navigate('Workout', {
        screen: 'Run',
        params: { segments: result.segments, unit: 'spm', tolerance: defaultTolerance, workout: session.workout, planSessionId: session.id },
        initial: false,
      });
    },
    [navigation, defaultTolerance, workoutActive],
  );
}

type Props = BottomTabScreenProps<MainTabParamList, 'Plan'>;

/** The Plan tab: your plan when you have one, otherwise (or on request) the plan picker. */
export default function PlanTab({ navigation }: Props) {
  const { activePlan, loadFailed } = usePlans();
  const { baseCadence } = useWorkoutLibrary();
  const [picking, setPicking] = useState(false);
  const startSession = useStartPlanSession(navigation);
  const { view: movePlan } = useMovePlan();

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {loadFailed && (
        <Text accessibilityRole="alert" style={styles.problem}>
          Your saved plan couldn’t be read, so plan changes won’t be saved this time. Close Adagio fully and open it again. Your saved plan has not been changed.
        </Text>
      )}
      {/* Walking, cycling, recovery and mixed plans live on their own screen; running plans are below. */}
      {!picking && (
        <View style={styles.gentle}>
          <LinkRow
            icon="leaf-outline"
            title="Gentle plans"
            detail={movePlan ? `${movePlan.template.name}: ${movePlan.line}` : 'Walking, cycling and mixed plans that grow slowly'}
            onPress={() => navigation.navigate('Workout', { screen: 'MovePlans', initial: false })}
          />
        </View>
      )}
      {picking ? (
        <PlanPickerScreen
          baseCadence={activePlan?.baseCadence ?? baseCadence}
          onStarted={() => setPicking(false)}
          onCancel={() => setPicking(false)}
        />
      ) : (
        <PlanOverviewScreen onStartSession={startSession} onFindPlan={() => setPicking(true)} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  gentle: { paddingHorizontal: space.lg, paddingTop: space.md },
  problem: { ...type.body, color: colors.text, backgroundColor: colors.accentSurface, margin: space.lg, marginBottom: 0, padding: space.md, borderRadius: 12 },
});
