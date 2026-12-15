# Playlist import: parsing, matching and backend routes (logic only, no UI)

Branch: `wip/1.3/playlist-import-logic` (from `release/1.2`). Nothing is pushed or deployed.

## What this is

People keep playlists in YouTube Music, Amazon Music, Spotify and so on. Adagio
can't play those services, but it can read a *list of songs* and find the same
songs in Apple Music with a BPM for each. This branch has all the logic for
that, with tests. There is no screen yet: that is the lead's job, built on the
shapes below.

Three ways in:

1. **Paste text**: one song per line (`Artist - Title`, `Title by Artist`, numbered lists, ...).
2. **CSV file** from Exportify (Spotify), TuneMyMusic, Soundiiz, or a plain `Title,Artist` file.
3. **YouTube / YouTube Music playlist link** (public or unlisted playlists only).

Then for each song: Deezer's public search gives the **ISRC** (the worldwide id
of one recording) and sometimes a BPM; the existing BPM lookup (GetSongBPM
first) gives the BPM. The phone then looks each ISRC up in Apple Music through
MusicKit (`filter[isrc]`) and falls back to a title/artist search. **That
MusicKit step is not in this branch.**

## What was built

### Phone (pure TypeScript, no React, no native code): `mobile/src/playlistImport/`

| File | What it does |
| --- | --- |
| `types.ts` | `ParsedSong`, warnings, `MAX_IMPORT_SONGS` (500). |
| `constants.ts` | `YOUTUBE_BRAND_NAME`, `YOUTUBE_TERMS_URL` (`https://www.youtube.com/t/terms`), `YOUTUBE_TERMS_LABEL`, `GOOGLE_PRIVACY_URL`, `YOUTUBE_ATTRIBUTION_TEXT`, `YOUTUBE_NOT_CONFIGURED_MESSAGE`. |
| `parseSongList.ts` | `parseSongList(text)` -> `{ tracks: [{artist,title,raw,line}], warnings }`. Also `parseSongLine(line)`. |
| `parseCsv.ts` | `parseCsvRows` (small CSV reader: quotes, `""`, commas/newlines in quotes, BOM, CRLF, `,` `;` tab) and `parseCsvSongs(text)` -> `{ tracks, warnings, format, delimiter }` with `isrc` / `tempo` / `album` carried through. |
| `normalize.ts` | `cleanTitle`, `cleanArtist`, `analyzeTitle` (display / base / key / version tags), `makeKey`, `makeArtistKey`, `foldText`, `normalizeTrack` (display + key versions), `splitYouTubeTitle(videoTitle, channel)`. |
| `fuzzy.ts` | `scoreMatch(wanted, candidate)` and `pickBestMatch(wanted, candidates)` -> verdict `exact` / `fuzzy` / `none`, a score 0..1, and a reason. Jaro-Winkler + letter-pair overlap, no library. |
| `youtubeLink.ts` | `parseYouTubePlaylistLink(text)` -> `{ok:true, playlistId, canonicalUrl}` or `{ok:false, reason, message}`. |
| `matchReport.ts` | Report types, `summarizeMatches` ("38/45 found"), `applyCatalogLookup` (update a row after the Apple Music lookup), `cadenceCandidates` / `bestCadenceFit` (bpm, bpm/2, bpm*2). |
| `api.ts` | `getImportStatus()`, `matchImportedTracks(tracks, onProgress?)` (sends batches of 40), `importYouTubePlaylist(url)`, `ImportError` with a `code`. |
| `index.ts` | Re-exports everything: `import { parseSongList, ... } from '../playlistImport'`. |

### Backend: `backend/src/`

