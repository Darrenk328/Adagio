# Playlist import: the screens (1.3-D)

Branch: `wip/1.3/playlist-import-ui` (from `release/1.3`). Nothing pushed.
All new files are under `mobile/src/playlistImport/ui/`. No existing file was edited,
no package was added, nothing under `modules/` or navigation was touched.

## What this is

The logic branch gave us parsing, the backend routes and the typed API client.
This branch adds the screens on top: pick a way in, see what was understood,
match the songs, check the unsure ones, and hand a normal `Track[]` back to the app.

**Nothing here has been run on a simulator or a phone.** It type-checks and the pure
logic is tested, but no screen has ever been drawn. Expect small layout fixes on first run.

## Files

| File | What it is |
| --- | --- |
| `PlaylistImportFlow.tsx` | **The one component to wire in.** Shows the right screen and holds the songs in memory. |
| `ImportHubScreen.tsx` | "Import a playlist": four cards. |
| `PasteListScreen.tsx` | Multiline box, live counts, line numbers it couldn't read. |
| `CsvImportScreen.tsx` | Pick a file (through an injected function), format/columns, first 5 rows, counts. |
| `YouTubeImportScreen.tsx` | Paste a link, checks, waiting state, friendly errors, YouTube branding. |
| `AmazonHandoffScreen.tsx` | Why not, numbered steps, links, "Pick it in Adagio". |
| `MatchReportScreen.tsx` | "38 of 45 found", progress, sections, Keep / Remove / Search again, "Use these N songs". |
| `parts.tsx` | Shared bits: page, buttons, link, notice, progress bar, `YouTubeAttribution`. |
| `resolveToCatalog.ts` | **Pure.** Picks the playable song for one row (local file, then ISRC, then search). |
| `reportReducer.ts` | **Pure.** The report's state, sections, headline, BPM labels, the final `Track[]`. |
| `flowReducer.ts` + `useImportFlow.ts` | **Pure** state machine for which screen is showing + a thin hook. |
| `importCopy.ts` | **Pure.** Error messages, line-number wording, CSV labels, Amazon steps. |
| `mockCatalogResolver.ts` | A clearly labelled MOCK Apple Music (ids start `MOCK_`). Not for shipping. |
| `importApi.ts` | The three backend calls as one swappable object (`api` prop). |
| `types.ts`, `index.ts` | Types and re-exports. |

## How to wire it (one screen in the stack)

```tsx
// WorkoutStack.tsx: add `PlaylistImport: undefined` to WorkoutStackParamList, then:
import { PlaylistImportFlow } from '../playlistImport/ui';
<Stack.Screen name="PlaylistImport" options={{ title: 'Import a playlist' }}>
  {({ navigation }) => (
    <PlaylistImportFlow
      resolver={appleMusicCatalogResolver}          // see "CatalogResolver" below
      pickCsvFile={pickCsvFile}                     // see "Document picker" below
      onOpenPlaylists={() => navigation.navigate('PlaylistPicker')}
      onUse={(playlist) => { saveImportedPlaylist(playlist); navigation.navigate('WorkoutSetup', { /* the lead's choice */ }); }}
    />
  )}
</Stack.Screen>
```

To try it before the native work exists: `resolver={mockCatalogResolver}` and
`pickCsvFile={async () => ({ name: 'test.csv', text: 'Title,Artist\nPhysical,Dua Lipa\n' })}`.

**Why one component and not six routes:** songs being imported (which can be YouTube
titles) would otherwise travel in navigation params. Keeping them in one component's
state means leaving the screen really does drop them. The cost: the native back button
leaves the whole import. Inside it there is an "All import options" button on every
screen and "Cancel" on the report. If you would rather have real routes, every screen
is exported on its own and takes plain callbacks, so that is an afternoon's change;
just don't put YouTube results in route params.

`onUse` gives you `ImportedPlaylist = { name, tracks: Track[], localTrackIds: string[] }`.
`tracks` is the app's own `Track` type (`id` = Apple Music catalogue id, `artistId: null`,
`bpm` = number or `null`). **Saving it is the lead's job**; nothing here writes to disk.
The existing cadence matching goes through the backend's `/match` with a playlist id, so
an imported list will need a local version of "pick tracks near this cadence"
(`bestCadenceFit` in `matchReport.ts` is exactly that rule).

## Props for every screen

| Component | Props |
| --- | --- |
| `PlaylistImportFlow` | `resolver: CatalogResolver` · `pickCsvFile: PickCsvFile` · `onUse(playlist)` · `onOpenPlaylists()` · optional `localLibrary`, `targetCadence`, `readClipboard`, `api` |
| `ImportHubScreen` | `onChoose(choice: 'paste' \| 'csv' \| 'youtube' \| 'amazon')` |
| `PasteListScreen` | `onContinue(songs: SongInput[])` · optional `readClipboard(): Promise<string>`, `initialText` |
| `CsvImportScreen` | `pickCsvFile(): Promise<{name, text} \| null>` · `onContinue(songs, suggestedName)` |
| `YouTubeImportScreen` | `onMatched({results, truncated, skipped})` · optional `onUsePasteInstead()`, `api` |
| `AmazonHandoffScreen` | `onOpenPlaylists()` · optional `onUsePaste()`, `onUseCsv()` |
| `MatchReportScreen` | `source: ReportSource` · `resolver` · `onUse(playlist)` · `onCancel()` · optional `localLibrary`, `targetCadence`, `api` |

