import type { ImportedTrackResult } from '../../matchReport';
import {
  batchesOf,
  bpmLabel,
  bpmOf,
  bucketOf,
  buildImportedPlaylist,
  DEFAULT_PLAYLIST_NAME,
  EMPTY_REPORT,
  foundCount,
  headlineOf,
  playableOf,
  progressOf,
  reportReducer,
  resolveInputFor,
  rowAccessibilityLabel,
  sectionsOf,
  tempoNote,
  usableTracks,
  type ReportAction,
  type ReportState,
} from '../reportReducer';
import type { Resolution } from '../resolveToCatalog';

function backend(index: number, extra: Partial<ImportedTrackResult> = {}): ImportedTrackResult {
  return {
    index,
    artist: 'Artist',
    title: `Song ${index}`,
    status: 'matched',
    isrc: `ISRC${index}`,
    bpm: 150,
    bpmSource: 'getsongbpm',
    confidence: 1,
    reason: null,
    matchedArtist: 'Artist',
    matchedTitle: `Song ${index}`,
    durationSec: 200,
    ...extra,
  };
}

function found(id: string, status: 'matched' | 'fuzzy' = 'matched', extra: Partial<Resolution> = {}): Resolution {
  return {
    status,
    via: 'isrc',
    song: { id, title: `Apple ${id}`, artist: 'Apple Artist', albumArtUrl: `https://example.test/${id}.jpg` },
    local: null,
    score: 1,
    reason: status === 'fuzzy' ? 'Very similar title and artist.' : null,
    failed: false,
    ...extra,
  };
}

const MISSING: Resolution = { status: 'notFound', via: null, song: null, local: null, score: 0, reason: 'Not in the Apple Music catalogue.', failed: false };

function run(actions: ReportAction[], from: ReportState = EMPTY_REPORT): ReportState {
  return actions.reduce(reportReducer, from);
}

const THREE = [
  { artist: 'A', title: 'One' },
  { artist: 'B', title: 'Two', isrc: 'FILEISRC0001', tempo: 172.4 },
  { artist: '', title: 'Three' },
];

describe('reportReducer: starting', () => {
  test('startSongs makes one queued row per song', () => {
    const s = run([{ type: 'startSongs', songs: THREE }]);
    expect(s.phase).toBe('working');
    expect(s.rows.map((r) => r.stage)).toEqual(['queued', 'queued', 'queued']);
    expect(s.rows.map((r) => r.id)).toEqual([0, 1, 2]);
    expect(s.rows[1]).toMatchObject({ isrc: 'FILEISRC0001', fileTempo: 172.4 });
    expect(s.rows[0].isrc).toBeUndefined();
  });

  test('startSongs with nothing is already done', () => {
    expect(run([{ type: 'startSongs', songs: [] }]).phase).toBe('done');
  });

  test('startMatched rows skip the backend step and are renumbered', () => {
    const s = run([{ type: 'startMatched', results: [backend(7), backend(9)] }]);
    expect(s.rows.map((r) => r.stage)).toEqual(['resolving', 'resolving']);
    expect(s.rows.map((r) => r.backend?.index)).toEqual([0, 1]);
    expect(s.rows[0].title).toBe('Song 7');
  });

  test('starting again replaces the old rows', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'startSongs', songs: [THREE[0]] }]);
    expect(s.rows).toHaveLength(1);
  });
});

