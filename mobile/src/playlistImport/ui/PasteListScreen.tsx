// Paste a list: one song per line, with a live count of what was understood.
//
// There is no "Paste from clipboard" button: the app doesn't have
// expo-clipboard installed and the brief said not to add it. The text box
// itself supports the normal iOS paste (long-press > Paste), and the hint
// under the box says so. See the notes file for how to add the button.

import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import KeyboardDoneBar from '../../components/KeyboardDoneBar';
import { colors } from '../../theme/colors';
import { space, type } from '../../theme/design';
import { useAnnounce } from '../../utils/useAnnounce';
import { parseSongList } from '../parseSongList';
import { MAX_IMPORT_SONGS } from '../types';
import { formatLineNumbers, songCountLabel, summarizeParse, toSongInputs } from './importCopy';
import { ImportPage, Notice, partStyles, PrimaryButton, SecondaryButton } from './parts';
import type { SongInput } from './reportReducer';

export type PasteListScreenProps = {
  onContinue: (songs: SongInput[]) => void;
  /**
   * Optional. If the lead adds a clipboard package, pass a function that
   * returns the clipboard's text and a "Paste from clipboard" button appears.
   */
  readClipboard?: () => Promise<string>;
  initialText?: string;
};

const DONE_BAR_ID = 'playlist-import-paste-done';

export default function PasteListScreen({ onContinue, readClipboard, initialText = '' }: PasteListScreenProps) {
  const [text, setText] = useState(initialText);
  const parsed = useMemo(() => parseSongList(text), [text]);
  const summary = useMemo(() => summarizeParse(parsed), [parsed]);
  const hasText = text.trim().length > 0;

  // VoiceOver: say the count once typing or pasting has paused.
  const unclear = summary.unclearLines.length;
  const repeats = summary.duplicateLines.length;
  useAnnounce(
    hasText
      ? [
          songCountLabel(summary.songCount),
          unclear > 0 ? `${unclear} ${unclear === 1 ? "line couldn't" : "lines couldn't"} be read properly` : null,
          repeats > 0 ? `${repeats} ${repeats === 1 ? 'repeat was' : 'repeats were'} left out` : null,
          summary.truncated ? `Only the first ${MAX_IMPORT_SONGS} songs will be imported` : null,
        ]
          .filter(Boolean)
          .join('. ')
      : null,
    { delayMs: 1200, skipFirst: true },
  );

  return (
    <ImportPage
      title="Paste a list"
      intro={'One song per line, written as "Artist – Title". Numbered lists and "Title by Artist" work too.'}
      footer={
        <PrimaryButton
          label={summary.songCount > 0 ? `Continue with ${summary.songCount} ${summary.songCount === 1 ? 'song' : 'songs'}` : 'Continue'}
          disabled={summary.songCount === 0}
          onPress={() => onContinue(toSongInputs(parsed.tracks))}
          hint="Looks for these songs in Apple Music"
        />
      }
    >
      <TextInput
        accessibilityLabel="Song list"
        accessibilityHint="One song per line, artist then title"
        style={[partStyles.input, styles.input]}
        multiline
        value={text}
        onChangeText={setText}
        placeholder={'Queen – Don\'t Stop Me Now\nDua Lipa – Physical\nThe Killers – Mr. Brightside'}
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        textAlignVertical="top"
        inputAccessoryViewID={DONE_BAR_ID}
      />
      <Text style={styles.hint}>To paste, touch and hold inside the box, then choose Paste.</Text>

      {readClipboard ? (
        <SecondaryButton
          label="Paste from clipboard"
          icon="clipboard-outline"
          style={styles.button}
          onPress={() => {
            readClipboard()
              .then((value) => {
                if (value) setText((current) => (current.trim() ? `${current.replace(/\s+$/, '')}\n${value}` : value));
              })
              .catch(() => {});
          }}
        />
      ) : null}
      {hasText ? <SecondaryButton label="Clear" icon="close-outline" style={styles.button} onPress={() => setText('')} /> : null}

      <View accessibilityLiveRegion="polite" style={styles.counts}>
        <Text style={styles.count}>{songCountLabel(summary.songCount)}</Text>
        {summary.unclearLines.length > 0 ? (
          <Notice tone="caution" title={`${summary.unclearLines.length} ${summary.unclearLines.length === 1 ? "line couldn't" : "lines couldn't"} be read properly`}>
            {`${formatLineNumbers(summary.unclearLines)}: no artist could be told apart from the title. They'll be searched by title only, which is less reliable. Write them as "Artist – Title" to fix this.`}
          </Notice>
        ) : null}
        {summary.duplicateLines.length > 0 ? (
          <Notice>{`${formatLineNumbers(summary.duplicateLines)} ${summary.duplicateLines.length === 1 ? 'is a repeat and was' : 'are repeats and were'} left out.`}</Notice>
        ) : null}
        {summary.truncated ? (
          <Notice tone="caution">{`Only the first ${MAX_IMPORT_SONGS} songs will be imported.`}</Notice>
        ) : null}
      </View>
      <KeyboardDoneBar nativeID={DONE_BAR_ID} />
    </ImportPage>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 180 },
  hint: { ...type.caption, marginTop: space.sm },
  button: { marginTop: space.md },
  counts: { marginTop: space.lg },
  count: { ...type.headline, marginBottom: space.md },
});
