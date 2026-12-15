import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { colors } from '../theme/colors';
import { card, mutedCard, primaryButton, radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { HIDDEN_FROM_VOICEOVER, useAnnounce } from '../utils/useAnnounce';
import AppSwitch from '../components/AppSwitch';
import KeyboardDoneBar from '../components/KeyboardDoneBar';
import { useSettings } from '../settings/SettingsContext';
import * as LocalMusic from '../../modules/local-music';
import type { LocalTrack } from '../../modules/local-music';
import { describeStretch, describeTempo, formatBytes, matchLibrary, matchTrack, type LocalMatch } from './matching';
import { toQueueItem, type LocalQueueItem } from './useLocalPlayback';

const FOOTFALL_KEY = 'adagio_footfall_sync';
const TARGET_KEY = 'adagio_local_target';

/** Development only (EXPO_PUBLIC_DEMO_LOCAL=1): made-up songs, so the screen can be seen in the simulator. */
const DEMO: LocalTrack[] | null =
  __DEV__ && process.env.EXPO_PUBLIC_DEMO_LOCAL === '1'
    ? [
        { id: 'd1', title: 'Morning Miles', artist: 'DEMO · The Pacers', durationSec: 214, bpm: 168.2, firstBeatSec: 0.21, confidence: 0.93, alternatives: [84.1], bpmIsManual: false, analysed: true },
        { id: 'd2', title: 'Low Tide', artist: 'DEMO · Harbour Lights', durationSec: 251, bpm: 86.0, firstBeatSec: 0.4, confidence: 0.88, alternatives: [172], bpmIsManual: false, analysed: true },
        { id: 'd3', title: 'Second Wind', artist: 'DEMO · Kite Season', durationSec: 198, bpm: 174.5, firstBeatSec: 0.1, confidence: 0.9, alternatives: [87.25], bpmIsManual: true, analysed: true },
        { id: 'd4', title: 'Slow Burn', artist: 'DEMO · Ada Fields', durationSec: 305, bpm: 120.0, firstBeatSec: 0.3, confidence: 0.81, alternatives: [60, 240], bpmIsManual: false, analysed: true },
        { id: 'd5', title: 'Untitled Demo 4', artist: '', durationSec: 187, alternatives: [], bpmIsManual: false, analysed: false },
      ]
    : null;

export type LocalRunRequest = {
  queue: LocalQueueItem[];
  targetCadence: number;
  tolerance: number;
  footfallSync: boolean;
};

type Props = {
  /** Start a run with these songs. */
  onStart: (request: LocalRunRequest) => void;
  /** The rhythm is already decided (a walk, a ride): songs are matched to it and it can't be changed here. */
  fixedTarget?: number;
};

/**
 * "My music files": import your own audio files, see the tempo Adagio found
 * for each, and start a run where every song plays at exactly your cadence.
 */
export default function LocalLibraryScreen({ onStart, fixedTarget }: Props) {
  const { defaultTolerance } = useSettings();
  const { accessibility } = useTextSize();
  const [tracks, setTracks] = useState<LocalTrack[]>(DEMO ?? []);
  const [loading, setLoading] = useState(!DEMO);
  const [importing, setImporting] = useState(false);
  const [bytes, setBytes] = useState(0);
  const [targetText, setTargetText] = useState(fixedTarget != null ? String(fixedTarget) : '170');
  // True once the runner has typed a target here (not when a saved one loads).
  const [targetEdited, setTargetEdited] = useState(false);
  const [footfallSync, setFootfallSync] = useState(false);
  const available = LocalMusic.isAvailable() || !!DEMO;

  const refresh = useCallback(async () => {
    if (DEMO) return;
    setTracks(await LocalMusic.listTracks());
    setBytes(await LocalMusic.storageBytes());
  }, []);

  useEffect(() => {
    SecureStore.getItemAsync(FOOTFALL_KEY).then((v) => setFootfallSync(v === '1')).catch(() => {});
    if (fixedTarget == null) SecureStore.getItemAsync(TARGET_KEY).then((v) => v && setTargetText(v)).catch(() => {});
    if (DEMO) return;
    refresh()
      .then(() => LocalMusic.analysePending())
      .catch(() => {})
      .finally(() => setLoading(false));
    // Analysis results arrive one song at a time.
    const sub = LocalMusic.addTrackUpdatedListener((updated) => {
      setTracks((list) => list.map((t) => (t.id === updated.id ? updated : t)));
    });
    return () => sub.remove();
  }, [refresh]);

  const target = Number(targetText);
  const targetValid = fixedTarget != null ? target > 0 : Number.isFinite(target) && target >= 100 && target <= 230;
  const matches = useMemo(() => (targetValid ? matchLibrary(tracks, target) : []), [tracks, target, targetValid]);
  const matchById = useMemo(() => new Map(matches.map((m) => [m.track.id, m])), [matches]);
  const analysing = tracks.filter((t) => !t.analysed).length;

  const fitText = !targetValid
    ? 'Enter a cadence between 100 and 230.'
    : `${matches.length} of ${tracks.length} songs can play at ${target} (within 8% of their own speed).`;
  // VoiceOver: say the new count after the runner changes the target, once
  // typing has paused. Not on opening, and not for each song analysed.
  useAnnounce(targetEdited && tracks.length > 0 ? fitText : null, { delayMs: 1000 });

  const importFiles = async () => {
    setImporting(true);
    try {
      const added = await LocalMusic.pickAndImport();
      if (added.length > 0) await refresh();
    } catch {
      Alert.alert('Couldn’t import', 'Those files couldn’t be read. Adagio can use MP3, M4A, WAV and AIFF files that aren’t copy-protected.');
    } finally {
      setImporting(false);
    }
  };

  const remove = (track: LocalTrack) => {
    Alert.alert('Remove this song?', `“${track.title}” is removed from Adagio. Your original file isn’t touched.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void LocalMusic.removeTrack(track.id).then(refresh).catch(() => {}),
      },
    ]);
  };

  const editTempo = (track: LocalTrack) => {
    Alert.prompt(
      'Song tempo',
      `Beats per minute for “${track.title}”. Leave empty to let Adagio work it out again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            const bpm = Number(value);
            const next = value && Number.isFinite(bpm) && bpm >= 40 && bpm <= 260 ? bpm : null;
            if (DEMO) return;
            void LocalMusic.setManualBpm(track.id, next).then(refresh).catch(() => {});
          },
        },
      ],
      'plain-text',
      track.bpm ? String(Math.round(track.bpm * 10) / 10) : '',
      'decimal-pad',
    );
  };

  const start = () => {
    if (fixedTarget == null) void SecureStore.setItemAsync(TARGET_KEY, String(target)).catch(() => {});
    onStart({ queue: matches.map(toQueueItem), targetCadence: target, tolerance: defaultTolerance, footfallSync });
  };

  const toggleFootfall = (on: boolean) => {
    setFootfallSync(on);
    void SecureStore.setItemAsync(FOOTFALL_KEY, on ? '1' : '0').catch(() => {});
  };

  const header = (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={type.display} maxFontSizeMultiplier={2}>
        My music files
      </Text>
      <Text style={[type.body, styles.intro]}>
        Use songs you own. Adagio finds each song’s beat on your iPhone, then plays it at exactly your cadence, without
        changing its pitch. Nothing is uploaded.
      </Text>

      {!available && (
        <View style={styles.notice}>
          <Text style={type.body}>This build doesn’t include local music yet.</Text>
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: importing, disabled: importing || !available }}
        disabled={importing || !available}
        onPress={importFiles}
        style={({ pressed }) => [styles.importButton, pressed && styles.pressed]}
      >
        {importing ? <ActivityIndicator color={colors.text} /> : <Ionicons name="add-circle-outline" size={22} color={colors.text} />}
        <Text style={type.headline}>{importing ? 'Importing…' : 'Add songs from Files'}</Text>
      </Pressable>
      <Text style={type.caption}>
        MP3, M4A, WAV or AIFF. Apple Music downloads and other copy-protected songs can’t be added.
      </Text>

      {tracks.length > 0 && (
        <View style={styles.startCard}>
          <Text accessibilityRole="header" style={type.title}>
            {fixedTarget != null ? 'Start with these songs' : 'Start a run'}
          </Text>
          {fixedTarget != null && <Text style={type.body}>Each song plays at your rhythm: {fixedTarget} a minute.</Text>}
          <View style={[styles.targetRow, accessibility && styles.stacked, fixedTarget != null && { display: 'none' }]}>
            <Text style={[type.headline, styles.targetLabel]} {...HIDDEN_FROM_VOICEOVER}>
              Target cadence (SPM)
            </Text>
            <TextInput
              style={styles.targetInput}
              value={targetText}
              onChangeText={(value) => {
                setTargetText(value);
                setTargetEdited(true);
              }}
              keyboardType="number-pad"
              maxLength={3}
              inputAccessoryViewID="local-done"
              accessibilityLabel="Target cadence, steps per minute"
            />
          </View>
          <Text style={type.caption} accessibilityLiveRegion="polite">
            {fitText + (targetValid && analysing ? ` Still finding the beat in ${analysing}.` : '')}
          </Text>

          <View style={[styles.toggleRow, accessibility && styles.stacked]}>
            <View style={styles.toggleText}>
              {/* The switch carries this label. */}
              <Text style={type.headline} {...HIDDEN_FROM_VOICEOVER}>
                Footfall sync (experimental)
              </Text>
              <Text style={type.caption}>
                Nudges the music by up to 3% so beats land on your steps. Uses this iPhone’s motion sensor: carry it in
                a pocket or waistband, not an armband.
              </Text>
            </View>
            <AppSwitch
              value={footfallSync}
              onValueChange={toggleFootfall}
              trackColor={{ true: colors.secondary, false: colors.border }}
              accessibilityLabel="Footfall sync, experimental"
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: matches.length === 0 }}
            disabled={matches.length === 0}
            onPress={start}
            style={({ pressed }) => [primaryButton, styles.startButton, matches.length === 0 && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.startText}>
              {matches.length === 0 ? 'No songs match yet' : `Start run with ${matches.length} ${matches.length === 1 ? 'song' : 'songs'}`}
            </Text>
          </Pressable>
        </View>
      )}

      {tracks.length > 0 && (
        <Text
          accessibilityRole="header"
          accessibilityLabel={`${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}${bytes > 0 ? `, ${formatBytes(bytes)}` : ''}`}
          style={[type.overline, styles.listLabel]}
        >
          {tracks.length} {tracks.length === 1 ? 'song' : 'songs'}
          {bytes > 0 ? ` · ${formatBytes(bytes)}` : ''}
        </Text>
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      <FlatList
        data={tracks}
        keyExtractor={(t) => t.id}
        ListHeaderComponent={header}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={styles.empty} color={colors.textMuted} />
          ) : (
            <Text style={[type.body, styles.empty]}>No songs yet. Add some from Files to get started.</Text>
          )
        }
        renderItem={({ item }) => (
          <TrackRow
            track={item}
            match={matchById.get(item.id) ?? null}
            target={targetValid ? target : null}
            onEditTempo={() => editTempo(item)}
            onRemove={() => remove(item)}
          />
        )}
      />
      <KeyboardDoneBar nativeID="local-done" />
    </View>
  );
}

