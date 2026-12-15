// The three backend calls the import screens make, as one swappable object.
// Screens use the real ones by default; pass a fake `api` prop to try a
// screen without a server.

import { getImportStatus, importYouTubePlaylist, matchImportedTracks } from '../api';

export type ImportApi = {
  getImportStatus: typeof getImportStatus;
  matchImportedTracks: typeof matchImportedTracks;
  importYouTubePlaylist: typeof importYouTubePlaylist;
};

export const realImportApi: ImportApi = { getImportStatus, matchImportedTracks, importYouTubePlaylist };
