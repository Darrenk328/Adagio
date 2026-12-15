import {
  REFRESH_MARGIN_MS,
  accountReducer,
  initialAccountState,
  msUntilRefresh,
  parseStoredSession,
  refreshFailureAction,
  serialiseSession,
  sessionIsExpired,
  sessionNeedsRefresh,
  type AccountState,
} from '../sessionLogic';
import { accountError, createMemoryStore, type AccountSession, type AccountUser } from '../types';

const NOW = 1_700_000_000_000;
const user: AccountUser = { id: 'u1', email: 'runner@example.com', displayName: null, providers: ['email'], createdAt: NOW - 1000 };
const session = (expiresInMs: number, id = 'u1'): AccountSession => ({
  user: { ...user, id },
  accessToken: 'MOCK_access',
  refreshToken: 'MOCK_refresh',
  expiresAt: NOW + expiresInMs,
});

describe('sessionNeedsRefresh', () => {
  it('is false when there is plenty of time left', () => {
    expect(sessionNeedsRefresh(session(60 * 60 * 1000), NOW)).toBe(false);
  });
  it('is true inside the 5-minute margin', () => {
    expect(sessionNeedsRefresh(session(REFRESH_MARGIN_MS - 1), NOW)).toBe(true);
    expect(sessionNeedsRefresh(session(REFRESH_MARGIN_MS), NOW)).toBe(true);
    expect(sessionNeedsRefresh(session(REFRESH_MARGIN_MS + 1), NOW)).toBe(false);
  });
  it('is true once expired', () => {
    expect(sessionNeedsRefresh(session(-1), NOW)).toBe(true);
  });
  it('honours a custom margin', () => {
    expect(sessionNeedsRefresh(session(10_000), NOW, 5_000)).toBe(false);
    expect(sessionNeedsRefresh(session(10_000), NOW, 20_000)).toBe(true);
  });
  it('treats a nonsense expiry as needing refresh', () => {
    expect(sessionNeedsRefresh({ ...session(0), expiresAt: Number.NaN }, NOW)).toBe(true);
  });
  it('sessionIsExpired has no margin', () => {
    expect(sessionIsExpired(session(1), NOW)).toBe(false);
    expect(sessionIsExpired(session(0), NOW)).toBe(true);
  });
});

describe('msUntilRefresh', () => {
  it('is the time left minus the margin', () => {
    expect(msUntilRefresh(session(60 * 60 * 1000), NOW)).toBe(55 * 60 * 1000);
  });
  it('is 0 when a refresh is already due', () => {
    expect(msUntilRefresh(session(1000), NOW)).toBe(0);
    expect(msUntilRefresh(session(-5000), NOW)).toBe(0);
  });
  it('never exceeds what setTimeout can handle', () => {
    expect(msUntilRefresh(session(400 * 24 * 60 * 60 * 1000), NOW)).toBe(2147483647);
  });
});

describe('refreshFailureAction', () => {
  it('signs out when the server rejects the session', () => {
    expect(refreshFailureAction(accountError('invalid_credentials', 'x'))).toBe('signOut');
    expect(refreshFailureAction(accountError('requires_recent_login', 'x'))).toBe('signOut');
  });
  it('keeps the session when we are just offline or the server hiccuped', () => {
    for (const code of ['network', 'rate_limited', 'unknown', 'not_configured'] as const) {
      expect(refreshFailureAction(accountError(code, 'x'))).toBe('keep');
    }
  });
});

describe('saving and reading the session', () => {
  it('round-trips exactly', () => {
    const s = session(1000);
    expect(parseStoredSession(serialiseSession(s))).toEqual(s);
  });
  it('round-trips null email, null refresh token and a display name', () => {
    const s: AccountSession = { ...session(1000), refreshToken: null, user: { ...user, email: null, displayName: 'Sam', providers: ['apple'] } };
    expect(parseStoredSession(serialiseSession(s))).toEqual(s);
  });
  it.each([null, undefined, '', 'not json', '42', 'null', '{}', '{"v":2,"session":{}}', '{"v":1}', '{"v":1,"session":null}'])('returns null for %p', (raw) => {
    expect(parseStoredSession(raw)).toBeNull();
  });
  it('returns null when a required piece is missing or the wrong type', () => {
    const good = JSON.parse(serialiseSession(session(1000)));
    const broken = [
      { ...good, session: { ...good.session, accessToken: '' } },
      { ...good, session: { ...good.session, expiresAt: 'soon' } },
      { ...good, session: { ...good.session, refreshToken: 7 } },
      { ...good, session: { ...good.session, user: { ...good.session.user, id: '' } } },
      { ...good, session: { ...good.session, user: { ...good.session.user, providers: 'email' } } },
      { ...good, session: { ...good.session, user: { ...good.session.user, createdAt: null } } },
      { ...good, session: { ...good.session, user: undefined } },
    ];
    for (const value of broken) expect(parseStoredSession(JSON.stringify(value))).toBeNull();
  });
  it('drops provider names it does not know', () => {
    const good = JSON.parse(serialiseSession(session(1000)));
    good.session.user.providers = ['email', 'myspace'];
    expect(parseStoredSession(JSON.stringify(good))?.user.providers).toEqual(['email']);
  });
  it('works with the in-memory store', async () => {
    const store = createMemoryStore();
    await store.setItem('k', serialiseSession(session(5)));
    expect(parseStoredSession(await store.getItem('k'))).toEqual(session(5));
    await store.removeItem('k');
    expect(await store.getItem('k')).toBeNull();
  });
});