describe('reportReducer: matching and resolving', () => {
  test('batchMatched moves only the answered rows on', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'batchMatched', results: [backend(0), backend(2)] }]);
    expect(s.rows.map((r) => r.stage)).toEqual(['resolving', 'queued', 'resolving']);
    expect(s.rows[2].backend?.index).toBe(2);
  });

  test('batchMatched ignores ids that do not exist', () => {
    const before = run([{ type: 'startSongs', songs: THREE }]);
    const after = reportReducer(before, { type: 'batchMatched', results: [backend(99)] });
    expect(after.rows).toEqual(before.rows);
  });

  test('rowResolved finishes a row; the last one finishes the report', () => {
    let s = run([{ type: 'startSongs', songs: THREE }, { type: 'batchMatched', results: [backend(0), backend(1), backend(2)] }]);
    s = reportReducer(s, { type: 'rowResolved', id: 0, resolution: found('a') });
    expect(s.phase).toBe('working');
    s = run([{ type: 'rowResolved', id: 1, resolution: found('b') }, { type: 'rowResolved', id: 2, resolution: MISSING }], s);
    expect(s.phase).toBe('done');
  });

  test('rowResolved for an unknown id changes nothing', () => {
    const before = run([{ type: 'startSongs', songs: THREE }]);
    expect(reportReducer(before, { type: 'rowResolved', id: 42, resolution: MISSING })).toBe(before);
  });

  test('a row can be resolved even if the backend never answered for it', () => {
    const s = run([{ type: 'startSongs', songs: [THREE[0]] }, { type: 'rowResolved', id: 0, resolution: found('a') }]);
    expect(s.rows[0]).toMatchObject({ stage: 'done', backend: null });
    expect(s.phase).toBe('done');
  });

  test('failed keeps the rows and shows the message; retry clears it', () => {
    let s = run([{ type: 'startSongs', songs: THREE }, { type: 'failed', message: 'No connection' }]);
    expect(s).toMatchObject({ phase: 'error', error: 'No connection' });
    expect(s.rows).toHaveLength(3);
    s = reportReducer(s, { type: 'retry' });
    expect(s).toMatchObject({ phase: 'working', error: null });
  });

  test('retry does nothing unless there was an error', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'finished' }]);
    expect(reportReducer(s, { type: 'retry' })).toBe(s);
  });

  test('finished does not hide an error', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'failed', message: 'x' }, { type: 'finished' }]);
    expect(s.phase).toBe('error');
  });

  test('reset throws everything away', () => {
    const s = run([{ type: 'startMatched', results: [backend(0)] }, { type: 'rowResolved', id: 0, resolution: found('a') }, { type: 'reset' }]);
    expect(s).toEqual(EMPTY_REPORT);
    expect(s.rows).toHaveLength(0);
  });

  test('the reducer never changes the old state object', () => {
    const before = run([{ type: 'startSongs', songs: THREE }]);
    const copy = JSON.parse(JSON.stringify(before));
    reportReducer(before, { type: 'batchMatched', results: [backend(0)] });
    reportReducer(before, { type: 'remove', id: 0 });
    expect(before).toEqual(copy);
  });
});

function finished(): ReportState {
  // 0 matched, 1 fuzzy, 2 not found, 3 matched (no bpm)
  return run([
    { type: 'startMatched', results: [backend(0), backend(1, { status: 'fuzzy' }), backend(2, { status: 'notFound', isrc: null, bpm: null, bpmSource: null }), backend(3, { bpm: null, bpmSource: null })] },
    { type: 'rowResolved', id: 0, resolution: found('a') },
    { type: 'rowResolved', id: 1, resolution: found('b', 'fuzzy') },
    { type: 'rowResolved', id: 2, resolution: MISSING },
    { type: 'rowResolved', id: 3, resolution: found('d') },
  ]);
}

