import { makeRecord } from '../records';
import { ownSyncApi, type FetchLike, SyncApiError } from '../syncApi';

type Call = { url: string; init: Parameters<FetchLike>[1] };

/** A fetch that answers from a list; nothing here touches the network. */
function MOCK_fetch(...answers: ({ status: number; body: unknown } | Error)[]) {
  const calls: Call[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const answer = answers.shift() ?? { status: 200, body: {} };
    if (answer instanceof Error) throw answer;
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body };
  };
  return { fn, calls };
}

const kindOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return err instanceof SyncApiError ? err.kind : `other: ${String(err)}`;
  }
  return 'no error';
};

const RECORD = makeRecord('runs', 'a', { v: 1 }, 1000);

describe('ownSyncApi', () => {
  test('isConfigured is false with no backend URL', () => {
    expect(ownSyncApi(MOCK_fetch().fn, '').isConfigured()).toBe(false);
    expect(ownSyncApi(MOCK_fetch().fn, 'https://backend.example.test').isConfigured()).toBe(true);
  });

  test('push sends the changes with the Bearer token and reads the answer', async () => {
    const { fn, calls } = MOCK_fetch({
      status: 200,
      body: {
        accepted: ['a'],
        acceptedRecords: [{ collection: 'runs', id: 'a', updatedAt: 1000 }, { collection: 'nonsense', id: 'x', updatedAt: 1 }],
        rejected: [{ collection: 'runs', id: 'b', reason: 'stale', server: makeRecord('runs', 'b', { v: 2 }, 2000) }, { id: 'no-collection', reason: 'invalid' }],
        cursor: '7',
      },
    });
    const result = await ownSyncApi(fn, 'https://backend.example.test/').push('MOCK_TOKEN', [RECORD]);
    expect(calls[0].url).toBe('https://backend.example.test/sync/push');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toMatchObject({ Authorization: 'Bearer MOCK_TOKEN', 'Content-Type': 'application/json' });
    expect(JSON.parse(calls[0].init?.body ?? '')).toEqual({ changes: [RECORD] });
    expect(result.accepted).toEqual([{ collection: 'runs', id: 'a', updatedAt: 1000 }]);
    expect(result.rejected).toEqual([{ collection: 'runs', id: 'b', reason: 'stale', server: makeRecord('runs', 'b', { v: 2 }, 2000) }]);
  });

  test('pull asks with the cursor and collections, and drops records that are not valid', async () => {
    const { fn, calls } = MOCK_fetch({ status: 200, body: { changes: [RECORD, { junk: true }, { ...RECORD, collection: 'users' }], cursor: '9', hasMore: true } });
    const result = await ownSyncApi(fn, 'https://backend.example.test').pull('MOCK_TOKEN', '4', ['runs', 'plans']);
    expect(calls[0].url).toBe('https://backend.example.test/sync/changes?since=4&collections=runs%2Cplans');
    expect(calls[0].init?.method).toBe('GET');
    expect(result).toEqual({ changes: [RECORD], cursor: '9', hasMore: true });
  });

  test('the token is only ever sent in the header, never in the URL', async () => {
    const { fn, calls } = MOCK_fetch({ status: 200, body: { changes: [], cursor: '' } });
    await ownSyncApi(fn, 'https://backend.example.test').pull('MOCK_SECRET_TOKEN', '', ['runs']);
    expect(calls[0].url).not.toContain('MOCK_SECRET_TOKEN');
  });

  test('failures are sorted into kinds the engine can act on', async () => {
    const api = (answer: { status: number; body: unknown } | Error) => ownSyncApi(MOCK_fetch(answer).fn, 'https://backend.example.test');
    expect(await kindOf(api(new Error('MOCK offline')).pull('t', '', ['runs']))).toBe('network');
    expect(await kindOf(api({ status: 401, body: { error: { code: 'invalid_credentials' } } }).pull('t', '', ['runs']))).toBe('auth');
    expect(await kindOf(api({ status: 429, body: { error: { code: 'rate_limited' } } }).push('t', []))).toBe('rate_limited');
    expect(await kindOf(api({ status: 503, body: { error: { code: 'not_configured' } } }).push('t', []))).toBe('not_configured');
    expect(await kindOf(api({ status: 503, body: 'Service Unavailable' }).push('t', []))).toBe('server');
    expect(await kindOf(api({ status: 500, body: null }).push('t', []))).toBe('server');
    expect(await kindOf(api({ status: 413, body: { error: { code: 'unknown' } } }).push('t', []))).toBe('bad_request');
    expect(await kindOf(api({ status: 200, body: { changes: 'nope' } }).pull('t', '', ['runs']))).toBe('server');
    expect(await kindOf(api({ status: 200, body: [1, 2] }).pull('t', '', ['runs']))).toBe('server');
  });
});
