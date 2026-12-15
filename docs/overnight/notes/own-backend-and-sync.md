# Own backend accounts + local-first sync (2.0-A)

Branch: `wip/2.0/own-backend-and-sync` (from `release/2.0` at `6703125`).

**Read this first.** This is sign-in code and data-sync code written overnight
by an AI. No person has reviewed it. It has good test coverage and it is
switched off in two separate places, but **an adult developer must review it
before any real user relies on it**. Section 5 lists what they should look at.

Nothing here is live:

- The backend routes answer `503 not_configured` until `ACCOUNT_JWT_SECRET`
  and a database are set. Render has neither, so production behaves exactly
  as before.
- The app's sync layer is behind `SYNC_ENABLED = false`
  (`mobile/src/sync/syncConfig.ts`). While it is false nothing is created and
  nothing is sent.

---

## 1. What was built

### Backend (`backend/`) – no new npm packages

| File | What it is |
| --- | --- |
| `src/routes/account.js` | The `/account` and `/sync` routers (one factory, `createAccountRouters`, so tests can swap every outside piece) |
| `src/account/jwt.js` | A tiny HS256 token helper (sign + verify, algorithm pinned) |
| `src/account/passwords.js` | scrypt password hashing and the password rules |
| `src/account/idTokens.js` | Checking Apple / Google ID tokens (RS256, keys fetched with an injected `fetch`) |
| `src/account/stores/memoryStore.js` | `MemoryStore` – tests and quick local runs |
| `src/account/stores/fileStore.js` | `FileStore` – one JSON file, atomic writes. **Local development only** |
| `src/account/stores/postgresStore.js` | `PostgresStore` – for production. **Never run against a real database** |
| `src/account/stores/schema.sql` | The PostgreSQL tables |
| `src/account/stores/index.js` | Picks the store from the environment |
| `src/server.js` | 3 added lines: one import, two `app.use` |
| `.env.example` | The new names, empty, with comments |

### App (`mobile/src/sync/`) – all new files, nothing existing was edited

| File | What it is |
| --- | --- |
| `records.ts` | The record envelope and the merge rules (pure) |
| `localStore.ts` | The phone's store: records, "dirty" flags, cursor, owner. In-memory and file-backed |
| `expoPersistence.ts` | The real file (`sync-store.json` in the documents folder) |
| `adapters.ts` | Today's data ⇄ records, without changing how the app stores things |
| `syncApi.ts` | The `SyncApi` interface and `ownSyncApi(fetch, baseUrl)` |
| `mockSyncServer.ts` | `MOCK_createSyncServer()` – an in-memory server for tests |
| `syncEngine.ts` | `createSyncEngine(...)` with `syncNow()`, backoff, states |
| `syncConfig.ts` | `SYNC_ENABLED = false` and the list of what must be true first |
| `SyncContext.tsx` | `<SyncProvider>` and `useSync()` |
| `statusText.ts` | The wording for the status row (pure, tested) |
| `SyncStatusRow.tsx` | The row for the profile / settings screen |

---

## 2. The API as built

Errors are always `{ "error": { "code": "...", "message": "..." } }`.
`session` = `{ user, accessToken, refreshToken, expiresAt }` (`expiresAt` is Unix ms).
`user` = `{ id, email, displayName, providers, createdAt }`. `email` is `null`
when Apple gave us none; `displayName` is `null` until set.

### /account

| Route | Success | Failures |
| --- | --- | --- |
| `POST /account/register {email,password}` | `201` session | `400 invalid_email`, `400 weak_password`, `409 email_in_use` |
| `POST /account/login {email,password}` | `200` session | `401 invalid_credentials` (same answer for "no such email" and "wrong password"), `429 rate_limited` |
| `POST /account/apple {identityToken,nonce,email?}` | `200` session | `401 invalid_credentials`, `503 not_configured` (no `APPLE_BUNDLE_ID`), `400 unknown` (missing fields) |
| `POST /account/google {idToken}` | `200` session | same, with `GOOGLE_CLIENT_ID` |
| `POST /account/refresh {refreshToken}` | `200` session with a **new** refresh token | `401 invalid_credentials` |
| `POST /account/logout {refreshToken}` | `204` always | – |
| `POST /account/forgot {email}` | `202 {}` always | `429 rate_limited` |
| `POST /account/reset {token,password}` | `204` | `400 invalid_credentials` (bad / used / expired link), `400 weak_password` |
| `GET /account/me` (Bearer) | `200 {user}` | `401 invalid_credentials` |
| `PATCH /account/me {displayName}` (Bearer) | `200 {user}` | `400 unknown`, `401` |
| `DELETE /account/me` (Bearer) | `204` – user, tokens and all synced data removed | `401`, `403 requires_recent_login` |