describe('sections, counts and decisions', () => {
  test('rows land in the right sections', () => {
    const sections = sectionsOf(finished());
    expect(sections.matched.map((r) => r.id)).toEqual([0, 3]);
    expect(sections.check.map((r) => r.id)).toEqual([1]);
    expect(sections.notFound.map((r) => r.id)).toEqual([2]);
    expect(sections.removed).toEqual([]);
    expect(sections.working).toEqual([]);
  });

  test('headline counts matched and check-these as found', () => {
    expect(foundCount(finished())).toBe(3);
    expect(headlineOf(finished())).toBe('3 of 4 found');
  });

  test('headline before anything is known', () => {
    expect(headlineOf(run([{ type: 'startSongs', songs: THREE }]))).toBe('0 of 3 found');
  });

  test('Keep moves a fuzzy row to Matched', () => {
    const s = reportReducer(finished(), { type: 'keep', id: 1 });
    expect(bucketOf(s.rows[1])).toBe('matched');
    expect(usableTracks(s).tracks.map((t) => t.id)).toEqual(['a', 'b', 'd']);
  });

  test('Remove takes a row out of the headline and the result; Put back undoes it', () => {
    let s = reportReducer(finished(), { type: 'remove', id: 0 });
    expect(bucketOf(s.rows[0])).toBe('removed');
    expect(headlineOf(s)).toBe('2 of 4 found');
    expect(usableTracks(s).tracks.map((t) => t.id)).toEqual(['d']);
    s = reportReducer(s, { type: 'restore', id: 0 });
    expect(bucketOf(s.rows[0])).toBe('matched');
  });

  test('restoring a kept fuzzy row asks for the check again', () => {
    const s = run([{ type: 'keep', id: 1 }, { type: 'remove', id: 1 }, { type: 'restore', id: 1 }], finished());
    expect(bucketOf(s.rows[1])).toBe('check');
  });

  test('a row still being checked is in "working"', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'batchMatched', results: [backend(0)] }]);
    expect(s.rows.map(bucketOf)).toEqual(['working', 'working', 'working']);
  });

  test('progress gives half credit for each step', () => {
    let s = run([{ type: 'startSongs', songs: [THREE[0], THREE[1]] }]);
    expect(progressOf(s)).toMatchObject({ total: 2, done: 0, fraction: 0 });
    s = reportReducer(s, { type: 'batchMatched', results: [backend(0), backend(1)] });
    expect(progressOf(s).fraction).toBe(0.5);
    s = reportReducer(s, { type: 'rowResolved', id: 0, resolution: found('a') });
    expect(progressOf(s)).toMatchObject({ done: 1, fraction: 0.75, message: 'Checked 1 of 2 songs…' });
    s = reportReducer(s, { type: 'rowResolved', id: 1, resolution: found('b') });
    expect(progressOf(s)).toMatchObject({ fraction: 1, message: 'All 2 songs checked.' });
  });

  test('progress with no rows', () => {
    expect(progressOf(EMPTY_REPORT)).toMatchObject({ total: 0, fraction: 1 });
  });
});

describe('search again', () => {
  test('started: the row takes the new words and shows as retrying', () => {
    const s = reportReducer(finished(), { type: 'searchAgainStarted', id: 2, artist: 'New Artist', title: 'New Title' });
    expect(s.rows[2]).toMatchObject({ artist: 'New Artist', title: 'New Title', retrying: true });
    expect(bucketOf(s.rows[2])).toBe('notFound');
  });

  test('finished with a hit moves the row to Matched and brings its BPM', () => {
    const s = run(
      [
        { type: 'searchAgainStarted', id: 2, artist: 'New Artist', title: 'New Title' },
        { type: 'searchAgainFinished', id: 2, backend: backend(0, { bpm: 168, bpmSource: 'deezer' }), resolution: found('c') },
      ],
      finished(),
    );
    expect(s.rows[2]).toMatchObject({ retrying: false, stage: 'done' });
    expect(s.rows[2].backend?.index).toBe(2);
    expect(bucketOf(s.rows[2])).toBe('matched');
    expect(headlineOf(s)).toBe('4 of 4 found');
    expect(bpmOf(s.rows[2])).toEqual({ bpm: 168, source: 'deezer' });
  });

  test('finished with nothing stays Not found', () => {
    const s = run([{ type: 'searchAgainStarted', id: 2, artist: 'X', title: 'Y' }, { type: 'searchAgainFinished', id: 2, backend: null, resolution: MISSING }], finished());
    expect(bucketOf(s.rows[2])).toBe('notFound');
    expect(s.rows[2].retrying).toBe(false);
  });
});