`SongInput = { artist, title, isrc?, tempo? }`.
`ReportSource` is `{ kind: 'songs', origin: 'paste' | 'csv', songs, suggestedName? }` or
`{ kind: 'matched', origin: 'youtube', results, truncated?, skipped? }`.
`MatchReportScreen` starts matching once, when it appears. To match a different list,
show it again with a new `key`.

## The `CatalogResolver` the lead must build natively

```ts
export type CatalogResolver = {
  songsByIsrc(isrc: string): Promise<CatalogSong[]>;          // [] when Apple has none
  search(artist: string, title: string): Promise<CatalogSong[]>;
};
export type CatalogSong = { id: string; title: string; artist: string; albumArtUrl: string | null; durationSec?: number; isrc?: string };
```

Rules the screens rely on:

- Return `[]` only when Apple Music truly has nothing. **Throw** on a network error, a
  rate limit (429) or "not authorised". A throw shows "Couldn't reach Apple Music. Try
  again." on the row; an empty list shows "Not in the Apple Music catalogue."
- `search` should return about 10 songs. Order doesn't matter: our own fuzzy scorer picks.
- Up to 4 lookups run at once (`concurrency` in `resolveMany`). A 500-song list is up to
  1000 catalogue calls. If Apple rate-limits, lower it there, or add a small delay inside the resolver.
- `id` must be something `AppleMusic.play…` accepts. **Check this:** today the module plays
  ids that came from the *library*; catalogue ids are a different kind of id, and the play
  function may need a catalogue-id path.

Swift sketch for `mobile/modules/apple-music/ios/src/AppleMusicModule.swift`:

```swift
AsyncFunction("catalogSongsByIsrc") { (isrc: String) -> [[String: Any?]] in
  let request = MusicCatalogResourceRequest<Song>(matching: \.isrc, equalTo: isrc)
  return try await request.response().items.map(Self.songDict)
}
AsyncFunction("catalogSearchSongs") { (term: String, limit: Int) -> [[String: Any?]] in
  var request = MusicCatalogSearchRequest(term: term, types: [Song.self])
  request.limit = limit
  return try await request.response().songs.map(Self.songDict)
}
// songDict: ["id": song.id.rawValue, "title": song.title, "artist": song.artistName,
//            "albumArtUrl": song.artwork?.url(width: 300, height: 300)?.absoluteString,
//            "durationSec": song.duration, "isrc": song.isrc]
```

TypeScript side:

```ts
export const appleMusicCatalogResolver: CatalogResolver = {
  songsByIsrc: (isrc) => AppleMusic.catalogSongsByIsrc(isrc),
  search: (artist, title) => AppleMusic.catalogSearchSongs(`${artist} ${title}`.trim(), 10),
};
```

### How a song is picked (`resolveToCatalog.ts`)

1. `localLibrary(artist, title)` returns a file -> use it (matched, "On this iPhone"). Apple Music isn't asked.
2. ISRC lookup. A hit is **matched**, unless the recording is a live/remix/etc. version and
   the runner asked for the plain song (then **fuzzy**, with the reason).
3. If the backend itself was unsure about the ISRC (`status: 'fuzzy'`), we also search; an
   exact search hit wins (this is how a studio version replaces "only a live version was found"), otherwise the ISRC song is used as **fuzzy**.
4. Search with the runner's words, then with the backend's spelling. Scored by the
   existing `pickBestMatch`; a live/remix result only wins when nothing else is in the list,
   and it is always **fuzzy**. Anything under `SEARCH_MIN_SCORE` (0.55) is ignored.
5. Otherwise **notFound**.

## Document picker (CSV)

`expo-document-picker` is **not** installed, so I did not add it. The screen takes
`pickCsvFile`. When the lead adds the picker (needs `npx expo install expo-document-picker`
and a native rebuild), plug this in (`expo-file-system` is already installed):

```ts
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
export const pickCsvFile: PickCsvFile = async () => {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values-text', 'text/plain'],
    copyToCacheDirectory: true,
  });
  if (picked.canceled || !picked.assets?.[0]) return null;
  const { name, uri } = picked.assets[0];
  const text = await FileSystem.readAsStringAsync(uri);
  await FileSystem.deleteAsync(uri, { idempotent: true }); // don't leave a copy behind
  return { name, text };
};
```

## Clipboard button

`expo-clipboard` is **not** installed, so there is **no "Paste from clipboard" button**.
The text box supports the normal iOS paste and a hint line says how. To add the button
later: install `expo-clipboard` and pass `readClipboard={() => Clipboard.getStringAsync()}`
to `PlaylistImportFlow`; the button then appears by itself.

## Decisions

