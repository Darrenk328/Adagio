/**
 * Plugs the native Sign in with Apple module (modules/apple-sign-in) into the
 * account screens.
 *
 * It stays OFF until the "Sign in with Apple" capability is switched on for
 * the app in the Apple Developer account and added to the entitlements file
 * (a job for the account holder). Adding the entitlement before that would
 * stop the app from being signed for a device. When that is done, change the
 * one constant below to true.
 */
import * as AppleSignIn from '../../modules/apple-sign-in';
import { accountError } from './types';
import type { NativeSignInProvider } from './nativeSignIn';

export const APPLE_SIGN_IN_CAPABILITY_ENABLED = false;

export const appleNativeSignIn: NativeSignInProvider = {
  label: 'native',
  isAppleSignInAvailable: () => APPLE_SIGN_IN_CAPABILITY_ENABLED && AppleSignIn.isAvailable(),
  // Google sign-in is not built. (If it is added, Apple must be offered too.)
  isGoogleConfigured: () => false,
  getAppleCredential: async () => {
    try {
      const result = await AppleSignIn.signIn();
      return { identityToken: result.identityToken, nonce: result.nonce, email: result.email ?? null };
    } catch (error) {
      const e = error as { code?: string; message?: string };
      if (e?.code === 'cancelled') throw accountError('cancelled', 'Sign-in was cancelled.');
      if (e?.code === 'not_configured') throw accountError('not_configured', e.message ?? "Sign in with Apple isn't available in this build yet.");
      throw accountError('unknown', e?.message ?? 'Sign in with Apple didn’t work. Please try again.');
    }
  },
  getGoogleCredential: async () => {
    throw accountError('not_configured', "Google sign-in isn't available in this build yet.");
  },
};
