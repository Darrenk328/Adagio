import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, space, type } from '../../theme/design';
import { BODY_NOTE, NOT_MEDICAL_NOTE } from '../format';
import type { Insight } from '../insights';

type Props = {
  insights: readonly Insight[];
  /** Section heading. Default "What stood out". */
  title?: string;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const ICON: Record<Insight['kind'], { name: IconName; says: string }> = {
  good: { name: 'checkmark-circle-outline', says: 'Went well' },
  tip: { name: 'bulb-outline', says: 'Idea to try' },
  info: { name: 'information-circle-outline', says: 'Note' },
};

/**
 * Up to three plain sentences about a run or about recent weeks. Always ends
 * with the "listen to your body" note, because some of the sentences are
 * suggestions.
 */
export default function InsightsCard({ insights, title = 'What stood out' }: Props) {
  if (insights.length === 0) return null;
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {insights.map((insight) => (
        <View key={insight.id} style={styles.row} accessible accessibilityLabel={`${ICON[insight.kind].says}: ${insight.text}`}>
          <Ionicons name={ICON[insight.kind].name} size={20} color={colors.accentText} />
          <Text style={styles.text}>{insight.text}</Text>
        </View>
      ))}
      <Text style={styles.note}>
        {BODY_NOTE} {NOT_MEDICAL_NOTE}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card },
  title: { ...type.overline, marginBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.md },
  text: { ...type.body, flex: 1, marginLeft: space.sm },
  note: { ...type.caption },
});