/** "128 BPM (two steps per beat)" -> "128 beats per minute (two steps per beat)", for VoiceOver. */
function spokenBpm(text: string): string {
  return text.replace(/\bBPM\b/g, 'beats per minute');
}

function TrackRow({
  track,
  match,
  target,
  onEditTempo,
  onRemove,
}: {
  track: LocalTrack;
  match: LocalMatch | null;
  target: number | null;
  onEditTempo: () => void;
  onRemove: () => void;
}) {
  // Words for where this song stands, never colour alone. `spoken` is the
  // same thing for VoiceOver: commas instead of dots, and units in full.
  let status: string;
  let spoken: string;
  let icon: keyof typeof Ionicons.glyphMap;
  if (!track.analysed) {
    status = 'Finding the beat…';
    spoken = 'Finding the beat';
    icon = 'hourglass-outline';
  } else if (!track.bpm) {
    status = 'No clear beat found. Tap to set the tempo.';
    spoken = 'No clear beat found';
    icon = 'help-circle-outline';
  } else if (match) {
    status = `${describeTempo(match)} · plays ${describeStretch(match.stretch)}`;
    spoken = `${spokenBpm(describeTempo(match))}, plays ${describeStretch(match.stretch)}`;
    icon = 'checkmark-circle';
  } else {
    const anyMatch = target ? matchTrack(track, target, 1) : null;
    status = `${Math.round(track.bpm)} BPM · too far from ${target ?? 'your cadence'}` + (anyMatch ? ` (${describeStretch(anyMatch.stretch)})` : '');
    spoken =
      `${Math.round(track.bpm)} beats per minute, too far from ${target ?? 'your cadence'}` +
      (anyMatch ? `, it would play ${describeStretch(anyMatch.stretch)}` : '');
    icon = 'remove-circle-outline';
  }
  const manual = track.bpmIsManual ? ' · set by you' : '';
  const label = `${track.title}${track.artist ? `, ${track.artist}` : ''}. ${spoken}${track.bpmIsManual ? ', set by you' : ''}.`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Sets this song’s tempo"
      accessibilityActions={[{ name: 'delete', label: 'Remove' }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && onRemove()}
      onPress={onEditTempo}
      onLongPress={onRemove}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={22} color={match ? colors.success : colors.textMuted} />
      <View style={styles.rowBody}>
        <Text style={type.headline}>{track.title}</Text>
        {!!track.artist && <Text style={type.caption}>{track.artist}</Text>}
        <Text style={[type.caption, styles.rowStatus]}>
          {status}
          {manual}
        </Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${track.title}`} onPress={onRemove} hitSlop={10} style={styles.removeButton}>
        <Ionicons name="trash-outline" size={20} color={colors.textMuted} />
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  header: { gap: space.md, marginBottom: space.sm },
  intro: { color: colors.textMuted },
  notice: mutedCard,
  importButton: {
    ...card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 52,
  },
  startCard: { ...card, borderRadius: radius.lg, gap: space.md, marginTop: space.sm },
  targetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  targetLabel: { flex: 1 },
  targetInput: {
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
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  toggleText: { flex: 1, gap: 2 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  startButton: { alignSelf: 'stretch' },
  startText: { ...type.headline, color: colors.primaryText, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
  listLabel: { marginTop: space.md },
  empty: { marginTop: space.xl, textAlign: 'center', color: colors.textMuted },
  row: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowStatus: { color: colors.text },
  removeButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
