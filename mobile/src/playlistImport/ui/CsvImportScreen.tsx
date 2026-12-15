// CSV file: pick a playlist export, see what was understood, continue.
//
// The app has no document picker installed yet, so this screen doesn't open
// one itself. The lead passes in `pickCsvFile`, a function that shows the
// picker and returns the file's name and text (see the notes file for the
// exact 10 lines to plug in with expo-document-picker + expo-file-system).

import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { card, space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { useAnnounce } from '../../utils/useAnnounce';
import { parseCsvSongs, type CsvParseResult } from '../parseCsv';
import { MAX_IMPORT_SONGS, type ParsedSong } from '../types';
import {
  csvColumnsFound,
  csvFormatLabel,
  formatLineNumbers,
  playlistNameFromFile,
  songCountLabel,
  summarizeParse,
  swapArtistTitle,
  toSongInputs,
} from './importCopy';
import { ImportPage, Notice, PrimaryButton, SecondaryButton, SectionLabel } from './parts';
import type { SongInput } from './reportReducer';

/** What the document picker must give back. Null = the runner cancelled. */
export type PickedCsvFile = { name: string; text: string };
export type PickCsvFile = () => Promise<PickedCsvFile | null>;

export type CsvImportScreenProps = {
  pickCsvFile: PickCsvFile;
  onContinue: (songs: SongInput[], suggestedName: string) => void;
};

/** Files bigger than this (in characters) are refused: a real playlist export is far smaller. */
const MAX_CSV_CHARS = 5_000_000;

type Loaded = { name: string; result: CsvParseResult; tracks: ParsedSong[]; swapped: boolean };

export default function CsvImportScreen({ pickCsvFile, onContinue }: CsvImportScreenProps) {
  const { accessibility } = useTextSize();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const summary = useMemo(() => (loaded ? summarizeParse(loaded.result) : null), [loaded]);

  async function choose() {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      const file = await pickCsvFile();
      if (!file) return; // cancelled: keep whatever was showing
      if (file.text.length > MAX_CSV_CHARS) {
        setLoaded(null);
        setError('That file is too big to be a playlist export. Pick a smaller CSV file.');
        return;
      }
      const result = parseCsvSongs(file.text);
      setLoaded({ name: file.name, result, tracks: result.tracks, swapped: false });
    } catch {
      setError("That file couldn't be opened. Make sure it is a CSV (text) file and try again.");
    } finally {
      setPicking(false);
    }
  }

  const count = loaded?.tracks.length ?? 0;
  const preview = loaded ? loaded.tracks.slice(0, 5) : [];
  // An Exportify file's Tempo column is Spotify's own number: never used.
  const keepTempo = !!loaded && loaded.result.format !== 'exportify';
  const hasTempoColumn = !!loaded && loaded.tracks.some((t) => typeof t.tempo === 'number');

  // VoiceOver: say the error, or what was found in the file, when it appears.
  const columnOrder = loaded?.swapped
    ? 'Reading the first column as the title and the second as the artist.'
    : 'Reading the first column as the artist and the second as the title.';
  useAnnounce(
    error
      ? `Couldn't read the file. ${error}`
      : loaded && summary
        ? `${loaded.name}. ${songCountLabel(count)}.${summary.guessedColumns ? ` No header row. ${columnOrder}` : ''}`
        : null,
    { delayMs: 600 },
  );

  return (
    <ImportPage
      title="CSV file"
      intro="Pick a playlist file exported from Exportify (Spotify), Soundiiz, TuneMyMusic, or any spreadsheet with Title and Artist columns."
      footer={
        <PrimaryButton
          label={count > 0 ? `Continue with ${count} ${count === 1 ? 'song' : 'songs'}` : 'Continue'}
          disabled={count === 0}
          hint="Looks for these songs in Apple Music"
          onPress={() => {
            if (loaded) onContinue(toSongInputs(loaded.tracks, keepTempo), playlistNameFromFile(loaded.name));
          }}
        />
      }
    >
      <SecondaryButton
        label={picking ? 'Opening…' : loaded ? 'Choose a different file' : 'Choose a CSV file'}
        icon="document-text-outline"
        disabled={picking}
        onPress={choose}
      />

      {error ? (
        <View style={styles.block}>
          <Notice tone="error" title="Couldn't read the file">
            {error}
          </Notice>
        </View>
      ) : null}

      {loaded && summary ? (
        <View accessibilityLiveRegion="polite">
          <SectionLabel>What was found</SectionLabel>
          <View style={styles.card}>
            <Text style={styles.fileName}>{loaded.name}</Text>
            <Text style={styles.detail}>{`Format: ${csvFormatLabel(loaded.result.format)}`}</Text>
            <Text style={styles.detail}>{`Columns: ${csvColumnsFound(loaded.tracks).join(', ')}`}</Text>
            <Text style={styles.count}>{songCountLabel(count)}</Text>
          </View>

          {summary.guessedColumns ? (
            <Notice tone="caution" title="No header row">
              <Text style={styles.noticeText}>
                {columnOrder}
                {' Check the preview below. If they are the wrong way round, swap them.'}
              </Text>
              <SecondaryButton
                label="Swap artist and title"
                icon="swap-horizontal-outline"
                style={styles.swap}
                onPress={() =>
                  setLoaded((current) =>
                    current ? { ...current, tracks: swapArtistTitle(current.tracks), swapped: !current.swapped } : current,
                  )
                }
              />
            </Notice>
          ) : null}
          {summary.skippedLines.length > 0 ? (
            <Notice>{`${formatLineNumbers(summary.skippedLines, 6, 'Row')} had no song title and ${summary.skippedLines.length === 1 ? 'was' : 'were'} skipped.`}</Notice>
          ) : null}
          {summary.unclearLines.length > 0 ? (
            <Notice tone="caution">{`${formatLineNumbers(summary.unclearLines, 6, 'Row')} ${summary.unclearLines.length === 1 ? 'has' : 'have'} no artist, so ${summary.unclearLines.length === 1 ? 'it' : 'they'} will be searched by title only.`}</Notice>
          ) : null}
          {summary.duplicateLines.length > 0 ? (
            <Notice>{`${summary.duplicateLines.length} repeated ${summary.duplicateLines.length === 1 ? 'row was' : 'rows were'} left out.`}</Notice>
          ) : null}
          {summary.truncated ? <Notice tone="caution">{`Only the first ${MAX_IMPORT_SONGS} songs will be imported.`}</Notice> : null}
          {hasTempoColumn && !keepTempo ? (
            <Notice>This file has a Tempo column from Spotify. Adagio doesn't use it; it looks each tempo up itself.</Notice>
          ) : null}
          {count === 0 ? (
            <Notice tone="caution" title="No songs found">
              This file needs a Title column and an Artist column, or two columns in the order Artist, Title.
            </Notice>
          ) : null}

          {preview.length > 0 ? (
            <>
              <SectionLabel>{`First ${preview.length} ${preview.length === 1 ? 'row' : 'rows'}`}</SectionLabel>
              <View style={styles.card}>
                {preview.map((song, i) => (
                  <View
                    key={`${song.line}-${i}`}
                    accessible
                    accessibilityLabel={`Row ${song.line}. Title: ${song.title}. Artist: ${song.artist || 'none'}.`}
                    style={[styles.previewRow, accessibility && styles.previewRowStacked, i > 0 && styles.previewDivider]}
                  >
                    <Text style={[styles.previewTitle, !accessibility && styles.previewCell]}>{song.title}</Text>
                    <Text style={[styles.previewArtist, !accessibility && styles.previewCell]}>{song.artist || 'No artist'}</Text>
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </View>
      ) : null}
    </ImportPage>
  );
}

const styles = StyleSheet.create({
  block: { marginTop: space.md },
  card: { ...card, marginBottom: space.md },
  fileName: { ...type.headline, marginBottom: space.xs },
  detail: { ...type.caption, marginBottom: space.xs },
  count: { ...type.headline, marginTop: space.sm },
  noticeText: { ...type.body },
  swap: { marginTop: space.md, alignSelf: 'flex-start' },
  previewRow: { flexDirection: 'row', paddingVertical: space.sm },
  previewRowStacked: { flexDirection: 'column' },
  previewDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  previewCell: { flex: 1, marginRight: space.sm },
  previewTitle: { ...type.body, fontWeight: '600' },
  previewArtist: { ...type.body, color: colors.textMuted },
});
