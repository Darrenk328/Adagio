import { MOCK_STORE_KEY, createMockBackend, mockPasswordHash } from '../mockBackend';
import { createMemoryStore, type AccountSession } from '../types';

const EMAIL = 'runner@example.com';
const PASSWORD = 'MOCK_correct horse';

/** A mock backend with a fake clock and a counting "random", so every run is identical. */
function setup(initial?: Record<string, string>) {
  const store = createMemoryStore(initial);
  let time = 1_700_000_000_000;
  let counter = 0;
  const backend = createMockBackend({
    store,
    now: () => time,
    randomHex: () => `r${(counter += 1).toString().padStart(6, '0')}`,
    tokenLifetimeMs: 3_600_000,
  });
  return { store, backend, advance: (ms: number) => { time += ms; }, now: () => time };
}

const rejectsWith = (promise: Promise<unknown>, code: string) =>
  expect(promise).rejects.toMatchObject({ code, message: expect.stringMatching(/\S{2,}/) });

describe('mock backend: basics', () => {
  it('says it is the mock and is configured', () => {
    const { backend } = setup();
    expect(backend.id).toBe('mock');
    expect(backend.configured).toBe(true);
  });

  it('signs up and returns a full session with MOCK_ tokens', async () => {
    const { backend, now } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    expect(session.user).toEqual({ id: 'MOCK_user_1', email: EMAIL, displayName: null, providers: ['email'], createdAt: now() });
    expect(session.accessToken).toMatch(/^MOCK_access\./);
    expect(session.refreshToken).toMatch(/^MOCK_refresh\./);
    expect(session.expiresAt).toBe(now() + 3_600_000);
  });

  it('is deterministic: the same steps give the same tokens', async () => {
    const a = await setup().backend.signUpWithEmail(EMAIL, PASSWORD);
    const b = await setup().backend.signUpWithEmail(EMAIL, PASSWORD);
    expect(a).toEqual(b);
  });

  it('stores the email trimmed and lower-cased', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail('  Runner@Example.COM ', PASSWORD);
    expect(session.user.email).toBe(EMAIL);
  });

  it('never stores the plain password, only a salted hash', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    const raw = (await backend.debug.rawStore()) as string;
    expect(raw).not.toContain(PASSWORD);
    const record = JSON.parse(raw).users[0];
    expect(record.salt).toBeTruthy();
    expect(record.passwordHash).toMatch(/^[0-9a-f]{64}$/);
    expect(record.passwordHash).toBe(mockPasswordHash(PASSWORD, record.salt));
  });

  it('gives two people with the same password different hashes', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail('a@example.com', PASSWORD);
    await backend.signUpWithEmail('b@example.com', PASSWORD);
    const users = JSON.parse((await backend.debug.rawStore()) as string).users;
    expect(users[0].passwordHash).not.toBe(users[1].passwordHash);
  });

  it('keeps its data under a key clearly labelled MOCK', async () => {
    const { backend, store } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    expect(Object.keys(store.dump())).toEqual([MOCK_STORE_KEY]);
    expect(MOCK_STORE_KEY).toContain('MOCK');
  });
});

describe('mock backend: sign-up failures', () => {
  it('refuses a duplicate email (any letter case)', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    await rejectsWith(backend.signUpWithEmail('RUNNER@example.com', 'another good one'), 'email_in_use');
    expect(await backend.debug.userCount()).toBe(1);
  });
  it('refuses a weak password with a specific message', async () => {
    const { backend } = setup();
    await expect(backend.signUpWithEmail(EMAIL, 'short')).rejects.toMatchObject({ code: 'weak_password', message: expect.stringMatching(/at least 8/) });
    await rejectsWith(backend.signUpWithEmail(EMAIL, 'aaaaaaaaaa'), 'weak_password');
    await rejectsWith(backend.signUpWithEmail(EMAIL, EMAIL), 'weak_password');
    expect(await backend.debug.userCount()).toBe(0);
  });
  it('refuses a malformed email', async () => {
    const { backend } = setup();
    await rejectsWith(backend.signUpWithEmail('not-an-email', PASSWORD), 'invalid_email');
  });
});

