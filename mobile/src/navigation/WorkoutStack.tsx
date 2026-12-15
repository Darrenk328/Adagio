import * as LocalMusic from '../../modules/local-music';
import { PlaylistImportFlow, mockCatalogResolver } from '../playlistImport/ui';
import { appleMusicCatalogResolver } from '../playlistImport/appleMusicResolver';
import { saveImport } from '../playlistImport/importedStore';
import ImportedPlaylistsScreen from '../playlistImport/ImportedPlaylistsScreen';
import { Alert } from 'react-native';
import { useSettings } from '../settings/SettingsContext';
import { DEFAULT_BASE_RPM, toSegments, useWorkoutLibrary, WorkoutEditorScreen, WorkoutLibraryScreen, type StructuredWorkout } from '../workouts';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import LocalLibraryScreen from '../localMusic/LocalLibraryScreen';
import type { LocalQueueItem } from '../localMusic/useLocalPlayback';
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useThemePalette } from '../theme/colors';
import type { MatchedTrack } from '../api/client';
import { useAuth, type MusicSource } from '../auth/AuthContext';
import type { CadenceSource } from '../settings/SettingsContext';
import type { ActivityId } from '../activity/activity';
import type { SessionPreset } from '../activity/session';
import type { SwimDetails } from '../swim/swim';
import SwimHomeScreen from '../swim/ui/SwimHomeScreen';
import ActivityPickerScreen from '../activity/ui/ActivityPickerScreen';
import ActivitySetupScreen from '../activity/ui/ActivitySetupScreen';
import CalibrationScreen from '../activity/ui/CalibrationScreen';
import MoveSessionScreen from '../activity/ui/MoveSessionScreen';
import MoveSummaryScreen from '../activity/ui/MoveSummaryScreen';
import MovePlansScreen from '../activity/ui/MovePlansScreen';
import StrengthSetupScreen from '../strength/ui/StrengthSetupScreen';
import StrengthSessionScreen from '../strength/ui/StrengthSessionScreen';
import CareTeamShareScreen from '../recovery/ui/CareTeamShareScreen';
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
  // preset: picking music for a walk, a ride or a recovery session (2.0 Move Your Way).
  PlaylistPicker: { preset?: SessionPreset } | undefined;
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
    preset?: SessionPreset;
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
    /** A walk, a ride or a recovery session with matched music: the engine coaches it as that activity. */
    preset?: SessionPreset;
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
    /** The runner's own files play during this run (see src/localMusic). */
    local?: { queue: LocalQueueItem[]; footfallSync: boolean };
    /** The structured workout these segments came from (progress bar, spoken step cues). */
    workout?: StructuredWorkout;
    /** Started from the training plan: the session to tick off when this run is saved. */
    planSessionId?: string;
  };
  // Structured workouts: the built-in and saved ones, and the editor.
  WorkoutLibrary: undefined;
  WorkoutEditor: { workoutId?: string };
  // Playlist import (pasted list, CSV, YouTube Music link, Amazon handoff) and the saved results.
  PlaylistImport: undefined;
  ImportedPlaylists: { openId?: string } | undefined;
  // "My music files": import, tempo analysis, start a run with local songs.
  LocalLibrary: { preset?: SessionPreset } | undefined;
  // 2.0 Move Your Way: every activity, and the screens of the gentle ones.
  Activities: undefined;
  ActivitySetup: { activity: ActivityId; plannedMinutes?: number; title?: string; planSessionId?: string };
  Calibration: { activity: ActivityId; gentle?: boolean };
  MoveSession: SessionPreset & { local?: { queue: LocalQueueItem[]; footfallSync: boolean } };
  /**
   * stoppedUnwell: the session was ended with "Feeling unwell? Stop now". It only
   * changes the words on this one screen. It is never saved with the session.
   */
  MoveSummary: WorkoutSummaryParams & { fromHistory?: boolean; stoppedUnwell?: boolean };
  // Gentle plans: walking, cycling, recovery and Mix it up.
  MovePlans: undefined;
  // Swimming (the Watch or Garmin records the swim; the phone sets it up and shows it afterwards).
  SwimHome: undefined;
  // Strength tempo: a slow count for each repetition.
  StrengthSetup: undefined;
  StrengthSession: { exerciseId: string };
  // Recovery: a summary the person can choose to share. Nothing leaves the phone until they tap Share.
  CareTeamShare: undefined;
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
  /**
   * Which activity this was (2.0 "Move Your Way"). Workouts saved before
   * that have none: read it with activityOf() (activity/activity.ts), which
   * treats them as runs, or rides when the unit is RPM.
   */
  activity?: ActivityId;
  /** A gentle session of an activity that has both styles (cycling). */
  gentle?: boolean;
  /** The optional mood check-in: one answer before and after (1 low to 5 great). Kept on the phone only. */
  mood?: { before?: number; after?: number };
  /** A swim recorded by the watch. */
  swim?: SwimDetails;
  /** A strength tempo session: what was planned and what was done. */
  strength?: { exerciseId: string; tempo: string; sets: number; reps: number; setsDone: number; repsDone: number };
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

// Development only (EXPO_PUBLIC_DEMO_IMPORT=1): a made-up Apple Music, so the
// import screens can be tried in the simulator, which has no Apple Music.
const DEMO_IMPORT = __DEV__ && process.env.EXPO_PUBLIC_DEMO_IMPORT === '1';