| File | What it does |
| --- | --- |
| `services/deezer.js` | `createDeezerClient({fetch, ...})` -> `lookup({artist,title,isrc?}, {store})`. Search, then full track for `isrc` + `bpm`. Timeout (8 s), at most 4 requests at once and one every 120 ms (Deezer allows 50 per 5 s), one retry on Deezer's "quota" error, in-memory cache (5000 entries) keyed by cleaned `artist|title` or `isrc:CODE`. |
| `services/youtubePlaylist.js` | `fetchPlaylistItems(playlistId, {apiKey, fetch})`: official `playlistItems.list`, 50 per page, follows `pageToken`, stops at 500. Keeps only `{title, channel, position}`. Returns `{configured:false}` with no key. Clear error codes. |
| `services/importMatcher.js` | The pipeline: Deezer -> BPM lookup -> Deezer bpm fallback -> one report row per song. |
| `services/importShared/*.js` | **Generated** JavaScript copies of `normalize.ts`, `fuzzy.ts`, `youtubeLink.ts` (see "Decisions"). Don't edit by hand. |
| `routes/importPlaylist.js` | The three routes below. `createImportRouter({...})` lets tests swap every outside call. |
| `services/bpmLookup.js` (small edit) | New `lookupBpmDetailed(artist, title, id, {store, http})` returns `{bpm, source}`. `lookupBpm` is unchanged for existing callers (it now calls the detailed one). New `bpmCacheSize()` for tests. |
| `server.js` (3 lines) | Import, `app.use('/import', limiter(60))`, `app.use('/import', importRoutes)`. |
| `.env.example` | Added `YOUTUBE_API_KEY=` (empty) with a comment. |

## API shapes (for building the UI)

All errors look like `{ "error": "message a person can read", "code": "MACHINE_CODE" }`.
Rate limit on `/import/*`: 60 requests per 15 minutes per IP.

### `GET /import/status`

```json
{ "youtubeConfigured": false }
```

Use it to decide whether to show the YouTube option (or show it greyed out with
`YOUTUBE_NOT_CONFIGURED_MESSAGE`).

### `POST /import/match`

Request (at most 100 tracks per request; `api.ts` sends 40 at a time; `artist` and `isrc` are optional, text fields at most 300 characters):

```json
{ "tracks": [
  { "artist": "Queen", "title": "Don't Stop Me Now (Official Video)" },
  { "artist": "David Guetta", "title": "Titanium", "isrc": "GB28K1100036" }
] }
```

Response `200`:

```json
{
  "results": [
    {
      "index": 0,
      "artist": "Queen",
      "title": "Don't Stop Me Now",
      "status": "matched",
      "isrc": "GBUM71029610",
      "bpm": 156,
      "bpmSource": "getsongbpm",
      "confidence": 1,
      "reason": null,
      "matchedArtist": "Queen",
      "matchedTitle": "Don't Stop Me Now - Remastered 2011",
      "durationSec": 209
    }
  ],
  "summary": {
    "total": 1, "matched": 1, "fuzzy": 0, "notFound": 0, "found": 1,
    "withBpm": 1, "withIsrc": 1, "label": "1/1 found", "percentFound": 100
  }
}
```

- `status`: `matched` (same song, same version), `fuzzy` (close spelling, or only a live/remix/other version exists: `reason` says which), `notFound`.
- `artist` / `title` are the cleaned versions of what was sent.
- `isrc`: the one from the request if it was valid (it always wins), else Deezer's, else `null`.
- `bpm`: number or `null` (never 0). `bpmSource`: `getsongbpm`, `theaudiodb`, `reccobeats`, `deezer` or `null`.
- `confidence`: 0..1. A valid ISRC from the file that Deezer doesn't know gives `matched` with `0.9` and reason "Using the ISRC from your file."
- A `notFound` row can still have a `bpm` (the BPM lookup is tried anyway), so the phone's Apple Music title search is still worth doing.
- Errors: `400 BAD_REQUEST`, `400 TOO_MANY_TRACKS`, `429` from the rate limiter (`{error}` only, no code).

### `POST /import/youtube`

Request: `{ "url": "https://music.youtube.com/playlist?list=PL..." }`

Response `200`: the same `results` and `summary` as above, plus

```json
{
  "source": "youtube",
  "playlistId": "PL...",
  "itemCount": 45,
  "skipped": 2,
  "truncated": false,
  "termsUrl": "https://www.youtube.com/t/terms"
}
```