Every route: `503 not_configured` when accounts are off, `429 rate_limited`
when the per-IP limit is hit, `500 unknown` for anything unexpected.

Things worth knowing:

- **Apple nonce.** The app makes a random string, gives Apple its SHA-256
  (lower-case hex), and sends the *original* string to us. This matches
  `mobile/src/account/nativeSignIn.ts`. Sending the hash to us is refused.
- **`DELETE /account/me` needs a recent sign-in** (within 10 minutes, a real
  sign-in, not a token refresh). Otherwise `403 requires_recent_login` and the
  app should ask the person to sign in again, then retry.
- **Rate limits** per IP per 15 minutes: login 10, register 10, forgot 5,
  reset 10, Apple/Google 20, refresh/logout 60, `/me` 120, `/sync` 240. On top
  of that, 10 wrong passwords for one email (from anywhere) locks that email
  for 15 minutes.
- **Joining accounts.** If someone signs in with Apple/Google and the token's
  *verified* email matches an existing account, the two are joined. If that
  existing account's email was never proven (no reset email ever used), its
  password is removed and its old sessions are ended, because the password
  might have been set by a stranger who registered with someone else's
  address. (Firebase does the same.) An unverified email never joins anything.

### /sync (Bearer)

`GET /sync/changes?since=<cursor>&collections=runs,settings,workouts,plans`
→ `{ changes: [{collection,id,updatedAt,deleted,data}], cursor, hasMore }`

`POST /sync/push { changes: [...] }`
→ `{ accepted: [ids], acceptedRecords: [{collection,id,updatedAt}], rejected: [{id,collection,reason,server?}], cursor }`

- Additions to the contract I was given: `hasMore` on changes (pages of 200
  records / 4 MB), and `acceptedRecords` + `collection` on push (a bare id is
  ambiguous when two collections use the same id).
- **Last writer wins** on `updatedAt` per record. Older → `rejected` with
  `reason: "stale"` and the server's copy. Exact tie with different contents →
  a delete beats an edit, otherwise the server copy stays (`"conflict"`).
  Sending the same change twice is accepted and changes nothing.
- **Deletes are tombstones** (`deleted: true`, `data: null`) and are kept.
- **Clock-skew guard:** an `updatedAt` more than 5 minutes ahead of the
  server's clock is stored as "now + 5 minutes".
- **Limits:** 200 changes per push, 512 KB per record, 5000 records and 50 MB
  per user. Reasons: `invalid`, `too_large`, `quota`.
- **The cursor** is the server's own write counter, not a time, so it doesn't
  depend on any phone's clock. The `cursor` in a push answer is for
  information only: the app must keep pulling from its own last pull cursor.
- Ids: 1–128 characters from `A-Z a-z 0-9 . _ : -`.

---

## 3. Environment names

| Name | Meaning |
| --- | --- |
| `ACCOUNT_JWT_SECRET` | Signs access tokens. 32+ random characters. Missing or shorter → everything is 503 |
| `ACCOUNT_STORE` | `postgres`, or `file` / `memory` (your Mac only) |
| `DATABASE_URL` | PostgreSQL connection string |
| `ACCOUNT_DATA_DIR` | Folder for the file store (default `.account-dev-data`, gitignored) |
| `APPLE_BUNDLE_ID` | The audience checked on Apple tokens |
| `GOOGLE_CLIENT_ID` | The audience(s) checked on Google tokens, comma-separated |

