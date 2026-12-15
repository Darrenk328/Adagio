# 2.0-A Accounts: the app side

Written overnight. This same file is on all four branches:

| Branch | What it holds |
|---|---|
| `wip/2.0/accounts-client` | The shared base: interface, mock backend, context, screens, tests. **Defaults to the mock.** |
| `alt/2.0/auth/supabase` | Base + `mobile/src/account/backends/supabaseBackend.ts` (+ tests) |
| `alt/2.0/auth/firebase` | Base + `mobile/src/account/backends/firebaseBackend.ts` (+ tests) |
| `alt/2.0/auth/own-backend` | Base + `mobile/src/account/backends/ownBackend.ts` (+ tests) |

Nothing real was created: no projects, no keys, no sign-ups, no network calls. Every test uses a fake `fetch`.

**Short version:** accounts are optional and always will be. The app runs tonight on a **mock** that keeps "accounts" on the phone only. I recommend **Supabase** as the real backend, with **our own backend** as runner-up. The account holder has to own whichever service account we use.

---

## 1. What I built (all new files under `mobile/src/account/`)

Naming: `src/auth/AuthContext.tsx` is about which *music* service is connected, and I did not touch it. Everything here says "account".

| File | What it is |
|---|---|
| `types.ts` | `AccountUser`, `AccountSession`, `AccountError`, and the `AccountBackend` interface every backend implements. Also `KeyValueStore` (a tiny storage interface) and an in-memory version for tests. |
| `validation.ts` | Pure checks: email shape, password rules (8+ characters, not one character repeated, not your email), display name, and turning any thrown thing into a plain-English message. |
| `sha256.ts` | SHA-256 in plain TypeScript (checked against the published test vectors). Used by the mock's password hash and the Apple nonce helper. No dependency added. |
| `mockBackend.ts` | **MOCK** backend. Full behaviour (sign up, sign in, Apple, Google, refresh with rotating tokens, sign out, edit name, delete), stored on the phone under the key `adagio_MOCK_account_users`. Stores a salted hash, never the password. All tokens start with `MOCK_`. |
| `http.ts` | One small JSON-over-HTTPS helper with injected `fetch`, shared by the three real adapters. |
| `nativeSignIn.ts` | The plug for Sign in with Apple / Google. Real build today: "not available" (buttons hidden). Includes a labelled MOCK provider and the exact contract for the native module (see section 7). |
| `sessionLogic.ts` | Pure logic: `sessionNeedsRefresh`, reading a saved session safely, and the reducer for loading / signedOut / guest / signedIn. |
| `secureStoreKeyValue.ts` | The real storage: the keychain via `expo-secure-store` (already in the app). |
| `AccountContext.tsx` | `AccountProvider` + `useAccount()`. |
| `defaultBackend.ts` | **The one line where the backend is chosen.** Mock tonight. |
| `screens/` | `WelcomeScreen`, `SignInScreen`, `SignUpScreen`, `ForgotPasswordScreen`, `ProfileScreen`, shared `parts.tsx`, and `AccountFlow.tsx` (`AccountFlow` + `AccountGate` wrappers). |
| `index.ts` | One import for everything. |

About 2,500 lines on the base (not counting tests) plus about 740 across the three adapters.

### Test results

`cd mobile && npx tsc --noEmit -p . && npx jest` passes on every branch.

| Branch | New account tests | Whole app |
|---|---|---|
| `wip/2.0/accounts-client` | 135 | 685 passed (27 suites) |
| `alt/2.0/auth/supabase` | 135 + 39 | 724 passed (28 suites) |
| `alt/2.0/auth/firebase` | 135 + 48 | 733 passed (28 suites) |
| `alt/2.0/auth/own-backend` | 135 + 33 | 718 passed (28 suites) |

The 135 base tests: validation and SHA-256 (36), mock backend (44), session logic and reducer (41), native sign-in and the HTTP helper (14).

