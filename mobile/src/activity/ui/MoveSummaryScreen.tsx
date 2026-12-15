import React, { useLayoutEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { BigButton, useMoveType } from '../../components/ui/move';
import RouteMap from '../../components/RouteMap';
import { ACTIVITIES, activityOf, capitalise } from '../activity';
import { minutesText, summariseSession } from '../session';
import { clockText, distanceText, pacePer100m, poolLabel, strokesPerLength } from '../../swim/swim';
import { FEATURES } from '../../featureFlags';
import { useActivityProfile } from '../ActivityProfileContext';
import { useWorkoutHistory } from '../../workout/WorkoutHistoryContext';
import { MOOD_QUESTION_AFTER, isMood, moodEnabled, moodLabel, type Mood } from '../mood';
import MoodQuestion from './MoodQuestion';
import { UNWELL_SUMMARY, UNWELL_SUMMARY_TITLE } from '../../safety/copy';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'MoveSummary'>;

/**
 * The end of a walk, a gentle ride or a recovery session: a kind message
 * first, then time, steps, average rhythm and time in the comfortable
 * range. No scores, no grades, nothing to feel bad about.
 */
export default function MoveSummaryScreen({ route, navigation }: Props) {
  const record = route.params;
  const activity = activityOf(record);
  const a = ACTIVITIES[activity];
  const t = useMoveType();
  const { accessibility } = useTextSize();
  const { profile } = useActivityProfile();
  const { updateWorkout } = useWorkoutHistory();
  // Ended with "Feeling unwell? Stop now": plain words, no praise, and no mood question.
  const unwell = record.stoppedUnwell === true;
  useLayoutEffect(() => {
    if (unwell) navigation.setOptions({ title: UNWELL_SUMMARY_TITLE });
  }, [navigation, unwell]);
  const askMood = moodEnabled(FEATURES.moodCheckIn, profile) && !unwell;
  const [moodAfter, setMoodAfter] = useState<Mood | null>(isMood(record.mood?.after) ? record.mood.after : null);
  const saveMood = (value: Mood | null) => {
    setMoodAfter(value);
    if (typeof record.id !== 'string') return;
    const mood = { ...(record.mood ?? {}) };
    if (value == null) delete mood.after;
    else mood.after = value;
    void updateWorkout(record.id, { mood }).catch(() => {});
  };
  const s = summariseSession({ ...record, activity });
  const counted = activity === 'cycle' ? 'pedal turns' : 'steps';
  const done = () => (record.fromHistory ? navigation.goBack() : navigation.popToTop());

  const stats: { value: string; label: string; spoken: string }[] = [{ value: String(s.minutes), label: s.minutes === 1 ? 'minute' : 'minutes', spoken: minutesText(s.minutes) }];
  const swim = record.swim;
  if (swim) {
    if (swim.lengths > 0) stats.push({ value: String(swim.lengths), label: swim.lengths === 1 ? 'length' : 'lengths', spoken: `${swim.lengths} lengths` });
    if (swim.distanceMeters > 0) {
      const d = distanceText(swim.distanceMeters, swim.poolLengthMeters);
      stats.push({ value: d.split(' ')[0], label: d.split(' ')[1] === 'yd' ? 'yards' : d.split(' ')[1] === 'km' ? 'kilometres' : 'metres', spoken: d });
    }
  }
  if (record.strength) {
    stats.push({ value: String(record.strength.repsDone), label: 'repetitions', spoken: `${record.strength.repsDone} repetitions` });
    stats.push({ value: String(record.strength.setsDone), label: record.strength.setsDone === 1 ? 'set' : 'sets', spoken: `${record.strength.setsDone} sets` });
  }
  if (s.count != null && s.count > 0) stats.push({ value: s.count.toLocaleString(), label: counted, spoken: `${s.count} ${counted}` });
  if (s.average != null) stats.push({ value: String(s.average), label: `average ${a.shortUnit}`, spoken: `Average ${s.average} ${a.rhythmUnit}` });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.top}>
        <Ionicons name={unwell ? 'heart-outline' : 'checkmark-circle'} size={64} color={unwell ? colors.text : colors.success} accessible={false} />
        <Text accessibilityRole="header" style={[t.title, styles.centre]}>
          {unwell ? UNWELL_SUMMARY : s.message}
        </Text>
        <Text style={[t.body, styles.centre]}>
          {record.playlistName || capitalise(a.noun)}
          {record.strength ? ` · count ${record.strength.tempo}` : ''}
        </Text>
      </View>

      <View key={accessibility ? 'stacked' : 'side-by-side'} style={[styles.row, accessibility && styles.column]}>
        {stats.map((stat) => (
          <View key={stat.label} style={[styles.stat, accessibility && styles.noFlex]} accessible accessibilityLabel={stat.spoken}>
            <Text style={[t.title, styles.number]} numberOfLines={1} adjustsFontSizeToFit>
              {stat.value}
            </Text>
            <Text style={[t.small, styles.centre]}>{stat.label}</Text>
          </View>
        ))}
      </View>

      {s.comfortablePercent != null && (
        <View style={styles.card} accessible accessibilityLabel={`In your comfortable range for ${s.comfortablePercent} percent of the time you were moving`}>
          <Text style={t.heading}>In your comfortable range</Text>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${s.comfortablePercent}%` }]} />
          </View>
          <Text style={t.body}>{s.comfortablePercent}% of the time you were moving</Text>
        </View>
      )}

      {swim && (
        <View style={styles.card}>
          <Text style={t.heading}>{poolLabel(swim.poolLengthMeters)}</Text>
          {swim.avgStrokesPerMin != null && (
            <Text style={t.body}>
              {Math.round(swim.avgStrokesPerMin)} strokes a minute on average
              {swim.targetStrokesPerMin != null ? ` (your rhythm: ${Math.round(swim.targetStrokesPerMin)})` : ''}
            </Text>
          )}
          {strokesPerLength(swim.strokes, swim.lengths) != null && <Text style={t.body}>About {Math.round(strokesPerLength(swim.strokes, swim.lengths) as number)} strokes a length</Text>}
          {pacePer100m(swim.distanceMeters, swim.swimmingSec, record.durationSec) != null && (
            <Text style={t.body} accessibilityLabel={`${clockText(pacePer100m(swim.distanceMeters, swim.swimmingSec, record.durationSec) as number).replace(':', ' minutes ')} seconds for each 100 metres`}>
              {clockText(pacePer100m(swim.distanceMeters, swim.swimmingSec, record.durationSec) as number)} for each 100 metres
            </Text>
          )}
          <Text style={t.small}>
            {swim.source === 'garmin' ? 'From your Garmin watch. Lengths are the ones you marked with the button.' : 'Counted by your Apple Watch. Strokes are counted on the arm wearing the watch.'}
          </Text>
        </View>
      )}

      {askMood && !record.fromHistory && <MoodQuestion question={MOOD_QUESTION_AFTER} value={moodAfter} onChange={saveMood} />}
      {askMood && record.fromHistory && (isMood(record.mood?.before) || isMood(record.mood?.after)) && (
        <View style={styles.card}>
          <Text style={t.heading}>How you felt</Text>
          {isMood(record.mood?.before) && <Text style={t.body}>Before: {moodLabel(record.mood.before)}</Text>}
          {isMood(record.mood?.after) && <Text style={t.body}>After: {moodLabel(record.mood.after)}</Text>}
        </View>
      )}

      {record.route && record.route.length >= 2 && !t.simple && <RouteMap route={record.route} />}

      {record.songs.length > 0 && !t.simple && (
        <View style={styles.card}>
          <Text style={t.heading}>Music</Text>
          {record.songs.slice(0, 8).map((song, i) => (
            <Text key={`${song.id}-${i}`} style={t.small}>
              {song.title} · {song.artist}
            </Text>
          ))}
        </View>
      )}

      {activity === 'recovery' && !record.fromHistory && (
        <BigButton kind="quiet" icon="share-outline" label="Share with my care team" onPress={() => navigation.navigate('CareTeamShare')} />
      )}
      <BigButton icon="checkmark" label="Done" onPress={done} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
  top: { alignItems: 'center', gap: space.sm, paddingTop: space.lg },
  centre: { textAlign: 'center' },
  row: { flexDirection: 'row', gap: space.md },
  column: { flexDirection: 'column' },
  // Stacked (largest text sizes): each item takes the height its own words need.
  noFlex: { flex: 0 },
  stat: { ...card, flex: 1, alignItems: 'center', paddingVertical: space.lg },
  number: { fontVariant: ['tabular-nums'] },
  card: { ...card, borderRadius: radius.lg, gap: space.sm },
  track: { height: 16, borderRadius: 8, backgroundColor: colors.surfaceMuted, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  fill: { height: '100%', backgroundColor: colors.accentText },
});
