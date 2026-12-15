import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { WorkoutStackParamList } from '../../navigation/WorkoutStack';
import { colors } from '../../theme/colors';
import { card, radius, space } from '../../theme/design';
import { BigButton, NoteCard, Stepper, useMoveType } from '../../components/ui/move';
import * as LocalMusic from '../../../modules/local-music';
import { useSettings } from '../../settings/SettingsContext';
import { useWorkoutHistory } from '../../workout/WorkoutHistoryContext';
import { useActivityProfile } from '../../activity/ActivityProfileContext';
import RunList from '../../components/RunList';
import { SWIM_CHECK_FIRST, SWIM_SAFETY, WELLNESS_DISCLAIMER } from '../../safety/copy';
import { SWIM } from '../../safety/gentleDefaults';
import { SWIM_PLAYLIST_APPLE_MUSIC, SWIM_PLAYLIST_HOW_TO, playlistText, swimPlaylist } from '../swim';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'SwimHome'>;

const APPLE_WATCH_STEPS = [
  'Leave your iPhone in the locker. The swim is recorded on your watch.',
  'On your Apple Watch, open Adagio and tap Swim.',
  'Pick the pool length, and a stroke rhythm if you want one.',
  'Swim. Your watch counts your strokes and lengths, and taps your wrist in time if you chose a rhythm.',
  'The screen locks in the water. Hold the Digital Crown to unlock it, then tap End.',
  'Your swim appears here when your iPhone is nearby.',
];

// The Garmin cannot count strokes or lengths for Adagio: lengths are marked with a button.
const GARMIN_STEPS = [
  'Leave your iPhone in the locker. The swim is recorded on your watch.',
  'On your Garmin, open Adagio. In the first minute, follow the “Swim?” line at the bottom of the screen.',
  'Pick the pool length, and a stroke beat if you want one. Press START.',
  'Press BACK at the end of each length. Your watch taps your wrist in time if you chose a beat.',
  'Press START to rest. While resting, press BACK to save your swim.',
  'Your swim appears here when your iPhone is nearby.',
];

/**
 * Swimming on the phone: the safety note, how to start a swim on the
 * watch, a playlist of the person's own songs that fit their stroke
 * rhythm, and the swims the watch has sent back.
 */