**Not tested:** the React screens and `AccountContext.tsx` itself (this repo's Jest setup only runs pure TypeScript; they type-check, and the logic they lean on is tested). They have never been run in the simulator. That is the first thing to check in the morning.

### Dependencies added

None. No npm packages, no native code, no pods.

---

## 2. Decisions (what I chose, what else was possible, how hard to change)

1. **Offline never signs you out.** If a token refresh fails because there is no signal or the server is down, the app stays signed in and tries again a minute later. Only a clear "this session is no longer valid" from the server signs you out. Other option: sign out on any failure (simpler, but a runner in a tunnel would be signed out). Easy to change: `refreshFailureAction` in `sessionLogic.ts`.
2. **An expired session never interrupts a run.** `AccountGate` will not pull someone back to the Welcome screen once they are in the app, unless they chose to sign out. The "you've been signed out" message waits on the Profile screen. Easy to change (`AccountFlow.tsx`).
3. **Signing out or deleting the account never touches data on the phone.** The provider only removes its own saved session. Erasing local data is a separate, opt-in switch on the delete screen, and the lead supplies the function (`onEraseLocalData`).
4. **Actions return `true` / `false`** and put the problem in `lastError`, instead of throwing. Screens stay simple. The spec's list of fields is all there; I added `busy`, `backendId`, `signedOutBy`, `clearError` and `getAccessToken()` (for the future sync code).
5. **Same message for "wrong password" and "no such email"**, and the forgot-password screen always says "If that email has an account, we've sent a reset link." Nobody can use the app to find out who has an account.
6. **Password rules are short**: length, not one repeated character, not the email. No "must contain a symbol" rules; those push people to worse passwords. Constants are at the top of `validation.ts`.
7. **Google is hidden unless Apple is shown** (App Store rule), enforced in two places.
8. **Real names are never kept.** Apple and Google can hand over a full name; the adapters ignore it. Sign in with Apple should request the email scope only.
9. **The mock shows a "Demo accounts" notice** on Welcome and Profile, so nobody thinks tonight's build has real accounts.
10. **The mock's password hash is salted SHA-256, repeated 500 times.** Fine for a mock on your own phone. It is *not* how a server should do it (use bcrypt / scrypt / argon2 there).
11. **The mock joins accounts by email** (sign up by email, later use Google with the same email → same account). Real services each have their own rule for this; check the chosen one's setting.
12. **The Apple button is a plain styled button**, not Apple's official one. Before the App Store, swap in the native `ASAuthorizationAppleIDButton` (or follow Apple's button guidelines exactly).

---

## 3. The three options compared

Read this first: **I could not look anything up tonight (no network).** Prices, free limits and age rules below are from memory and these things change. Every cell marked ⚠ must be checked on the service's own pricing / terms page before deciding. This is not legal advice.

