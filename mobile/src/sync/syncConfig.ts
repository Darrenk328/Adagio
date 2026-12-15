// The one switch for sync.

/**
 * OFF. While this is false the app never creates a sync store, never
 * contacts /sync, and the status row says "Sync is off: your data stays on
 * this iPhone". Nothing else in the app behaves differently.
 *
 * Do NOT flip this to true until ALL of these are true:
 *   1. The backend has accounts switched on for real: ACCOUNT_JWT_SECRET set
 *      and a PostgreSQL database connected (backend/src/account/stores/
 *      schema.sql), and that store has been tested against a real database.
 *   2. An adult developer has reviewed the sign-in and sync code. It was
 *      written overnight by an AI and has not been reviewed by a person.
 *   3. The app has a sign-in screen and passes its session to
 *      <SyncProvider getSession={...}> (signed out = sync stays off; the app
 *      must keep working fully with no account).
 *   4. The privacy policy and the App Store privacy answers say that runs,
 *      settings and workouts can be stored on Adagio's server for people
 *      who sign in, and how to delete an account and its data.
 *   5. The account holder has agreed to all of the above.
 *   6. The contexts are wired to the sync store (see "Wiring notes" in
 *      docs/overnight/notes/own-backend-and-sync.md).
 */
export const SYNC_ENABLED = false;
