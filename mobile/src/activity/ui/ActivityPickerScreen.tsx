import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { space } from '../../theme/design';
import { ActivityTile, useMoveType } from '../../components/ui/move';
import { useAuth } from '../../auth/AuthContext';
import { ACTIVITIES, type ActivityId } from '../activity';
import { useActivityProfile } from '../ActivityProfileContext';
import { shownActivities } from '../profile';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'Activities'>;
type IconName = keyof typeof Ionicons.glyphMap;

/** Where each activity's own setup lives. Running keeps the screens it always had. */
export function activityRoute(id: ActivityId, musicSource: string | null): { screen: keyof WorkoutStackParamList; params?: object } {
  if (id === 'run') return musicSource === 'none' || musicSource == null ? { screen: 'WorkoutSetup', params: { musicSource: 'none' } } : { screen: 'PlaylistPicker' };
  if (id === 'swim') return { screen: 'SwimHome' };
  if (id === 'strength') return { screen: 'StrengthSetup' };
  return { screen: 'ActivitySetup', params: { activity: id } };
}

/** Opens an activity from inside the Workout stack. */
export function useOpenActivity(navigation: { navigate: (...args: never[]) => void }) {
  const { musicSource } = useAuth();
  const { updateProfile } = useActivityProfile();
  const nav = navigation as unknown as { navigate: (screen: string, params?: object) => void };
  return (id: ActivityId) => {
    void updateProfile({ lastActivity: id });
    const { screen, params } = activityRoute(id, musicSource);
    nav.navigate(screen, params);
  };
}

/** "What would you like to do?" Every activity as a large tile, Walk first. */
export default function ActivityPickerScreen({ navigation }: Props) {
  const { profile } = useActivityProfile();
  const t = useMoveType();
  const open = useOpenActivity(navigation);
  const shown = shownActivities(profile);
  const hidden = (Object.keys(ACTIVITIES) as ActivityId[]).filter((id) => !shown.includes(id));

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={t.title}>
        What would you like to do?
      </Text>
      <View style={styles.list}>
        {shown.map((id) => {
          const a = ACTIVITIES[id];
          return <ActivityTile key={id} icon={a.icon as IconName} name={a.name} text={a.tagline} tag={a.beta ? 'beta' : undefined} onPress={() => open(id)} />;
        })}
      </View>
      {hidden.length > 0 && !t.simple && (
        <>
          <Text accessibilityRole="header" style={[t.heading, styles.more]}>
            More activities
          </Text>
          <View style={styles.list}>
            {hidden.map((id) => {
              const a = ACTIVITIES[id];
              return <ActivityTile key={id} icon={a.iconOutline as IconName} name={a.name} text={a.tagline} tag={a.beta ? 'beta' : undefined} onPress={() => open(id)} />;
            })}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  list: { gap: space.md },
  more: { marginTop: space.lg },
});