`itemCount` = videos read, `skipped` = private/deleted videos, `truncated` =
playlist was longer than 500. The same song twice in a playlist gives one row.

Errors:

| HTTP | `code` | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | no `url` |
| 400 | `BAD_LINK` | also has `reason`: `empty`, `notAUrl`, `notYouTube`, `noPlaylist`, `likedMusic`, `privateList`, `mix`, `badId` |
| 503 | `YOUTUBE_NOT_CONFIGURED` | no `YOUTUBE_API_KEY` on the server |
| 503 | `YOUTUBE_QUOTA` | daily quota used up |
| 503 | `YOUTUBE_KEY_REJECTED` | key is wrong / API not enabled in Google Cloud |
| 404 | `PLAYLIST_NOT_FOUND` | wrong id, or the playlist is Private |
| 404 | `PLAYLIST_EMPTY` | no readable videos |
| 502 | `YOUTUBE_UNAVAILABLE` | YouTube didn't answer |

Check the link on the phone first with `parseYouTubePlaylistLink` (instant, no
request) and show its `message`.

### What the UI must do for YouTube

- Show YouTube branding (`YOUTUBE_BRAND_NAME`, their logo per their brand rules) and a link to `YOUTUBE_TERMS_URL` wherever YouTube import is offered or its results are shown. A link to Google's privacy policy (`GOOGLE_PRIVACY_URL`) should be in the app's privacy page too.
- **Don't save the YouTube titles on the phone.** Once the Apple Music lookup is done, save the Apple Music song (its id, its own title/artist) and the BPM, and drop the report rows that came from YouTube.

## Decisions

1. **One set of cleaning/matching rules, written once.** The backend needs the same title cleaning, fuzzy matching and link parsing as the phone. The TypeScript is the real version; `mobile/scripts/sync-import-shared.js` turns it into plain JS in `backend/src/services/importShared/`. A Jest test (`sharedSync.test.ts`) fails if the copies are out of date. *Other option:* write it twice by hand (they would drift apart). *To change a rule:* edit the `.ts`, run `cd mobile && node scripts/sync-import-shared.js`, commit both. Easy to undo.
2. **Live / remix / cover / acoustic / sped-up are different songs.** They are only detected inside brackets or after a dash (`(Live at ...)`, `- Skrillex Remix`), so "Live and Let Die" is safe. A different version is used only when nothing else exists; it comes back as `fuzzy` with a reason and a score cut by 30%. "Remastered" and "Radio Edit" count as the same song. Thresholds are constants at the top of `fuzzy.ts`.
3. **YouTube data is not kept.** `/import/youtube` runs matching with `store: false`: the Deezer cache and the BPM cache are read but never written, titles are never logged (counts only), and the API request uses a `fields` filter so video ids never reach the server at all. Tests prove the caches stay empty. Cost: a re-import of the same YouTube playlist does all the lookups again.
4. **Small edit to `bpmLookup.js`** instead of a second GetSongBPM client. It was the only way to (a) know which source a BPM came from and (b) skip the cache for YouTube songs. `lookupBpm` behaves the same for the existing `/match` route. The cache now holds `{bpm, source}` instead of a bare number (in memory only, so no migration).
5. **Deezer search strategy:** strict `artist:"…" track:"…"` with the base title, then the first credited artist only, then a loose search. The best candidate is picked by our own fuzzy scorer, not by Deezer's order. "Not found" answers are cached; errors are not.
6. **Tempo from CSV files is carried through but not used by the backend.** Exportify's `Tempo` column comes from Spotify's audio features. The brief says never use Spotify audio-features, so `ParsedSong.tempo` is there for the lead to decide about (`BpmSource` has a `'file'` value ready) but nothing sends it anywhere. My advice: don't use it for Exportify files; it's fine for a file the runner typed themselves.
7. **Header-less two-column CSV is read as `Artist,Title`** with a warning (`assumedArtistTitleOrder`) so the UI can offer a "swap columns" button. One-column files are read like pasted lines.
8. **Lines with no separator** ("Bohemian Rhapsody") are kept as title-only songs with a `noSeparator` warning; they can match as `fuzzy` at best.
9. **API key goes in the `key=` query parameter** (the documented way). So the request address is never logged or put in an error message; tests check the key doesn't leak.
10. **Batching.** `/import/match` takes at most 100 songs; the app sends 40 per request so each finishes well inside a timeout and the UI can show progress. `/import/youtube` does everything in one request (up to 500 songs, client timeout 3 minutes). A 500-song playlist could take a minute or two on Render's free plan; if that is a problem, the easy change is to lower `MAX_PLAYLIST_ITEMS` in `youtubePlaylist.js`.
11. **Jest with ts-jest**, not `jest-expo`: these tests are plain TypeScript, so there is no need to load React Native. Config is `mobile/jest.config.js`; only `src/**/__tests__/**/*.test.ts` runs.
12. **Backend tests use Node's built-in runner.** Route tests start the real express router on a random local port (127.0.0.1) and every outside call (Deezer, YouTube, BPM) is a fake. Helpers live in `backend/test-support/` so `node --test` doesn't mistake them for tests.

