// Shared types for the playlist-import screens.
//
// Nothing in this file talks to React Native, so the pure logic next to it
// (resolveToCatalog, reportReducer, flowReducer) can be tested with Jest.

import type { Track } from '../../api/client';

/** One song in the Apple Music catalogue, as the native MusicKit module returns it. */
export type CatalogSong = {
  id: string;
  title: string;
  artist: string;
  albumArtUrl: string | null;
  durationSec?: number;
  isrc?: string;
};

/**
 * The two Apple Music catalogue lookups the import needs. The screens never
 * call MusicKit themselves: the lead passes in an object with this shape
 * (the real one is backed by the native module; `mockCatalogResolver` is a
 * fake for trying the screens out).
 */
export type CatalogResolver = {
  /** Apple Music catalog songs for an ISRC; empty array when none. */
  songsByIsrc(isrc: string): Promise<CatalogSong[]>;
  /** Apple Music catalog search by text (fallback). */
  search(artist: string, title: string): Promise<CatalogSong[]>;
};

/** A song file that is already on the phone (the 1.3 "local music" feature). */
export type LocalTrack = {
  id: string;
  title: string;
  artist: string;
  albumArtUrl?: string | null;
  durationSec?: number;
};

/** Optional: look a song up in the runner's own files first. Null = not there. */
export type LocalLibraryLookup = (artist: string, title: string) => LocalTrack | null;

/** What the import hands back to the app: a named list of playable songs. */
export type ImportedPlaylist = {
  name: string;
  /** Same shape as every other track in the app, so cadence matching just works. */
  tracks: Track[];
  /** Ids in `tracks` that are local files rather than Apple Music catalogue songs. */
  localTrackIds: string[];
};

/** Where the list of songs came from. Only used for wording and the YouTube rules. */
export type ImportOrigin = 'paste' | 'csv' | 'youtube';