function PlaylistImportRoute({ navigation }: NativeStackScreenProps<WorkoutStackParamList, 'PlaylistImport'>) {
  return (
    <PlaylistImportFlow
      resolver={DEMO_IMPORT ? mockCatalogResolver : appleMusicCatalogResolver}
      pickCsvFile={() => LocalMusic.pickTextFile()}
      onOpenPlaylists={() => navigation.navigate('PlaylistPicker')}
      onUse={(playlist) => {
        // Only Apple Music catalogue songs are saved (never the titles read from YouTube).
        const tracks = playlist.tracks.filter((t) => !playlist.localTrackIds.includes(t.id));
        // The flow keeps the match report (and shows the alert) if this save fails.
        return saveImport(playlist.name, tracks).then((saved) => navigation.replace('ImportedPlaylists', { openId: saved.id }));
      }}
    />
  );
}

function ImportedPlaylistsRoute({ route, navigation }: NativeStackScreenProps<WorkoutStackParamList, 'ImportedPlaylists'>) {
  return (
    <ImportedPlaylistsScreen
      openId={route.params?.openId}
      onImport={() => navigation.navigate('PlaylistImport')}
      onStart={(playlist, queue, cadence) =>
        navigation.navigate('NowPlaying', {
          playlistId: playlist.id,
          playlistName: playlist.name,
          musicSource: 'appleMusic',
          queue,
          unit: 'spm',
          targetCadence: cadence,
        })
      }
    />
  );
}

function WorkoutLibraryRoute({ navigation }: NativeStackScreenProps<WorkoutStackParamList, 'WorkoutLibrary'>) {
  const { baseCadence } = useWorkoutLibrary();
  const { defaultTolerance } = useSettings();
  return (
    <WorkoutLibraryScreen
      onNew={() => navigation.navigate('WorkoutEditor', {})}
      onEdit={(workoutId) => navigation.navigate('WorkoutEditor', { workoutId })}
      onStart={(workout) => {
        const ride = workout.sport === 'bike';
        const result = toSegments(workout, { easyCadence: ride ? DEFAULT_BASE_RPM : baseCadence });
        if (!result.ok) return Alert.alert('Can’t start this workout yet', result.message);
        // A ride is measured in RPM: that is what switches cues, wording and Strava to cycling.
        navigation.navigate('Run', { segments: result.segments, unit: ride ? 'rpm' : 'spm', tolerance: defaultTolerance, workout });
      }}
    />
  );
}

function WorkoutEditorRoute({ route, navigation }: NativeStackScreenProps<WorkoutStackParamList, 'WorkoutEditor'>) {
  return <WorkoutEditorScreen workoutId={route.params?.workoutId} onDone={() => navigation.goBack()} />;
}

function LocalLibraryRoute({ route, navigation }: NativeStackScreenProps<WorkoutStackParamList, 'LocalLibrary'>) {
  const preset = route.params?.preset;
  return (
    <LocalLibraryScreen
      // A walk, a ride or a recovery session: the songs play at that session's own rhythm.
      fixedTarget={preset?.targetCadence}
      onStart={({ queue, targetCadence, tolerance, footfallSync }) =>
        preset
          ? navigation.navigate('MoveSession', { ...preset, local: { queue, footfallSync } })
          : navigation.navigate('Run', { unit: 'spm', targetCadence, tolerance, local: { queue, footfallSync } })
      }
    />
  );
}

export default function WorkoutStack() {
  // No music service: there are no playlists to pick, so start at Setup.
  const { musicSource } = useAuth();
  const musicFree = musicSource === 'none';
  const p = useThemePalette(); // header styles need plain colour strings
  return (
    <Stack.Navigator
      // 2.0 Move Your Way: the tab opens on every activity, Walk first. Running's own first screen is one tap in.
      initialRouteName="Activities"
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
      <Stack.Screen name="LocalLibrary" component={LocalLibraryRoute} options={{ title: 'My music' }} />
      <Stack.Screen name="Activities" component={ActivityPickerScreen} options={{ title: 'Activities' }} />
      <Stack.Screen name="ActivitySetup" component={ActivitySetupScreen} options={{ title: 'Get ready' }} />
      <Stack.Screen name="Calibration" component={CalibrationScreen} options={{ title: 'Your rhythm' }} />
      {/* No back swipe: leaving a session is always the Stop button, which saves it. */}
      <Stack.Screen name="MoveSession" component={MoveSessionScreen} options={{ title: '', headerBackVisible: false, gestureEnabled: false }} />
      <Stack.Screen name="StrengthSetup" component={StrengthSetupScreen} options={{ title: 'Strength' }} />
      <Stack.Screen name="StrengthSession" component={StrengthSessionScreen} options={{ title: '', headerBackVisible: false, gestureEnabled: false }} />
      <Stack.Screen name="CareTeamShare" component={CareTeamShareScreen} options={{ title: 'Share' }} />
      <Stack.Screen name="SwimHome" component={SwimHomeScreen} options={{ title: 'Swimming' }} />
      <Stack.Screen name="MovePlans" component={MovePlansScreen} options={{ title: 'Plans' }} />
      <Stack.Screen name="MoveSummary" component={MoveSummaryScreen} options={{ title: 'Well done', headerBackVisible: false, gestureEnabled: false }} />
      <Stack.Screen name="WorkoutLibrary" component={WorkoutLibraryRoute} options={{ title: 'Workouts' }} />
      <Stack.Screen name="PlaylistImport" component={PlaylistImportRoute} options={{ title: 'Import a playlist' }} />
      <Stack.Screen name="ImportedPlaylists" component={ImportedPlaylistsRoute} options={{ title: 'Imported' }} />
      {/* gestureEnabled off: a back-swipe would skip the editor's "Discard changes?" question. */}
      <Stack.Screen name="WorkoutEditor" component={WorkoutEditorRoute} options={{ headerShown: false, gestureEnabled: false }} />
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
