import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, Image, ActivityIndicator, ScrollView, Alert, AppState, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { colors, fixed } from '../theme/colors';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { formatDuration } from '../utils/duration';
import { useAuth } from '../auth/AuthContext';
import { useSettings } from '../settings/SettingsContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import { usePulseSettings } from '../pulse/PulseSettingsContext';
import { useWorkoutEngine } from '../workout/useWorkoutEngine';
import { CueBannerView, PulseZonePanel, zonePanelNumbers } from '../pulse/PulseVisuals';
import MetronomeIndicator from '../pulse/MetronomeIndicator';
import { RunStatsCard, LiveCadenceCard } from '../components/WorkoutCards';
import {
  getPlaybackState,
  startPlayback,
  pausePlayback,
  resumePlayback,
  skipToNextTrack,
  fetchPlaylistTracks,
  matchTracks,
  NoActiveDeviceError,
  MatchedTrack,
} from '../api/client';
import * as AppleMusic from '../../modules/apple-music';
import {
  startSpotifyWorkoutQueue,
  wakeAndQueue,
  waitUntilPlaying,
  confirmSpotifyResumed,
  spotifyDiag,
  describeError,
} from '../playback/spotifyStart';
import type { WorkoutStackParamList, PlayedSong } from '../navigation/WorkoutStack';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'NowPlaying'>;

// 'waking': Spotify wasn't running, so Adagio opened it (SpotifyRemote)
// and is waiting for it to come back and register as a Connect device.
// 'no-spotify': the Spotify app isn't installed.
type DeviceStatus = 'checking' | 'waking' | 'ready' | 'no-device' | 'no-spotify' | 'error';

class SpotifyNotInstalledError extends Error {
  constructor() {
    super('Spotify is not installed');
    this.name = 'SpotifyNotInstalledError';
  }
}

/**
 * Which queued song is playing: by id, else by title + artist, else by
 * title alone (Apple Music's player can report a different id than the
 * playlist track it came from). -1 when it isn't in the queue.
 */
function findInQueue(queue: MatchedTrack[], id: string, title: string | null, artist: string | null): number {
  const byId = queue.findIndex((t) => t.id === id);
  if (byId >= 0 || !title) return byId;
  const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
  const byTitleArtist = queue.findIndex(
    (t) => norm(t.title) === norm(title) && (!artist || norm(t.artist) === norm(artist)),
  );
  return byTitleArtist >= 0 ? byTitleArtist : queue.findIndex((t) => norm(t.title) === norm(title));
}

