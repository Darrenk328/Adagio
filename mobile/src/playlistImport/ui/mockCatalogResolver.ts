// MOCK - NOT REAL APPLE MUSIC.
//
// A pretend Apple Music catalogue so the import screens can be tried out
// before the native MusicKit lookups exist. It never touches the network
// and always gives the same answer for the same question (no randomness).
//
// Rules of the pretend catalogue:
//   - songsByIsrc: every ISRC "exists" unless it ends in "0" (so about one
//     in ten is missing and the search fallback gets exercised).
//   - search: returns the song that was asked for, unless the title
//     contains "zzz" (never found) or "live only" (only a live version).
//
// Every id starts with "MOCK_" so a mock song can never be mistaken for a
// real one. Do not ship a build that uses this.

import type { CatalogResolver, CatalogSong } from './types';

export const MOCK_ID_PREFIX = 'MOCK_';

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
}

export function createMockCatalogResolver(options: { delayMs?: number } = {}): CatalogResolver {
  const wait = () => (options.delayMs ? new Promise<void>((r) => setTimeout(r, options.delayMs)) : Promise.resolve());
  return {
    async songsByIsrc(isrc: string): Promise<CatalogSong[]> {
      await wait();
      if (!isrc || isrc.endsWith('0')) return [];
      return [
        {
          id: `${MOCK_ID_PREFIX}isrc_${isrc}`,
          // The mock doesn't know real names; the screen shows these as-is.
          title: `Mock song ${isrc}`,
          artist: 'Mock artist',
          albumArtUrl: null,
          durationSec: 200,
          isrc,
        },
      ];
    },
    async search(artist: string, title: string): Promise<CatalogSong[]> {
      await wait();
      const lower = title.toLowerCase();
      if (!title.trim() || lower.includes('zzz')) return [];
      const id = `${MOCK_ID_PREFIX}search_${slug(artist)}_${slug(title)}`;
      if (lower.includes('live only')) {
        return [{ id, title: `${title} (Live)`, artist, albumArtUrl: null, durationSec: 240 }];
      }
      return [{ id, title, artist: artist || 'Mock artist', albumArtUrl: null, durationSec: 200 }];
    },
  };
}

/** MOCK resolver with no delay. See the top of this file. */
export const mockCatalogResolver: CatalogResolver = createMockCatalogResolver();