describe('the result handed to the app', () => {
  test('tracks have the app’s Track shape, with Apple Music’s own title and artist', () => {
    const { tracks } = usableTracks(finished());
    expect(tracks[0]).toEqual({ id: 'a', title: 'Apple a', artist: 'Apple Artist', artistId: null, albumArtUrl: 'https://example.test/a.jpg', bpm: 150 });
    expect(Object.keys(tracks[0]).sort()).toEqual(['albumArtUrl', 'artist', 'artistId', 'bpm', 'id', 'title']);
  });

  test('what the runner typed (or YouTube sent) is not in the result', () => {
    const json = JSON.stringify(buildImportedPlaylist(finished(), 'Mine'));
    expect(json).not.toContain('Song 0');
    expect(json).not.toContain('Song 3');
  });

  test('songs with no tempo are included with bpm null', () => {
    expect(usableTracks(finished()).tracks.find((t) => t.id === 'd')?.bpm).toBeNull();
  });

  test('unchecked fuzzy rows and not-found rows are left out', () => {
    expect(usableTracks(finished()).tracks.map((t) => t.id)).toEqual(['a', 'd']);
  });

  test('two rows that resolve to the same song give one track', () => {
    const s = run([
      { type: 'startMatched', results: [backend(0), backend(1)] },
      { type: 'rowResolved', id: 0, resolution: found('same') },
      { type: 'rowResolved', id: 1, resolution: found('same') },
    ]);
    expect(usableTracks(s).tracks).toHaveLength(1);
  });

  test('local files are listed in localTrackIds', () => {
    const local: Resolution = { status: 'matched', via: 'local', song: null, local: { id: 'file-1', title: 'My File', artist: 'Me' }, score: 1, reason: 'On this iPhone.', failed: false };
    const s = run([{ type: 'startMatched', results: [backend(0), backend(1)] }, { type: 'rowResolved', id: 0, resolution: local }, { type: 'rowResolved', id: 1, resolution: found('b') }]);
    const playlist = buildImportedPlaylist(s, 'Mix');
    expect(playlist.localTrackIds).toEqual(['file-1']);
    expect(playlist.tracks[0]).toMatchObject({ id: 'file-1', title: 'My File', albumArtUrl: null });
    expect(playableOf(s.rows[0])?.local).toBe(true);
  });

  test('the name is trimmed, with a default when blank', () => {
    expect(buildImportedPlaylist(finished(), '  Tempo run  ').name).toBe('Tempo run');
    expect(buildImportedPlaylist(finished(), '   ').name).toBe(DEFAULT_PLAYLIST_NAME);
  });
});

describe('tempo', () => {
  test('backend BPM wins over the file tempo', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'batchMatched', results: [backend(1, { bpm: 170, bpmSource: 'reccobeats' })] }]);
    expect(bpmOf(s.rows[1])).toEqual({ bpm: 170, source: 'reccobeats' });
    expect(bpmLabel(s.rows[1])).toBe('170 BPM · ReccoBeats');
  });

  test('file tempo is used (rounded) when the backend has none', () => {
    const s = run([{ type: 'startSongs', songs: THREE }, { type: 'batchMatched', results: [backend(1, { bpm: null, bpmSource: null })] }]);
    expect(bpmOf(s.rows[1])).toEqual({ bpm: 172, source: 'file' });
    expect(bpmLabel(s.rows[1])).toBe('172 BPM · your file');
  });

  test('no tempo anywhere', () => {
    const s = run([{ type: 'startSongs', songs: THREE }]);
    expect(bpmOf(s.rows[0])).toEqual({ bpm: null, source: null });
    expect(bpmLabel(s.rows[0])).toBe('No tempo yet');
  });

  test('a zero or negative file tempo is dropped', () => {
    const s = run([{ type: 'startSongs', songs: [{ artist: 'A', title: 'B', tempo: 0 }] }]);
    expect(s.rows[0].fileTempo).toBeUndefined();
  });

  test.each([
    [null, undefined, null],
    [0, undefined, null],
    [160, undefined, null],
    [85, undefined, 'Double time: two steps per beat feels like 170'],
    [240, undefined, 'Half time: a step every other beat feels like 120'],
    [90, 180, 'Double time: two steps per beat feels like 180'],
    [176, 180, null],
    [340, 170, 'Half time: a step every other beat feels like 170'],
    [120, 180, null],
  ])('tempoNote(%p, cadence %p) -> %p', (bpm, cadence, expected) => {
    expect(tempoNote(bpm as number | null, cadence as number | undefined)).toBe(expected);
  });
});