export default function SwimHomeScreen({ navigation }: Props) {
  const t = useMoveType();
  const { cadenceSource } = useSettings();
  const { workouts, removeWorkout } = useWorkoutHistory();
  const { profile, updateProfile } = useActivityProfile();
  const swims = useMemo(() => workouts.filter((w) => w.activity === 'swim').slice(0, 5), [workouts]);
  const lastRate = swims.find((s) => s.swim?.avgStrokesPerMin != null)?.swim?.avgStrokesPerMin ?? null;
  // The rhythm the playlist is built for: the saved one, or the last swim's own, or a middling 30.
  const rate = profile.swim.targetStrokes > 0 ? profile.swim.targetStrokes : Math.round(lastRate ?? 30);
  const [tracks, setTracks] = useState<LocalMusic.LocalTrack[]>([]);
  useEffect(() => {
    if (!LocalMusic.isAvailable()) return;
    LocalMusic.listTracks().then(setTracks).catch(() => {});
  }, []);
  const songs = useMemo(() => swimPlaylist(tracks, rate), [tracks, rate]);
  const hasWatch = cadenceSource === 'appleWatch' || cadenceSource === 'garmin';
  const steps = cadenceSource === 'garmin' ? GARMIN_STEPS : APPLE_WATCH_STEPS;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={t.title}>
        Swimming
      </Text>
      <NoteCard icon="warning-outline" title={SWIM_SAFETY} text={SWIM_CHECK_FIRST} tone="caution" />
      <NoteCard icon="heart-outline" text={WELLNESS_DISCLAIMER} />
      <NoteCard icon="flask-outline" title="New, and still being tested in the pool" text="The numbers come from your watch and can be off. Tell us what you see." />

      <View style={styles.steps}>
        <Text accessibilityRole="header" style={t.heading}>
          {cadenceSource === 'garmin' ? 'How to swim with your Garmin' : 'How to swim with your Apple Watch'}
        </Text>
        {steps.map((line, i) => (
          <View key={line} style={styles.stepRow} accessible accessibilityLabel={`Step ${i + 1}. ${line}`}>
            <View style={styles.stepNumber}>
              <Text style={styles.stepNumberText} maxFontSizeMultiplier={1.4}>{i + 1}</Text>
            </View>
            <Text style={[t.body, styles.flex]}>{line}</Text>
          </View>
        ))}
        {!hasWatch && <Text style={t.small}>Swimming needs an Apple Watch or a Garmin watch with the Adagio app: a phone can’t come in the water. These are the Apple Watch steps. Choose your watch in Settings to see the right ones.</Text>}
      </View>

      {!t.simple && (
        <View style={styles.block}>
          <Text accessibilityRole="header" style={t.heading}>
            A swim playlist from your own songs
          </Text>
          <Text style={t.body}>For waterproof headphones that play their own files. Adagio lists your songs whose beat fits your stroke rhythm.</Text>
          <Text style={t.small}>{SWIM_PLAYLIST_HOW_TO}</Text>
          <Text style={t.small}>{SWIM_PLAYLIST_APPLE_MUSIC}</Text>
          <Stepper
            label="Your stroke rhythm"
            value={rate}
            min={SWIM.range.min}
            max={SWIM.range.max}
            onChange={(v) => void updateProfile({ swim: { ...profile.swim, targetStrokes: v } })}
            format={(n) => `${n} strokes a minute`}
            spoken={(n) => `${n} strokes a minute`}
            note={lastRate != null ? `Your last swim averaged ${Math.round(lastRate)}.` : 'Count the strokes of one arm for a minute, or use what your watch shows after a swim.'}
          />
          {tracks.length === 0 ? (
            <BigButton kind="quiet" icon="folder-open-outline" label="Add my music files" onPress={() => navigation.navigate('LocalLibrary')} />
          ) : (
            <>
              <Text style={t.body} accessibilityLiveRegion="polite">
                {songs.length === 0 ? `None of your ${tracks.length} songs fit ${rate} strokes a minute. Try a rhythm one or two higher or lower.` : `${songs.length} of your ${tracks.length} songs fit.`}
              </Text>
              {songs.slice(0, 12).map((s) => (
                <View key={s.id} style={styles.song} accessible accessibilityLabel={`${s.title}, ${s.artist}. ${s.beatsPerStroke === 1 ? 'A stroke on every beat' : `A stroke every ${s.beatsPerStroke} beats`}`}>
                  <Text style={[t.body, styles.bold]} numberOfLines={2}>
                    {s.title}
                  </Text>
                  <Text style={t.small}>
                    {s.artist} · {s.beatsPerStroke === 1 ? 'a stroke on every beat' : `a stroke every ${s.beatsPerStroke} beats`}
                  </Text>
                </View>
              ))}
              {songs.length > 0 && (
                <BigButton kind="quiet" icon="share-outline" label="Share this list" onPress={() => void Share.share({ message: playlistText(songs, rate) }).catch(() => {})} hint="A list of song names, so you can load them onto your headphones" />
              )}
            </>
          )}
        </View>
      )}

      <View style={styles.block}>
        <Text accessibilityRole="header" style={t.heading}>
          Your swims
        </Text>
        {swims.length === 0 ? (
          <Text style={t.body}>Nothing yet. Your first swim will appear here after you save it on your watch.</Text>
        ) : (
          <RunList
            records={swims}
            onOpen={(record) => navigation.navigate('MoveSummary', { ...record, fromHistory: true })}
            onDelete={(record) => void removeWorkout(record.id)}
          />
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.lg },
  flex: { flex: 1, minWidth: 0 },
  bold: { fontWeight: '700' },
  block: { gap: space.md },
  steps: { ...card, borderRadius: radius.lg, gap: space.md },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  stepNumber: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.accentSurface, borderWidth: 1, borderColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { fontSize: 17, fontWeight: '700', color: colors.text },
  song: { ...card, gap: 2 },
});
