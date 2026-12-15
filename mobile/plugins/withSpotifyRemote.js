const { withInfoPlist } = require('@expo/config-plugins');

// Spotify's iOS SDK checks whether the Spotify app is installed (via the
// "spotify" URL scheme) before waking it — iOS only answers that for
// schemes listed in LSApplicationQueriesSchemes. Appended, not replaced,
// so withGarminCadence's gcm-ciq entry survives (see that plugin).
const SPOTIFY_QUERY_SCHEME = 'spotify';

module.exports = function withSpotifyRemote(config) {
  return withInfoPlist(config, (config) => {
    const existing = config.modResults.LSApplicationQueriesSchemes ?? [];
    if (!existing.includes(SPOTIFY_QUERY_SCHEME)) {
      config.modResults.LSApplicationQueriesSchemes = [...existing, SPOTIFY_QUERY_SCHEME];
    }
    return config;
  });
};
