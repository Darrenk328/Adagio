import {
  createAppleNonce,
  createMockNativeSignIn,
  getAppleCredential,
  getGoogleCredential,
  getNativeSignInProvider,
  isAppleSignInAvailable,
  isGoogleConfigured,
  setNativeSignInProvider,
  unavailableNativeSignIn,
} from '../nativeSignIn';
import { formEncode, httpRequest, joinUrl, numberField, stringField, type FetchLike } from '../http';
import { createMockBackend } from '../mockBackend';
import { sha256Hex } from '../sha256';
import { createMemoryStore } from '../types';

afterEach(() => setNativeSignInProvider(unavailableNativeSignIn));

describe('native sign-in: the real build today', () => {
  it('reports Apple and Google as unavailable', () => {
    expect(getNativeSignInProvider().label).toBe('unavailable');
    expect(isAppleSignInAvailable()).toBe(false);
    expect(isGoogleConfigured()).toBe(false);
  });
  it('fails with not_configured if called anyway', async () => {
    await expect(getAppleCredential()).rejects.toMatchObject({ code: 'not_configured' });
    await expect(getGoogleCredential()).rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('native sign-in: the MOCK provider', () => {
  it('returns clearly labelled MOCK_ tokens', async () => {
    setNativeSignInProvider(createMockNativeSignIn({ appleUserId: 'a1', googleUserId: 'g1', googleEmail: 'sam@example.com' }));
    expect(getNativeSignInProvider().label).toBe('MOCK');
    expect(isAppleSignInAvailable()).toBe(true);
    expect(isGoogleConfigured()).toBe(true);
    expect(await getAppleCredential()).toEqual({ identityToken: 'MOCK_apple_a1', nonce: 'MOCK_nonce_a1', email: null });
    expect(await getGoogleCredential()).toEqual({ idToken: 'MOCK_google_g1:sam@example.com' });
  });
  it('can pretend the person pressed Cancel', async () => {
    setNativeSignInProvider(createMockNativeSignIn({ cancel: true }));
    await expect(getAppleCredential()).rejects.toMatchObject({ code: 'cancelled' });
    await expect(getGoogleCredential()).rejects.toMatchObject({ code: 'cancelled' });
  });
  it('its credentials work with the mock backend', async () => {
    const provider = createMockNativeSignIn({ appleEmail: 'relay@example.com' });
    const backend = createMockBackend({ store: createMemoryStore() });
    const apple = await backend.signInWithApple(await provider.getAppleCredential());
    expect(apple.user).toMatchObject({ email: 'relay@example.com', providers: ['apple'] });
    const google = await backend.signInWithGoogle(await provider.getGoogleCredential());
    expect(google.user.providers).toEqual(['google']);
  });
  it('never offers Google unless Apple is offered too (App Store rule)', () => {
    setNativeSignInProvider({ ...createMockNativeSignIn(), isAppleSignInAvailable: () => false });
    expect(isGoogleConfigured()).toBe(false);
  });
});

describe('createAppleNonce', () => {
  it('gives Apple the SHA-256 and keeps the raw value for the backend', () => {
    const raw = '0123456789abcdef0123456789abcdef';
    expect(createAppleNonce(raw)).toEqual({ raw, forApple: sha256Hex(raw) });
  });
  it('refuses a nonce that is too short', () => {
    expect(() => createAppleNonce('abc')).toThrow(expect.objectContaining({ code: 'unknown' }));
  });
});

describe('http helper', () => {
  const reply = (status: number, text: string): FetchLike => jest.fn(async () => ({ ok: status >= 200 && status < 300, status, text: async () => text }));

  it('sends JSON with a bearer token and parses the reply', async () => {
    const fetchFn = reply(200, '{"hello":"world"}');
    const result = await httpRequest(fetchFn, 'https://example.test/x', { method: 'POST', json: { a: 1 }, bearer: 'MOCK_token' });
    expect(result).toEqual({ status: 200, ok: true, body: { hello: 'world' } });
    expect(fetchFn).toHaveBeenCalledWith('https://example.test/x', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer MOCK_token' },
      body: '{"a":1}',
    });
  });
  it('sends form bodies', async () => {
    const fetchFn = reply(200, '{}');
    await httpRequest(fetchFn, 'https://example.test/x', { method: 'POST', form: { grant_type: 'refresh_token', t: 'a b&c' } });
    const init = (fetchFn as jest.Mock).mock.calls[0][1];
    expect(init.body).toBe('grant_type=refresh_token&t=a%20b%26c');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
  });
  it('gives body null for an empty or non-JSON reply, without throwing', async () => {
    expect((await httpRequest(reply(204, ''), 'https://example.test/x')).body).toBeNull();
    expect((await httpRequest(reply(502, '<html>Bad gateway</html>'), 'https://example.test/x'))).toEqual({ status: 502, ok: false, body: null });
  });
  it('turns a failed fetch into a network AccountError', async () => {
    const fetchFn: FetchLike = async () => { throw new TypeError('Network request failed'); };
    await expect(httpRequest(fetchFn, 'https://example.test/x')).rejects.toMatchObject({ code: 'network' });
  });
  it('times out as a network error', async () => {
    const never: FetchLike = () => new Promise(() => undefined);
    await expect(httpRequest(never, 'https://example.test/x', { timeoutMs: 5 })).rejects.toMatchObject({ code: 'network' });
  });
  it('small helpers behave', () => {
    expect(joinUrl('https://a.test/', '/b/c')).toBe('https://a.test/b/c');
    expect(joinUrl('https://a.test', 'b')).toBe('https://a.test/b');
    expect(formEncode({ a: '1', b: 'x y' })).toBe('a=1&b=x%20y');
    expect(stringField({ a: 'x', b: '' }, 'a')).toBe('x');
    expect(stringField({ a: 'x', b: '' }, 'b')).toBeNull();
    expect(stringField(null, 'a')).toBeNull();
    expect(numberField({ n: '3600', m: 5, bad: 'x' }, 'n')).toBe(3600);
    expect(numberField({ n: '3600', m: 5, bad: 'x' }, 'm')).toBe(5);
    expect(numberField({ n: '3600', m: 5, bad: 'x' }, 'bad')).toBeNull();
  });
});