describe('accountReducer', () => {
  const signedIn: AccountState = accountReducer(initialAccountState, { type: 'signedIn', session: session(1000) });

  it('starts in loading', () => {
    expect(initialAccountState.status).toBe('loading');
  });
  it('restores to signedIn, guest or signedOut', () => {
    expect(accountReducer(initialAccountState, { type: 'restored', session: session(1), guest: false }).status).toBe('signedIn');
    expect(accountReducer(initialAccountState, { type: 'restored', session: null, guest: true }).status).toBe('guest');
    expect(accountReducer(initialAccountState, { type: 'restored', session: null, guest: false }).status).toBe('signedOut');
  });
  it('a saved session wins over a saved guest flag', () => {
    expect(accountReducer(initialAccountState, { type: 'restored', session: session(1), guest: true }).status).toBe('signedIn');
  });
  it('started sets busy and clears the old error', () => {
    const withError = accountReducer(initialAccountState, { type: 'failed', error: accountError('network', 'x') });
    const started = accountReducer(withError, { type: 'started', busy: 'signIn' });
    expect(started).toMatchObject({ busy: 'signIn', lastError: null });
  });
  it('failed records the error and clears busy without changing status', () => {
    const started = accountReducer({ ...initialAccountState, status: 'signedOut' }, { type: 'started', busy: 'signUp' });
    const failed = accountReducer(started, { type: 'failed', error: accountError('email_in_use', 'Taken') });
    expect(failed).toMatchObject({ status: 'signedOut', busy: null, lastError: { code: 'email_in_use' } });
  });
  it('signedIn stores the session and clears busy and error', () => {
    expect(signedIn).toMatchObject({ status: 'signedIn', busy: null, lastError: null, signedOutBy: null });
    expect(signedIn.session?.user.id).toBe('u1');
  });
  it('a guest can sign in later', () => {
    const guest = accountReducer(initialAccountState, { type: 'guest' });
    expect(guest.status).toBe('guest');
    expect(accountReducer(guest, { type: 'signedIn', session: session(1) }).status).toBe('signedIn');
  });
  it('refreshed swaps the session while signed in', () => {
    const next = accountReducer(signedIn, { type: 'refreshed', session: { ...session(9999), accessToken: 'MOCK_new' } });
    expect(next.session?.accessToken).toBe('MOCK_new');
  });
  it('a refresh that arrives after sign-out does NOT sign back in', () => {
    const out = accountReducer(signedIn, { type: 'signedOut', by: 'user' });
    expect(accountReducer(out, { type: 'refreshed', session: session(9999) })).toBe(out);
  });
  it('a refresh for a different user is ignored', () => {
    expect(accountReducer(signedIn, { type: 'refreshed', session: session(9999, 'someone-else') })).toBe(signedIn);
  });
  it('userUpdated changes only the user', () => {
    const next = accountReducer(signedIn, { type: 'userUpdated', user: { ...user, displayName: 'Sam' } });
    expect(next.session?.user.displayName).toBe('Sam');
    expect(next.session?.accessToken).toBe(signedIn.session?.accessToken);
    const guest = accountReducer(initialAccountState, { type: 'guest' });
    expect(accountReducer(guest, { type: 'userUpdated', user })).toBe(guest);
  });
  it('signedOut by the user clears everything', () => {
    expect(accountReducer(signedIn, { type: 'signedOut', by: 'user' })).toEqual({
      status: 'signedOut', session: null, lastError: null, busy: null, signedOutBy: 'user',
    });
  });
  it('signedOut by expiry keeps the reason and the message', () => {
    const out = accountReducer(signedIn, { type: 'signedOut', by: 'expired', error: accountError('invalid_credentials', 'Signed out.') });
    expect(out).toMatchObject({ status: 'signedOut', signedOutBy: 'expired', lastError: { message: 'Signed out.' } });
  });
  it('clearError removes the error and is a no-op otherwise', () => {
    const failed = accountReducer(signedIn, { type: 'failed', error: accountError('network', 'x') });
    expect(accountReducer(failed, { type: 'clearError' }).lastError).toBeNull();
    expect(accountReducer(signedIn, { type: 'clearError' })).toBe(signedIn);
  });
  it('finished clears busy', () => {
    const started = accountReducer(signedIn, { type: 'started', busy: 'reset' });
    expect(accountReducer(started, { type: 'finished' }).busy).toBeNull();
  });
});
