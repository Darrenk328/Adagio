import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';

import authRoutes from './routes/auth.js';
import playlistRoutes from './routes/playlists.js';
import matchRoutes from './routes/match.js';
import playbackRoutes from './routes/playback.js';
import stravaRoutes from './routes/strava.js';
import legalRoutes from './routes/legal.js';
import importRoutes from './routes/importPlaylist.js';
import { accountRouter, syncRouter } from './routes/account.js';

const app = express();

// Render (and most hosts) sit behind one reverse proxy; trust its
// X-Forwarded-For so rate limiting sees the real client IP, not the proxy's.
app.set('trust proxy', 1);

// CORS only governs browsers. The iPhone app isn't one (native requests send
// no Origin header), so by default no browser origin is allowed at all. List
// extra origins in CORS_ORIGINS (comma-separated) if a web page ever needs it.
const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins.length > 0 ? allowedOrigins : false }));

app.use(express.json({ limit: '1mb' }));

// Rate limits, per client IP per 15 minutes. Generous enough for a real
// workout (playback controls, nudge volume calls) and for several phones
// sharing a carrier IP; tight where requests are expensive (BPM lookups hit
// third-party APIs) or sensitive (OAuth token exchange).
const limiter = (max) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, please slow down.' },
  });
app.use(limiter(600));
app.use('/auth', limiter(30));
app.use('/match', limiter(60));
app.use('/playlists/:id/tracks', limiter(60));
app.use('/strava', limiter(60));
app.use('/import', limiter(60)); // playlist import: each request asks Deezer + BPM sources about up to 100 songs

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use(legalRoutes); // /privacy, /support

app.use('/auth', authRoutes);
app.use('/playlists', playlistRoutes);
app.use('/match', matchRoutes);
app.use('/playback', playbackRoutes);
app.use('/strava', stravaRoutes);
app.use('/import', importRoutes);
app.use('/account', accountRouter); // Adagio accounts: answers 503 until ACCOUNT_JWT_SECRET + a database are set
app.use('/sync', syncRouter); // data sync for signed-in users (same switch)

// Basic error handler so unexpected failures return JSON, not an HTML stack trace.
app.use((err, _req, res, _next) => {
  if (err.response) {
    // Axios error hitting Spotify/GetSongBPM — log the actual API response body,
    // not the giant request/socket object console.error(err) would otherwise dump.
    // URL without its query string: some upstream calls carry tokens there.
    console.error(
      `Upstream ${err.response.status} from ${err.config?.url?.split('?')[0]}:`,
      JSON.stringify(err.response.data),
      'www-authenticate:',
      err.response.headers?.['www-authenticate'],
    );
  } else {
    // Never console.error(err) itself: an axios error carries its request
    // config (headers and body), which for Strava/Spotify calls includes
    // access tokens and the client secret. Message, code and stack only.
    console.error(`${err.name ?? 'Error'}: ${err.message}`, err.code ?? '', err.stack?.split('\n').slice(1, 4).join(' | ') ?? '');
  }
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Adagio backend listening on http://localhost:${port}`);
});
