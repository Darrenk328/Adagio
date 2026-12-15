import { requireOptionalNativeModule } from 'expo-modules-core';

// Thin wrapper over AppleSignInModule.swift. See that file for what must be
// switched on in the Apple Developer account before this works on a device.

export type AppleSignInResult = {
  /** Apple's signed token; a server verifies it. */
  identityToken: string;
  /** The raw nonce to send to the server with the token. */
  nonce: string;
  /** Apple's stable id for this person in this app. */
  user: string;
  /** Only present the first time someone signs in to Adagio with Apple. */
  email?: string;
};

export type AppleSignInErrorCode = 'cancelled' | 'not_configured' | 'failed';

const nativeModule = requireOptionalNativeModule('AppleSignIn');

/** False in a build made before this module existed (or on Android). */
export function isAvailable(): boolean {
  return nativeModule != null;
}

/**
 * Shows Apple's sign-in sheet. Throws `{ code, message }` where code is
 * 'cancelled', 'not_configured' (the capability isn't enabled yet) or 'failed'.
 */
export async function signIn(): Promise<AppleSignInResult> {
  if (!nativeModule) throw { code: 'not_configured', message: 'Sign in with Apple isn’t available in this build.' };
  try {
    return await nativeModule.signIn();
  } catch (error) {
    const e = error as { code?: string; message?: string };
    const code: AppleSignInErrorCode = e?.code === 'cancelled' || e?.code === 'not_configured' ? e.code : 'failed';
    throw { code, message: e?.message ?? 'Sign in with Apple didn’t work.' };
  }
}

/** Whether Apple still has this user signed in to Adagio. */
export async function credentialState(user: string): Promise<'authorized' | 'revoked' | 'notFound' | 'unknown'> {
  return nativeModule ? nativeModule.credentialState(user) : 'unknown';
}