describe('VoiceOver labels', () => {
  test('matched row reads the playable song and its tempo', () => {
    expect(rowAccessibilityLabel(finished().rows[0])).toBe('Apple a by Apple Artist. 150 BPM, from GetSongBPM.');
  });

  test('check row reads both what was asked and what was found', () => {
    const label = rowAccessibilityLabel(finished().rows[1]);
    expect(label).toContain('You asked for Song 1 by Artist.');
    expect(label).toContain('Closest match: Apple b by Apple Artist.');
    expect(label).toContain('Very similar title and artist.');
  });

  test('not found, removed, working and no-tempo rows', () => {
    const s = finished();
    expect(rowAccessibilityLabel(s.rows[2])).toBe('Song 2 by Artist. Not found. Not in the Apple Music catalogue.');
    expect(rowAccessibilityLabel(s.rows[3])).toContain('No tempo yet.');
    expect(rowAccessibilityLabel(reportReducer(s, { type: 'remove', id: 0 }).rows[0])).toBe('Song 0 by Artist. Removed.');
    expect(rowAccessibilityLabel(run([{ type: 'startSongs', songs: [{ artist: '', title: 'Solo' }] }]).rows[0])).toBe('Solo. Still checking.');
  });

  test('half/double note is read out', () => {
    const s = run([{ type: 'startMatched', results: [backend(0, { bpm: 90 })] }, { type: 'rowResolved', id: 0, resolution: found('a') }]);
    expect(rowAccessibilityLabel(s.rows[0], 180)).toContain('Double time');
  });
});

describe('batchesOf and resolveInputFor', () => {
  test('batches of 40 by default', () => {
    const batches = batchesOf(Array.from({ length: 95 }, (_, i) => i));
    expect(batches.map((b) => [b.start, b.items.length])).toEqual([[0, 40], [40, 40], [80, 15]]);
  });

  test('can resume from a later batch', () => {
    expect(batchesOf([1, 2, 3, 4, 5], 2, 2).map((b) => b.start)).toEqual([2, 4]);
    expect(batchesOf([1, 2], 2, 2)).toEqual([]);
    expect(batchesOf([], 40)).toEqual([]);
  });

  test('an ISRC from the file is trusted even if the backend was unsure', () => {
    const input = resolveInputFor({ artist: 'A', title: 'B', isrc: 'FILE1' }, backend(0, { isrc: 'FILE1', status: 'fuzzy' }));
    expect(input).toMatchObject({ isrc: 'FILE1', backendStatus: 'matched' });
  });

  test('an ISRC the backend found keeps the backend’s status and spelling', () => {
    const input = resolveInputFor({ artist: 'A', title: 'B' }, backend(0, { status: 'fuzzy', reason: 'Only a live version was found.', matchedTitle: 'B (Live)' }));
    expect(input).toMatchObject({ artist: 'A', title: 'B', isrc: 'ISRC0', backendStatus: 'fuzzy', backendReason: 'Only a live version was found.', matchedTitle: 'B (Live)' });
  });

  test('no backend answer still gives something to search for', () => {
    expect(resolveInputFor({ artist: 'A', title: 'B', isrc: 'FILE1' }, null)).toMatchObject({ isrc: 'FILE1', backendStatus: 'matched', matchedTitle: null });
    expect(resolveInputFor({ artist: 'A', title: 'B' }, null)).toMatchObject({ isrc: null, backendStatus: undefined });
  });
});