On a real host (`NODE_ENV=production` or Render's `RENDER` variable) only
Postgres is accepted. The file and memory stores are refused there on purpose:
**Render's disk is wiped on every deploy and restart**, so every account would
silently vanish. "Not switched on" is a better failure than that.

### Run it locally

```
cd backend
ACCOUNT_STORE=file ACCOUNT_JWT_SECRET=dev-only-not-a-real-secret-0123456789 node src/server.js
```

Then `POST http://localhost:3000/account/register` with
`{"email":"me@example.test","password":"a-long-test-password"}`. Accounts land
in `backend/.account-dev-data/adagio-accounts.dev.json`. Password reset emails
are not sent (the log says so, without the address or the token).

---

## 4. Security decisions

| Decision | Chosen | Other options | Why | Hard to change? |
| --- | --- | --- | --- | --- |
| Password hashing | `crypto.scrypt`, N=32768 r=8 p=1, 16-byte random salt per user, cost stored in each hash | argon2 / bcrypt (need a package) | No new dependencies allowed; scrypt is built in and memory-hard | Easy: weaker hashes are re-hashed at the next login |
| Access tokens | 15-minute JWT, HS256, hand-written helper | A JWT library | No new dependencies. The helper only accepts exactly `{"alg":"HS256","typ":"JWT"}` | Easy to swap for a library |
| Refresh tokens | 256 random bits, stored as SHA-256, 60 days, rotate on every use, reuse revokes the whole family | Long-lived non-rotating tokens | A stolen token is noticed the moment both sides use it | Medium |
| "Same answer" on login | Always runs a full scrypt, even for unknown emails | – | Stops finding out which emails have accounts by timing | – |
| Reset tokens | 256 random bits, hashed, 30 minutes, single use, newest replaces older | – | – | – |
| Password reset signs everyone out | Yes, and access tokens issued before the reset are refused | Leave sessions | A reset usually means "someone else may have my password" | Easy |
| Account deletion | Needs a sign-in in the last 10 minutes | Any valid token | A borrowed or stolen phone shouldn't be able to wipe an account | Easy (one constant) |
| Not configured | 503 for the whole router; the store is only created on the first request | Fail at start-up | Production must stay exactly as it is | – |
| Logging | Event names and error types only. Never emails, tokens, passwords or user ids (there is a test for this) | – | Some users may be under 18; store and log the minimum | – |
| Stored about a person | email, password hash, optional display name, Apple/Google ids, created-at, whatever they sync | – | Minimum needed. No analytics, no IP addresses stored, no last-login time | – |

---

## 5. What a security review should look at before this goes live

Honest list. None of these are known to be exploitable, but nobody qualified
has checked.

1. **All of `routes/account.js`, `jwt.js`, `passwords.js`, `idTokens.js`.**
   Hand-written auth. Consider replacing `jwt.js` and `idTokens.js` with the
   well-known `jose` package once dependencies are allowed.
2. **Sign in with Apple token revocation is NOT implemented.** Apple's App
   Store rule (5.1.1(v)) says an app that offers Sign in with Apple must
   revoke the user's Apple tokens when the account is deleted. That needs an
   Apple key (.p8) and the authorization code flow. Today `DELETE /account/me`
   deletes our data only. **This must be done before shipping Apple sign-in.**
3. **Emails are not verified at registration.** Anyone can register with an
   email they don't own (it blocks the real owner until they use "forgot
   password", which needs a mail provider). `register` also reveals whether an
   email has an account (`email_in_use`), as the contract asked.
4. **Rate limits and the wrong-password counter live in memory.** They reset
   on restart and don't work across more than one server. The per-email lock
   also lets a stranger lock someone out for 15 minutes on purpose.
5. **Access tokens can't be cancelled one by one.** After logout an access
   token keeps working for up to 15 minutes (reset and deletion do cut it off).
6. **`PostgresStore` and `schema.sql` have never touched a real database.**
   Only a fake pool checks that values are passed as parameters. Also: a push
   is not one database transaction (two phones pushing the same record at the
   same instant could both pass the "is mine newer" check), the per-user quota
   check can be raced, the `seq` cursor can skip a row if two transactions
   commit out of order, and the TLS setting for Render's database is a guess.
7. **scrypt uses about 32 MB per login.** Node runs at most 4 at once by
   default, so roughly 130 MB at peak. Check that against the host's memory.
8. **Timing.** Login always hashes, but an existing email still does slightly
   different work. `forgot` does one extra write for a real email. Small, but
   measurable.
9. **Malformed JSON bodies and the global 600-per-15-minutes limiter** are
   handled by `server.js` before these routers, so those two cases answer in
   the old `{ "error": "text" }` shape, not `{ error: { code, message } }`.
10. **No JWT secret rotation.** Changing `ACCOUNT_JWT_SECRET` ends every access
    token at once (refresh tokens still work, so the app recovers by itself).
11. **Synced runs include GPS routes.** That is location history of people who
    may be under 18, on a server. Consider leaving `route` out of synced runs,
    or making route sync a separate opt-in. (Not done: it's a product choice.)
12. **`FileStore` is plain JSON on disk.** Fine on a developer's Mac, never on
    a server.
13. The Apple/Google key download has no timeout of its own.

---

## 6. The app side: how it works

**Local-first.** The phone's copy is the real one. Everything works signed out
and offline. Sync is a separate step that copies changes later.

- **Record** = `{ collection, id, updatedAt, deleted, data }`.
- **Merge rules** (`records.ts`, identical to the server's): later `updatedAt`
  wins; deletes are tombstones; exact tie → delete wins, otherwise the server
  copy; times more than 5 minutes in the future are pulled back when comparing.
- **Local store**: each record has a "dirty" flag (changed here, not sent yet).
  A record edited while its push is in the air stays dirty. The file is
  written to `sync-store.json.tmp` and then moved into place; if the move was
  interrupted, loading falls back to the complete `.tmp` file.
- **Engine** `syncNow()`: push dirty (batches of 50 / ~400 KB) → pull pages
  from the saved cursor → merge → save the cursor (only after the page is
  saved). States: `off | idle | syncing | error`.
  - Never runs when signed out, when disabled, or with no backend. The backend
    saying `not_configured` also turns it `off` with no retry.
  - Retries by itself after network / server / rate-limit errors: 5 s, 10 s,
    20 s … up to 15 minutes, each shortened by a random 0–50 %.
  - A refused token → asks `getSession({ forceRefresh: true })` once, then
    gives up with error `auth` (no automatic retry).
  - Records the server refuses for good (`too_large`, `quota`, `invalid`) are
    not re-sent until they change; the row says they stay on this iPhone only.
- **Whose data is it?** Data made while signed out is adopted by the *first*
  account that syncs on this phone. If a *different* account signs in later,
  the engine stops with error `different_account` and sends nothing. The UI
  for "upload this phone's data to the new account, or not" is not built;
  `store.setOwner(newUserId)` is the call that would adopt it.

### Decisions

| Decision | Chosen | Other options | Why | Hard to change? |
| --- | --- | --- | --- | --- |
| Conflict rule | Whole-record last-writer-wins | Field-by-field merge, CRDTs | Simple, predictable, same rule on both sides. Runs are written once, so real conflicts are rare | Medium: adapters could split a record into smaller ones |
| Contexts stay the source of truth | Yes; adapters translate | Move all storage into the sync store now | Zero risk to 1.x behaviour tonight | This is the main follow-up (see 8) |
| Runs and the 50-run cap | Reconcile runs with `removeMissing: false` | Tombstone runs that fall off the list | A run dropping out of the phone's last-50 list must not delete it from the account | Easy |
| Strava state on runs | Synced when finished; "uploading" is left out | Never sync it | Stops a second device uploading the same run twice | Easy |
| Settings | Two records: `settings/pulse` and `settings/app` | One record per setting | Matches how they are stored today. `cadenceSource` is really per-device; see below | Easy |
| Store file | One JSON file, rewritten on each change | SQLite | No new dependency; same pattern as `workout-history.json` | Medium |

Known rough edges: the store file can reach several MB with 50 long runs and
is rewritten on every change (same as the history file today). `cadenceSource`
("which watch") is synced with the app settings but is arguably per-phone.
`AccountContext.getAccessToken()` has no "force refresh", so a token refused
mid-sync shows as an `auth` error until the next normal refresh.

---

## 7. Tests

| Where | New tests | Total | Command |
| --- | --- | --- | --- |
| Backend | 120 | 168 passing (the 48 existing still pass) | `cd backend && npm test` |
| App | 121 | 671 passing on this branch, 28 suites | `cd mobile && npx tsc --noEmit -p . && npx jest` |

Backend: JWT helper 13 (alg `none`, other algorithms, extra header fields,
wrong secret, tampered payload/signature, expired, future-dated, junk),
passwords 7, Apple/Google verification 17 (with a locally made RSA key pair
acting as the provider: wrong key, tampering, `alg: none`, HS256 key-confusion,
wrong audience/issuer, expiry, nonce, key rotation, weak keys, not configured),
stores 15, account routes 47, sync routes 21.

App: records 25, local store 29, adapters 22, engine + status wording 40,
`ownSyncApi` 5.

Also checked by hand: started the backend with no account variables set –
`/account/login`, `/account/me` and `/sync/changes` answer
`503 {"error":{"code":"not_configured",…}}`; `/health`, `/import/status` and
`/match` answer as before. Started it with the file store – register and a
wrong-password login behave as documented.

**Not tested:** anything against a real PostgreSQL; real Apple or Google
tokens; a real mail provider; `SyncContext.tsx` and `SyncStatusRow.tsx` (React
components aren't unit-tested in this project; they type-check); the real
`expo-file-system` move on a device (faked in tests); sync against the real
backend from a phone.

**Needs a real device:** `SyncStatusRow` at Larger Text sizes and with
VoiceOver; the file store surviving the app being killed mid-write.

**Dependencies added:** none (backend or app).

---

## 8. Wiring notes for the lead

**Backend:** already mounted in `server.js`. Nothing else to do; it is inert.

**App, step 1 (safe today):** show the status row. No props, works with no
provider (reports "off").

```tsx
import { SyncStatusRow } from '../sync/SyncStatusRow';
// in ProfileScreen / Settings, anywhere in a ScrollView:
<SyncStatusRow />            // or <SyncStatusRow heading="" /> to hide the "SYNC" label
```

**App, step 2 (safe today, does nothing while `SYNC_ENABLED` is false):**
mount the provider inside `AccountProvider`.

```tsx
function SyncGate({ children }: { children: React.ReactNode }) {
  const { user, getAccessToken } = useAccount();
  const getSession = useCallback(async () => {
    const accessToken = user ? await getAccessToken() : null;
    return user && accessToken ? { userId: user.id, accessToken } : null;
  }, [user, getAccessToken]);
  return <SyncProvider getSession={getSession}>{children}</SyncProvider>;
}
```

`SyncProvider` props: `getSession?`, `enabled?` (defaults to `SYNC_ENABLED`),
`api?`, `store?`, `onRemoteChanges?(records)`. `useSync()` gives
`{ state, syncNow, store }`.

**App, step 3 (NOT done – the real remaining work):** connect the contexts.

Phone → store (each context, in an effect, once loaded):

```tsx
const { store } = useSync();
useEffect(() => {
  if (!store || isLoading) return;
  void store.load().then(() => reconcileCollection(store, 'runs', runsToRecords(workouts), { removeMissing: false }));
}, [store, isLoading, workouts]);
// workouts: reconcileCollection(store, 'workouts', workoutsToRecords(saved), { removeMissing: true })
// settings: store.put('settings', 'pulse', settings)   (put() ignores unchanged data)
// deleting a run on purpose: store.remove('runs', id)
```

Store → phone: `onRemoteChanges` hands over pulled records; use
`recordsToRuns` / `recordsToWorkouts` / `pulseSettingsFromRecords(records,
DEFAULT_PULSE_SETTINGS)` / `appSettingsFromRecords` / `recordsToPlans`.
**The contexts have no "replace from sync" method yet** (`WorkoutHistoryContext`
only has add / remove / update). Each needs one small method added. I did not
edit them: they are other agents' files and the rule tonight was new files only.

Also to decide when wiring: after `deleteAccount()` succeeds call
`store.setOwner(null)` so the data left on the phone is "nobody's" again; and
build the small "different account" choice described in section 6.

**The app's own-backend adapter** is on `alt/2.0/auth/own-backend`
(`mobile/src/account/backends/ownBackend.ts`). I read it against these routes
and it matches (paths, bodies, status codes, error codes, raw Apple nonce,
`email: null`). It does not call `/account/reset`: the reset link in the email
has to open something (a web page or a deep link) that does. Not built.

**Merging:** this branch only touches three existing files: `backend/src/server.js`
(+3 lines), `backend/.env.example` (+15), `.gitignore` (+2).

---

## 9. Needs Darren / the account holder

Nothing here can be finished by code alone.

1. **The account holder's agreement** to run accounts at all, and an adult
   developer's review of this code (section 5).
2. **A database.** A PostgreSQL instance (Render has one; the free one expires).
   Then: add the `pg` package (MIT), run `schema.sql`, set `DATABASE_URL`, and
   test `PostgresStore` properly.
3. **`ACCOUNT_JWT_SECRET`** set in Render (e.g. `openssl rand -base64 48`).
   Never commit it or paste it anywhere.
4. **A mail provider** for password reset emails (Resend, Postmark, SES …),
   a sending domain, and somewhere for the reset link to land. Until then
   "forgot password" answers politely and sends nothing.
5. **Apple / Google audiences:** `APPLE_BUNDLE_ID` (the app's bundle id) and
   `GOOGLE_CLIENT_ID` (from Google Cloud). Plus the Apple key needed for token
   revocation on account deletion (section 5, item 2).
6. **Privacy policy and App Store privacy answers** updated for accounts and
   synced data: what is stored (email, optional name, runs incl. GPS routes,
   settings, workouts), where, for how long, and that no analytics are run.
   Check the age rules that apply (parental consent for under-13s / under-16s
   depending on country).
7. **Account deletion wording** in the app: say plainly that deleting the
   account removes the server copy for good, and that the data on this iPhone
   stays unless they delete the app. Apple requires in-app account deletion
   for any app with accounts.
8. **Decide** whether GPS routes should sync at all (section 5, item 11).
