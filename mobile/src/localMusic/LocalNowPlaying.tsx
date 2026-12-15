import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { announce } from '../utils/useAnnounce';
import { describeStretch } from './matching';
import type { useLocalPlayback } from './useLocalPlayback';

type Music = ReturnType<typeof useLocalPlayback>;

const FOOTFALL_TEXT: Record<string, string> = {
  waiting: 'Footfall sync: waiting for your steps',
  acquiring: 'Footfall sync: lining up with your steps…',
  locked: 'Footfall sync: locked to your steps',
  unlockable: 'Footfall sync: your cadence is too far from the target to lock',
  unavailable: 'Footfall sync: this iPhone’s motion sensor isn’t available',
};

/** The now-playing card for a run with the runner's own files. */
export default function LocalNowPlaying({ music, footfallOn }: { music: Music; footfallOn: boolean }) {
  const { accessibility } = useTextSize();
  const song = music.current;

  // VoiceOver: say when footfall sync locks, is lost, or can't work. Only on
  // a change of state, never the running "within 12 ms" number, and not the
  // normal waiting / lining-up stages (they would talk over the run).
  const footfallState = footfallOn ? (music.footfall?.state ?? 'waiting') : null;
  const lastFootfallState = useRef(footfallState);
  useEffect(() => {
    const before = lastFootfallState.current;
    lastFootfallState.current = footfallState;
    if (!footfallState || footfallState === before) return;
    if (footfallState === 'locked') announce('Footfall sync locked to your steps.');
    else if (footfallState === 'unlockable') announce('Footfall sync can’t lock. Your cadence is too far from the target.');
    else if (footfallState === 'unavailable') announce('Footfall sync isn’t available. This iPhone’s motion sensor can’t be used.');
    else if (before === 'locked') announce('Footfall sync lost. Lining up with your steps again.');
  }, [footfallState]);

  if (music.finished || !song) {
    return (
      <View style={styles.card}>
        <Text style={type.body}>
          {music.finished ? 'That was the last song. Your run carries on without music.' : 'Starting your music…'}
        </Text>
      </View>
    );
  }

  const speed = describeStretch(music.rate - 1);
  const tempo = music.heardBpm ? `${Math.round(music.heardBpm)} beats a minute` : null;
  const footfall = footfallOn ? (FOOTFALL_TEXT[music.footfall?.state ?? 'waiting'] ?? FOOTFALL_TEXT.waiting) : null;
  const detailParts = [`Song ${music.position} of ${music.total}`, tempo, speed].filter(Boolean);
  const detail = detailParts.join(' · ');

  return (
    <View style={styles.card}>
      <View style={[styles.row, accessibility && styles.stacked]}>
        <View
          style={styles.text}
          accessible
          accessibilityLabel={`Now playing: ${song.title}${song.artist ? `, ${song.artist}` : ''}. ${detailParts.join(', ')}.`}
        >
          <Text style={type.overline}>Now playing</Text>
          <Text style={type.title}>{song.title}</Text>
          {!!song.artist && <Text style={type.caption}>{song.artist}</Text>}
          <Text style={[type.caption, styles.detail]}>{detail}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip song"
          onPress={music.skip}
          hitSlop={8}
          style={({ pressed }) => [styles.skip, pressed && { opacity: 0.6 }]}
        >
          <Ionicons name="play-skip-forward" size={24} color={colors.text} />
        </Pressable>
      </View>
      {footfall && (
        <View
          style={styles.footfall}
          accessible
          accessibilityLabel={`${footfall}${
            music.footfall?.locked && music.footfall.errorMs != null
              ? `, within ${Math.max(1, Math.round(Math.abs(music.footfall.errorMs)))} milliseconds`
              : ''
          }`}
          accessibilityLiveRegion="polite"
        >
          <Ionicons
            name={music.footfall?.locked ? 'footsteps' : 'footsteps-outline'}
            size={18}
            color={music.footfall?.locked ? colors.success : colors.textMuted}
          />
          <Text style={[type.caption, styles.footfallText]}>
            {footfall}
            {music.footfall?.locked && music.footfall.errorMs != null
              ? ` (within ${Math.max(1, Math.round(Math.abs(music.footfall.errorMs)))} ms)`
              : ''}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card, borderRadius: radius.lg, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  text: { flex: 1, minWidth: 0, gap: 2 },
  detail: { color: colors.text, fontVariant: ['tabular-nums'] },
  skip: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footfall: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  footfallText: { flex: 1, color: colors.text },
});
