import { requireNativeModule } from 'expo-modules-core';
import type { Playlist, Track } from '../../src/api/client';

// Thin wrapper over the native module, matching the style of
// modules/garmin-cadence/index.ts. No React here — a context/hook that
// wants this belongs in src/, alongside AuthContext.tsx and
// LiveCadenceContext.tsx.

export type AuthorizationStatus = 'authorized' | 'denied' | 'restricted' | 'notDetermined' | 'unknown';

const nativeModule = requireNativeModule('AppleMusicModule');

export function currentAuthorizationStatus(): AuthorizationStatus {
  return nativeModule.currentAuthorizationStatus();
}

/** Shows the system prompt. A prior denial will NOT re-prompt — iOS only asks once. */
export async function authorize(): Promise<AuthorizationStatus> {
  return nativeModule.authorize();
}

/**
 * Library playlists, shaped like src/api/client.ts's Playlist type so
 * they can flow through the same UI as Spotify playlists. `trackCount`
 * is 0 until fetchPlaylistTracks has been called for that playlist.
 */
export async function fetchPlaylists(limit?: number): Promise<Playlist[]> {
  return nativeModule.fetchPlaylists(limit ?? null);
}

/**
 * A playlist's tracks, shaped like src/api/client.ts's Track type.
 * `bpm` and `artistId` are always null — MusicKit's public API doesn't
 * expose tempo or a track-level artist id. Apple Music tracks still
 * need the same BPM lookup Spotify tracks get before they can be
 * matched against a target cadence.
 */
export async function fetchPlaylistTracks(playlistId: string): Promise<Track[]> {
  return nativeModule.fetchPlaylistTracks(playlistId);
}

// Playback happens natively on this device via MusicKit's
// ApplicationMusicPlayer — unlike Spotify Connect (src/api/client.ts's
// startPlayback/pausePlayback), there's no remote device to find or lose,
// so there's no NoActiveDeviceError equivalent here.

/** Starts playback of these track ids, in order. */
export async function play(trackIds: string[]): Promise<void> {
  return nativeModule.play(trackIds);
}

export function pause(): void {
  nativeModule.pause();
}

export async function resume(): Promise<void> {
  return nativeModule.resume();
}

export type NowPlayingTrack = { id: string; title: string | null; artist: string | null };

/**
 * The song playing now, or null. Its id can differ from the playlist-track
 * id fetchPlaylistTracks returned, so match on title/artist as a fallback.
 */
export function currentTrack(): NowPlayingTrack | null {
  return nativeModule.currentTrack() ?? null;
}

export async function skipToNext(): Promise<void> {
  return nativeModule.skipToNext();
}

/** A song in the Apple Music catalogue (not necessarily in the runner's library). */
export type CatalogSong = {
  id: string;
  title: string;
  artist: string;
  albumArtUrl: string | null;
  durationSec?: number;
  isrc?: string;
};

/** Catalogue songs with this ISRC; [] when Apple Music has none. They can then be played by id. */
export async function catalogSongsByIsrc(isrc: string): Promise<CatalogSong[]> {
  return nativeModule.catalogSongsByIsrc(isrc);
}

/** Text search of the catalogue (fallback when there is no ISRC). They can then be played by id. */
export async function searchCatalog(term: string, limit?: number): Promise<CatalogSong[]> {
  return nativeModule.searchCatalog(term, limit ?? null);
}

/** Looks catalogue songs up again by id (a saved imported playlist) so they can be played. */
export async function catalogSongsByIds(ids: string[]): Promise<CatalogSong[]> {
  return nativeModule.catalogSongsByIds(ids);
}
