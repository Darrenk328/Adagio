// YouTube Music link: paste a playlist link, the backend reads the song
// names with YouTube's official API, and they come back already matched.
//
// Rules this screen follows (YouTube's API terms):
//   - YouTube branding and a Terms of Service link are always on screen.
//   - What comes back from YouTube is handed straight to the report through
//     `onMatched` and never saved, logged or put in navigation params.
//   - Nothing here says the songs will play from YouTube. They can't.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import KeyboardDoneBar from '../../components/KeyboardDoneBar';
import { colors } from '../../theme/colors';
import { space, type } from '../../theme/design';
import { announce, useAnnounce } from '../../utils/useAnnounce';
import type { ImportedTrackResult } from '../matchReport';
import { parseYouTubePlaylistLink } from '../youtubeLink';
import { realImportApi, type ImportApi } from './importApi';
import { messageForError } from './importCopy';
import { ImportPage, Notice, partStyles, PrimaryButton, SecondaryButton, YouTubeAttribution } from './parts';

export type YouTubeMatched = { results: ImportedTrackResult[]; truncated: boolean; skipped: number };

export type YouTubeImportScreenProps = {
  onMatched: (matched: YouTubeMatched) => void;
  /** Shown as buttons when YouTube import isn't available. */
  onUsePasteInstead?: () => void;
  api?: ImportApi;
};

type Availability = 'checking' | 'ready' | 'notConfigured' | 'unknown';

const DONE_BAR_ID = 'playlist-import-youtube-done';

/** The wait can be a minute or two, so the message changes to show it's still alive. */
function waitingMessage(seconds: number): string {
  if (seconds < 8) return 'Reading the playlist from YouTube…';
  if (seconds < 30) return 'Looking up each song and its tempo…';
  if (seconds < 75) return 'Still working. Long playlists can take a minute or two.';
  return 'Nearly there. Keep Adagio open.';
}

export default function YouTubeImportScreen({ onMatched, onUsePasteInstead, api = realImportApi }: YouTubeImportScreenProps) {
  const [availability, setAvailability] = useState<Availability>('checking');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function checkStatus() {
    setAvailability('checking');
    api
      .getImportStatus()
      .then((status) => {
        if (alive.current) setAvailability(status.youtubeConfigured ? 'ready' : 'notConfigured');
      })
      .catch(() => {
        if (alive.current) setAvailability('unknown');
      });
  }
  // Ask once when the screen opens.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(checkStatus, []);

  useEffect(() => {
    if (!busy) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const check = useMemo(() => parseYouTubePlaylistLink(link), [link]);
  const typed = link.trim().length > 0;

  // VoiceOver: say the status when it changes (the wait, an error, a link
  // that can't be used). The short delay lets typing and the button finish
  // being read first.
  const waiting = waitingMessage(seconds);
  useAnnounce(
    busy
      ? waiting
      : error
        ? `Import didn't work. ${error}`
        : !typed
          ? null
          : check.ok
            ? 'That looks like a playlist link. Ready to import.'
            : `This link can't be used. ${check.message}`,
    { delayMs: 600 },
  );

  async function start() {
    if (busy || !check.ok) return;
    setBusy(true);
    setError(null);
    try {
      const response = await api.importYouTubePlaylist(check.canonicalUrl);
      if (!alive.current) return; // screen closed: drop the answer
      if (response.results.length === 0) {
        setError('That playlist has no songs that can be read.');
        return;
      }
      const n = response.results.length;
      announce(`Playlist read. ${n} ${n === 1 ? 'song' : 'songs'}.`);
      onMatched({ results: response.results, truncated: !!response.truncated, skipped: response.skipped ?? 0 });
    } catch (err) {
      if (!alive.current) return;
      const code = (err as { code?: string } | null)?.code;
      if (code === 'YOUTUBE_NOT_CONFIGURED') setAvailability('notConfigured');
      else setError(messageForError(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <ImportPage
      title="YouTube Music link"
      intro="Paste the Share link of a Public or Unlisted playlist. Adagio reads the song names and finds the same songs in Apple Music. The music itself can't be played from YouTube inside Adagio."
      footer={
        availability === 'ready' ? (
          <PrimaryButton
            label={busy ? 'Importing…' : 'Import playlist'}
            disabled={busy || !check.ok}
            onPress={start}
            hint="Reads the playlist and looks for each song"
          />
        ) : undefined
      }
    >
      <YouTubeAttribution text="Playlist details come from YouTube. Song titles are used only to find matches and aren't kept on your iPhone or on Adagio's server." />

      {availability === 'checking' ? (
        <View style={styles.center} accessible accessibilityLabel="Checking whether YouTube import is available">
          <ActivityIndicator color={colors.accentText} />
          <Text style={styles.waiting}>Checking…</Text>
        </View>
      ) : null}

      {availability === 'notConfigured' ? (
        <>
          <Notice title="YouTube import isn't set up yet">
            This part of Adagio isn't switched on yet. Nothing is wrong with your playlist. For now you can paste a song list or use a CSV file.
          </Notice>
          {onUsePasteInstead ? <SecondaryButton label="Paste a list instead" icon="clipboard-outline" onPress={onUsePasteInstead} /> : null}
        </>
      ) : null}

      {availability === 'unknown' ? (
        <>
          <Notice tone="caution" title="Couldn't check YouTube import">
            Adagio couldn't reach its server. Check your connection and try again.
          </Notice>
          <SecondaryButton label="Try again" icon="refresh-outline" onPress={checkStatus} />
        </>
      ) : null}

      {availability === 'ready' ? (
        <>
          <TextInput
            accessibilityLabel="Playlist link"
            accessibilityHint="Paste a YouTube or YouTube Music playlist link"
            style={partStyles.input}
            value={link}
            onChangeText={(value) => {
              setLink(value);
              setError(null);
            }}
            editable={!busy}
            placeholder="https://music.youtube.com/playlist?list=…"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            keyboardType="url"
            returnKeyType="done"
            multiline
            blurOnSubmit
            inputAccessoryViewID={DONE_BAR_ID}
          />
          <Text style={styles.hint}>In YouTube Music: open the playlist, tap Share, then Copy link. To paste, touch and hold inside the box.</Text>

          <View accessibilityLiveRegion="polite" style={styles.status}>
            {typed && !check.ok && !busy ? (
              <Notice tone="caution" title="This link can't be used">
                {check.message}
              </Notice>
            ) : null}
            {typed && check.ok && !busy && !error ? <Notice>That looks like a playlist link. Ready to import.</Notice> : null}
            {busy ? (
              <View style={styles.center} accessible accessibilityRole="progressbar" accessibilityLabel={waiting}>
                <ActivityIndicator color={colors.accentText} />
                <Text style={styles.waiting}>{waiting}</Text>
              </View>
            ) : null}
            {error ? (
              <Notice tone="error" title="Import didn't work">
                {error}
              </Notice>
            ) : null}
          </View>

          <Notice title="Which playlists work">
            Only playlists set to Public or Unlisted can be read. Liked Music, private playlists and automatic mixes can't be shared by link. Up to 500 songs are read.
          </Notice>
        </>
      ) : null}
      <KeyboardDoneBar nativeID={DONE_BAR_ID} />
    </ImportPage>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', paddingVertical: space.lg },
  waiting: { ...type.body, color: colors.textMuted, marginTop: space.sm, textAlign: 'center' },
  hint: { ...type.caption, marginTop: space.sm },
  status: { marginTop: space.lg },
});