describe('mock backend: sign in', () => {
  it('signs in with the right password', async () => {
    const { backend } = setup();
    const first = await backend.signUpWithEmail(EMAIL, PASSWORD);
    const again = await backend.signInWithEmail(' Runner@example.com', PASSWORD);
    expect(again.user).toEqual(first.user);
    expect(again.refreshToken).not.toBe(first.refreshToken);
  });
  it('rejects a wrong password', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    await rejectsWith(backend.signInWithEmail(EMAIL, 'MOCK_wrong password'), 'invalid_credentials');
  });
  it('gives the SAME error for an unknown email as for a wrong password', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    const wrong = await backend.signInWithEmail(EMAIL, 'MOCK_wrong password').catch((e) => e);
    const unknown = await backend.signInWithEmail('nobody@example.com', PASSWORD).catch((e) => e);
    expect(unknown).toEqual(wrong);
  });
  it('rejects a malformed email before looking anything up', async () => {
    const { backend } = setup();
    await rejectsWith(backend.signInWithEmail('nope', PASSWORD), 'invalid_email');
  });
  it('still works after the app restarts (a new backend on the same store)', async () => {
    const first = setup();
    await first.backend.signUpWithEmail(EMAIL, PASSWORD);
    const second = setup(first.store.dump());
    const session = await second.backend.signInWithEmail(EMAIL, PASSWORD);
    expect(session.user.id).toBe('MOCK_user_1');
  });
  it('starts fresh if the stored mock data is damaged', async () => {
    const { backend } = setup({ [MOCK_STORE_KEY]: '{not json' });
    expect(await backend.debug.userCount()).toBe(0);
    await expect(backend.signUpWithEmail(EMAIL, PASSWORD)).resolves.toBeTruthy();
  });
});

describe('mock backend: refresh and sign out', () => {
  it('refresh gives new tokens and a later expiry', async () => {
    const { backend, advance, now } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    advance(3_000_000);
    const next = await backend.refresh(session);
    expect(next.user).toEqual(session.user);
    expect(next.accessToken).not.toBe(session.accessToken);
    expect(next.refreshToken).not.toBe(session.refreshToken);
    expect(next.expiresAt).toBe(now() + 3_600_000);
  });
  it('refresh tokens rotate: an old one cannot be used twice', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await backend.refresh(session);
    await rejectsWith(backend.refresh(session), 'invalid_credentials');
  });
  it('refresh works even after the access token has expired', async () => {
    const { backend, advance } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    advance(10 * 3_600_000);
    await expect(backend.refresh(session)).resolves.toMatchObject({ user: { id: session.user.id } });
  });
  it('refresh fails without a refresh token or with a made-up one', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await rejectsWith(backend.refresh({ ...session, refreshToken: null }), 'invalid_credentials');
    await rejectsWith(backend.refresh({ ...session, refreshToken: 'MOCK_refresh.made-up' }), 'invalid_credentials');
  });
  it('sign out kills that refresh token but not other devices', async () => {
    const { backend } = setup();
    const phone = await backend.signUpWithEmail(EMAIL, PASSWORD);
    const tablet = await backend.signInWithEmail(EMAIL, PASSWORD);
    await backend.signOut(phone);
    await rejectsWith(backend.refresh(phone), 'invalid_credentials');
    await expect(backend.refresh(tablet)).resolves.toBeTruthy();
  });
  it('sign out twice is harmless', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await backend.signOut(session);
    await expect(backend.signOut(session)).resolves.toBeUndefined();
  });
});

