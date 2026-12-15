// "Import a playlist": the four ways in, one card each.

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, space, type } from '../../theme/design';
import { ImportPage } from './parts';

export type ImportChoice = 'paste' | 'csv' | 'youtube' | 'amazon';

export type ImportHubScreenProps = {
  onChoose: (choice: ImportChoice) => void;
};

const CHOICES: { key: ImportChoice; title: string; line: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  {
    key: 'paste',
    title: 'Paste a list',
    line: 'Type or paste songs, one per line, and Adagio looks for each one in Apple Music.',
    icon: 'clipboard-outline',
  },
  {
    key: 'csv',
    title: 'CSV file',
    line: 'Open a playlist file exported from Spotify, Soundiiz, TuneMyMusic or a spreadsheet.',
    icon: 'document-text-outline',
  },
  {
    key: 'youtube',
    title: 'YouTube Music link',
    line: 'Paste the link to a Public or Unlisted playlist. Adagio reads the song names and finds them in Apple Music.',
    icon: 'logo-youtube',
  },
  {
    key: 'amazon',
    title: 'Amazon Music',
    line: "Adagio can't read Amazon Music, so this shows you how to move a playlist across first.",
    icon: 'swap-horizontal-outline',
  },
];

export default function ImportHubScreen({ onChoose }: ImportHubScreenProps) {
  return (
    <ImportPage
      title="Import a playlist"
      intro="Bring a list of songs from somewhere else. Adagio finds the same songs in Apple Music and their tempo, so they can be matched to your cadence. Songs play through Apple Music, not the service they came from."
    >
      {CHOICES.map((choice) => (
        <Pressable
          key={choice.key}
          accessibilityRole="button"
          accessibilityLabel={choice.title}
          accessibilityHint={choice.line}
          onPress={() => onChoose(choice.key)}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}
        >
          <Ionicons name={choice.icon} size={26} color={colors.text} style={styles.icon} />
          <View style={styles.text}>
            <Text style={styles.title}>{choice.title}</Text>
            <Text style={styles.line}>{choice.line}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </Pressable>
      ))}
    </ImportPage>
  );
}

const styles = StyleSheet.create({
  card: { ...card, flexDirection: 'row', alignItems: 'center', marginBottom: space.md },
  pressed: { opacity: 0.6 },
  icon: { marginRight: space.md },
  text: { flex: 1, marginRight: space.sm },
  title: { ...type.headline, marginBottom: space.xs },
  line: { ...type.caption },
});
