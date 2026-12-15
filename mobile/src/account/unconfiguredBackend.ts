/**
 * The backend a build uses when no account service has been set up: every
 * call fails with "not_configured". The app then hides the account screens
 * completely and works exactly as it does without accounts.
 */
import { DEFAULT_ERROR_MESSAGES } from './validation';
import { accountError, type AccountBackend } from './types';

const fail = async (): Promise<never> => {
  throw accountError('not_configured', DEFAULT_ERROR_MESSAGES.not_configured);
};

export const unconfiguredBackend: AccountBackend = {
  id: 'none',
  configured: false,
  signUpWithEmail: fail,
  signInWithEmail: fail,
  signInWithApple: fail,
  signInWithGoogle: fail,
  sendPasswordReset: fail,
  refresh: fail,
  signOut: async () => {},
  updateProfile: fail,
  deleteAccount: fail,
};
