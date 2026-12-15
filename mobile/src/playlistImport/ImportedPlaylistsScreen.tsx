import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, primaryButton, radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { HIDDEN_FROM_VOICEOVER, useAnnounce } from '../utils/useAnnounce';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import { useSettings } from '../settings/SettingsContext';
import { useAuth } from '../auth/AuthContext';
import * as AppleMusic from '../../modules/apple-music';
import type { MatchedTrack } from '../api/client';
import { bestCadenceFit } from './matchReport';
import { loadImports, removeImport, type SavedImport } from './importedStore';

/** The songs of one playlist that fit a cadence, closest first. Pure, so it is tested. */
export function fitPlaylist(playlist: SavedImport, cadence: number, tolerance: number): MatchedTrack[] {
  const fitted: MatchedTrack[] = [];
  for (const track of playlist.tracks) {
    const fit = bestCadenceFit(track.bpm, cadence, tolerance);
    if (fit) fitted.push({ ...track, effectiveBpm: fit.effectiveBpm, distance: fit.distance, matchTier: 'exact' });
  }
  return fitted.sort((a, b) => a.distance - b.distance);
}

type Props = {
  /** Open this playlist first (just imported). */
  openId?: string;
  onImport: () => void;
  /** Start a workout with these Apple Music songs. */
  onStart: (playlist: SavedImport, queue: MatchedTrack[], cadence: number) => void;
};

/**
 * Playlists the runner imported, and the way to run with one: choose a
 * cadence, see how many songs fit, start. The songs are Apple Music
 * catalogue songs, so playing them needs Apple Music.
 */
