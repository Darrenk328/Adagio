import { parseCsvSongs } from '../../parseCsv';
import { parseSongList } from '../../parseSongList';
import { flowReducer, INITIAL_FLOW, isAtStart, originOf, STEP_TITLES, type FlowState, type ReportSource } from '../flowReducer';
import {
  AMAZON_ALTERNATIVE,
  AMAZON_STEPS,
  AMAZON_WHY,
  csvColumnsFound,
  csvFormatLabel,
  formatLineNumbers,
  importErrorMessage,
  MAX_FIELD_LENGTH,
  messageForError,
  playlistNameFromFile,
  songCountLabel,
  summarizeParse,
  swapArtistTitle,
  toSongInputs,
} from '../importCopy';

const SONGS: ReportSource = { kind: 'songs', origin: 'paste', songs: [{ artist: 'A', title: 'B' }] };
const YT: ReportSource = {
  kind: 'matched',
  origin: 'youtube',
  results: [{ index: 0, artist: 'A', title: 'SECRET YT TITLE', status: 'matched', isrc: null, bpm: null, bpmSource: null, confidence: 1, reason: null, matchedArtist: null, matchedTitle: null, durationSec: null }],
};

describe('flowReducer', () => {
  test('starts on the hub with no data', () => {
    expect(INITIAL_FLOW).toEqual({ step: 'hub', source: null });
    expect(isAtStart(INITIAL_FLOW)).toBe(true);
  });

  test.each(['paste', 'csv', 'youtube', 'amazon'] as const)('hub opens %s', (step) => {
    const s = flowReducer(INITIAL_FLOW, { type: 'open', step });
    expect(s).toEqual({ step, source: null });
    expect(isAtStart(s)).toBe(false);
  });

  test('entry screens can jump to another entry screen (Amazon -> CSV)', () => {
    const amazon = flowReducer(INITIAL_FLOW, { type: 'open', step: 'amazon' });
    expect(flowReducer(amazon, { type: 'open', step: 'csv' }).step).toBe('csv');
  });

  test('paste -> report carries the songs', () => {
    const paste = flowReducer(INITIAL_FLOW, { type: 'open', step: 'paste' });
    expect(flowReducer(paste, { type: 'toReport', source: SONGS })).toEqual({ step: 'report', source: SONGS });
  });

  test('the report can only be reached from an entry screen', () => {
    expect(flowReducer(INITIAL_FLOW, { type: 'toReport', source: SONGS })).toBe(INITIAL_FLOW);
    const amazon = flowReducer(INITIAL_FLOW, { type: 'open', step: 'amazon' });
    expect(flowReducer(amazon, { type: 'toReport', source: SONGS })).toBe(amazon);
  });

  test('an empty list never opens the report', () => {
    const paste = flowReducer(INITIAL_FLOW, { type: 'open', step: 'paste' });
    expect(flowReducer(paste, { type: 'toReport', source: { kind: 'songs', origin: 'paste', songs: [] } })).toBe(paste);
    const yt = flowReducer(INITIAL_FLOW, { type: 'open', step: 'youtube' });
    expect(flowReducer(yt, { type: 'toReport', source: { kind: 'matched', origin: 'youtube', results: [] } })).toBe(yt);
  });

  test('back from the report drops the data (YouTube titles do not linger)', () => {
    const yt = flowReducer(INITIAL_FLOW, { type: 'open', step: 'youtube' });
    const report = flowReducer(yt, { type: 'toReport', source: YT });
    expect(JSON.stringify(report)).toContain('SECRET YT TITLE');
    const after = flowReducer(report, { type: 'back' });
    expect(after).toEqual(INITIAL_FLOW);
    expect(JSON.stringify(after)).not.toContain('SECRET YT TITLE');
  });

  test('reset drops the data from anywhere', () => {
    const report: FlowState = { step: 'report', source: YT };
    expect(flowReducer(report, { type: 'reset' })).toEqual(INITIAL_FLOW);
  });

  test('nothing else can be opened while the report is showing', () => {
    const report: FlowState = { step: 'report', source: SONGS };
    expect(flowReducer(report, { type: 'open', step: 'paste' })).toBe(report);
  });

  test('back on the hub does nothing; back elsewhere returns to the hub', () => {
    expect(flowReducer(INITIAL_FLOW, { type: 'back' })).toBe(INITIAL_FLOW);
    expect(flowReducer({ step: 'csv', source: null }, { type: 'back' })).toEqual(INITIAL_FLOW);
  });

  test('originOf and titles', () => {
    expect(originOf(YT)).toBe('youtube');
    expect(originOf(SONGS)).toBe('paste');
    expect(STEP_TITLES.hub).toBe('Import a playlist');
  });
});