| | **No accounts** (today) | **Supabase** | **Firebase** | **Our own backend** |
|---|---|---|---|---|
| **Cost at 100 users** | £0 | £0 on the free plan ⚠. Free projects are paused after about a week with no activity ⚠, which would break sign-in until someone un-pauses it. | £0 on the free "Spark" plan ⚠ | Hosting we already have, **plus a database** (the backend has none today) and an email-sending service for reset links. Free tiers may cover it ⚠, but free hosted databases often expire or sleep ⚠. Realistically a few pounds a month. |
| **Cost at 10,000 users** | £0 | Probably still inside the free allowance for sign-ins (I remember 50,000 monthly users ⚠), but for a real app you would want the paid plan (about $25/month ⚠) so the project never pauses and has backups. | Probably £0 for sign-ins (I remember 50,000 monthly users free ⚠). Synced data in Firestore is billed by reads/writes and is harder to predict ⚠. | A paid web service and database, roughly $15–30/month ⚠, plus email sending. |
| **Privacy: where data lives** | Only on the phone. Nothing to leak. | Supabase's cloud, in the region you pick when making the project (EU regions exist ⚠). They hold: email, password hash, Apple/Google link. We control the tables. | Google's cloud. Sign-in data location is Google's choice and I believe mostly US ⚠. Google is a much bigger data company; turn Analytics **off**. | Wherever our server and database are hosted. No extra company sees user data (except the host and the email sender). |
| **Who owns the account** | No contract needed. | I believe the account holder must be an adult ⚠ check the current terms. The account holder makes and owns the account. | Google Cloud / Firebase terms need someone old enough to form a contract, and billing needs an adult ⚠ check the current terms. The account holder owns it. | Same as today's hosting: whoever owns the hosting account (the account holder). No new terms to accept, except the email sender's ⚠. |
| **Users under 18** | No personal data collected, so the fewest rules apply. | Their terms are about *our* use; they do not vet our users. **We** are responsible for children's-privacy rules (US: under 13 needs parental consent; UK/EU: an age of digital consent between 13 and 16 ⚠). Collecting only an email helps a lot. | Same as Supabase. Also check Firebase's own notes on apps directed at children ⚠. | Same responsibility, and nobody else's safeguards to lean on. |
| **What the account holder sets up and maintains** | Nothing. | Create account and project; switch on Email, Apple, Google; paste two public values into the app config; set up a proper email sender; deploy one small "delete my account" function. Then: keep the login safe, un-pause if on the free plan. | Create a Google Cloud / Firebase project; switch on Email, Apple, Google; restrict the API key; paste one public value. Then: keep the Google login safe. The least setup of the three. | Add a database and backups; add an email sender; set server secrets; keep the server patched; watch for abuse. The most ongoing work by far. |
| **Security work we own** | None. | Little: write correct row-level-security rules for synced data (this is the part people get wrong), keep the service-role key off the phone, the delete function. Password storage, token signing, Apple/Google token checking and rate limiting are theirs. | Little: write correct Firestore security rules (same warning), restrict the API key. | **All of it**: password hashing, reset-link tokens, refresh-token rotation and theft detection, rate limiting, checking Apple/Google tokens properly, database backups, and dealing with a breach if one happens. |
| **Lock-in, and how to leave** | None. | Low. It is ordinary Postgres and the auth server is open source. Export the database (users and bcrypt password hashes included ⚠) and move to another Postgres or self-host. The app only needs a different adapter. | Highest. Users can be exported with password hashes, but in Google's own scrypt variant, so the next system must support that or everyone resets their password ⚠. Firestore data is not SQL and needs converting. | None to a vendor. But we are "locked in" to maintaining it ourselves. |
| **Sign in with Apple / Google** | Not needed. | Both supported; the app hands over the ID token (and the raw nonce for Apple) ⚠ confirm the Apple "native / bundle id" setting. | Both supported, the same way. | We must check the tokens ourselves against Apple's and Google's public keys (the contract has routes for it). |
| **Account deletion in the app** | Not needed. | Needs our small trusted function, because the public key cannot delete a user. The adapter calls `deleteAccountUrl`. | One call from the app deletes the sign-in. Synced data needs the "Delete User Data" extension or a function. May ask the person to sign in again first. | `DELETE /account/me`. We must make sure it really removes every row. |
| **Offline** | Everything works. | Same in all three, because the app handles it: every feature works offline; you stay signed in; tokens refresh when the connection returns. Signing in, signing up and deleting need a connection. | Same. | Same. |

One more idea for the baseline column: if the only things an account adds are **sync across devices and backup**, Apple's iCloud (CloudKit) can do both for an iPhone-only app with **no account system at all** and no personal data held by us. It would not cover a future Android app or a website. Worth ten minutes' thought before committing to any of the three.

---

## 4. Recommendation

**Recommended: Supabase.**

- The risky parts (storing passwords, signing tokens, checking Apple and Google tokens, rate limits) are done by people who do it full time. For a first app with some under-18 users, not holding passwords ourselves is the biggest safety win available.
- It comes with a normal Postgres database with per-user access rules, which is exactly what "sync my runs" needs next.
- It is the easiest of the hosted two to leave: standard database, open-source auth server.
- Free at our size ⚠.

