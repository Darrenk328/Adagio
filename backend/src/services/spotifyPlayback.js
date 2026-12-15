import axios from 'axios';

const SPOTIFY_API_URL = 'https://api.spotify.com/v1';

function authHeaders(accessToken) {
  return { Authorization: `Bearer ${accessToken}` };
}

/**
 * Wraps a Spotify Connect playback call so "no active device" (the user
 * doesn't have Spotify open anywhere) comes back as a distinguishable error
 * rather than a generic 404/500, so the UI can show a clear message instead
 * of failing silently.
 */
async function withDeviceErrorHandling(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err.response?.status === 404 && err.response?.data?.error?.reason === 'NO_ACTIVE_DEVICE') {
      const noDeviceError = new Error('No active Spotify device found');
      noDeviceError.status = 409;
      noDeviceError.code = 'NO_ACTIVE_DEVICE';
      throw noDeviceError;
    }
    throw err;
  }
}

/**
 * Current playback state (device, is_playing, current track). Spotify
 * returns 204 No Content with an empty body when nothing is active
 * anywhere — we surface that as `null`.
 */
export async function getPlaybackState(accessToken) {
  const { data, status } = await axios.get(`${SPOTIFY_API_URL}/me/player`, {
    headers: authHeaders(accessToken),
    validateStatus: (s) => s === 200 || s === 204,
  });
  if (status === 204 || !data) return null;

  return {
    isPlaying: data.is_playing,
    device: data.device
      ? { id: data.device.id, name: data.device.name, volumePercent: data.device.volume_percent ?? null }
      : null,
    progressMs: data.progress_ms ?? null,
    item: data.item ? { id: data.item.id, name: data.item.name } : null,
  };
}

/**
 * Devices Spotify Connect can currently see. A Spotify app that's open but
 * idle shows up here (is_active false) even though /me/player/play with no
 * device_id rejects it with NO_ACTIVE_DEVICE.
 */
export async function getDevices(accessToken) {
  const { data } = await axios.get(`${SPOTIFY_API_URL}/me/player/devices`, { headers: authHeaders(accessToken) });
  return (data?.devices ?? []).filter((d) => d.id && !d.is_restricted);
}

// The runner's phone first (that's where the workout is), then whatever
// else is around.
function pickDevice(devices) {
  return (
    devices.find((d) => d.is_active) ??
    devices.find((d) => d.type === 'Smartphone') ??
    devices[0] ??
    null
  );
}

/**
 * Starts playback of a track queue (replacing whatever was playing). Uses
 * the active device if there is one; otherwise targets an idle-but-open
 * Spotify by device_id, so "Spotify open, nothing playing" just works.
 * Still NO_ACTIVE_DEVICE when Spotify isn't running anywhere — the app
 * then wakes the Spotify app itself.
 */
export async function playTracks(accessToken, uris) {
  try {
    return await withDeviceErrorHandling(() =>
      axios.put(`${SPOTIFY_API_URL}/me/player/play`, { uris }, { headers: authHeaders(accessToken) }),
    );
  } catch (err) {
    if (err.code !== 'NO_ACTIVE_DEVICE') throw err;
    const device = pickDevice(await getDevices(accessToken));
    if (!device) throw err;
    return withDeviceErrorHandling(() =>
      axios.put(`${SPOTIFY_API_URL}/me/player/play`, { uris }, {
        headers: authHeaders(accessToken),
        params: { device_id: device.id },
      }),
    );
  }
}

export async function pausePlayback(accessToken) {
  return withDeviceErrorHandling(() =>
    axios.put(`${SPOTIFY_API_URL}/me/player/pause`, {}, { headers: authHeaders(accessToken) }),
  );
}

/** Resumes whatever was paused, from where it left off — does not restart the track. */
export async function resumePlayback(accessToken) {
  return withDeviceErrorHandling(() =>
    axios.put(`${SPOTIFY_API_URL}/me/player/play`, {}, { headers: authHeaders(accessToken) }),
  );
}

export async function skipToNext(accessToken) {
  return withDeviceErrorHandling(() =>
    axios.post(`${SPOTIFY_API_URL}/me/player/next`, {}, { headers: authHeaders(accessToken) }),
  );
}

/**
 * Sets the active device's volume (0-100). Used to duck playback briefly
 * during a spoken cadence coaching nudge — see NowPlayingScreen's
 * useCadenceNudges hook, which restores the prior volume once the nudge
 * finishes speaking.
 */
export async function setVolume(accessToken, volumePercent) {
  return withDeviceErrorHandling(() =>
    axios.put(`${SPOTIFY_API_URL}/me/player/volume`, null, {
      headers: authHeaders(accessToken),
      params: { volume_percent: volumePercent },
    }),
  );
}
