import axios from 'axios';
import { BACKEND_URL } from '../config';

// Separate from api/client.ts's `backend` on purpose: that instance's 401
// interceptor refreshes the *Spotify* session and retries with the Spotify
// token. A Strava 401 must never touch the Spotify login.
const stravaBackend = axios.create({ baseURL: `${BACKEND_URL}/strava`, timeout: 90_000 });

export const STRAVA_CONNECT_URL = `${BACKEND_URL}/strava/connect`;
export const STRAVA_APP_RETURN_URL = 'adagio://strava-auth';

export type StravaTokens = {
  access_token: string;
  refresh_token: string;
  /** Unix seconds. */
  expires_at: number;
};

export type UploadResult = {
  status: 'processing' | 'done' | 'duplicate' | 'failed';
  uploadId?: string;
  activityId?: string;
  error?: string;
};

/** Thrown when Strava rejects the token: refresh once, then ask to reconnect. */
export class StravaUnauthorizedError extends Error {
  constructor() {
    super('Strava access was revoked or expired');
    this.name = 'StravaUnauthorizedError';
  }
}

function rethrow(err: any): never {
  if (err?.response?.status === 401) throw new StravaUnauthorizedError();
  if (err?.response?.status === 429) throw new Error('Strava is busy right now. Try again in a few minutes.');
  const message = err?.response?.data?.error;
  throw new Error(typeof message === 'string' ? message : 'Couldn’t reach the server.');
}

function bearer(accessToken: string) {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

export async function refreshStravaTokens(refreshToken: string): Promise<StravaTokens> {
  try {
    const { data } = await stravaBackend.post<StravaTokens>('/refresh', { refreshToken });
    return data;
  } catch (err) {
    rethrow(err);
  }
}

export async function deauthorizeStrava(accessToken: string): Promise<void> {
  await stravaBackend.post('/deauthorize', {}, bearer(accessToken));
}

export type UploadPayload = {
  workoutId: string;
  startedAtMs: number;
  durationSec: number;
  /** [lat, lon, timeMs, altitudeM] */
  points: [number, number, number, number | null][];
  samples: { t: number; cadence: number }[];
  name: string;
  description: string;
  /** 'bike' uploads a ride (cadence in RPM); default is a run. */
  sport?: 'run' | 'bike';
};

export async function startStravaUpload(accessToken: string, payload: UploadPayload): Promise<UploadResult> {
  try {
    const { data } = await stravaBackend.post<UploadResult>('/upload', payload, bearer(accessToken));
    return data;
  } catch (err) {
    rethrow(err);
  }
}

export async function getStravaUpload(accessToken: string, uploadId: string): Promise<UploadResult> {
  try {
    const { data } = await stravaBackend.get<UploadResult>(`/uploads/${encodeURIComponent(uploadId)}`, bearer(accessToken));
    return data;
  } catch (err) {
    rethrow(err);
  }
}

export function stravaActivityUrl(activityId: string): string {
  return `https://www.strava.com/activities/${activityId}`;
}
