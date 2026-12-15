import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useThemePalette } from '../theme/colors';
import type { MatchedTrack } from '../api/client';
import { useAuth, type MusicSource } from '../auth/AuthContext';
import type { CadenceSource } from '../settings/SettingsContext';
import type { Segment } from '../types/workout';
import type { PaceUnit } from '../utils/paceToCadence';
import type { RoutePoint } from '../workout/useRunTracking';

import PlaylistPickerScreen from '../screens/PlaylistPickerScreen';
import PlaylistTracksScreen from '../screens/PlaylistTracksScreen';
import WorkoutSetupScreen from '../screens/WorkoutSetupScreen';
import ResultsScreen from '../screens/ResultsScreen';
import NowPlayingScreen from '../screens/NowPlayingScreen';
import RunScreen from '../screens/RunScreen';
import WorkoutSummaryScreen from '../screens/WorkoutSummaryScreen';

export type WorkoutStackParamList = {
  PlaylistPicker: undefined;
  // musicSource travels with the playlist so every downstream screen
  // (track fetching, matching, playback) knows which service it came
  // from without re-deriving it from AuthContext each time.
  PlaylistTracks: { playlistId: string; playlistName: string; musicSource: MusicSource };
  // musicSource 'none' = a run without music (no playlist): Setup goes
  // straight to Run instead of Results / NowPlaying.
  WorkoutSetup: { playlistId?: string; playlistName?: string; musicSource: MusicSource };
  Results: {
    playlistId: string;
    playlistName: string;
    musicSource: MusicSource;
    cadence: number;
    tolerance: number;
    unit: string;
    // The runner's chosen distance unit (mi/km) — running only. Carried
    // through so the Apple Watch can show pace in the unit they picked.
    paceUnit?: PaceUnit;
    // Only set when the workout was set up "By pace" rather than by
    // cadence: the pace they actually typed, in seconds per paceUnit.
    targetPaceSeconds?: number;
  };
  NowPlaying: {
    playlistId: string;
    playlistName: string;
    musicSource: MusicSource;
    queue: MatchedTrack[];
    segments?: Segment[];
    unit?: string;
    // Single-target workouts only — interval workouts get their target
    // from the current segment instead. Used for voice coaching nudges.
    targetCadence?: number;
    // See Results — forwarded to the Apple Watch's on-wrist readout.
    paceUnit?: PaceUnit;
    targetPaceSeconds?: number;
  };
  // A run without music (Pulse Mode's music-free path). Same workout engine
  // as NowPlaying, no playlist.
  Run: {
    segments?: Segment[];
    unit: string;
    /** Single-target runs; interval runs use each segment's target. */
    targetCadence?: number;
    tolerance: number;
    paceUnit?: PaceUnit;
    targetPaceSeconds?: number;
  };
  // Shown right after a workout ends (no back button, Done → picker) or
  // re-opened from Home's Recent list (fromHistory: back button, Done → Home).
  WorkoutSummary: WorkoutSummaryParams & { fromHistory?: boolean };
};

/** One live-cadence reading captured during the workout, for the summary. */
export type CadenceSample = {
  /** Seconds since the workout started. */
  t: number;
  cadence: number;
  /** Apple Watch and Garmin. */
  speedMps?: number;
  /** Apple Watch only. */
  steps?: number;
  /** Garmin only: the watch's cumulative GPS distance for its activity, metres. */
  distanceMeters?: number;
};

export type PlayedSong = { id: string; title: string; artist: string };

export type WorkoutSummaryParams = {
  playlistName: string;
  durationSec: number;
  cadenceSource: CadenceSource;
  unit: string;
  tolerance: number;
  /** Single-target workouts; interval workouts report per-segment targets instead. */
  targetCadence?: number;
  segments?: Segment[];
  paceUnit: PaceUnit;
  targetPaceSeconds?: number;
  samples: CadenceSample[];
  songs: PlayedSong[];
  /** Phone GPS route, thinned. Points are [lat, lon, timeMs, altitudeM]
   * (older workouts: [lat, lon] only). Workouts without a Garmin. */
  route?: RoutePoint[];
  /** Unix ms when the workout started (workouts from 2026-10-04 on). */
  startedAtMs?: number;
  /** History record id, once saved (lets the summary track Strava upload state). */
  id?: string;
  /** Phone GPS distance for the whole workout, metres. */
  gpsDistanceMeters?: number;
  /** A run without music (RunScreen). */
  musicFree?: boolean;
  /** Pulse Mode was on: how many cues the runner got. */
  pulse?: { faster: number; slower: number; onTarget: number };
};

const Stack = createNativeStackNavigator<WorkoutStackParamList>();

export default function WorkoutStack() {
  // No music service: there are no playlists to pick, so start at Setup.
  const { musicSource } = useAuth();
  const musicFree = musicSource === 'none';
  const p = useThemePalette(); // header styles need plain colour strings
  return (
    <Stack.Navigator
      initialRouteName={musicFree ? 'WorkoutSetup' : 'PlaylistPicker'}
      screenOptions={{ headerTitleStyle: { color: p.text } }}
    >
      <Stack.Screen name="PlaylistPicker" component={PlaylistPickerScreen} options={{ title: 'Playlists' }} />
      <Stack.Screen name="PlaylistTracks" component={PlaylistTracksScreen} options={{ title: 'Songs' }} />
      <Stack.Screen
        name="WorkoutSetup"
        component={WorkoutSetupScreen}
        options={{ title: musicFree ? 'Set up run' : 'Set up workout' }}
        initialParams={musicFree ? { musicSource: 'none' } : undefined}
      />
      <Stack.Screen name="Results" component={ResultsScreen} options={{ title: 'Matches' }} />
      <Stack.Screen name="NowPlaying" component={NowPlayingScreen} options={{ title: 'Now Playing' }} />
      <Stack.Screen name="Run" component={RunScreen} options={{ title: 'Run' }} />
      <Stack.Screen
        name="WorkoutSummary"
        component={WorkoutSummaryScreen}
        // No back button: the workout it came from has been ended and
        // replaced; "Done" at the bottom returns to the playlist picker.
        options={{ title: 'Workout Summary', headerBackVisible: false, gestureEnabled: false }}
      />
    </Stack.Navigator>
  );
}