1. **"Check these" is the first section**, above "Matched". It is the only section that
   needs the runner to do something, and with 45 songs it would be far down the list otherwise. One line to change (`SECTION_ORDER`).
2. **Unchecked fuzzy songs are left out of "Use these N songs".** The runner has to tap
   Keep. The headline still counts them as found ("38 of 45 found"), and a line above the
   button says "3 songs need a Keep or Remove". Other option: include them by default (faster, but puts live versions in a run without asking).
3. **Songs with no tempo are still imported** (`bpm: null`) and tagged "No tempo yet".
   They can't be cadence-matched until a BPM exists; the lead's on-device tempo analysis could fill these in.
4. **Half/double-time note.** With `targetCadence` it uses `bestCadenceFit` (±10). Without it,
   songs under 110 BPM get "Double time: two steps per beat feels like N", over 210 get the half-time note.
5. **CSV Tempo column:** dropped for Exportify files (it is Spotify's audio-features number,
   which the brief says never to use) and the screen says so. Kept for other files as a
   fallback when our lookup has no BPM, shown as "your file".
6. **Header-less CSV** gets a "Swap artist and title" button, using the parser's warning.
7. **Search again** re-asks the backend for that one song (to get a BPM) and then Apple
   Music. If the backend call fails, Apple Music is still searched and the song just has no tempo.
8. **A failed batch keeps what was already matched** and "Try again" carries on from the failed batch.
9. **YouTube logo:** the `logo-youtube` glyph from the icon set already in the app, in the
   text colour, next to the word "YouTube" and the Terms link. Before release, check
   YouTube's brand rules and swap in their official logo file if needed (`YouTubeAttribution` in `parts.tsx`).
10. **Playlist name:** the backend doesn't return a YouTube playlist's name (on purpose), so
    the report has a "Playlist name" box. Default "Imported playlist", or the CSV file's name.

### Copy decisions (honesty)

- Hub intro ends: "Songs play through Apple Music, not the service they came from."
- YouTube: "The music itself can't be played from YouTube inside Adagio." and "Song titles are used only to find matches and aren't kept on your iPhone or on Adagio's server."
  (The second half is true because of the backend's `store: false`; if that ever changes, change this line.)
- Not configured: "YouTube import isn't set up yet… Nothing is wrong with your playlist."
- Link problems show `parseYouTubePlaylistLink`'s own message (Liked Music, mix, single video…).
- Backend codes -> messages are in `importCopy.ts` (`importErrorMessage`); 429 has its own line.
  "Too large" is not an error: the server cuts at 500 and the report says so.
- Amazon: one sentence why, six general steps, and only this about money: "These are
  third-party services, not part of Adagio, and some of their features are paid." No prices, no limits.
  A test checks none of this copy says "free", shows a price, or promises YouTube/Amazon playback.

### Privacy (YouTube rule)

- YouTube rows live in `useReducer` state in `PlaylistImportFlow` / `MatchReportScreen` only.
  No `console.log`, no storage call, no navigation params anywhere in `ui/`.
- Cancel, "All import options", `onUse`, and unmounting all drop the state; late network answers are ignored.
- `onUse` copies only the Apple Music song's own id/title/artist/art and the BPM. A test
  checks the original titles are not in the result.
- **For the lead:** when saving the imported playlist, save only what `onUse` gives you.

## Accessibility

- Every Pressable has a role and label; links use `accessibilityRole="link"` with "Opens in your browser".
- Titles and section labels are headers. Text inputs have labels. `KeyboardDoneBar` on the multiline inputs.
- Report rows are one VoiceOver item each, with custom actions (Keep, Remove, Search again,
  Put back) and a full sentence label (`rowAccessibilityLabel`, tested). The visible buttons are hidden from VoiceOver so they aren't read twice.
- Status is never colour-only: section titles, icons and words.
- At accessibility text sizes: row buttons stack, CSV preview stacks, album art is hidden. No fixed heights on text.
- Not checked on a device: VoiceOver reading order, Larger Text at AX5, dark mode.

## Dependencies added

None.

## Tests

`cd mobile && npx tsc --noEmit -p . && npx jest`

- Type check: clean.
- Jest: **11 suites, 330 tests, all pass** (189 were there before; **141 new** in 3 files:
  `resolveToCatalog.test.ts` 47, `reportReducer.test.ts` 55, `flowAndCopy.test.ts` 39).
- Screens (`.tsx`) are not unit-tested (the repo's Jest setup runs pure TypeScript only).

## Needs a real device, key or account

- **Everything visual**: no screen has been rendered yet.
- **MusicKit catalogue lookups** (native functions above), an Apple Music subscription to play, and the catalogue-id playback check.
- **`YOUTUBE_API_KEY`** on the server; until then the YouTube screen shows "isn't set up yet".
- **The hosted backend** needs the `/import/*` routes deployed, or every match fails with a network/404 error.
- **Document picker** package + rebuild for CSV.
- Soundiiz / TuneMyMusic steps were written from general knowledge, not checked against their sites tonight; read them once against the real sites before release.
