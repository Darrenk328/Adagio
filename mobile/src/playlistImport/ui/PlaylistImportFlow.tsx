// The whole playlist import as ONE component, so the lead only has to add a
// single screen to the navigator.
//
// Why one component instead of six routes: the songs being imported (which
// may be YouTube titles) stay in this component's memory and are never put
// in navigation params, where they could be saved along with the
// navigation state. Leave the screen and they're gone.

import React from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { colors } from '../../theme/colors';
import { space } from '../../theme/design';
import AmazonHandoffScreen from './AmazonHandoffScreen';
import CsvImportScreen, { type PickCsvFile } from './CsvImportScreen';
import ImportHubScreen from './ImportHubScreen';
import type { ImportApi } from './importApi';
import MatchReportScreen from './MatchReportScreen';
import { SecondaryButton } from './parts';
import PasteListScreen from './PasteListScreen';
import type { CatalogResolver, ImportedPlaylist, LocalLibraryLookup } from './types';
import { useImportFlow } from './useImportFlow';
import YouTubeImportScreen from './YouTubeImportScreen';

export type PlaylistImportFlowProps = {
  /** Apple Music catalogue lookups (real MusicKit one, or mockCatalogResolver to try it out). */
  resolver: CatalogResolver;
  /** Shows the document picker and returns the chosen file's name and text. */
  pickCsvFile: PickCsvFile;
  /**
   * The runner tapped "Use these N songs". Return a promise if saving takes
   * time: the match report is only forgotten once it resolves. If it rejects,
   * the report stays on screen and the runner is told the save failed.
   */
  onUse: (playlist: ImportedPlaylist) => void | Promise<void>;
  /** "Pick it in Adagio" on the Amazon page: open the Apple Music playlist picker. */
  onOpenPlaylists: () => void;
  localLibrary?: LocalLibraryLookup;
  targetCadence?: number;
  /** Only if a clipboard package is added later. */
  readClipboard?: () => Promise<string>;
  api?: ImportApi;
};

export default function PlaylistImportFlow({
  resolver,
  pickCsvFile,
  onUse,
  onOpenPlaylists,
  localLibrary,
  targetCadence,
  readClipboard,
  api,
}: PlaylistImportFlowProps) {
  const flow = useImportFlow();
  const { step, source } = flow.state;
  const saving = React.useRef(false);

  if (step === 'report' && source) {
    return (
      <MatchReportScreen
        source={source}
        resolver={resolver}
        localLibrary={localLibrary}
        targetCadence={targetCadence}
        api={api}
        onCancel={flow.back}
        onUse={async (playlist) => {
          if (saving.current) return; // a second tap while the first save is still going
          saving.current = true;
          try {
            // Hand the playable songs on. The imported list is forgotten only
            // once they are safely saved, so a failed save loses nothing.
            await onUse(playlist);
          } catch {
            Alert.alert('Couldn’t save', 'The imported playlist couldn’t be saved on this iPhone. Your matched songs are still here, so you can try again.');
            return;
          } finally {
            saving.current = false;
          }
          flow.reset();
        }}
      />
    );
  }

  return (
    <View style={styles.page}>
      {step !== 'hub' ? (
        <View style={styles.backRow}>
          <SecondaryButton
            label="All import options"
            icon="chevron-back"
            onPress={flow.back}
            hint="Goes back to the list of ways to import"
            style={styles.back}
          />
        </View>
      ) : null}
      {step === 'hub' ? <ImportHubScreen onChoose={flow.open} /> : null}
      {step === 'paste' ? (
        <PasteListScreen readClipboard={readClipboard} onContinue={(songs) => flow.toReport({ kind: 'songs', origin: 'paste', songs })} />
      ) : null}
      {step === 'csv' ? (
        <CsvImportScreen
          pickCsvFile={pickCsvFile}
          onContinue={(songs, suggestedName) => flow.toReport({ kind: 'songs', origin: 'csv', songs, suggestedName })}
        />
      ) : null}
      {step === 'youtube' ? (
        <YouTubeImportScreen
          api={api}
          onUsePasteInstead={() => flow.open('paste')}
          onMatched={(matched) =>
            flow.toReport({ kind: 'matched', origin: 'youtube', results: matched.results, truncated: matched.truncated, skipped: matched.skipped })
          }
        />
      ) : null}
      {step === 'amazon' ? (
        <AmazonHandoffScreen onOpenPlaylists={onOpenPlaylists} onUsePaste={() => flow.open('paste')} onUseCsv={() => flow.open('csv')} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  backRow: { paddingHorizontal: space.lg, paddingTop: space.sm },
  back: { alignSelf: 'flex-start' },
});
