/**
 * Sign in with Apple / Google: the thin layer between the screens and the
 * native sign-in sheets.
 *
 * TONIGHT'S STATE: neither `expo-apple-authentication` nor a Google sign-in
 * library is installed, and this task must not add native code. So the real
 * build uses `unavailableNativeSignIn`: both "is it available?" checks return
 * false and the buttons are hidden. A clearly labelled MOCK provider exists
 * for trying the flow in development; it returns `MOCK_` tokens that only the
 * mock backend accepts.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * CONTRACT FOR THE NATIVE SIGN IN WITH APPLE MODULE (for the lead)
 * ───────────────────────────────────────────────────────────────────────────
 * Write a native module (AuthenticationServices) and plug it in once at
 * start-up with `setNativeSignInProvider({...})`. It must do exactly this:
 *
 *  1. Make a random nonce: at least 32 random bytes from a secure source
 *     (SecRandomCopyBytes), as a hex or base64url string. A new one for every
 *     sign-in attempt. Never reuse one.
 *  2. Give Apple the SHA-256 of that nonce, as lowercase hex:
 *       request.nonce = sha256Hex(rawNonce)
 *     (`createAppleNonce()` below does steps 1-2 if you would rather make the
 *     nonce in JS and pass the hashed value into the native call.)
 *  3. Ask for the `.email` scope only. Do NOT ask for `.fullName`: we don't
 *     collect names.
 *  4. Run ASAuthorizationController. On success read
 *     `ASAuthorizationAppleIDCredential.identityToken` (Data → UTF-8 string;
 *     it is a JWT) and `.email` (only present the FIRST time someone signs in;
 *     may be a private relay address; may be nil).
 *  5. Resolve with:
 *       { identityToken: string, nonce: <the RAW nonce from step 1>, email?: string | null }
 *     The backend checks the token's signature with Apple's public keys,
 *     checks its audience is our bundle id, and checks that
 *     SHA-256(raw nonce) equals the token's `nonce` claim. That is what stops
 *     a stolen token being replayed, and why the RAW nonce goes to the backend
 *     and only the HASH goes to Apple.
 *  6. If the person closes the sheet (ASAuthorizationError.canceled), reject
 *     with `{ code: 'cancelled', message: 'Sign-in was cancelled.' }`. The UI
 *     shows nothing for 'cancelled'. Any other failure: reject with
 *     `{ code: 'unknown', message: <plain English> }`.
 *  7. `isAppleSignInAvailable()` must be synchronous: true on iOS 13+ when the
 *     module is linked AND the "Sign in with Apple" capability is in the
 *     entitlements.
 *
 * Google works the same way with `{ idToken }` (the ID token JWT from Google
 * Sign-In, made for our iOS client id). App Store rule: if Google is offered,
 * Apple must be offered too. The Welcome screen enforces that by hiding
 * Google whenever Apple is not available.
 */
import { accountError, type AppleCredential, type GoogleCredential } from './types';
import { sha256Hex } from './sha256';

export interface NativeSignInProvider {
  /** Clearly say what this is, e.g. 'unavailable', 'MOCK', 'native'. */
  readonly label: string;
  isAppleSignInAvailable(): boolean;
  isGoogleConfigured(): boolean;
  getAppleCredential(): Promise<AppleCredential>;
  getGoogleCredential(): Promise<GoogleCredential>;
}

/** What the real build uses until native sign-in code is added. */
export const unavailableNativeSignIn: NativeSignInProvider = {
  label: 'unavailable',
  isAppleSignInAvailable: () => false,
  isGoogleConfigured: () => false,
  getAppleCredential: async () => {
    throw accountError('not_configured', "Sign in with Apple isn't available in this build yet.");
  },
  getGoogleCredential: async () => {
    throw accountError('not_configured', "Google sign-in isn't available in this build yet.");
  },
};

export type MockNativeSignInOptions = {
  /** Which pretend person signs in. Same id → same mock account. */
  appleUserId?: string;
  googleUserId?: string;
  /** Email Apple "shares" (null = hidden). */
  appleEmail?: string | null;
  googleEmail?: string | null;
  /** Make the next attempts behave as if the person pressed Cancel. */
  cancel?: boolean;
};

/**
 * MOCK native sign-in. Returns MOCK_ tokens that only the mock backend
 * understands. Never use with a real backend.
 */
export function createMockNativeSignIn(options: MockNativeSignInOptions = {}): NativeSignInProvider {
  const appleId = options.appleUserId ?? 'demo';
  const googleId = options.googleUserId ?? 'demo';
  const cancelled = () => accountError('cancelled', 'Sign-in was cancelled.');
  return {
    label: 'MOCK',
    isAppleSignInAvailable: () => true,
    isGoogleConfigured: () => true,
    getAppleCredential: async () => {
      if (options.cancel) throw cancelled();
      return {
        identityToken: `MOCK_apple_${appleId}`,
        nonce: `MOCK_nonce_${appleId}`,
        email: options.appleEmail === undefined ? null : options.appleEmail,
      };
    },
    getGoogleCredential: async () => {
      if (options.cancel) throw cancelled();
      const email = options.googleEmail ?? null;
      return { idToken: email ? `MOCK_google_${googleId}:${email}` : `MOCK_google_${googleId}` };
    },
  };
}

let current: NativeSignInProvider = unavailableNativeSignIn;

/** Plug in the native module (or the mock, in development). Call once at start-up. */
export function setNativeSignInProvider(provider: NativeSignInProvider): void {
  current = provider;
}

export function getNativeSignInProvider(): NativeSignInProvider {
  return current;
}

export function isAppleSignInAvailable(): boolean {
  return current.isAppleSignInAvailable();
}

/** Google is only "configured" when Apple is available too (App Store rule). */
export function isGoogleConfigured(): boolean {
  return current.isGoogleConfigured() && current.isAppleSignInAvailable();
}

export function getAppleCredential(): Promise<AppleCredential> {
  return current.getAppleCredential();
}

export function getGoogleCredential(): Promise<GoogleCredential> {
  return current.getGoogleCredential();
}

/**
 * Helper for the native module: turn secure random hex into the pair Apple
 * sign-in needs. `forApple` goes into the Apple request; `raw` goes to our
 * backend. The caller must supply the randomness (from a SECURE source).
 */
export function createAppleNonce(secureRandomHex: string): { raw: string; forApple: string } {
  if (secureRandomHex.length < 32) {
    throw accountError('unknown', 'The sign-in nonce is too short. It needs at least 32 hex characters.');
  }
  return { raw: secureRandomHex, forApple: sha256Hex(secureRandomHex) };
}
