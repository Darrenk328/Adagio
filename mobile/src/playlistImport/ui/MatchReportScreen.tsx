// The match report: "38 of 45 found", with every song listed.
//
// What happens when this screen opens:
//   1. Songs are sent to the backend 40 at a time. It answers with each
//      song's ISRC and BPM. (YouTube playlists arrive already answered.)
//   2. Each answered song is looked up in Apple Music through the
//      `resolver` prop, so we end up with something that can really play.
//   3. The runner checks the unsure ones, then taps "Use these N songs".
//
// Privacy: everything is held in this component's state. Nothing is saved,
// logged, or put in navigation params. Leaving the screen (Cancel, back, or
// the app closing it) throws the whole list away. Only the Apple Music
// song's own id/title/artist and the BPM are handed on through `onUse`.

import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Image, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, radius, space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { HIDDEN_FROM_VOICEOVER, useAnnounce } from '../../utils/useAnnounce';
import { YOUTUBE_ATTRIBUTION_TEXT } from '../constants';
import type { ImportedTrackResult } from '../matchReport';
import type { ReportSource } from './flowReducer';
import { realImportApi, type ImportApi } from './importApi';
import { MAX_FIELD_LENGTH, messageForError } from './importCopy';
import { Notice, partStyles, PrimaryButton, ProgressBar, SecondaryButton, YouTubeAttribution } from './parts';
import {
  batchesOf,
  bpmLabel,
  bpmOf,
  bucketOf,
  buildImportedPlaylist,
  DEFAULT_PLAYLIST_NAME,
  EMPTY_REPORT,
  headlineOf,
  playableOf,
  progressOf,
  reportReducer,
  resolveInputFor,
  rowAccessibilityLabel,
  sectionsOf,
  tempoNote,
  usableTracks,
  type ReportRow,
  type RowBucket,
  type SongInput,
} from './reportReducer';
import { resolveMany, resolveToCatalog } from './resolveToCatalog';
import type { CatalogResolver, ImportedPlaylist, LocalLibraryLookup } from './types';

export type MatchReportScreenProps = {
  /** The songs to match (paste/CSV) or rows the backend already matched (YouTube). */
  source: ReportSource;
  /** Apple Music catalogue lookups. The lead passes the real MusicKit-backed one. */
  resolver: CatalogResolver;
  /** Optional: songs already on the phone win over Apple Music. */
  localLibrary?: LocalLibraryLookup;
  /** Optional: the cadence the runner is aiming for, to word the half/double-time notes. */
  targetCadence?: number;
  onUse: (result: ImportedPlaylist) => void | Promise<void>;
  /** Called after the data has been dropped. */
  onCancel: () => void;
  api?: ImportApi;
};

const SECTION_TITLES: Record<RowBucket, string> = {
  check: 'Check these',
  matched: 'Matched',
  notFound: 'Not found',
  removed: 'Removed',
  working: 'Still checking',
};
// "Check these" comes first because it's the only section that needs the runner to do something.
const SECTION_ORDER: RowBucket[] = ['check', 'matched', 'notFound', 'removed', 'working'];

type RowActions = {
  keep: (id: number) => void;
  remove: (id: number) => void;
  restore: (id: number) => void;
  edit: (row: ReportRow) => void;
};