export default function ImportedPlaylistsScreen({ openId, onImport, onStart }: Props) {
  const { defaultTolerance } = useSettings();
  const { musicSource } = useAuth();
  const { accessibility } = useTextSize();
  const [playlists, setPlaylists] = useState<SavedImport[] | null>(null);
  const [open, setOpen] = useState<string | null>(openId ?? null);
  const [cadenceText, setCadenceText] = useState('170');
  // True once the runner has typed a cadence here.
  const [cadenceEdited, setCadenceEdited] = useState(false);
  const [starting, setStarting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadImports().then(setPlaylists).catch(() => setPlaylists([]));
    }, []),
  );

  const cadence = Number(cadenceText);
  const cadenceValid = Number.isFinite(cadence) && cadence >= 100 && cadence <= 230;
  const selected = useMemo(() => playlists?.find((p) => p.id === open) ?? null, [playlists, open]);
  const queue = useMemo(
    () => (selected && cadenceValid ? fitPlaylist(selected, cadence, defaultTolerance) : []),
    [selected, cadence, cadenceValid, defaultTolerance],
  );
  const withTempo = selected ? selected.tracks.filter((t) => typeof t.bpm === 'number').length : 0;
  const appleMusic = musicSource === 'appleMusic';

  const noTempo = selected ? selected.tracks.length - withTempo : 0;
  const fitText = !selected
    ? null
    : !cadenceValid
      ? 'Enter a cadence between 100 and 230.'
      : `${queue.length} of ${selected.tracks.length} songs fit ${cadence} ±${defaultTolerance}.` +
        (noTempo > 0 ? ` ${noTempo} have no tempo yet, so they can’t be matched.` : '');
  // VoiceOver: say the new count after the runner changes the cadence, once typing has paused.
  useAnnounce(cadenceEdited && fitText ? fitText.replace('±', 'plus or minus ') : null, { delayMs: 1000 });

  const start = async () => {
    if (!selected) return;
    setStarting(true);
    try {
      // After a restart the player no longer knows these songs: look them up again by id.
      await AppleMusic.catalogSongsByIds(queue.map((t) => t.id));
      onStart(selected, queue, cadence);
    } catch {
      Alert.alert('Couldn’t reach Apple Music', 'Check your connection and that Adagio is allowed to use Apple Music, then try again.');
    } finally {
      setStarting(false);
    }
  };

  const remove = (playlist: SavedImport) => {
    Alert.alert(`Remove “${playlist.name}”?`, 'This only removes the imported list from Adagio.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void removeImport(playlist.id).then(setPlaylists).catch(() => {}) },
    ]);
  };

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets>
        <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={2}>
          Imported playlists
        </Text>
        <Text style={[type.body, styles.muted]}>
          Lists you brought in from other places, matched to songs on Apple Music.
        </Text>

        <Pressable accessibilityRole="button" onPress={onImport} style={({ pressed }) => [styles.importButton, pressed && styles.pressed]}>
          <Ionicons name="add-circle-outline" size={22} color={colors.text} />
          <Text style={type.headline}>Import a playlist</Text>
        </Pressable>

        {playlists == null && <ActivityIndicator color={colors.textMuted} style={styles.gap} />}
        {playlists?.length === 0 && (
          <Text style={[type.body, styles.muted, styles.gap]}>
            Nothing imported yet. You can paste a list of songs, open a CSV file, or use a YouTube Music playlist link.
          </Text>
        )}

        {playlists?.map((playlist) => {
          const isOpen = playlist.id === open;
          return (
            <View key={playlist.id} style={styles.card}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: isOpen }}
                accessibilityLabel={`${playlist.name}, ${playlist.tracks.length} songs`}
                accessibilityActions={[{ name: 'delete', label: 'Remove' }]}
                onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && remove(playlist)}
                onPress={() => setOpen(isOpen ? null : playlist.id)}
                onLongPress={() => remove(playlist)}
                style={styles.cardHeader}
              >
                <View style={styles.cardText}>
                  <Text style={type.title}>{playlist.name}</Text>
                  <Text style={type.caption}>
                    {playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'} · imported{' '}
                    {new Date(playlist.createdAt).toLocaleDateString()}
                  </Text>
                </View>
                <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textMuted} />
              </Pressable>

              {isOpen && (
                <View style={styles.startPanel}>
                  <View style={[styles.row, accessibility && styles.stacked]}>
                    <Text style={[type.headline, styles.flex]} {...HIDDEN_FROM_VOICEOVER}>
                      Target cadence (SPM)
                    </Text>
                    <TextInput
                      style={styles.input}
                      value={cadenceText}
                      onChangeText={(value) => {
                        setCadenceText(value);
                        setCadenceEdited(true);
                      }}
                      keyboardType="number-pad"
                      maxLength={3}
                      inputAccessoryViewID="imported-done"
                      accessibilityLabel="Target cadence, steps per minute"
                    />
                  </View>
                  <Text style={type.caption} accessibilityLiveRegion="polite">
                    {fitText}
                  </Text>
                  {!appleMusic && (
                    <Text style={type.caption}>
                      These are Apple Music songs. Connect Apple Music in Settings to play them.
                    </Text>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: queue.length === 0 || !appleMusic || starting, busy: starting }}
                    disabled={queue.length === 0 || !appleMusic || starting}
                    onPress={() => void start()}
                    style={({ pressed }) => [primaryButton, (queue.length === 0 || !appleMusic) && styles.dim, pressed && styles.pressed]}
                  >
                    {starting ? (
                      <ActivityIndicator color={colors.primaryText} />
                    ) : (
                      <Text style={styles.startText}>
                        {queue.length === 0 ? 'No songs fit this cadence' : `Start with ${queue.length} ${queue.length === 1 ? 'song' : 'songs'}`}
                      </Text>
                    )}
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => remove(playlist)} style={styles.removeLink} hitSlop={8}>
                    <Text style={styles.removeText}>Remove this list</Text>
                  </Pressable>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
      <KeyboardDoneBar nativeID="imported-done" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  muted: { color: colors.textMuted },
  gap: { marginTop: space.lg },
  importButton: { ...card, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 52 },
  card: { ...card, borderRadius: radius.lg, padding: 0 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, minHeight: 56 },
  cardText: { flex: 1, minWidth: 0, gap: 2 },
  startPanel: { padding: space.lg, paddingTop: 0, gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  flex: { flex: 1 },
  input: {
    minWidth: 88,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  startText: { ...type.headline, color: colors.primaryText, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  removeLink: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  removeText: { ...type.caption, color: colors.danger, fontWeight: '600' },
  dim: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});