describe('mock backend: profile', () => {
  it('sets, tidies and clears the display name', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    expect((await backend.updateProfile(session, { displayName: '  Sam   R ' })).displayName).toBe('Sam R');
    expect((await backend.signInWithEmail(EMAIL, PASSWORD)).user.displayName).toBe('Sam R');
    expect((await backend.updateProfile(session, { displayName: null })).displayName).toBeNull();
  });
  it('an empty patch changes nothing', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await backend.updateProfile(session, { displayName: 'Sam' });
    expect((await backend.updateProfile(session, {})).displayName).toBe('Sam');
  });
  it('refuses a display name that is too long', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await rejectsWith(backend.updateProfile(session, { displayName: 'x'.repeat(60) }), 'unknown');
  });
  it('refuses an expired or forged access token', async () => {
    const { backend, advance } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    const forged: AccountSession = { ...session, accessToken: session.accessToken.replace('MOCK_user_1', 'MOCK_user_2') };
    await rejectsWith(backend.updateProfile(forged, { displayName: 'x' }), 'invalid_credentials');
    await rejectsWith(backend.updateProfile({ ...session, accessToken: 'nonsense' }, { displayName: 'x' }), 'invalid_credentials');
    advance(3_600_001);
    await rejectsWith(backend.updateProfile(session, { displayName: 'x' }), 'invalid_credentials');
  });
});

describe('mock backend: delete account', () => {
  it('full life: sign up → sign in → refresh → delete', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    const signedIn = await backend.signInWithEmail(EMAIL, PASSWORD);
    const refreshed = await backend.refresh(signedIn);
    await backend.deleteAccount(refreshed);
    expect(await backend.debug.userCount()).toBe(0);
  });
  it('really removes everything about the person from the store', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await backend.updateProfile(session, { displayName: 'Sam' });
    await backend.deleteAccount(session);
    const raw = (await backend.debug.rawStore()) as string;
    expect(raw).not.toContain(EMAIL);
    expect(raw).not.toContain('Sam');
    expect(raw).not.toContain(session.refreshToken as string);
    expect(JSON.parse(raw).users).toEqual([]);
  });
  it('after delete: cannot sign in, refresh or edit', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await backend.deleteAccount(session);
    await rejectsWith(backend.signInWithEmail(EMAIL, PASSWORD), 'invalid_credentials');
    await rejectsWith(backend.refresh(session), 'invalid_credentials');
    await rejectsWith(backend.updateProfile(session, { displayName: 'x' }), 'invalid_credentials');
    await rejectsWith(backend.deleteAccount(session), 'invalid_credentials');
  });
  it('the email can be used for a brand-new account afterwards (with a new id)', async () => {
    const { backend } = setup();
    const first = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await backend.deleteAccount(first);
    const second = await backend.signUpWithEmail(EMAIL, PASSWORD);
    expect(second.user.id).not.toBe(first.user.id);
  });
  it("deleting one account leaves other people's accounts alone", async () => {
    const { backend } = setup();
    const a = await backend.signUpWithEmail('a@example.com', PASSWORD);
    await backend.signUpWithEmail('b@example.com', PASSWORD);
    await backend.deleteAccount(a);
    expect(await backend.debug.userCount()).toBe(1);
    await expect(backend.signInWithEmail('b@example.com', PASSWORD)).resolves.toBeTruthy();
  });
  it('needs a valid access token', async () => {
    const { backend } = setup();
    const session = await backend.signUpWithEmail(EMAIL, PASSWORD);
    await rejectsWith(backend.deleteAccount({ ...session, accessToken: 'MOCK_access.x.1.y' }), 'invalid_credentials');
    expect(await backend.debug.userCount()).toBe(1);
  });
});