export default function MatchReportScreen({
  source,
  resolver,
  localLibrary,
  targetCadence,
  onUse,
  onCancel,
  api = realImportApi,
}: MatchReportScreenProps) {
  const { accessibility } = useTextSize();
  const [state, dispatch] = useReducer(reportReducer, EMPTY_REPORT);
  const [name, setName] = useState(source.kind === 'songs' && source.suggestedName ? source.suggestedName : DEFAULT_PLAYLIST_NAME);
  const [editing, setEditing] = useState<{ id: number; artist: string; title: string } | null>(null);

  // `alive` goes false when the screen closes; `runId` changes when a new
  // run starts. Any answer that arrives for an old run is ignored.
  const alive = useRef(true);
  const runId = useRef(0);
  const resumeFrom = useRef(0);

  // The newest props, read through a ref so the matching run doesn't
  // restart just because the parent re-rendered with a new object.
  const latest = useRef({ api, resolver, localLibrary });
  latest.current = { api, resolver, localLibrary };

  const runSongs = async (songs: SongInput[], from: number) => {
    const id = ++runId.current;
    const stopped = () => !alive.current || runId.current !== id;
    for (const batch of batchesOf(songs, undefined, from)) {
      resumeFrom.current = batch.start;
      let results: ImportedTrackResult[];
      try {
        const response = await latest.current.api.matchImportedTracks(batch.items);
        results = response.results.map((r) => ({ ...r, index: r.index + batch.start }));
      } catch (err) {
        if (!stopped()) dispatch({ type: 'failed', message: messageForError(err) });
        return;
      }
      if (stopped()) return;
      dispatch({ type: 'batchMatched', results });
      const byId = new Map(results.map((r) => [r.index, r]));
      const inputs = batch.items.map((song, i) => resolveInputFor(song, byId.get(batch.start + i) ?? null));
      await resolveMany(inputs, latest.current.resolver, {
        localLibrary: latest.current.localLibrary,
        shouldStop: stopped,
        onResolved: (position, resolution) => dispatch({ type: 'rowResolved', id: batch.start + position, resolution }),
      });
      if (stopped()) return;
    }
    resumeFrom.current = songs.length;
    dispatch({ type: 'finished' });
  };

  const runMatched = async (results: ImportedTrackResult[]) => {
    const id = ++runId.current;
    const stopped = () => !alive.current || runId.current !== id;
    const inputs = results.map((r) => resolveInputFor({ artist: r.artist, title: r.title }, r));
    await resolveMany(inputs, latest.current.resolver, {
      localLibrary: latest.current.localLibrary,
      shouldStop: stopped,
      onResolved: (position, resolution) => dispatch({ type: 'rowResolved', id: position, resolution }),
    });
    if (!stopped()) dispatch({ type: 'finished' });
  };

  // Runs once, when the screen opens. To match a different list, show the
  // screen again with a new `key` (PlaylistImportFlow does this for you).
  useEffect(() => {
    alive.current = true;
    if (source.kind === 'songs') {
      dispatch({ type: 'startSongs', songs: source.songs });
      runSongs(source.songs, 0);
    } else {
      dispatch({ type: 'startMatched', results: source.results });
      runMatched(source.results);
    }
    return () => {
      // Screen closed: stop listening and forget everything.
      alive.current = false;
      runId.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const retryFailedBatch = () => {
    if (source.kind !== 'songs') return;
    dispatch({ type: 'retry' });
    runSongs(source.songs, resumeFrom.current);
  };

  const searchAgain = async (id: number, artistRaw: string, titleRaw: string) => {
    const artist = artistRaw.trim().slice(0, MAX_FIELD_LENGTH);
    const title = titleRaw.trim().slice(0, MAX_FIELD_LENGTH);
    if (!title) return;
    setEditing(null);
    dispatch({ type: 'searchAgainStarted', id, artist, title });
    const mine = runId.current;
    let backend: ImportedTrackResult | null = null;
    try {
      // A YouTube import's titles must never be stored, including on this second search.
      const response = await latest.current.api.matchImportedTracks([{ artist, title }], undefined, { noStore: source.origin === 'youtube' });
      backend = response.results[0] ?? null;
    } catch {
      // No BPM this time, but Apple Music can still be searched.
      backend = null;
    }
    const resolution = await resolveToCatalog(resolveInputFor({ artist, title }, backend), latest.current.resolver, {
      localLibrary: latest.current.localLibrary,
    });
    if (!alive.current || runId.current !== mine) return;
    dispatch({ type: 'searchAgainFinished', id, backend, resolution });
  };

  const cancel = () => {
    runId.current += 1;
    dispatch({ type: 'reset' });
    setEditing(null);
    onCancel();
  };

  const actions: RowActions = useMemo(
    () => ({
      keep: (id) => dispatch({ type: 'keep', id }),
      remove: (id) => dispatch({ type: 'remove', id }),
      restore: (id) => dispatch({ type: 'restore', id }),
      edit: (row) => setEditing({ id: row.id, artist: row.artist, title: row.title }),
    }),
    [],
  );

  const sections = useMemo(() => {
    const buckets = sectionsOf(state);
    return SECTION_ORDER.filter((key) => buckets[key].length > 0).map((key) => ({
      key,
      title: `${SECTION_TITLES[key]} (${buckets[key].length})`,
      data: buckets[key],
    }));
  }, [state]);

  const progress = progressOf(state);
  const usable = useMemo(() => usableTracks(state).tracks.length, [state]);
  const waitingForCheck = sections.find((s) => s.key === 'check')?.data.length ?? 0;
  const working = state.phase === 'working';
  const fromYouTube = source.kind === 'matched';

  // VoiceOver: say when matching finishes or stops. Built only when the
  // phase changes, so Keep / Remove afterwards don't set it off again.
  const [phaseMessage, setPhaseMessage] = useState<string | null>(null);
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (said.current === state.phase) return;
    if (state.phase === 'working') {
      said.current = null;
      setPhaseMessage(null);
      return;
    }
    // 'done' with no rows is the empty report before the songs are loaded in.
    if (state.phase === 'done' && state.rows.length === 0) return;
    said.current = state.phase;
    setPhaseMessage(
      state.phase === 'error'
        ? `Matching stopped. ${state.error ?? 'Something went wrong.'} The songs already checked are kept.`
        : `Matching finished. ${headlineOf(state)}.` +
            (waitingForCheck > 0 ? ` ${waitingForCheck} ${waitingForCheck === 1 ? 'song needs' : 'songs need'} a Keep or Remove.` : ''),
    );
  }, [state, waitingForCheck]);
  useAnnounce(phaseMessage);

  const checkNote =
    waitingForCheck > 0 ? (
      <Text style={styles.footerNote}>
        {`${waitingForCheck} ${waitingForCheck === 1 ? 'song needs' : 'songs need'} a Keep or Remove. Until then ${waitingForCheck === 1 ? "it's" : "they're"} left out.`}
      </Text>
    ) : null;
  const cancelButton = <SecondaryButton label="Cancel" onPress={cancel} hint="Leaves the import. Nothing is saved." style={styles.cancel} />;

  return (
    <View style={styles.page}>
      <SectionList
        sections={sections}
        keyExtractor={(row) => String(row.id)}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        initialNumToRender={20}
        ListHeaderComponent={
          <View>
            <Text accessibilityRole="header" style={styles.title}>
              Match report
            </Text>
            <Text style={styles.headline} accessibilityLiveRegion="polite">
              {headlineOf(state)}
            </Text>
            {working ? (
              <View style={styles.progress}>
                <ProgressBar fraction={progress.fraction} label={progress.message} />
                {/* The bar already speaks this message. */}
                <Text style={styles.progressText} {...HIDDEN_FROM_VOICEOVER}>
                  {progress.message}
                </Text>
              </View>
            ) : null}
            {state.phase === 'error' ? (
              <View style={styles.block}>
                <Notice tone="error" title="Matching stopped">
                  {`${state.error ?? 'Something went wrong.'} The songs already checked are kept below.`}
                </Notice>
                <SecondaryButton label="Try again" icon="refresh-outline" onPress={retryFailedBatch} />
              </View>
            ) : null}
            {fromYouTube ? (
              <View style={styles.block}>
                <YouTubeAttribution text={`${YOUTUBE_ATTRIBUTION_TEXT}. Titles are used only to find matches and aren't kept.`} />
                {source.kind === 'matched' && source.truncated ? (
                  <Notice tone="caution">This playlist is longer than 500 songs, so only the first 500 were read.</Notice>
                ) : null}
                {source.kind === 'matched' && source.skipped ? (
                  <Notice>{`${source.skipped} private or deleted ${source.skipped === 1 ? 'video was' : 'videos were'} skipped.`}</Notice>
                ) : null}
              </View>
            ) : null}
            <Text style={styles.fieldLabel} {...HIDDEN_FROM_VOICEOVER}>
              Playlist name
            </Text>
            <TextInput
              accessibilityLabel="Playlist name"
              style={partStyles.input}
              value={name}
              onChangeText={setName}
              maxLength={80}
              returnKeyType="done"
              placeholder={DEFAULT_PLAYLIST_NAME}
              placeholderTextColor={colors.textMuted}
            />
            <Text style={styles.explain}>
              Songs play from Apple Music (or your own files). A song marked "No tempo yet" can still be used, but it can't be matched to a cadence until its tempo is known.
            </Text>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <Text accessibilityRole="header" style={styles.sectionHeader}>
            {section.title}
          </Text>
        )}
        renderItem={({ item }) =>
          editing && editing.id === item.id ? (
            <SearchAgainEditor
              artist={editing.artist}
              title={editing.title}
              stacked={accessibility}
              onChange={(artist, title) => setEditing({ id: item.id, artist, title })}
              onCancel={() => setEditing(null)}
              onSearch={() => searchAgain(item.id, editing.artist, editing.title)}
            />
          ) : (
            <ReportRowView row={item} actions={actions} stacked={accessibility} targetCadence={targetCadence} />
          )
        }
        // At the Accessibility text sizes the note and Cancel scroll with the
        // list, so the pinned footer (one button) doesn't fill the screen.
        ListFooterComponent={
          accessibility ? (
            <View style={styles.listFooter}>
              {checkNote}
              {cancelButton}
            </View>
          ) : null
        }
      />
      <View style={styles.footer}>
        {accessibility ? null : checkNote}
        <PrimaryButton
          label={working ? 'Matching…' : usable === 1 ? 'Use this 1 song' : `Use these ${usable} songs`}
          disabled={working || usable === 0}
          hint="Adds these songs to Adagio as a playlist"
          onPress={() => onUse(buildImportedPlaylist(state, name))}
        />
        {accessibility ? null : cancelButton}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------

const ReportRowView = React.memo(function ReportRowView({
  row,
  actions,
  stacked,
  targetCadence,
}: {
  row: ReportRow;
  actions: RowActions;
  stacked: boolean;
  targetCadence?: number;
}) {
  const bucket = bucketOf(row);
  const playable = playableOf(row);
  const { bpm } = bpmOf(row);
  const note = tempoNote(bpm, targetCadence);
  const asked = row.artist ? `${row.artist} – ${row.title}` : row.title;

  // Each row is ONE VoiceOver item. Its buttons are offered as custom
  // actions (swipe up/down), because buttons inside a grouped row can't be
  // reached one by one.
  const a11yActions: { name: string; label: string }[] = [];
  if (bucket === 'check') a11yActions.push({ name: 'keep', label: 'Keep' }, { name: 'remove', label: 'Remove' });
  if (bucket === 'matched') a11yActions.push({ name: 'remove', label: 'Remove' });
  if (bucket === 'notFound' && !row.retrying) a11yActions.push({ name: 'edit', label: 'Search again' });
  if (bucket === 'removed') a11yActions.push({ name: 'restore', label: 'Put back' });

  const showMatch = bucket === 'matched' || bucket === 'check' || (bucket === 'removed' && !!playable);

  return (
    <View
      accessible
      accessibilityLabel={rowAccessibilityLabel(row, targetCadence)}
      accessibilityHint={a11yActions.length > 0 ? `Actions available: ${a11yActions.map((a) => a.label).join(', ')}.` : undefined}
      accessibilityActions={a11yActions}
      onAccessibilityAction={(event) => {
        const action = event.nativeEvent.actionName;
        if (action === 'keep') actions.keep(row.id);
        else if (action === 'remove') actions.remove(row.id);
        else if (action === 'restore') actions.restore(row.id);
        else if (action === 'edit') actions.edit(row);
      }}
      style={styles.row}
    >
      <View style={styles.rowTop}>
        {showMatch && playable?.albumArtUrl && !stacked ? <Image source={{ uri: playable.albumArtUrl }} style={styles.art} /> : null}
        <View style={styles.rowText}>
          {showMatch && playable ? (
            <>
              <Text style={styles.rowTitle}>{playable.title}</Text>
              <Text style={styles.rowArtist}>{playable.artist}</Text>
            </>
          ) : (
            <>
              <Text style={styles.rowTitle}>{row.title}</Text>
              {row.artist ? <Text style={styles.rowArtist}>{row.artist}</Text> : null}
            </>
          )}
        </View>
      </View>

      {bucket === 'check' ? (
        <View style={styles.checkBox}>
          <Text style={styles.small}>{`You asked for: ${asked}`}</Text>
          {row.resolution?.reason ? <Text style={styles.small}>{row.resolution.reason}</Text> : null}
        </View>
      ) : null}
      {bucket === 'notFound' ? (
        <Text style={styles.small}>
          {row.retrying ? 'Searching…' : row.resolution?.reason ?? 'Not in the Apple Music catalogue.'}
        </Text>
      ) : null}
      {bucket === 'working' ? (
        <View style={styles.tags}>
          <ActivityIndicator size="small" color={colors.accentText} />
          <Text style={[styles.small, styles.workingText]}>Checking…</Text>
        </View>
      ) : null}

      {showMatch ? (
        <View style={styles.tags}>
          {playable?.local ? <Tag icon="phone-portrait-outline" text="On this iPhone" /> : null}
          <Tag icon={bpm === null ? 'help-circle-outline' : 'pulse-outline'} text={bpmLabel(row)} muted={bpm === null} />
          {note ? <Tag icon="repeat-outline" text={note} /> : null}
        </View>
      ) : null}

      {a11yActions.length > 0 ? (
        <View style={[styles.buttons, stacked && styles.buttonsStacked]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {bucket === 'check' ? (
            <SecondaryButton label="Keep" icon="checkmark-outline" onPress={() => actions.keep(row.id)} style={[styles.rowButton, stacked && styles.rowButtonStacked]} />
          ) : null}
          {bucket === 'check' || bucket === 'matched' ? (
            <SecondaryButton label="Remove" icon="close-outline" onPress={() => actions.remove(row.id)} style={[styles.rowButton, stacked && styles.rowButtonStacked]} />
          ) : null}
          {bucket === 'notFound' && !row.retrying ? (
            <SecondaryButton label="Search again" icon="search-outline" onPress={() => actions.edit(row)} style={[styles.rowButton, stacked && styles.rowButtonStacked]} />
          ) : null}
          {bucket === 'removed' ? (
            <SecondaryButton label="Put back" icon="arrow-undo-outline" onPress={() => actions.restore(row.id)} style={[styles.rowButton, stacked && styles.rowButtonStacked]} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

/** A small labelled chip. Always icon + words, never colour alone. */
function Tag({ icon, text, muted }: { icon: keyof typeof Ionicons.glyphMap; text: string; muted?: boolean }) {
  return (
    <View style={styles.tag}>
      <Ionicons name={icon} size={14} color={muted ? colors.textMuted : colors.text} style={styles.tagIcon} />
      <Text style={[styles.tagText, muted && styles.tagTextMuted]}>{text}</Text>
    </View>
  );
}

/** The little form behind "Search again": fix the artist/title and retry one song. */
function SearchAgainEditor({
  artist,
  title,
  stacked,
  onChange,
  onCancel,
  onSearch,
}: {
  artist: string;
  title: string;
  stacked: boolean;
  onChange: (artist: string, title: string) => void;
  onCancel: () => void;
  onSearch: () => void;
}) {
  return (
    <View style={[styles.row, styles.editor]}>
      <Text accessibilityRole="header" style={styles.rowTitle}>
        Search again
      </Text>
      <Text style={styles.fieldLabel} {...HIDDEN_FROM_VOICEOVER}>
        Artist
      </Text>
      <TextInput
        accessibilityLabel="Artist"
        style={partStyles.input}
        value={artist}
        onChangeText={(value) => onChange(value, title)}
        autoCorrect={false}
        maxLength={MAX_FIELD_LENGTH}
        returnKeyType="next"
      />
      <Text style={styles.fieldLabel} {...HIDDEN_FROM_VOICEOVER}>
        Title
      </Text>
      <TextInput
        accessibilityLabel="Song title"
        style={partStyles.input}
        value={title}
        onChangeText={(value) => onChange(artist, value)}
        autoCorrect={false}
        maxLength={MAX_FIELD_LENGTH}
        returnKeyType="search"
        onSubmitEditing={onSearch}
      />
      <View style={[styles.buttons, stacked && styles.buttonsStacked]}>
        <SecondaryButton label="Search" icon="search-outline" disabled={!title.trim()} onPress={onSearch} style={[styles.rowButton, stacked && styles.rowButtonStacked]} />
        <SecondaryButton label="Cancel" onPress={onCancel} hint="Closes this form without searching" style={[styles.rowButton, stacked && styles.rowButtonStacked]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  title: { ...type.title, fontSize: 24 },
  headline: { ...type.display, fontSize: 28, marginTop: space.xs, marginBottom: space.md },
  progress: { marginBottom: space.md },
  progressText: { ...type.caption, marginTop: space.sm },
  block: { marginBottom: space.md },
  fieldLabel: { ...type.caption, fontWeight: '600', marginTop: space.md, marginBottom: space.xs },
  explain: { ...type.caption, marginTop: space.md },
  sectionHeader: { ...type.overline, marginTop: space.xl, marginBottom: space.sm },
  row: { ...card, padding: space.md, marginBottom: space.sm },
  editor: { backgroundColor: colors.surfaceMuted },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  art: { width: 44, height: 44, borderRadius: radius.sm, marginRight: space.md, backgroundColor: colors.border },
  rowText: { flex: 1 },
  rowTitle: { ...type.headline },
  rowArtist: { ...type.caption, marginTop: 2 },
  checkBox: { marginTop: space.sm },
  small: { ...type.caption, marginTop: space.xs },
  workingText: { marginLeft: space.sm, marginTop: 0 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: space.sm },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    marginRight: space.sm,
    marginBottom: space.xs,
    flexShrink: 1,
  },
  tagIcon: { marginRight: space.xs },
  tagText: { fontSize: 13, fontWeight: '600', color: colors.text, flexShrink: 1 },
  tagTextMuted: { color: colors.textMuted },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.sm },
  buttonsStacked: { flexDirection: 'column' },
  rowButton: { marginRight: space.sm, marginTop: space.xs },
  rowButtonStacked: { marginRight: 0 },
  footer: {
    padding: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  footerNote: { ...type.caption, marginBottom: space.sm },
  cancel: { marginTop: space.sm },
  listFooter: { marginTop: space.lg },
});
