import axios from 'axios';
import { gzipSync } from 'zlib';

// Strava announced a new API host for 2027 (api-v3.strava.com); keeping the
// bases here (env-overridable) makes that a one-line switch.
export const STRAVA_OAUTH_BASE = process.env.STRAVA_OAUTH_BASE ?? 'https://www.strava.com/oauth';
export const STRAVA_API_BASE = process.env.STRAVA_API_BASE ?? 'https://www.strava.com/api/v3';

// activity:write  - create uploads (and poll their status)
// activity:read_all - list the athlete's own activities, including private
//                     ones, for the duplicate check before uploading
export const STRAVA_SCOPES = 'activity:write,activity:read_all';

/**
 * Credentials come only from the environment (backend/.env locally, the
 * host's environment settings in production) and are never logged or
 * returned to clients.
 */
function credentials() {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    const err = new Error('Strava is not configured on the server');
    err.status = 503;
    throw err;
  }
  return { clientId, clientSecret };
}

export function authorizeUrl({ redirectUri, state }) {
  const { clientId } = credentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: STRAVA_SCOPES,
    state,
  });
  return `${STRAVA_OAUTH_BASE}/authorize?${params}`;
}

function pickTokens(data) {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at, // Unix seconds
  };
}

export async function exchangeCode(code) {
  const { clientId, clientSecret } = credentials();
  const { data } = await axios.post(`${STRAVA_OAUTH_BASE}/token`, {
    client_id: clientId,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
  });
  return {
    ...pickTokens(data),
    athlete: data.athlete
      ? { id: String(data.athlete.id), firstname: data.athlete.firstname ?? '', lastname: data.athlete.lastname ?? '' }
      : null,
  };
}

export async function refreshTokens(refreshToken) {
  const { clientId, clientSecret } = credentials();
  const { data } = await axios.post(`${STRAVA_OAUTH_BASE}/token`, {
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  return pickTokens(data);
}

export async function deauthorize(accessToken) {
  await axios.post(`${STRAVA_OAUTH_BASE}/deauthorize`, null, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

function auth(accessToken) {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

/**
 * The athlete's own activity starting within `windowSec` of `startedAtMs`,
 * if any: Strava doesn't allow duplicate activities, so a run already on
 * Strava (e.g. also recorded in Strava's app) is linked, not uploaded again.
 */
export async function findActivityNear(accessToken, startedAtMs, windowSec = 120) {
  const startSec = Math.floor(startedAtMs / 1000);
  const { data } = await axios.get(`${STRAVA_API_BASE}/athlete/activities`, {
    ...auth(accessToken),
    params: { after: startSec - 900, before: startSec + 900, per_page: 30 },
  });
  const match = (data ?? []).find(
    (a) => Math.abs(Date.parse(a.start_date) / 1000 - startSec) <= windowSec,
  );
  return match ? String(match.id) : null;
}

/** POST /uploads with a gzipped TCX. Returns the raw upload object. */
export async function uploadTcx(accessToken, { tcx, name, description, externalId, sportType = 'Run' }) {
  const form = new FormData();
  form.append('file', new Blob([gzipSync(tcx)], { type: 'application/gzip' }), `${externalId}.tcx.gz`);
  form.append('data_type', 'tcx.gz');
  form.append('name', name);
  form.append('description', description);
  form.append('sport_type', sportType === 'Ride' ? 'Ride' : 'Run');
  form.append('external_id', externalId);
  const { data } = await axios.post(`${STRAVA_API_BASE}/uploads`, form, auth(accessToken));
  return data;
}

export async function getUpload(accessToken, uploadId) {
  const { data } = await axios.get(`${STRAVA_API_BASE}/uploads/${encodeURIComponent(uploadId)}`, auth(accessToken));
  return data;
}

/**
 * Normalize Strava's upload object into what the app tracks:
 *   { status: 'processing' | 'done' | 'duplicate' | 'failed', uploadId, activityId?, error? }
 * Strava reports duplicates as an error like "x.tcx duplicate of activity 123".
 */
export function describeUpload(upload) {
  const uploadId = upload.id_str ?? String(upload.id);
  const activityId = upload.activity_id != null ? String(upload.activity_id) : undefined;
  if (upload.error) {
    const dup = /duplicate of activity (\d+)/i.exec(upload.error);
    if (dup) return { status: 'duplicate', uploadId, activityId: dup[1] };
    return { status: 'failed', uploadId, error: upload.error };
  }
  if (activityId) return { status: 'done', uploadId, activityId };
  return { status: 'processing', uploadId };
}
