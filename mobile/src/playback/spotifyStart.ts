import { AppState } from 'react-native';
import {
  addToSpotifyQueue,
  getPlaybackState,
  playSpotifyTracksAt,
  startPlayback,
  NoActiveDeviceError,
} from '../api/client';
import * as SpotifyRemote from '../../modules/spotify-remote';
import * as PulseFeedback from '../../modules/pulse-feedback';
import { SPOTIFY_CLIENT_ID, SPOTIFY_REDIRECT_URI } from '../config';

// Starting Spotify for a workout, reliably.
//
// What real runs showed (device logs, 2026-10-18): a "play this list"
// Web API command sent to a Spotify app that's in the background often
// gets a 200 OK and then silence. iOS freezes Spotify when it's idle in the
// background, and replacing what's playing from the background stops the
// song it just started. The one thing that always starts music is
// App Remote's wake (iOS switches to Spotify, which starts a song on screen).
//
// So:
// - Spotify already playing (awake): replace the queue via the Web API,
//   then confirm it's really playing.
// - Otherwise, or if that left it silent: wake Spotify with the FIRST
//   matched song; back in Adagio, wait until Spotify reports it's playing
//   (it's awake then), and only then swap in the whole list at the same
//   point in the song. The original failure was a "play this list" sent
//   the moment iOS was still switching apps. If the swap still goes
//   silent, fall back to waking again and ADDING the rest to Spotify's
//   queue (doesn't interrupt the song; proven on a real run).
//
// Only in the fallback (wake + add to queue): songs added to Spotify's queue
// play after anything already waiting there, and linger after the workout
// (Spotify's API can't clear the queue). The normal path swaps the whole
// list in instead, at the same point in the song.

let diagStart = Date.now();

/** Device-log line (readable from Release builds over USB). Never tokens. */
export function spotifyDiag(message: string) {
  const line = `[spotify] +${((Date.now() - diagStart) / 1000).toFixed(1)}s ${message} (app ${AppState.currentState})`;
  console.log(line);
  PulseFeedback.log(line);
}

