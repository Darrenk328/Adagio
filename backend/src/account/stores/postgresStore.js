// PostgresStore: the AccountStore for production, written against the `pg`
// package's Pool API (pool.query(text, params) -> { rows, rowCount }).
//
// !! UNTESTED AGAINST A REAL DATABASE. !!
// `pg` is not a dependency of this project yet, and there was no database to
// try this on. The tests only check it with a fake pool (that the right
// kind of queries are sent, always with $1-style parameters, never with
// values glued into the SQL text). Before it is used for real:
//   1. add `pg` to backend/package.json (MIT licence),
//   2. run schema.sql on a test database,
//   3. run the account + sync route tests against it,
//   4. have an adult developer review it.
//
// `pg` is loaded lazily, inside a try, so the server starts fine without it.

import { StoreError } from './memoryStore.js';

const userFromRow = (r) =>
  r && {
    id: r.id,
    email: r.email,
    passwordHash: r.password_hash,
    displayName: r.display_name,
    providers: r.providers ?? [],
    appleSub: r.apple_sub,
    googleSub: r.google_sub,
    emailVerified: r.email_verified === true,
    tokensNotBefore: r.tokens_not_before === null || r.tokens_not_before === undefined ? null : Number(r.tokens_not_before),
    createdAt: Number(r.created_at),
  };

const tokenFromRow = (r) =>
  r && {
    hash: r.hash,
    userId: r.user_id,
    familyId: r.family_id,
    authTime: Number(r.auth_time),
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
    usedAt: r.used_at === null ? null : Number(r.used_at),
    revoked: r.revoked,
  };

const recordFromRow = (r) =>
  r && {
    userId: r.user_id,
    collection: r.collection,
    id: r.id,
    updatedAt: Number(r.updated_at),
    deleted: r.deleted,
    data: r.data,
    bytes: r.bytes,
    seq: Number(r.seq),
  };

// JS field name -> column name, for updateUser. A fixed list: column names
// never come from a request.
const USER_COLUMNS = {
  email: 'email',
  passwordHash: 'password_hash',
  displayName: 'display_name',
  providers: 'providers',
  appleSub: 'apple_sub',
  googleSub: 'google_sub',
  emailVerified: 'email_verified',
  tokensNotBefore: 'tokens_not_before',
};

const UNIQUE_VIOLATION = '23505';

/**
 * Turns a unique-violation from the users table into the StoreError the
 * routes understand, by looking at WHICH unique rule was broken (Postgres
 * names them <table>_<column>_key). Anything else is handed back untouched.
 *   email                 -> email_in_use
 *   apple_sub/google_sub  -> provider_in_use (two first sign-ins at once)
 *   the primary key, or a rule we don't know -> not ours to explain
 * A driver that doesn't say which rule it was is read as the email one.
 */
function userConflict(err) {
  if (err?.code !== UNIQUE_VIOLATION) return err;
  const constraint = typeof err.constraint === 'string' ? err.constraint : '';
  if (constraint === '' || constraint.includes('email')) return new StoreError('email_in_use');
  if (constraint.includes('apple_sub') || constraint.includes('google_sub')) return new StoreError('provider_in_use');
  return err;
}

export class PostgresStore {
  /** pool: a pg Pool, or anything with the same query(text, params) method. */
  constructor(pool) {
    this.kind = 'postgres';
    this.pool = pool;
    // An idle connection that dies (database restart, network drop) makes
    // the pool emit 'error'. With nobody listening, Node would treat that as
    // an uncaught error and stop the whole server. The pool replaces the
    // connection by itself, so a log line is enough (no message: it can
    // carry connection details).
    if (typeof pool?.on === 'function') {
      pool.on('error', (err) => {
        console.error(`[account] database pool error: ${err?.name ?? 'Error'} ${err?.code ?? ''}`.trim());
      });
    }
  }

  /**
   * Builds a store from DATABASE_URL, or returns null when `pg` isn't
   * installed or no URL is set (the routes then answer "not_configured").
   */
  static async fromEnv({ databaseUrl = process.env.DATABASE_URL, loadPg = () => import('pg') } = {}) {
    if (!databaseUrl) return null;
    let pg;
    try {
      pg = await loadPg();
    } catch {
      return null;
    }
    const Pool = pg.Pool ?? pg.default?.Pool;
    if (!Pool) return null;
    // Hosted Postgres (Render included) needs TLS.
    return new PostgresStore(new Pool({ connectionString: databaseUrl, max: 5, ssl: { rejectUnauthorized: true } }));
  }

  isConfigured() {
    return Boolean(this.pool);
  }

  async _q(text, params = []) {
    return this.pool.query(text, params);
  }

  // ---- users ----