describe('error messages', () => {
  test.each([
    ['YOUTUBE_NOT_CONFIGURED', /isn't set up yet/],
    ['YOUTUBE_QUOTA', /today's limit/],
    ['YOUTUBE_KEY_REJECTED', /Adagio's side/],
    ['PLAYLIST_NOT_FOUND', /Private/],
    ['PLAYLIST_EMPTY', /no songs/],
    ['YOUTUBE_UNAVAILABLE', /didn't answer/],
    ['TOO_MANY_TRACKS', /too long/],
    ['NETWORK', /connection/],
    ['BAD_REQUEST', /try again/i],
    ['SOMETHING_NEW', /Something went wrong/],
    [undefined, /Something went wrong/],
  ])('%s', (code, pattern) => {
    expect(importErrorMessage(code)).toMatch(pattern);
  });

  test('BAD_LINK shows the specific reason from the server when there is one', () => {
    expect(importErrorMessage('BAD_LINK', "That's an automatic YouTube mix")).toBe("That's an automatic YouTube mix");
    expect(importErrorMessage('BAD_LINK')).toMatch(/Share link/);
  });

  test('messageForError reads ImportError-like objects, 429s and unknown things', () => {
    expect(messageForError({ code: 'YOUTUBE_QUOTA', message: 'raw' })).toMatch(/today's limit/);
    expect(messageForError({ code: 'BAD_LINK', message: 'Specific reason.' })).toBe('Specific reason.');
    expect(messageForError({ response: { status: 429 } })).toMatch(/Too many imports/);
    expect(messageForError(null)).toMatch(/Something went wrong/);
    expect(messageForError(new Error('boom'))).toMatch(/Something went wrong/);
  });

  test('no message promises playback from YouTube or Amazon', () => {
    const all = ['YOUTUBE_NOT_CONFIGURED', 'YOUTUBE_QUOTA', 'PLAYLIST_NOT_FOUND', 'PLAYLIST_EMPTY'].map((c) => importErrorMessage(c)).join(' ') + AMAZON_WHY + AMAZON_STEPS.join(' ') + AMAZON_ALTERNATIVE;
    expect(all).not.toMatch(/play (your )?(YouTube|Amazon)/i);
    expect(all).not.toMatch(/\bfree\b|\$|£/i);
  });
});

describe('parse summaries and labels', () => {
  test('formatLineNumbers', () => {
    expect(formatLineNumbers([])).toBe('');
    expect(formatLineNumbers([4])).toBe('Line 4');
    expect(formatLineNumbers([7, 3])).toBe('Lines 3 and 7');
    expect(formatLineNumbers([3, 7, 12])).toBe('Lines 3, 7 and 12');
    expect(formatLineNumbers([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe('Lines 1, 2, 3, 4, 5, 6 and 3 more');
    expect(formatLineNumbers([2, 2, 0], 6, 'Row')).toBe('Row 2');
  });

  test('summarizeParse on pasted text: counts, unclear lines, repeats', () => {
    const text = 'Queen - Bohemian Rhapsody\n\nJust A Title\nQueen - Bohemian Rhapsody\nDua Lipa - Physical';
    const summary = summarizeParse(parseSongList(text));
    expect(summary).toMatchObject({ songCount: 3, unclearLines: [3], duplicateLines: [4], truncated: false, guessedColumns: false });
  });

  test('summarizeParse on a long list says it was cut off', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Artist ${i} - Song ${i}`).join('\n');
    expect(summarizeParse(parseSongList(text, 10))).toMatchObject({ songCount: 10, truncated: true });
  });

  test('summarizeParse on a header-less CSV', () => {
    const result = parseCsvSongs('Queen,Bohemian Rhapsody\nDua Lipa,Physical\n');
    expect(summarizeParse(result)).toMatchObject({ songCount: 2, guessedColumns: true });
    expect(csvFormatLabel(result.format)).toBe('CSV with no header row');
  });

  test('songCountLabel', () => {
    expect(songCountLabel(0)).toBe('No songs recognised yet');
    expect(songCountLabel(1)).toBe('1 song recognised');
    expect(songCountLabel(45)).toBe('45 songs recognised');
  });

  test('csvColumnsFound lists only what the file had', () => {
    const exportify = parseCsvSongs('Track Name,Artist Name(s),Album Name,ISRC,Tempo\nPhysical,Dua Lipa,Future Nostalgia,GBAHT1901299,146.9\n');
    expect(csvFormatLabel(exportify.format)).toBe('Exportify (Spotify export)');
    expect(csvColumnsFound(exportify.tracks)).toEqual(['Title', 'Artist', 'Album', 'ISRC', 'Tempo']);
    expect(csvColumnsFound(parseCsvSongs('Title,Artist\nPhysical,Dua Lipa\n').tracks)).toEqual(['Title', 'Artist']);
  });

  test('swapArtistTitle swaps and swaps back', () => {
    const tracks = parseCsvSongs('Bohemian Rhapsody,Queen\n').tracks;
    const swapped = swapArtistTitle(tracks);
    expect(swapped[0]).toMatchObject({ artist: 'Queen', title: 'Bohemian Rhapsody' });
    expect(swapArtistTitle(swapped)).toEqual(tracks);
  });

  test('toSongInputs drops the Spotify tempo unless told to keep it', () => {
    const tracks = parseCsvSongs('Track Name,Artist Name(s),ISRC,Tempo\nPhysical,Dua Lipa,GBAHT1901299,146.9\n').tracks;
    expect(toSongInputs(tracks)).toEqual([{ artist: 'Dua Lipa', title: 'Physical', isrc: 'GBAHT1901299' }]);
    expect(toSongInputs(tracks, true)[0].tempo).toBe(146.9);
  });

  test('toSongInputs keeps only what matching needs (no raw line), trims long text, skips empty titles', () => {
    const long = 'x'.repeat(400);
    const out = toSongInputs([
      { artist: long, title: long, raw: 'RAW LINE', line: 1 },
      { artist: 'A', title: '   ', raw: '', line: 2 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].title).toHaveLength(MAX_FIELD_LENGTH);
    expect(out[0].artist).toHaveLength(MAX_FIELD_LENGTH);
    expect(JSON.stringify(out)).not.toContain('RAW LINE');
  });

  test('playlistNameFromFile', () => {
    expect(playlistNameFromFile('My_Running Mix.csv')).toBe('My Running Mix');
    expect(playlistNameFromFile('/some/folder/tempo.CSV')).toBe('tempo');
    expect(playlistNameFromFile(null)).toBe('');
  });

  test('Amazon steps are numbered-list ready and mention both ends', () => {
    expect(AMAZON_STEPS.length).toBeGreaterThanOrEqual(4);
    expect(AMAZON_STEPS.join(' ')).toMatch(/Amazon Music/);
    expect(AMAZON_STEPS.join(' ')).toMatch(/Apple Music/);
    expect(AMAZON_STEPS.join(' ')).toMatch(/third-party/);
  });
});