export function describeError(err: unknown): string {
  const e = err as { name?: string; response?: { status?: number } };
  return `${e?.name ?? 'Error'}${e?.response?.status ? ` ${e.response.status}` : ''}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type StartResult = 'playing' | 'silent' | 'not-installed';

/** Whether Spotify reports it's playing right now. */
export async function isSpotifyPlaying(accessToken: string): Promise<boolean> {
  try {
    const state = await getPlaybackState(accessToken);
    return !!state?.isPlaying;
  } catch {
    return false;
  }
}

/** Polls until Spotify reports playing. */
export async function waitUntilPlaying(accessToken: string, attempts = 4, intervalMs = 1500): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    await sleep(intervalMs);
    let label = 'no state';
    try {
      const state = await getPlaybackState(accessToken);
      label = `playing=${!!state?.isPlaying} device=${state?.device?.name ?? 'none'}`;
      if (state?.isPlaying) {
        spotifyDiag(`check ${i + 1}: ${label}`);
        return true;
      }
    } catch (err) {
      label = `failed ${describeError(err)}`;
    }
    spotifyDiag(`check ${i + 1}: ${label}`);
  }
  return false;
}

/**
 * Resolves once Adagio is back in front after switching to Spotify (or
 * after `timeoutMs`). Waits for the app to actually leave first, so it
 * doesn't resolve while iOS is still mid-switch.
 */
function waitForReturn(timeoutMs = 25_000): Promise<void> {
  return new Promise((resolve) => {
    let left = AppState.currentState !== 'active';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sub.remove();
      returnSub.remove();
      clearTimeout(timer);
      clearTimeout(neverLeftTimer);
      resolve();
    };
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') left = true;
      else if (left) finish();
    });
    const returnSub = SpotifyRemote.addReturnListener(() => finish());
    const timer = setTimeout(finish, timeoutMs);
    // iOS never switched away (e.g. Spotify handled it in place): don't hang.
    const neverLeftTimer = setTimeout(() => {
      if (!left) finish();
    }, 4_000);
  });
}

/** Adds tracks to Spotify's queue, retrying briefly while Spotify registers as a device. */
async function queueTracks(accessToken: string, trackIds: string[]): Promise<number> {
  let added = 0;
  for (const id of trackIds) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await addToSpotifyQueue(accessToken, id);
        added++;
        break;
      } catch (err) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        // 404 = no active device yet (Spotify still settling after the switch).
        if (status === 404 && attempt < 1) {
          await sleep(800);
          continue;
        }
        spotifyDiag(`queue add failed: ${describeError(err)}`);
        break;
      }
    }
  }
  return added;
}

/** Polls until Spotify is playing; returns its state then (or null). */
async function waitForPlayingState(accessToken: string, attempts: number, intervalMs: number) {
  for (let i = 0; i < attempts; i++) {
    await sleep(intervalMs);
    try {
      const state = await getPlaybackState(accessToken);
      if (state?.isPlaying) {
        spotifyDiag(`playing after return (check ${i + 1}) device=${state.device?.name ?? 'none'}`);
        return state;
      }
    } catch (err) {
      spotifyDiag(`state check failed: ${describeError(err)}`);
    }
  }
  return null;
}

/**
 * Switches to Spotify to start `trackIds[0]` on screen, then, back in
 * Adagio and once Spotify reports it's playing, swaps in the whole matched
 * list at the same point in the current song (nothing piles up in the
 * runner's Spotify queue). If that swap leaves Spotify silent, falls back
 * to the method that's proven on real runs: wake again and ADD the rest to
 * Spotify's queue (those additions do linger in the queue). Must be called
 * while Adagio is in the foreground: iOS won't open another app from the
 * background.
 */
export async function wakeAndQueue(accessToken: string, trackIds: string[]): Promise<StartResult> {
  if (trackIds.length === 0) return 'silent';
  spotifyDiag(`wake with first of ${trackIds.length} songs`);
  const opened = await SpotifyRemote.wakeAndPlay(`spotify:track:${trackIds[0]}`, SPOTIFY_CLIENT_ID, SPOTIFY_REDIRECT_URI);
  if (!opened) return 'not-installed';
  await waitForReturn();
  spotifyDiag('back from Spotify');
  if (trackIds.length === 1) return (await waitUntilPlaying(accessToken, 3)) ? 'playing' : 'silent';

  const playing = await waitForPlayingState(accessToken, 4, 1200);
  if (playing) {
    try {
      // Same song, same position: the swap shouldn't be audible.
      const sameSong = playing.item?.id === trackIds[0];
      await playSpotifyTracksAt(accessToken, trackIds, sameSong ? (playing.progressMs ?? 0) : 0);
      spotifyDiag(`swapped in ${trackIds.length} songs at ${sameSong ? playing.progressMs : 0} ms`);
      if (await waitUntilPlaying(accessToken, 3, 1200)) return 'playing';
      spotifyDiag('silent after swap: falling back to wake + add to queue');
    } catch (err) {
      spotifyDiag(`swap failed: ${describeError(err)}; falling back to add to queue`);
      if (await isSpotifyPlaying(accessToken)) {
        // Still playing the first song: just add the rest after it.
        const added = await queueTracks(accessToken, trackIds.slice(1));
        spotifyDiag(`queued ${added}/${trackIds.length - 1}`);
        return 'playing';
      }
    }
    if (AppState.currentState !== 'active') return 'silent';
    // Fallback: start the first song on screen again, then add the rest.
    const reopened = await SpotifyRemote.wakeAndPlay(`spotify:track:${trackIds[0]}`, SPOTIFY_CLIENT_ID, SPOTIFY_REDIRECT_URI);
    if (!reopened) return 'not-installed';
    await waitForReturn();
  }
  const added = await queueTracks(accessToken, trackIds.slice(1));
  spotifyDiag(`queued ${added}/${trackIds.length - 1}`);
  return (await waitUntilPlaying(accessToken, 3)) ? 'playing' : 'silent';
}

/**
 * Starts a workout's matched songs on Spotify. See the file comment for
 * why it picks between replacing the queue and wake + add-to-queue.
 */
export async function startSpotifyWorkoutQueue(accessToken: string, trackIds: string[]): Promise<StartResult> {
  diagStart = Date.now();
  const awake = await isSpotifyPlaying(accessToken);
  spotifyDiag(`start: Spotify already playing=${awake}`);
  if (awake) {
    try {
      await startPlayback(accessToken, trackIds);
      spotifyDiag('replaced queue');
      if (await waitUntilPlaying(accessToken, 3)) return 'playing';
      spotifyDiag('silent after replacing queue');
    } catch (err) {
      spotifyDiag(`replace failed: ${describeError(err)}`);
      if (!(err instanceof NoActiveDeviceError) && AppState.currentState !== 'active') throw err;
    }
  }
  if (AppState.currentState !== 'active') return 'silent';
  return wakeAndQueue(accessToken, trackIds);
}

/**
 * Run in the background after the runner taps play (the button has already
 * flipped). A paused Spotify gets frozen by iOS within seconds and then
 * ignores a Web API resume, so: check quickly; if it's still silent and
 * Adagio is on screen, wake Spotify with a blank URI, which Spotify's SDK
 * documents as "attempt to play the user's last song" (continues the song
 * instead of restarting it).
 */
export async function confirmSpotifyResumed(
  accessToken: string,
  /** False once the runner paused again or ended: then do nothing more. */
  shouldContinue: () => boolean,
): Promise<StartResult | 'cancelled'> {
  diagStart = Date.now();
  if (await waitUntilPlaying(accessToken, 2, 800)) return 'playing';
  if (!shouldContinue()) return 'cancelled';
  if (AppState.currentState !== 'active') return 'silent';
  spotifyDiag('resume silent: waking Spotify to continue the last song');
  const opened = await SpotifyRemote.wakeAndPlay('', SPOTIFY_CLIENT_ID, SPOTIFY_REDIRECT_URI);
  if (!opened) return 'not-installed';
  await waitForReturn();
  return (await waitUntilPlaying(accessToken, 3)) ? 'playing' : 'silent';
}