  async createUser(u) {
    try {
      await this._q(
        `INSERT INTO users (id, email, password_hash, display_name, providers, apple_sub, google_sub, email_verified, tokens_not_before, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [u.id, u.email ?? null, u.passwordHash ?? null, u.displayName ?? null, u.providers ?? [], u.appleSub ?? null, u.googleSub ?? null, u.emailVerified === true, u.tokensNotBefore ?? null, u.createdAt],
      );
    } catch (err) {
      throw userConflict(err);
    }
    return { ...u };
  }

  async getUserById(id) {
    return userFromRow((await this._q('SELECT * FROM users WHERE id = $1', [id])).rows[0]) ?? null;
  }

  async getUserByEmail(email) {
    if (!email) return null;
    return userFromRow((await this._q('SELECT * FROM users WHERE email = $1', [email])).rows[0]) ?? null;
  }

  async getUserByProviderSub(provider, sub) {
    const column = provider === 'apple' ? 'apple_sub' : 'google_sub';
    return userFromRow((await this._q(`SELECT * FROM users WHERE ${column} = $1`, [sub])).rows[0]) ?? null;
  }

  async updateUser(id, patch) {
    const sets = [];
    const params = [id];
    for (const [field, column] of Object.entries(USER_COLUMNS)) {
      if (!(field in patch)) continue;
      params.push(patch[field]);
      sets.push(`${column} = $${params.length}`);
    }
    if (sets.length === 0) return this.getUserById(id);
    try {
      const res = await this._q(`UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params);
      return userFromRow(res.rows[0]) ?? null;
    } catch (err) {
      throw userConflict(err);
    }
  }

  /** ON DELETE CASCADE in schema.sql removes the user's tokens and records too. */
  async deleteUser(id) {
    return (await this._q('DELETE FROM users WHERE id = $1', [id])).rowCount > 0;
  }

  // ---- refresh tokens ----

  async insertRefreshToken(t) {
    await this._q(
      `INSERT INTO refresh_tokens (hash, user_id, family_id, auth_time, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [t.hash, t.userId, t.familyId, t.authTime, t.createdAt, t.expiresAt],
    );
  }

  async getRefreshToken(hash) {
    return tokenFromRow((await this._q('SELECT * FROM refresh_tokens WHERE hash = $1', [hash])).rows[0]) ?? null;
  }

  /** One UPDATE with the "not used yet" test inside it, so only one request can win. */
  async useRefreshToken(hash, at) {
    const res = await this._q('UPDATE refresh_tokens SET used_at = $2 WHERE hash = $1 AND used_at IS NULL AND revoked = FALSE', [hash, at]);
    return res.rowCount === 1;
  }

  async revokeRefreshFamily(familyId) {
    await this._q('UPDATE refresh_tokens SET revoked = TRUE WHERE family_id = $1', [familyId]);
  }

  async revokeAllRefreshTokens(userId) {
    await this._q('UPDATE refresh_tokens SET revoked = TRUE WHERE user_id = $1', [userId]);
  }

  // ---- password reset tokens ----

  async insertResetToken(t) {
    await this._q('DELETE FROM reset_tokens WHERE user_id = $1', [t.userId]);
    await this._q('INSERT INTO reset_tokens (hash, user_id, expires_at) VALUES ($1, $2, $3)', [t.hash, t.userId, t.expiresAt]);
  }

  /** DELETE ... RETURNING makes it single use even with two requests at once. */
  async consumeResetToken(hash, now) {
    const res = await this._q('DELETE FROM reset_tokens WHERE hash = $1 RETURNING user_id, expires_at', [hash]);
    const row = res.rows[0];
    return row && Number(row.expires_at) > now ? row.user_id : null;
  }

  // ---- synced records ----

  async getRecord(userId, collection, id) {
    const res = await this._q('SELECT * FROM records WHERE user_id = $1 AND collection = $2 AND id = $3', [userId, collection, id]);
    return recordFromRow(res.rows[0]) ?? null;
  }

  async putRecord(userId, r) {
    const res = await this._q(
      `INSERT INTO records (user_id, collection, id, updated_at, deleted, data, bytes)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (user_id, collection, id) DO UPDATE
         SET updated_at = EXCLUDED.updated_at, deleted = EXCLUDED.deleted, data = EXCLUDED.data,
             bytes = EXCLUDED.bytes, seq = nextval('records_seq')
       RETURNING *`,
      [userId, r.collection, r.id, r.updatedAt, r.deleted, r.data === null ? null : JSON.stringify(r.data), r.bytes],
    );
    return recordFromRow(res.rows[0]);
  }

  async listChanges(userId, { since = 0, collections, limit = 200, maxBytes = Infinity }) {
    // Ask for one extra row so we know whether there is more.
    const res = await this._q(
      'SELECT * FROM records WHERE user_id = $1 AND seq > $2 AND collection = ANY($3) ORDER BY seq ASC LIMIT $4',
      [userId, since, collections, limit + 1],
    );
    const rows = res.rows.map(recordFromRow);
    const out = [];
    let bytes = 0;
    for (const row of rows) {
      if (out.length >= limit || (out.length > 0 && bytes + row.bytes > maxBytes)) break;
      out.push(row);
      bytes += row.bytes;
    }
    return { records: out, hasMore: out.length < rows.length };
  }

  async deleteAllRecords(userId) {
    return (await this._q('DELETE FROM records WHERE user_id = $1', [userId])).rowCount ?? 0;
  }

  async getUsage(userId) {
    const row = (await this._q('SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS bytes FROM records WHERE user_id = $1', [userId])).rows[0];
    return { count: Number(row.count), bytes: Number(row.bytes) };
  }

  async getMaxSeq(userId) {
    const row = (await this._q('SELECT COALESCE(MAX(seq), 0) AS max FROM records WHERE user_id = $1', [userId])).rows[0];
    return Number(row.max);
  }

  // ---- housekeeping ----

  async purgeExpired(now) {
    const a = await this._q('DELETE FROM refresh_tokens WHERE expires_at <= $1', [now]);
    const b = await this._q('DELETE FROM reset_tokens WHERE expires_at <= $1', [now]);
    return (a.rowCount ?? 0) + (b.rowCount ?? 0);
  }
}
