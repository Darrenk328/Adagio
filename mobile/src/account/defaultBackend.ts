/**
 * Which account backend the app uses. THE ONE PLACE TO CHANGE IT.
 *
 * release/2.0: NO backend. No account service exists yet (creating one is a
 * job for the account holder), so accounts are switched off: the app shows no account
 * screens and works exactly as before.
 *
 * To try the screens in the simulator, start Metro with
 * `EXPO_PUBLIC_DEMO_ACCOUNTS=1` (development builds only). That uses the
 * MOCK: accounts live on this phone only, nothing is sent anywhere, and the
 * screens show a "Demo accounts" notice.
 */
import { createMockBackend } from './mockBackend';
import { createMockNativeSignIn, setNativeSignInProvider } from './nativeSignIn';
import { secureStoreKeyValue } from './secureStoreKeyValue';
import type { AccountBackend } from './types';
import { unconfiguredBackend } from './unconfiguredBackend';
import { appleNativeSignIn } from './appleNative';

const DEMO_ACCOUNTS = typeof __DEV__ !== 'undefined' && __DEV__ && process.env.EXPO_PUBLIC_DEMO_ACCOUNTS === '1';

// ┌──────────────────────────────────────────────────────────────────────────┐
// │ SWAP THE REAL BACKEND IN HERE (one line). Recommended: Supabase.         │
// │   import { createSupabaseBackend } from './backends/supabaseBackend';    │
// │   export const accountBackend: AccountBackend = createSupabaseBackend(); │
// │ (the adapter lives on branch alt/2.0/auth/supabase; see                  │
// │  docs/overnight/notes/accounts.md for the full checklist)                │
// └──────────────────────────────────────────────────────────────────────────┘
export const accountBackend: AccountBackend = DEMO_ACCOUNTS
  ? createMockBackend({ store: secureStoreKeyValue, latencyMs: 400 })
  : unconfiguredBackend;

/**
 * Native sign-in. Development demo: MOCK Apple and Google buttons. Otherwise
 * the real Sign in with Apple module, which reports "not available" (button
 * hidden) until the capability is enabled: see appleNative.ts.
 */
setNativeSignInProvider(
  DEMO_ACCOUNTS && accountBackend.id === 'mock'
    ? createMockNativeSignIn({ appleEmail: null, googleEmail: 'MOCK_runner@example.com' })
    : appleNativeSignIn,
);