export default function NowPlayingScreen({ route, navigation }: Props) {
  const { playlistId, playlistName, musicSource, segments, unit, targetCadence, paceUnit, targetPaceSeconds, preset } =
    route.params;
  const { accessToken } = useAuth();
  const { accessibility: bigText } = useTextSize();
  const isAppleMusic = musicSource === 'appleMusic';
  const { defaultTolerance, cadenceSource } = useSettings();
  const { pulse } = usePulseSettings();
  const {
    connectionStatus,
    watchAppRunning,
    currentCadence,
    currentSteps,
    currentSpeedMps,
    currentDistanceMeters,
    deviceName,
  } = useLiveCadence();
  const isFocused = useIsFocused();

  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus>('checking');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [queue, setQueue] = useState<MatchedTrack[]>(route.params.queue);
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isSwitchingSegment, setIsSwitchingSegment] = useState(false);
  const [transitionNotice, setTransitionNotice] = useState<string | null>(null);
  // Spotify accepted the play command but isn't actually playing (seen on
  // real runs: Spotify opened, came back, then silence and a dead pause
  // button). Shown with an Open Spotify button instead of failing silently.
  const [spotifyStalled, setSpotifyStalled] = useState(false);
  // Pause / play / skip failures, shown on screen instead of nothing happening.
  const [controlError, setControlError] = useState<string | null>(null);

  // A song playing that isn't in the matched queue (e.g. Spotify autoplay
  // after the queue ran out): shown by name, without artwork.
  const [offQueueTrack, setOffQueueTrack] = useState<MatchedTrack | null>(null);
  const currentTrack = offQueueTrack ?? queue[currentTrackIndex];
  const queueRef = useRef(queue);
  queueRef.current = queue;

  // Clock, interval segments, samples, GPS, watch auto-start and target,
  // coaching cues (spoken / Pulse Mode / on-screen), banner and saving —
  // shared with RunScreen. This screen adds the music on top.
  const engine = useWorkoutEngine({
    title: playlistName,
    musicSource,
    accessToken,
    segments,
    targetCadence,
    tolerance: preset?.tolerance ?? defaultTolerance,
    unit,
    // A walk, a ride or a recovery session with matched music: coached as that activity, never above its ceiling.
    activity: preset?.activity,
    gentle: preset?.gentle,
    ceiling: preset?.ceiling,
    trackRoute: !preset?.indoor,
    paceUnit,
    targetPaceSeconds,
    // The metronome can follow the playing song's tempo (Settings › Pulse Mode).
    musicBpm: isPlaying ? currentTrack?.effectiveBpm : null,
    started: deviceStatus === 'ready',
    running: isPlaying && deviceStatus === 'ready',
    isFocused,
    onSegmentChange: (index) => void transitionToSegment(index),
    // Save on the watch saves here too (even if the watch's own recording
    // was under a minute); Discard discards.
    onWatchEnded: (_saved, reason) => void (reason === 'save' ? finishWorkout() : discardWorkout()),
  });
  const {
    elapsedSec,
    segmentIndex,
    segmentRemainingSec,
    segmentsComplete,
    currentSegment,
    activeTargetCadence,
    isSingleTarget,
    runTracking,
  } = engine;

  // isPlaying as a ref too, so the async segment-transition below can check
  // the *current* pause state even if the user paused mid-transition,
  // without the async callback closing over a stale value.
  const isPlayingRef = useRef(isPlaying);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Songs in the order they actually played — a new entry whenever the
  // current track changes (skip, or a segment swapping the queue), not
  // the matched queue as planned.
  const songsRef = useRef<PlayedSong[]>([]);
  useEffect(() => {
    if (!currentTrack || deviceStatus !== 'ready') return;
    const last = songsRef.current[songsRef.current.length - 1];
    if (last?.id === currentTrack.id) return;
    songsRef.current.push({ id: currentTrack.id, title: currentTrack.title, artist: currentTrack.artist });
  }, [currentTrack, deviceStatus]);

  // Follow the song that's actually playing. The index used to change only
  // on Skip, so songs that ended on their own left the old artwork up and
  // the summary listed just one song. Spotify: its playback state every
  // 10 s (a backend call; well inside the rate limit). Apple Music: a local
  // MusicKit read every 3 s.
  const notPlayingCountRef = useRef(0);
  useEffect(() => {
    if (deviceStatus !== 'ready' || !isPlaying) return;
    if (!isAppleMusic && !accessToken) return;
    notPlayingCountRef.current = 0;
    let cancelled = false;
    const check = async () => {
      try {
        let id: string | null = null;
        let title: string | null = null;
        let artist: string | null = null;
        if (isAppleMusic) {
          const playing = AppleMusic.currentTrack();
          id = playing?.id ?? null;
          title = playing?.title ?? null;
          artist = playing?.artist ?? null;
        } else {
          const state = await getPlaybackState(accessToken!);
          id = state?.item?.id ?? null;
          title = state?.item?.name ?? null;
          // We think it's playing (this effect only runs then) but Spotify
          // says it isn't, twice in a row: tell the runner.
          if (!cancelled) {
            notPlayingCountRef.current = state?.isPlaying ? 0 : notPlayingCountRef.current + 1;
            if (notPlayingCountRef.current === 2) {
              spotifyDiag(`poll: Spotify reports not playing (device ${state?.device?.name ?? 'none'})`);
              setSpotifyStalled(true);
            }
            if (state?.isPlaying) setSpotifyStalled(false);
          }
        }
        if (cancelled || !id) return;
        const index = findInQueue(queueRef.current, id, title, artist);
        if (index >= 0) {
          setOffQueueTrack(null);
          setCurrentTrackIndex(index);
        } else {
          setOffQueueTrack((prev) =>
            prev?.id === id
              ? prev
              : ({ id, title: title ?? 'Unknown song', artist: artist ?? '' } as MatchedTrack),
          );
        }
      } catch {
        // Best-effort: a missed check just leaves the current song showing.
      }
    };
    void check();
    const timer = setInterval(() => void check(), isAppleMusic ? 3_000 : 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceStatus, isPlaying, isAppleMusic, accessToken]);

  const begin = useCallback(async () => {
    if (!isAppleMusic && !accessToken) return;
    setDeviceStatus('checking');
    try {
      if (isAppleMusic) {
        // No "no active device" concept for Apple Music — MusicKit plays
        // right here on this device, unlike Spotify Connect controlling
        // a separate remote device.
        await AppleMusic.play(queue.map((t) => t.id));
      } else {
        // See playback/spotifyStart.ts: replace the queue only if Spotify
        // is already playing; otherwise switch to Spotify to start the
        // first song on screen and add the rest to its queue.
        const result = await startSpotifyWorkoutQueue(
          accessToken!,
          queue.map((t) => t.id),
        );
        if (result === 'not-installed') throw new SpotifyNotInstalledError();
        // Still silent: the workout runs anyway, with an Open Spotify card.
        setSpotifyStalled(result === 'silent');
      }
      setDeviceStatus('ready');
      setIsPlaying(true);
    } catch (err) {
      if (!isAppleMusic) spotifyDiag(`begin failed: ${describeError(err)}`);
      if (err instanceof NoActiveDeviceError) {
        setDeviceStatus('no-device');
      } else if (err instanceof SpotifyNotInstalledError) {
        setDeviceStatus('no-spotify');
      } else {
        console.error(err);
        setDeviceStatus('error');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, isAppleMusic, queue]);

  // "Try again" on the Open Spotify card: restart the remaining songs.
  const retrySpotify = async () => {
    if (!accessToken) return;
    setSpotifyStalled(false);
    const remaining = queueRef.current.slice(Math.max(0, currentTrackIndex)).map((t) => t.id);
    const result = await startSpotifyWorkoutQueue(accessToken, remaining).catch((err) => {
      spotifyDiag(`try again failed: ${describeError(err)}`);
      return 'silent' as const;
    });
    setSpotifyStalled(result !== 'playing');
  };

  useEffect(() => {
    begin();
    // Only run once on mount — retries go through the explicit "Try again" button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-matches songs to the new segment's target and swaps the playback
  // queue over — transitions immediately rather than waiting for the
  // current song to finish. Waiting would feel smoother, but the whole
  // point of an interval workout is hearing tempo-matched music exactly
  // when the target changes (e.g. fast music right as a work interval
  // starts) - delaying that until some arbitrary song boundary would
  // undercut the reason this app exists. The tradeoff is an audible cut
  // mid-song, which we accept.
  const transitionToSegment = useCallback(
    async (index: number) => {
      if (!isAppleMusic && !accessToken) return;
      if (!segments) return;
      const target = segments[index];
      setIsSwitchingSegment(true);
      setTransitionNotice(null);
      try {
        const tracks = isAppleMusic
          ? await AppleMusic.fetchPlaylistTracks(playlistId)
          : await fetchPlaylistTracks(accessToken!, playlistId);
        const result = await matchTracks(tracks, target.target, defaultTolerance);

        if (result.matches.length === 0) {
          setTransitionNotice("No matches for this segment's target — keeping the current playlist going.");
          return;
        }

        setQueue(result.matches);
        setCurrentTrackIndex(0);
        setOffQueueTrack(null);

        if (isAppleMusic) {
          await AppleMusic.play(result.matches.map((t) => t.id));
          if (!isPlayingRef.current) AppleMusic.pause();
        } else {
          const ids = result.matches.map((t) => t.id);
          await startPlayback(accessToken!, ids);
          // If the user paused while this was in flight, honor that
          // instead of leaving the new queue playing out from under them.
          if (!isPlayingRef.current) {
            await pausePlayback(accessToken!);
          } else if (!(await waitUntilPlaying(accessToken!, 2))) {
            // Replacing the queue left Spotify silent (see spotifyStart.ts).
            // On screen: switch to Spotify and start it properly. Locked:
            // iOS won't open Spotify, so show the card for when they look.
            if (AppState.currentState === 'active') {
              setSpotifyStalled((await wakeAndQueue(accessToken!, ids)) !== 'playing');
            } else {
              setSpotifyStalled(true);
            }
          }
        }
      } catch (err) {
        if (err instanceof NoActiveDeviceError) {
          setSpotifyStalled(true); // keep the workout screen; offer Open Spotify
        } else {
          console.error(err);
          setTransitionNotice("Couldn't switch songs for this segment — keeping the current playlist going.");
        }
      } finally {
        setIsSwitchingSegment(false);
      }
    },
    [accessToken, isAppleMusic, playlistId, segments, defaultTolerance],
  );

  // One end per workout, whether from End here or Save/Discard on the watch.
  const endedRef = useRef(false);

  // Fire and forget: ending must not wait on a network round-trip.
  const stopMusic = () => {
    if (isPlayingRef.current) {
      if (isAppleMusic) AppleMusic.pause();
      else if (accessToken) void pausePlayback(accessToken).catch(() => {});
    }
    setIsPlaying(false);
  };

  // Discarded on the Garmin: stop the music, don't save, back to the start.
  const discardWorkout = async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    setIsBusy(true);
    stopMusic();
    void engine.discard();
    Alert.alert('Run discarded', 'You discarded this run on your Garmin, so it wasn’t saved here either.');
    navigation.popToTop();
  };

  const finishWorkout = async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    // Stays busy until the summary replaces this screen, so End can't be
    // tapped twice.
    setIsBusy(true);
    // Stop the music (in the background); the summary shows right away.
    stopMusic();

    const summary = await engine.finish({ songs: songsRef.current });
    // replace, not navigate: this workout is over, so there's nothing to
    // come "back" to. Done on the summary pops to the playlist picker.
    navigation.replace(preset ? 'MoveSummary' : 'WorkoutSummary', summary);
  };

  const confirmEndWorkout = () => {
    Alert.alert('End workout?', 'Playback will stop and you’ll see your summary.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'End workout', style: 'destructive', onPress: () => void finishWorkout() },
    ]);
  };

  // Pause / play flip the button instantly (the request goes out right
  // after); a failed request flips it back and says why. Spotify resume is
  // then confirmed in the background (confirmSpotifyResumed).
  const togglePause = async () => {
    if (!isAppleMusic && !accessToken) return;
    if (isBusy) return;
    const pausing = isPlaying;
    setIsBusy(true);
    setControlError(null);
    setIsPlaying(!pausing);
    try {
      if (pausing) {
        if (isAppleMusic) AppleMusic.pause();
        else await pausePlayback(accessToken!);
      } else if (isAppleMusic) {
        await AppleMusic.resume();
      } else {
        await resumePlayback(accessToken!).catch((err) => {
          // A frozen Spotify can reject this too; the background check wakes it.
          spotifyDiag(`resume request failed: ${describeError(err)}`);
        });
        // Stops (no Spotify switch) if the runner pauses again or ends first.
        void confirmSpotifyResumed(accessToken!, () => isPlayingRef.current && !endedRef.current).then((result) => {
          if (isPlayingRef.current && !endedRef.current) setSpotifyStalled(result === 'silent');
        });
      }
    } catch (err) {
      setIsPlaying(pausing); // undo the instant flip
      if (!isAppleMusic) spotifyDiag(`${pausing ? 'pause' : 'resume'} failed: ${describeError(err)}`);
      if (err instanceof NoActiveDeviceError) {
        // Mid-run: keep the workout screen (End, GPS, cues) and offer Open Spotify.
        setSpotifyStalled(true);
      } else {
        console.error(err);
        setControlError(`Couldn’t ${pausing ? 'pause' : 'resume'} ${isAppleMusic ? 'Apple Music' : 'Spotify'} (${describeError(err)}).`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSkip = async () => {
    if (!isAppleMusic && !accessToken) return;
    if (isBusy) return;
    setIsBusy(true);
    try {
      if (isAppleMusic) await AppleMusic.skipToNext();
      else await skipToNextTrack(accessToken!);
      // Off the matched list (offQueueTrack showing): the next poll says
      // what's playing; otherwise move to the next matched song now.
      if (offQueueTrack) setOffQueueTrack(null);
      else setCurrentTrackIndex((i) => (i + 1 < queue.length ? i + 1 : 0));
    } catch (err) {
      if (err instanceof NoActiveDeviceError) {
        setSpotifyStalled(true);
      } else {
        console.error(err);
      }
    } finally {
      setIsBusy(false);
    }
  };

  if (deviceStatus === 'checking') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentText} />
        <Text style={styles.loadingText}>Starting playback…</Text>
      </View>
    );
  }

  if (deviceStatus === 'waking') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentText} />
        <Text style={styles.loadingText}>Opening Spotify…</Text>
        <Text style={styles.noDeviceBody}>You’ll come right back here once it starts playing.</Text>
      </View>
    );
  }

  if (deviceStatus === 'no-spotify') {
    return (
      <View style={styles.center}>
        <Ionicons name="musical-notes-outline" size={40} color={colors.textMuted} />
        <Text style={styles.noDeviceTitle}>Spotify isn’t installed</Text>
        <Text style={styles.noDeviceBody}>Install Spotify from the App Store, sign in, then try again.</Text>
        <Pressable accessibilityRole="button" style={styles.button} onPress={begin}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (deviceStatus === 'no-device') {
    return (
      <View style={styles.center}>
        <Ionicons name="phone-portrait-outline" size={40} color={colors.textMuted} />
        <Text style={styles.noDeviceTitle}>Couldn’t start Spotify</Text>
        <Text style={styles.noDeviceBody}>
          Spotify opened but didn’t connect in time. Make sure you’re signed in to Spotify, then try again.
        </Text>
        <Pressable accessibilityRole="button" style={styles.button} onPress={begin}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (deviceStatus === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.noDeviceTitle}>Couldn't start playback</Text>
        <Pressable accessibilityRole="button" style={styles.button} onPress={begin}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    // Magic Tap (two-finger double-tap with VoiceOver) pauses or resumes from anywhere.
    <View style={styles.container} onMagicTap={() => !isBusy && void togglePause()}>
      {/* Every coaching cue as text, spoken or not — no audio-only alerts. */}
      <CueBannerView banner={engine.cueBanner} />
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Pulse Mode: the colour state, above everything else. */}
        {pulse.enabled && pulse.visuals && cadenceSource !== 'none' && (
          <PulseZonePanel
            zone={engine.zone}
            {...zonePanelNumbers({
              coachMode: engine.coachMode,
              livePaceSeconds: engine.livePaceSeconds,
              targetPaceSeconds,
              paceUnit: paceUnit ?? 'mi',
              currentCadence: connectionStatus === 'ready' ? currentCadence : null,
              targetCadence: activeTargetCadence,
              cadenceUnit: unit ?? 'spm',
            })}
            size="compact"
            style={styles.zonePanel}
          />
        )}

        <MetronomeIndicator status={engine.metronome} />

        {/* Compact now-playing header: art beside the text instead of a
            200pt square above it, so the segment and cadence cards fit
            without pushing the controls off-screen. */}
        <View style={[styles.nowPlayingRow, bigText && styles.nowPlayingRowStacked]}>
          {currentTrack?.albumArtUrl ? (
            <Image source={{ uri: currentTrack.albumArtUrl }} style={styles.art} />
          ) : (
            <View style={[styles.art, styles.artPlaceholder]} />
          )}
          <View style={[styles.nowPlayingText, bigText && styles.nowPlayingTextStacked]}>
            <Text style={styles.playlistName} numberOfLines={bigText ? undefined : 2}>
              {playlistName}
            </Text>
            <Text style={styles.trackTitle} numberOfLines={bigText ? undefined : 2}>
              {currentTrack?.title}
            </Text>
            <Text style={styles.trackArtist} numberOfLines={bigText ? undefined : 2}>
              {currentTrack?.artist}
            </Text>
          </View>
        </View>

        {spotifyStalled && (
          <View style={styles.stallCard}>
            <Text style={styles.stallTitle}>Spotify isn’t playing</Text>
            <Text style={styles.stallBody}>
              It may have opened without starting the song. Open Spotify and press play, then come back. Adagio
              keeps tracking your workout.
            </Text>
            <View style={styles.stallActions}>
              <Pressable accessibilityRole="link" style={styles.stallButton} onPress={() => void Linking.openURL('spotify:')}>
                <Text style={styles.stallButtonText}>Open Spotify</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => void retrySpotify()} hitSlop={8}>
                <Text style={styles.stallRetry}>Try again</Text>
              </Pressable>
            </View>
          </View>
        )}

        {controlError && <Text style={styles.controlError}>{controlError}</Text>}

        {segments && segments.length > 0 && (
          <View style={styles.segmentCard}>
            {segmentsComplete ? (
              <Text style={styles.segmentComplete}>Workout complete 🎉</Text>
            ) : (
              <>
                <Text style={styles.segmentLabel}>
                  Segment {segmentIndex + 1} of {segments.length} · {currentSegment?.label}
                </Text>
                <Text style={styles.segmentCountdown}>{formatDuration(segmentRemainingSec)}</Text>
                <Text style={styles.segmentTarget}>
                  Target: {currentSegment?.target} {unit ?? ''}
                </Text>
                {isSwitchingSegment && (
                  <View style={styles.switchingRow}>
                    <ActivityIndicator size="small" color={colors.textMuted} />
                    <Text style={styles.switchingText}>Finding songs for this segment…</Text>
                  </View>
                )}
                {transitionNotice && !isSwitchingSegment && (
                  <Text style={styles.transitionNotice}>{transitionNotice}</Text>
                )}
              </>
            )}
          </View>
        )}

        {runTracking.permission != null && (
          <RunStatsCard
            active={runTracking.active}
            permission={runTracking.permission}
            distanceMeters={runTracking.distanceMeters}
            speedMps={runTracking.speedMps}
            paceUnit={paceUnit ?? 'mi'}
          />
        )}

        {cadenceSource !== 'none' && (
          <LiveCadenceCard
            cadenceSource={cadenceSource}
            deviceName={deviceName}
            connectionStatus={
              cadenceSource === 'garmin' && connectionStatus === 'ready' && !watchAppRunning ? 'appNotOpen' : connectionStatus
            }
            currentCadence={currentCadence}
            targetCadence={activeTargetCadence}
            tolerance={defaultTolerance}
            unit={unit ?? 'spm'}
            steps={currentSteps}
            speedMps={currentSpeedMps}
            paceUnit={paceUnit ?? 'mi'}
            targetPaceSeconds={isSingleTarget ? targetPaceSeconds : undefined}
            errorMessage={engine.watchError}
            onRetry={engine.garminGaveUp ? engine.retryWatch : undefined}
            distanceMeters={cadenceSource === 'garmin' ? currentDistanceMeters : null}
          />
        )}
      </ScrollView>

      {/* Pinned footer: elapsed + transport + end. Never scrolls away. */}
      <View style={styles.footer}>
        <View style={styles.elapsedBlock}>
          <Text style={styles.elapsedLabel} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Elapsed</Text>
          <Text style={styles.elapsedTime} numberOfLines={1} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{formatDuration(elapsedSec)}</Text>
        </View>
        <View style={styles.controls}>
          <Pressable accessibilityRole="button" accessibilityLabel="Skip song" style={styles.skipButton} onPress={handleSkip} disabled={isBusy}>
            <Ionicons name="play-skip-forward" size={24} color={colors.text} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={isPlaying ? 'Pause workout' : 'Resume workout'} style={styles.pauseButton} onPress={togglePause} disabled={isBusy}>
            <Ionicons name={isPlaying ? 'pause' : 'play'} size={30} color={colors.primaryText} />
          </Pressable>
          {/* Never blocked by a pending pause/play request. */}
          <Pressable accessibilityRole="button" accessibilityLabel="End workout" style={styles.endButton} onPress={confirmEndWorkout} disabled={endedRef.current}>
            <Ionicons name="stop" size={22} color={colors.danger} />
          </Pressable>
        </View>
        {/* The footer is pinned: its text grows at most 2x so the run's
            content above keeps most of the screen at Larger Text. */}
        <Text style={styles.endHint} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Stop ends the workout and shows your summary</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stallCard: {
    marginTop: 16,
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.cautionSurface,
    borderWidth: 1,
    borderColor: fixed.pulseOrange,
  },
  stallTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  stallBody: { fontSize: 13, lineHeight: 18, color: colors.text, marginTop: 4 },
  stallActions: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 10 },
  stallButton: { backgroundColor: fixed.spotifyGreen, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 14 },
  // Ink on Spotify green (6.7:1), as Spotify's own buttons; white was 2.6:1.
  stallButtonText: { color: fixed.ink, fontSize: 14, fontWeight: '700' },
  stallRetry: { fontSize: 14, fontWeight: '700', color: colors.text, textDecorationLine: 'underline' },
  controlError: { fontSize: 13, color: colors.danger, marginTop: 12, lineHeight: 18 },
  zonePanel: { marginBottom: 16 },
  container: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: 20, paddingBottom: 12 },
  nowPlayingRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  nowPlayingRowStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  nowPlayingText: { flex: 1, minWidth: 0 },
  nowPlayingTextStacked: { flex: 0, alignSelf: 'stretch' },
  center: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: { color: colors.textMuted, marginTop: 12 },
  noDeviceTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 16, textAlign: 'center' },
  noDeviceBody: { fontSize: 14, color: colors.textMuted, marginTop: 8, textAlign: 'center', lineHeight: 20 },
  playlistName: { fontSize: 12, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.4 },
  art: { width: 84, height: 84, borderRadius: 10, backgroundColor: colors.border },
  artPlaceholder: {},
  trackTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 2 },
  trackArtist: { fontSize: 14, color: colors.textMuted, marginTop: 2 },
  segmentCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 16,
    marginTop: 16,
    alignItems: 'center',
  },
  segmentLabel: { fontSize: 13, color: colors.textMuted, fontWeight: '600' },
  segmentCountdown: { fontSize: 40, fontWeight: '700', color: colors.text, marginTop: 4 },
  segmentTarget: { fontSize: 13, color: colors.accentText, fontWeight: '600', marginTop: 4 },
  segmentComplete: { fontSize: 17, fontWeight: '700', color: colors.text },
  switchingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  switchingText: { fontSize: 12, color: colors.textMuted },
  transitionNotice: { fontSize: 12, color: colors.textMuted, marginTop: 10, textAlign: 'center', lineHeight: 17 },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
  },
  elapsedBlock: { alignItems: 'center', marginBottom: 8 },
  elapsedLabel: { fontSize: 11, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  elapsedTime: { fontSize: 22, fontWeight: '600', color: colors.text, marginTop: 1, fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  pauseButton: {
    backgroundColor: colors.primary,
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipButton: {
    backgroundColor: colors.border,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endHint: { fontSize: 11, color: colors.textMuted, marginTop: 8, textAlign: 'center' },
  button: {
    backgroundColor: colors.secondary,
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 12,
    marginTop: 24,
  },
  buttonText: { color: colors.primaryText, fontSize: 15, fontWeight: '600' },
});
