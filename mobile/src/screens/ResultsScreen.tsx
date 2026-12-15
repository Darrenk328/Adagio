import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { colors } from '../theme/colors';
import { primaryButton, primaryButtonText } from '../theme/design';
import { fetchPlaylistTracks, matchTracks, MatchedTrack } from '../api/client';
import * as AppleMusic from '../../modules/apple-music';
import { useAuth } from '../auth/AuthContext';
import type { WorkoutStackParamList } from '../navigation/WorkoutStack';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'Results'>;

const TIER_LABEL: Record<MatchedTrack['matchTier'], string> = {
  exact: '',
  widened: 'wider range',
};

export default function ResultsScreen({ route, navigation }: Props) {
  const { playlistId, playlistName, musicSource, cadence, tolerance, unit, paceUnit, targetPaceSeconds, preset } = route.params;
  const { accessToken } = useAuth();
  const [matches, setMatches] = useState<MatchedTrack[]>([]);
  const [usedTolerance, setUsedTolerance] = useState(tolerance);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const loadMatches = useCallback(async () => {
    if (musicSource === 'spotify' && !accessToken) return;
    setIsLoading(true);
    setFailed(false);
    try {
      const tracks =
        musicSource === 'appleMusic'
          ? await AppleMusic.fetchPlaylistTracks(playlistId)
          : await fetchPlaylistTracks(accessToken!, playlistId);
      const result = await matchTracks(tracks, cadence, tolerance);
      setMatches(result.matches);
      setUsedTolerance(result.tolerance);
    } catch (err) {
      // The raw error goes to the logs only (Metro / device console); the
      // runner just gets a friendly message and a retry button.
      console.error('[ResultsScreen] match failed:', err);
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, musicSource, playlistId, cadence, tolerance]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentText} />
        <Text style={styles.loadingText}>Looking up tempos…</Text>
      </View>
    );
  }

  if (failed) {
    return (
      <View style={styles.center}>
        <Ionicons name="cloud-offline-outline" size={40} color={colors.textMuted} />
        <Text style={styles.errorTitle}>Couldn’t load matching songs</Text>
        <Text style={styles.error}>Check your connection and try again.</Text>
        <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => void loadMatches()}>
          <Text style={styles.startButtonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  const wasWidened = usedTolerance !== tolerance;

  return (
    <View style={styles.container}>
      <Text accessibilityRole="header" style={styles.header}>
        {matches.length} match{matches.length === 1 ? '' : 'es'} at {cadence} {unit} (±{tolerance})
      </Text>
      {wasWidened && (
        <Text style={styles.subheader}>
          Not many exact matches, so some results below extend to ±{usedTolerance}.
        </Text>
      )}
      <FlatList
        style={styles.list}
        data={matches}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.empty}>No matches found. Try widening the tolerance.</Text>
        }
        renderItem={({ item }) => (
          <View style={styles.row}>
            {item.albumArtUrl ? (
              <Image source={{ uri: item.albumArtUrl }} style={styles.art} />
            ) : (
              <View style={[styles.art, styles.artPlaceholder]} />
            )}
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{item.title}</Text>
              <Text style={styles.rowSubtitle}>
                {item.artist}
                {TIER_LABEL[item.matchTier] ? ` · ${TIER_LABEL[item.matchTier]}` : ''}
              </Text>
            </View>
            <Text style={styles.bpm}>{Math.round(item.effectiveBpm)}</Text>
          </View>
        )}
        ListFooterComponent={
          matches.length > 0 ? (
            <View style={styles.footer}>
              <Pressable accessibilityRole="button"
                style={styles.startButton}
                onPress={() =>
                  navigation.navigate('NowPlaying', {
                    playlistId,
                    playlistName,
                    musicSource,
                    queue: matches,
                    unit,
                    targetCadence: cadence,
                    paceUnit,
                    targetPaceSeconds,
                    preset,
                  })
                }
              >
                <Text style={styles.startButtonText}>Start workout</Text>
              </Pressable>
            </View>
          ) : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, paddingTop: 16 },
  list: { flex: 1 },
  center: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  loadingText: { color: colors.textMuted, marginTop: 12 },
  header: { fontSize: 16, fontWeight: '600', color: colors.text, paddingHorizontal: 20, marginBottom: 4 },
  subheader: { fontSize: 12, color: colors.textMuted, paddingHorizontal: 20, marginBottom: 12, lineHeight: 17 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  art: { width: 44, height: 44, borderRadius: 6, marginRight: 12, backgroundColor: colors.border },
  artPlaceholder: {},
  rowText: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  rowSubtitle: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  bpm: { fontSize: 15, fontWeight: '700', color: colors.accentText },
  empty: { textAlign: 'center', color: colors.textMuted, marginTop: 40, paddingHorizontal: 24 },
  errorTitle: { fontSize: 17, fontWeight: '600', color: colors.text, marginTop: 12, textAlign: 'center' },
  error: { color: colors.textMuted, textAlign: 'center', paddingHorizontal: 24, marginTop: 6 },
  retryButton: {
    backgroundColor: colors.primary,
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 20,
  },
  footer: { padding: 20, borderTopWidth: 1, borderTopColor: colors.border },
  startButton: { ...primaryButton },
  startButtonText: { ...primaryButtonText },
});
