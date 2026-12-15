// The real client talks to the backend through axios. Here it is swapped for
// a fake so no test ever touches the network.
jest.mock('../../api/client', () => ({
  backend: { get: jest.fn(), post: jest.fn() },
}));

import { backend } from '../../api/client';
import { getImportStatus, IMPORT_BATCH_SIZE, ImportError, importYouTubePlaylist, matchImportedTracks } from '../api';
import { summarizeMatches, ImportedTrackResult } from '../matchReport';

const get = backend.get as jest.Mock;
const post = backend.post as jest.Mock;

function result(index: number, status: ImportedTrackResult['status'] = 'matched'): ImportedTrackResult {
  return {
    index,
    artist: 'A',
    title: `T${index}`,
    status,
    isrc: status === 'notFound' ? null : 'GBUM71029604',
    bpm: status === 'matched' ? 120 : null,
    bpmSource: status === 'matched' ? 'deezer' : null,
    confidence: status === 'matched' ? 1 : 0,
    reason: null,
    matchedArtist: null,
    matchedTitle: null,
    durationSec: null,
  };
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

test('getImportStatus', async () => {
  get.mockResolvedValue({ data: { youtubeConfigured: false } });
  await expect(getImportStatus()).resolves.toEqual({ youtubeConfigured: false });
  expect(get.mock.calls[0][0]).toBe('/import/status');
});

test('matchImportedTracks sends batches, strips extra fields, renumbers and adds up', async () => {
  const total = IMPORT_BATCH_SIZE + 5;
  const tracks = Array.from({ length: total }, (_, i) => ({ artist: 'A', title: `T${i}`, raw: 'x', line: i, isrc: i === 0 ? 'GBUM71029604' : undefined }));
  post.mockImplementation(async (_url: string, body: { tracks: unknown[] }) => {
    const results = body.tracks.map((_, i) => result(i, i === 0 ? 'notFound' : 'matched'));
    return { data: { results, summary: summarizeMatches(results) } };
  });
  const progress: number[] = [];
  const out = await matchImportedTracks(tracks, (done) => progress.push(done));

  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][0]).toBe('/import/match');
  expect(post.mock.calls[0][1].tracks).toHaveLength(IMPORT_BATCH_SIZE);
  expect(post.mock.calls[0][1].tracks[0]).toEqual({ artist: 'A', title: 'T0', isrc: 'GBUM71029604' });
  expect(post.mock.calls[0][1].tracks[1]).toEqual({ artist: 'A', title: 'T1' });
  expect(post.mock.calls[1][1].tracks).toHaveLength(5);
  expect(out.results.map((r) => r.index)).toEqual(Array.from({ length: total }, (_, i) => i));
  expect(out.summary).toMatchObject({ total, found: total - 2, notFound: 2, label: `${total - 2}/${total} found` });
  expect(progress).toEqual([IMPORT_BATCH_SIZE, total]);
});

test('matchImportedTracks sends noStore only when asked (songs that came from YouTube)', async () => {
  post.mockImplementation(async (_url: string, body: { tracks: unknown[] }) => {
    const results = body.tracks.map((_, i) => result(i, 'matched'));
    return { data: { results, summary: summarizeMatches(results) } };
  });
  await matchImportedTracks([{ artist: 'A', title: 'T' }], undefined, { noStore: true });
  expect(post.mock.calls[0][1]).toEqual({ tracks: [{ artist: 'A', title: 'T' }], noStore: true });
  await matchImportedTracks([{ artist: 'A', title: 'T' }]);
  expect(post.mock.calls[1][1]).toEqual({ tracks: [{ artist: 'A', title: 'T' }] });
});

test('matchImportedTracks with nothing to match makes no request', async () => {
  const out = await matchImportedTracks([]);
  expect(post).not.toHaveBeenCalled();
  expect(out.summary.label).toBe('0/0 found');
});

test('importYouTubePlaylist passes the link through', async () => {
  post.mockResolvedValue({ data: { source: 'youtube', playlistId: 'PLMOCK', results: [], summary: summarizeMatches([]), itemCount: 0, skipped: 0, truncated: false, termsUrl: 'https://www.youtube.com/t/terms' } });
  const out = await importYouTubePlaylist('https://www.youtube.com/playlist?list=PLMOCK');
  expect(post.mock.calls[0][0]).toBe('/import/youtube');
  expect(post.mock.calls[0][1]).toEqual({ url: 'https://www.youtube.com/playlist?list=PLMOCK' });
  expect(out.source).toBe('youtube');
});

test('backend error codes become ImportError', async () => {
  post.mockRejectedValue({ response: { status: 503, data: { error: 'YouTube import is not set up.', code: 'YOUTUBE_NOT_CONFIGURED' } } });
  const err = await importYouTubePlaylist('x').catch((e) => e);
  expect(err).toBeInstanceOf(ImportError);
  expect(err.code).toBe('YOUTUBE_NOT_CONFIGURED');
  expect(err.message).toBe('YouTube import is not set up.');
});

test('no response at all becomes a NETWORK ImportError', async () => {
  post.mockRejectedValue(new Error('timeout'));
  const err = await matchImportedTracks([{ artist: 'A', title: 'T' }]).catch((e) => e);
  expect(err).toBeInstanceOf(ImportError);
  expect(err.code).toBe('NETWORK');
});

test('other server errors are passed on unchanged', async () => {
  const original = { response: { status: 500, data: { error: 'boom' } } };
  post.mockRejectedValue(original);
  await expect(importYouTubePlaylist('x')).rejects.toBe(original);
});