## Dependencies added

Mobile, dev-only (not shipped in the app):

| Package | Version | Licence | Why |
| --- | --- | --- | --- |
| `jest` | ^29.7.0 | MIT | test runner (same major version Expo 51 uses) |
| `ts-jest` | ^29.4.15 | MIT | lets Jest run TypeScript test files directly |
| `@types/jest` | ^29.5.14 | MIT | types for `test` / `expect` so `tsc` passes |

Backend: none.

`mobile/package-lock.json` has a big diff (about 180 packages added, all Jest's
own). npm also re-arranged where a few existing type-only packages sit
(`@types/yargs`, `@types/istanbul-reports`, `@jest/types`) and fixed the lock
file's own version field from 0.1.0 to 1.2.0. No app dependency changed version.

## Test results

- `cd mobile && npm test`: **8 suites, 189 tests, all pass** (about 270 `expect` lines; many are tables of real-world lines).
- `cd mobile && npm run typecheck`: clean.
- `cd backend && npm test`: **48 tests, all pass**, no network. Covers paging, quota error, missing key, Deezer bpm 0 fallback, ISRC passthrough, cache hit, and "nothing from YouTube is written to any cache".
- Backend boots with no keys (`PORT=3999 node src/server.js`): `/health` ok, `/import/status` -> `{"youtubeConfigured":false}`, `/import/youtube` -> `503 YOUTUBE_NOT_CONFIGURED`.

## What still needs a real key, account or device

- **`YOUTUBE_API_KEY`**: a YouTube Data API v3 key from the account holder's Google Cloud project (enable "YouTube Data API v3", create an API key, restrict it to that API), set in Render's environment. Until then YouTube import says "not configured". The YouTube code has only ever run against fake responses, so the first real playlist is the real test (especially the error `reason` strings and the `fields` filter).
- **Deezer has never been called for real from this code** (tests use fakes shaped like its documented answers). First real run should check: the `artist:"…" track:"…"` search, `/track/isrc:CODE`, and the rate limit settings.
- **Deezer's terms for commercial use are unconfirmed.** The API is public and needs no key, but whether a paid App Store app may use it like this has not been checked. Someone should read Deezer's API terms before this ships. If the answer is no, only `services/deezer.js` needs replacing (anything with the same `lookup()` shape works).
- **YouTube API compliance**: Google can audit apps that use the API. The privacy page should mention YouTube API Services and link Google's privacy policy before release.
- **Apple Music lookup by ISRC (MusicKit)** is not built here and needs a real device.
- **Deploying**: the backend deploys from `main` on Render; nothing here is deployed. The app's new routes will 404 against the hosted backend until this is merged and deployed.
- Regex check on device: the code avoids `\p{...}` Unicode classes and `URLSearchParams` on the phone side on purpose (Hermes support is patchy), but it has only run in Node.