What it costs us: the account holder must own the account; one small delete-account function; a proper email sender for reset links (the built-in one is only for testing ⚠); and the free plan's pause-when-idle behaviour ⚠.

**Runner-up: our own backend.** It keeps user data with no extra company, the app already talks to this server, and the contract is written and tested on both sides. It is second only because we would own password security, reset emails, a new database and breach response, and that is where a mistake hurts real people. It gets much more attractive if we offer **Sign in with Apple only** (no passwords at all); then most of that risk goes away.

**Firebase is third.** It works and needs the least setup, but it is the hardest to leave, it puts user data with Google, and synced data would go in a database that is awkward to move later.

I'm fairly confident in the order of Supabase over Firebase for this app. Supabase versus own backend is closer and depends on how much the family wants another company involved versus how much security work we want to own.

---

## 5. Setup checklist for the account holder (Supabase). Nothing here has been done.

1. **Check the current terms and pricing** at supabase.com: who may hold an account (age), the free plan's limits and pause rule, and where data is stored.
2. Create a Supabase account in the **account holder's** name, with a strong unique password and two-factor sign-in turned on.
3. Create one project. Pick the region closest to most users (an EU/UK-friendly region if that matters to you). Save the database password in a password manager.
4. Authentication → Providers: turn on **Email**. Decide on "Confirm email": ON is safer (nobody can sign up with someone else's address) but then the app needs a small "check your email" step (see section 8). 
5. Authentication → Providers: turn on **Apple**. This needs the Apple Developer account: enable the "Sign in with Apple" capability for the app's bundle id, and enter that bundle id in Supabase so it accepts tokens made by the app.
6. (Optional) turn on **Google**: needs a Google Cloud OAuth client id for iOS. Skip it at first; Apple + email is enough.
7. Authentication → set the minimum password length to 8 to match the app.
8. Set up a real email sender (custom SMTP) for reset links, and edit the reset email wording so it is clear and friendly.
9. Deploy the **delete-account** Edge Function (about 20 lines; the lead writes it). It checks the caller's token, deletes that user's rows, then deletes the user. Its secret key stays inside Supabase.
10. Give the lead three **public** values to put in `mobile/.env.local` (never in git): `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SUPABASE_DELETE_ACCOUNT_URL`. **Never** hand over or paste the "service role" key anywhere outside Supabase.
11. Update the privacy policy and the App Store privacy answers: we now collect an email address (and an optional display name), stored with Supabase, used only for sign-in, sync and backup; say how to delete (in the app: Settings → Account → Delete account).
12. Decide the minimum age for making an account and say so in the policy ⚠ (ask someone who knows the rules for your country).
13. Before release: make a test account, sign in on two devices, reset the password, delete the account, and check in the dashboard that it is really gone.

---

## 6. Wiring notes for the lead

Nothing is wired into navigation, `App.tsx` or Settings. To switch it on:

```tsx
// App.tsx (inside the existing providers, around the navigator)
import { AccountProvider, AccountGate, accountBackend } from './src/account';

<AccountProvider backend={accountBackend}>
  <AccountGate onOpenPrivacyPolicy={() => WebBrowser.openBrowserAsync(PRIVACY_URL)}>
    {/* the existing app */}
  </AccountGate>
</AccountProvider>
```

- **`AccountGate`** shows a spinner while loading, the Welcome flow while `signedOut`, and the app once `signedIn` or `guest`. Optional props: `logo` (a node shown above the title), `onSignedIn`.
- **Guest mode:** "Continue without an account" calls `continueAsGuest()`, which saves a flag in the keychain (`adagio_account_guest`) and sets status `'guest'`. On the next launch the Welcome screen is skipped. Nothing else in the app should ever check for an account before letting a feature work; only sync/backup code should, via `useAccount().status === 'signedIn'` and `getAccessToken()`.
- **Profile in Settings:** add a row that opens `ProfileScreen`:
  ```tsx
  <ProfileScreen
    onSignIn={() => navigation.navigate('AccountSignIn')}   // shown to guests
    onEraseLocalData={eraseEverythingOnThisPhone}           // optional; your function
    onDeleted={() => navigation.goBack()}
  />
  ```
  For the guest's "Sign in" route, render `<AccountFlow initialStep="signIn" onClose={goBack} onSignedIn={goBack} onOpenPrivacyPolicy={…} />`.
- **Using the screens one by one** (if you prefer real navigation routes over `AccountFlow`):
  - `WelcomeScreen`: `onUseEmail` (required), `onOpenPrivacyPolicy?`, `logo?`, `appleAvailable?`, `googleAvailable?`
  - `SignInScreen`: `onForgotPassword(email)`, `onCreateAccount(email)` (required), `onBack?`, `onSignedIn?`, `initialEmail?`
  - `SignUpScreen`: `onOpenPrivacyPolicy`, `onGoToSignIn(email)` (required), `onBack?`, `onSignedUp?`, `initialEmail?`
  - `ForgotPasswordScreen`: `onBack` (required), `initialEmail?`
  - `ProfileScreen`: all optional: `onEraseLocalData?`, `onSignIn?`, `onSignedOut?`, `onDeleted?`
- **Swapping the backend:** one line in `mobile/src/account/defaultBackend.ts` (marked with a box). Merge `alt/2.0/auth/supabase` (it only adds two files), then change that line to `createSupabaseBackend()`. With no env values set, the adapter reports `configured: false` and the app shows "Accounts aren't set up yet" with only the guest button, so a build without keys still works.
- **Trying the Apple / Google buttons in the simulator:** start Metro with `EXPO_PUBLIC_DEMO_ACCOUNTS=1`. Dev builds only; uses the MOCK provider.
- **Mock data lives in the keychain**, which survives deleting the app on a real iPhone. To clear it, sign in and use Delete account.
- The screens use `SafeAreaView` from `react-native-safe-area-context` and their own `ScrollView`. If you put one inside a stack screen with a header, that is fine; inside another `ScrollView`, it is not.

---

## 7. Sign in with Apple: the contract for the native module

Full text is at the top of `mobile/src/account/nativeSignIn.ts`. In short, call `setNativeSignInProvider({...})` once at start-up with an object that has:

- `isAppleSignInAvailable(): boolean` and `isGoogleConfigured(): boolean` (synchronous)
- `getAppleCredential(): Promise<{ identityToken, nonce, email? }>`
- `getGoogleCredential(): Promise<{ idToken }>`

For Apple the module must: make a fresh random nonce (32+ secure random bytes) → give Apple **the SHA-256 of it** (lowercase hex) → ask for the **email scope only** → return the identity token (a JWT string) and the **raw** nonce. The backend compares SHA-256(raw nonce) with the nonce inside the token, which stops a stolen token being reused. If the person cancels, reject with `{ code: 'cancelled', message: … }` and the UI stays quiet. `createAppleNonce(secureRandomHex)` does the hashing if you want to make the nonce in JS.

---

## 8. Known gaps and things for a real device

- **Screens have never been rendered.** Check on a simulator: layout at the largest text size, dark mode, VoiceOver reading order, the keyboard not covering the buttons, and that error boxes are announced.
- **"Confirm your email" flow.** If email confirmation is on (Supabase), sign-up currently shows "Almost there. We sent a link…" inside the red problem box. It should be a calm "check your email" state instead. Small job; needs a new non-error result from `signUp`.
- **`requires_recent_login` on delete** (mainly Firebase): the app shows "sign in again and then retry" but does not walk the person through it.
- **Changing email or password while signed in** is not built (not asked for). Password reset by email covers a forgotten password.
- **The reset link itself** opens whatever page the backend's email points at; the app has no "choose a new password" screen.
- **No sync yet.** Accounts exist so sync and backup can be built next; `getAccessToken()` is the hook for that.
- Needs a real device and real accounts: Sign in with Apple and Google end to end, keychain behaviour across reinstall, and real emails arriving.
- Needs the account holder: creating any real service account (section 5).
