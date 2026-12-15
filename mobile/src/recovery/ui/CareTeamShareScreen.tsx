import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { BigButton, ChoiceList, NoteCard, useMoveType } from '../../components/ui/move';
import { useWorkoutHistory } from '../../workout/WorkoutHistoryContext';
import { REPORT_DAYS, buildCareTeamReport } from '../careTeamReport';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'CareTeamShare'>;

/**
 * "Share with my care team". The person picks a period, reads exactly what
 * will be shared, and then chooses where to send it with the iPhone's own
 * share sheet. Nothing leaves the phone before that tap, and Adagio never
 * sends it anywhere itself.
 */
export default function CareTeamShareScreen(_: Props) {
  const t = useMoveType();
  const { workouts } = useWorkoutHistory();
  const [days, setDays] = useState<number>(30);
  const [include, setInclude] = useState<'gentle' | 'all'>('gentle');
  const [name, setName] = useState('');
  const report = useMemo(() => buildCareTeamReport(workouts, { days, now: new Date(), include, name }), [workouts, days, include, name]);

  const shareText = async () => {
    await Share.share({ message: report.text }).catch(() => {});
  };

  const shareFile = async () => {
    try {
      // Written to the app's temporary folder only when asked for, and replaced each time.
      const uri = `${FileSystem.cacheDirectory}${report.fileName}`;
      await FileSystem.writeAsStringAsync(uri, report.csv);
      await Share.share({ url: uri, title: report.fileName });
    } catch {
      Alert.alert('The file couldn’t be made', 'You can still share the summary as text.');
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={t.title}>
        Share with my care team
      </Text>
      <Text style={t.body}>
        A summary of your sessions that you can send to someone you choose. Nothing is sent until you tap Share and pick where it goes.
      </Text>

      <ChoiceList label="How far back?" value={days} onChange={setDays} options={REPORT_DAYS.map((d) => ({ value: d, label: `The last ${d} days` }))} />
      {!t.simple && (
        <ChoiceList
          label="Which sessions?"
          value={include}
          onChange={setInclude}
          options={[
            { value: 'gentle', label: 'Gentle sessions', detail: 'Walks, recovery walks, gentle rides and strength' },
            { value: 'all', label: 'Everything', detail: 'Runs, rides and swims as well' },
          ]}
        />
      )}

      <View style={styles.block}>
        <Text style={t.heading} nativeID="care-name">
          Your name (optional)
        </Text>
        <TextInput
          style={[styles.input, t.body]}
          value={name}
          onChangeText={setName}
          placeholder="Leave empty to share without a name"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={60}
          accessibilityLabel="Your name, optional"
          returnKeyType="done"
        />
        <Text style={t.small}>Only added to this summary. Adagio does not keep it.</Text>
      </View>

      <View style={styles.block}>
        <Text accessibilityRole="header" style={t.heading}>
          This is what will be shared
        </Text>
        <View style={styles.preview}>
          <Text style={[t.small, styles.previewText]} selectable>
            {report.text}
          </Text>
        </View>
      </View>

      <NoteCard icon="lock-closed-outline" text="Adagio only includes what it recorded: dates, minutes, steps and rhythm. Once you share it, the person or app you send it to has a copy." />
      <BigButton icon="share-outline" label="Share the summary" onPress={() => void shareText()} disabled={report.sessions === 0} hint={report.sessions === 0 ? 'There are no sessions in this period' : 'Opens the share sheet'} />
      {!t.simple && <BigButton kind="quiet" icon="document-outline" label="Share as a spreadsheet file" onPress={() => void shareFile()} disabled={report.sessions === 0} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
  block: { gap: space.sm },
  input: { ...card, minHeight: 56, borderRadius: radius.md, color: colors.text },
  preview: { ...card, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  previewText: { color: colors.text },
});
