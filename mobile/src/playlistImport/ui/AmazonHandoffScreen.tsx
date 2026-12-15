// Amazon Music: Adagio can't read it, so this screen walks the runner
// through moving a playlist into Apple Music with a third-party service.
//
// The steps are kept general on purpose. Those services change their
// screens, prices and limits, and we don't want to promise anything about
// them beyond "some features are paid".

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { card, radius, space, type } from '../../theme/design';
import { AMAZON_ALTERNATIVE, AMAZON_STEPS, AMAZON_WHY, SOUNDIIZ_URL, TUNEMYMUSIC_URL } from './importCopy';
import { ExternalLink, ImportPage, Notice, PrimaryButton, SecondaryButton, SectionLabel } from './parts';

export type AmazonHandoffScreenProps = {
  /** Open the Apple Music playlist picker ("Pick it in Adagio"). */
  onOpenPlaylists: () => void;
  /** Optional shortcuts to the other import screens. */
  onUsePaste?: () => void;
  onUseCsv?: () => void;
};

export default function AmazonHandoffScreen({ onOpenPlaylists, onUsePaste, onUseCsv }: AmazonHandoffScreenProps) {
  return (
    <ImportPage title="Amazon Music" intro={AMAZON_WHY}>
      <SectionLabel>Move the playlist to Apple Music</SectionLabel>
      <View style={styles.card}>
        {AMAZON_STEPS.map((step, i) => (
          <View key={i} accessible accessibilityLabel={`Step ${i + 1} of ${AMAZON_STEPS.length}. ${step}`} style={styles.step}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{i + 1}</Text>
            </View>
            <Text style={styles.stepText}>{step}</Text>
          </View>
        ))}
      </View>

      <SectionLabel>Transfer services</SectionLabel>
      <View style={styles.card}>
        <ExternalLink label="Soundiiz (soundiiz.com)" url={SOUNDIIZ_URL} hint="Opens the Soundiiz website in your browser" />
        <ExternalLink label="TuneMyMusic (tunemymusic.com)" url={TUNEMYMUSIC_URL} hint="Opens the TuneMyMusic website in your browser" />
        <Text style={styles.small}>
          These are separate companies. Adagio isn't connected to them, and you'll be signing in to your music accounts on their sites, not in Adagio.
        </Text>
      </View>

      <PrimaryButton label="Pick it in Adagio" onPress={onOpenPlaylists} hint="Opens your Apple Music playlists" />

      <SectionLabel>Another way</SectionLabel>
      <Notice>{AMAZON_ALTERNATIVE}</Notice>
      {onUseCsv ? <SecondaryButton label="CSV file" icon="document-text-outline" onPress={onUseCsv} style={styles.alt} /> : null}
      {onUsePaste ? <SecondaryButton label="Paste a list" icon="clipboard-outline" onPress={onUsePaste} style={styles.alt} /> : null}
    </ImportPage>
  );
}

const styles = StyleSheet.create({
  card: { ...card, marginBottom: space.lg },
  step: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.md },
  badge: {
    minWidth: 28,
    minHeight: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: space.md,
    paddingHorizontal: space.xs,
  },
  badgeText: { ...type.headline },
  stepText: { ...type.body, flex: 1 },
  small: { ...type.caption, marginTop: space.sm },
  alt: { marginBottom: space.sm },
});