describe('mock backend: Apple and Google', () => {
  it('Apple: first sign-in makes an account, the next finds the same one', async () => {
    const { backend } = setup();
    const first = await backend.signInWithApple({ identityToken: 'MOCK_apple_abc', nonce: 'MOCK_nonce', email: 'relay@privaterelay.appleid.com' });
    expect(first.user.providers).toEqual(['apple']);
    expect(first.user.email).toBe('relay@privaterelay.appleid.com');
    const again = await backend.signInWithApple({ identityToken: 'MOCK_apple_abc', nonce: 'MOCK_nonce2' });
    expect(again.user.id).toBe(first.user.id);
    expect(await backend.debug.userCount()).toBe(1);
  });
  it('Apple: works with a hidden email', async () => {
    const { backend } = setup();
    const session = await backend.signInWithApple({ identityToken: 'MOCK_apple_hidden', nonce: 'MOCK_nonce', email: null });
    expect(session.user.email).toBeNull();
  });
  it('Apple: needs both the token and the nonce', async () => {
    const { backend } = setup();
    await rejectsWith(backend.signInWithApple({ identityToken: '', nonce: 'MOCK_nonce' }), 'invalid_credentials');
    await rejectsWith(backend.signInWithApple({ identityToken: 'MOCK_apple_abc', nonce: '' }), 'invalid_credentials');
  });
  it('Google: makes an account and reads the email from the mock token', async () => {
    const { backend } = setup();
    const session = await backend.signInWithGoogle({ idToken: 'MOCK_google_g1:Sam@Example.com' });
    expect(session.user).toMatchObject({ email: 'sam@example.com', providers: ['google'] });
    await rejectsWith(backend.signInWithGoogle({ idToken: '' }), 'invalid_credentials');
  });
  it('different Apple ids are different accounts', async () => {
    const { backend } = setup();
    const a = await backend.signInWithApple({ identityToken: 'MOCK_apple_a', nonce: 'n' });
    const b = await backend.signInWithApple({ identityToken: 'MOCK_apple_b', nonce: 'n' });
    expect(a.user.id).not.toBe(b.user.id);
  });
  it('the same email joins the existing account and lists both providers', async () => {
    const { backend } = setup();
    const email = await backend.signUpWithEmail(EMAIL, PASSWORD);
    const google = await backend.signInWithGoogle({ idToken: `MOCK_google_g1:${EMAIL}` });
    expect(google.user.id).toBe(email.user.id);
    expect(google.user.providers).toEqual(['email', 'google']);
  });
  it('an Apple-only account cannot be signed into with a password', async () => {
    const { backend } = setup();
    await backend.signInWithApple({ identityToken: 'MOCK_apple_abc', nonce: 'n', email: EMAIL });
    await rejectsWith(backend.signInWithEmail(EMAIL, PASSWORD), 'invalid_credentials');
  });
  it('an Apple account can be deleted', async () => {
    const { backend } = setup();
    const session = await backend.signInWithApple({ identityToken: 'MOCK_apple_abc', nonce: 'n' });
    await backend.deleteAccount(session);
    expect(await backend.debug.userCount()).toBe(0);
  });
});

describe('mock backend: password reset', () => {
  it('resolves the same way whether or not the email has an account', async () => {
    const { backend } = setup();
    await backend.signUpWithEmail(EMAIL, PASSWORD);
    await expect(backend.sendPasswordReset(EMAIL)).resolves.toBeUndefined();
    await expect(backend.sendPasswordReset('nobody@example.com')).resolves.toBeUndefined();
    expect(backend.debug.resetEmailsSent()).toEqual([EMAIL]);
  });
  it('rejects something that is not an email', async () => {
    const { backend } = setup();
    await rejectsWith(backend.sendPasswordReset('nope'), 'invalid_email');
  });
});

describe('mock backend: many calls at once', () => {
  it('two sign-ups started together both survive', async () => {
    const { backend } = setup();
    await Promise.all([backend.signUpWithEmail('a@example.com', PASSWORD), backend.signUpWithEmail('b@example.com', PASSWORD)]);
    expect(await backend.debug.userCount()).toBe(2);
  });
  it('two sign-ups for the same email: exactly one wins', async () => {
    const { backend } = setup();
    const results = await Promise.allSettled([backend.signUpWithEmail(EMAIL, PASSWORD), backend.signUpWithEmail(EMAIL, PASSWORD)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
});
