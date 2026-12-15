import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { useMoveType } from '../../components/ui/move';
import { SUPPORT_LINE, SUPPORT_RESOURCE } from '../../safety/copy';
import { MOODS, MOOD_PRIVATE_NOTE, showSupport, type Mood } from '../mood';

type IconName = keyof typeof Ionicons.glyphMap;

/** The support line and the crisis-line link. Shown in Settings, and under a mood question when the lowest answer is picked. */
export function SupportLine() {
  const t = useMoveType();
  return (
    <View style={styles.support}>
      <Text style={t.body}>{SUPPORT_LINE}</Text>
      <Pressable accessibilityRole="link" accessibilityHint="Opens the website" onPress={() => void Linking.openURL(SUPPORT_RESOURCE.url)} style={styles.link} hitSlop={6}>
        <Text style={[t.body, styles.linkText]}>{SUPPORT_RESOURCE.label}</Text>
      </Pressable>
      <Text style={t.small}>{SUPPORT_RESOURCE.outsideUS}</Text>
    </View>
  );
}

/**
 * "How do you feel?": five answers, each a word and an icon. Optional every
 * time; nothing happens if it is left alone. Adagio only stores the answer.
 */
export default function MoodQuestion({ question, value, onChange }: { question: string; value: Mood | null; onChange: (mood: Mood | null) => void }) {
  const t = useMoveType();
  return (
    <View style={styles.box} accessibilityRole="radiogroup" accessibilityLabel={question}>
      <Text accessibilityRole="header" style={t.heading}>
        {question}
      </Text>
      <Text style={t.small}>{MOOD_PRIVATE_NOTE}</Text>
      <View style={styles.row}>
        {MOODS.map((m) => {
          const on = value === m.value;
          return (
            <Pressable
              key={m.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={m.label}
              // Tapping the chosen answer again clears it.
              onPress={() => onChange(on ? null : m.value)}
              style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && styles.pressed]}
            >
              <Ionicons name={m.icon as IconName} size={28} color={colors.text} />
              <Text style={[t.small, styles.optionText]}>{m.label}</Text>
              {on && <Ionicons name="checkmark-circle" size={18} color={colors.text} />}
            </Pressable>
          );
        })}
      </View>
      {showSupport(value) && <SupportLine />}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { ...card, borderRadius: radius.lg, gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  option: { ...card, flexGrow: 1, flexBasis: '30%', minHeight: 72, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: space.sm, paddingHorizontal: space.sm },
  optionOn: { borderColor: colors.text, borderWidth: 2, backgroundColor: colors.accentSurface },
  optionText: { color: colors.text, fontWeight: '600', textAlign: 'center' },
  pressed: { opacity: 0.7 },
  support: { gap: space.xs, marginTop: space.sm },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.accentText, fontWeight: '700', textDecorationLine: 'underline' },
});
