import * as FileSystem from 'expo-file-system';
import type { Track } from '../api/client';

/**
 * Playlists the runner imported (pasted list, CSV, YouTube link), saved on
 * the phone. What is stored is the result of matching: Apple Music
 * catalogue songs (id, title, artist, tempo). Nothing read from YouTube is
 * kept: its titles are only used, in memory, to find these matches.
 */
export type SavedImport = {
  id: string;
  name: string;
  createdAt: number;
  tracks: Track[];
};

const FILE = `${FileSystem.documentDirectory}imported-playlists.json`;
const MAX_PLAYLISTS = 30;

/** A saved song the rest of the app can use: an id, a title, an artist, and a tempo that is a number or missing. */
function isTrack(t: any): t is Track {
  return !!t && typeof t === 'object' && typeof t.id === 'string' && t.id !== '' && typeof t.title === 'string' && typeof t.artist === 'string' &&
    (t.bpm == null || (typeof t.bpm === 'number' && Number.isFinite(t.bpm)));
}

/**
 * Text → list, dropping anything that isn't shaped right (a damaged file
 * never crashes the app). Damaged songs inside a playlist are dropped too;
 * the rest of that playlist is kept.
 */
export function parseImports(text: string | null): SavedImport[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (p): p is SavedImport =>
          p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.createdAt === 'number' && Array.isArray(p.tracks),
      )
      .map((p) => ({ ...p, tracks: p.tracks.filter(isTrack) }));
  } catch {
    return [];
  }
}

/** Adds a playlist at the top, keeping the newest 30. */
export function withImport(list: SavedImport[], playlist: SavedImport): SavedImport[] {
  return [playlist, ...list.filter((p) => p.id !== playlist.id)].slice(0, MAX_PLAYLISTS);
}

export async function loadImports(): Promise<SavedImport[]> {
  try {
    const info = await FileSystem.getInfoAsync(FILE);
    if (!info.exists) return [];
    return parseImports(await FileSystem.readAsStringAsync(FILE));
  } catch {
    return [];
  }
}

export async function saveImport(name: string, tracks: Track[]): Promise<SavedImport> {
  const playlist: SavedImport = { id: `imp_${Date.now().toString(36)}`, name, createdAt: Date.now(), tracks };
  const next = withImport(await loadImports(), playlist);
  await FileSystem.writeAsStringAsync(FILE, JSON.stringify(next));
  return playlist;
}

export async function removeImport(id: string): Promise<SavedImport[]> {
  const next = (await loadImports()).filter((p) => p.id !== id);
  await FileSystem.writeAsStringAsync(FILE, JSON.stringify(next));
  return next;
}
