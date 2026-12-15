import * as AppleMusic from '../../modules/apple-music';
import type { CatalogResolver } from './ui/types';

/**
 * The real Apple Music catalogue, for playlist import: look a song up by
 * its ISRC first, by a text search otherwise. Needs the runner to have
 * allowed Apple Music access; playing the songs needs a subscription.
 */
export const appleMusicCatalogResolver: CatalogResolver = {
  songsByIsrc: (isrc) => AppleMusic.catalogSongsByIsrc(isrc),
  search: (artist, title) => AppleMusic.searchCatalog(`${artist} ${title}`.trim(), 8),
};
