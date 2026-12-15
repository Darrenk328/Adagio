import { Router } from 'express';
import {
  authorizeUrl,
  exchangeCode,
  refreshTokens,
  deauthorize,
  findActivityNear,
  uploadTcx,
  getUpload,
  describeUpload,
} from '../services/stravaApi.js';
import { buildTcx } from '../services/tcx.js';

const router = Router();

// Where the app's in-app auth session (ASWebAuthenticationSession) waits.
// Only that session receives this redirect, which is why tokens can travel
// back in the URL fragment (never sent to any server, never in our logs).
const APP_RETURN_URL = 'adagio://strava-auth';
const CREDIT = 'Recorded with Adagio';
const STATE_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function baseUrl(req) {
  // trust proxy is on (server.js), so this is https behind Render's proxy.
  return process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
}

function bearer(req) {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}

function returnToApp(res, params) {
  res.redirect(302, `${APP_RETURN_URL}#${new URLSearchParams(params)}`);
}

// Strava errors the app should act on, rather than a generic 500.
function handleStravaErrors(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      const status = err.response?.status;
      if (status === 401) return res.status(401).json({ error: 'STRAVA_UNAUTHORIZED' });
      if (status === 429) return res.status(429).json({ error: 'STRAVA_RATE_LIMITED' });
      next(err);
    }
  };
}

// 1. App opens this in its auth session; we bounce to Strava's consent page.
router.get('/connect', (req, res, next) => {
  try {
    const { state } = req.query;
    if (typeof state !== 'string' || !STATE_PATTERN.test(state)) {
      return res.status(400).json({ error: 'Missing or invalid state' });
    }
    res.redirect(302, authorizeUrl({ redirectUri: `${baseUrl(req)}/strava/callback`, state }));
  } catch (err) {
    next(err);
  }
});

// 2. Strava sends the athlete back here. Exchange the code (with the client
//    secret, which never leaves the server), then hand tokens to the app.
router.get('/callback', async (req, res) => {
  const { code, scope, state, error } = req.query;
  const safeState = typeof state === 'string' && STATE_PATTERN.test(state) ? state : '';
  if (error || typeof code !== 'string') {
    return returnToApp(res, { error: typeof error === 'string' ? error : 'missing_code', state: safeState });
  }
  const granted = typeof scope === 'string' ? scope.split(',') : [];
  if (!granted.includes('activity:write')) {
    // The athlete unticked "upload activities" on Strava's consent page.
    return returnToApp(res, { error: 'missing_scope', state: safeState });
  }
  try {
    const tokens = await exchangeCode(code);
    returnToApp(res, {
      state: safeState,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: String(tokens.expires_at),
      athlete_id: tokens.athlete?.id ?? '',
      firstname: tokens.athlete?.firstname ?? '',
      lastname: tokens.athlete?.lastname ?? '',
      read_all: String(granted.includes('activity:read_all')),
    });
  } catch (err) {
    const status = err.response?.status;
    console.error('[strava] token exchange failed:', status ?? err.message);
    // 403 here means the app has hit Strava's connected-athlete cap
    // ("Limit of connected athletes exceeded") until Strava reviews it.
    returnToApp(res, { error: status === 403 ? 'athlete_limit' : 'exchange_failed', state: safeState });
  }
});

// body: { refreshToken } -> { access_token, refresh_token, expires_at }
router.post(
  '/refresh',
  handleStravaErrors(async (req, res) => {
    const { refreshToken } = req.body ?? {};
    if (typeof refreshToken !== 'string' || !refreshToken) {
      return res.status(400).json({ error: 'Missing refreshToken' });
    }
    try {
      res.json(await refreshTokens(refreshToken));
    } catch (err) {
      // Strava answers a dead refresh token with 400; the app should reconnect.
      if (err.response?.status === 400 || err.response?.status === 401) {
        return res.status(401).json({ error: 'STRAVA_UNAUTHORIZED' });
      }
      throw err;
    }
  }),
);

// Disconnect: revoke Adagio's access on Strava's side.
router.post(
  '/deauthorize',
  handleStravaErrors(async (req, res) => {
    const token = bearer(req);
    if (!token) return res.status(401).json({ error: 'Missing Strava access token' });
    await deauthorize(token);
    res.json({ ok: true });
  }),
);

// body: { workoutId, startedAtMs, durationSec, points: [[lat, lon, timeMs, alt]],
//         samples?: [{ t, cadence }], name?, description?, sport?: 'run' | 'bike' }
router.post(
  '/upload',
  handleStravaErrors(async (req, res) => {
    const token = bearer(req);
    if (!token) return res.status(401).json({ error: 'Missing Strava access token' });

    const { workoutId, startedAtMs, durationSec, points, samples, name, description, sport } = req.body ?? {};
    // 'bike' = a ride (cadence in RPM); anything else is a run, as before.
    const ride = sport === 'bike';
    if (typeof workoutId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(workoutId)) {
      return res.status(400).json({ error: '"workoutId" is required' });
    }
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(durationSec)) {
      return res.status(400).json({ error: '"startedAtMs" and "durationSec" are required' });
    }
    const track = Array.isArray(points)
      ? points.filter(
          (p) => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every((v) => Number.isFinite(v)),
        )
      : [];
    if (track.length < 2) {
      return res.status(400).json({ error: 'A timestamped GPS route is required' });
    }

    // Already on Strava (e.g. also recorded in Strava's own app)? Link it.
    const existing = await findActivityNear(token, startedAtMs);
    if (existing) return res.json({ status: 'duplicate', activityId: existing });

    const credit = typeof description === 'string' && description.includes(CREDIT)
      ? description
      : [typeof description === 'string' ? description.trim() : '', CREDIT].filter(Boolean).join('\n\n');

    const upload = await uploadTcx(token, {
      tcx: buildTcx({ startedAtMs, durationSec, points: track, samples: Array.isArray(samples) ? samples : [], sport: ride ? 'bike' : 'run' }),
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : ride ? 'Ride with Adagio' : 'Run with Adagio',
      sportType: ride ? 'Ride' : 'Run',
      description: credit.slice(0, 1000),
      externalId: `adagio-${workoutId}`,
    });
    res.json(describeUpload(upload));
  }),
);

router.get(
  '/uploads/:id',
  handleStravaErrors(async (req, res) => {
    const token = bearer(req);
    if (!token) return res.status(401).json({ error: 'Missing Strava access token' });
    if (!/^\d{1,25}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid upload id' });
    res.json(describeUpload(await getUpload(token, req.params.id)));
  }),
);

export default router;
