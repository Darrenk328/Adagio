// AccountStore: where accounts, sign-in tokens and synced records live.
//
// Every store has the same methods (all async), so the routes don't care
// which one is behind them:
//
//   users          createUser, getUserById, getUserByEmail,
//                  getUserByProviderSub, updateUser, deleteUser
//   refresh tokens insertRefreshToken, getRefreshToken, useRefreshToken,
//                  revokeRefreshFamily, revokeAllRefreshTokens
//   reset tokens   insertResetToken, consumeResetToken
//   synced records getRecord, putRecord, listChanges, getUsage, getMaxSeq,
//                  deleteAllRecords
//   housekeeping   purgeExpired, isConfigured
//
// MemoryStore keeps everything in plain Maps. It is for tests and for trying
// things on your Mac: everything is forgotten when the server stops.
//
// Tokens are only ever stored as SHA-256 hashes (the routes hash them before
// calling the store), so a leaked copy of the store can't be used to sign in.

export class StoreError extends Error {
  /** code: 'email_in_use' | 'provider_in_use' | 'not_configured' */
  constructor(code) {
    super(code);
    this.name = 'StoreError';
    this.code = code;
  }
}

const clone = (value) => (value === undefined || value === null ? value : structuredClone(value));
const recordKey = (userId, collection, id) => `${userId}\u0000${collection}\u0000${id}`;

export class MemoryStore {
  constructor() {
    this.kind = 'memory';
    this.state = { users: {}, refreshTokens: {}, resetTokens: {}, records: {}, seq: 0 };
  }

  isConfigured() {
    return true;
  }

  /** Called after every change. FileStore overrides it to write the file. */
  async _saved() {}

  // ---- users ----

  async createUser(user) {
    if (user.email && (await this.getUserByEmail(user.email))) throw new StoreError('email_in_use');
    // One account per Apple / Google id, like the UNIQUE columns in schema.sql.
    if (user.appleSub && (await this.getUserByProviderSub('apple', user.appleSub))) throw new StoreError('provider_in_use');
    if (user.googleSub && (await this.getUserByProviderSub('google', user.googleSub))) throw new StoreError('provider_in_use');
    this.state.users[user.id] = clone(user);
    await this._saved();
    return clone(user);
  }

  async getUserById(id) {
    return clone(this.state.users[id]) ?? null;
  }

  async getUserByEmail(email) {
    if (!email) return null;
    return clone(Object.values(this.state.users).find((u) => u.email === email)) ?? null;
  }

  /** provider: 'apple' | 'google'; sub: that provider's stable user id. */
  async getUserByProviderSub(provider, sub) {
    const field = provider === 'apple' ? 'appleSub' : 'googleSub';
    return clone(Object.values(this.state.users).find((u) => u[field] === sub)) ?? null;
  }

  async updateUser(id, patch) {
    const user = this.state.users[id];
    if (!user) return null;
    if (patch.email && patch.email !== user.email && (await this.getUserByEmail(patch.email))) throw new StoreError('email_in_use');
    for (const [provider, field] of [['apple', 'appleSub'], ['google', 'googleSub']]) {
      if (patch[field] && patch[field] !== user[field] && (await this.getUserByProviderSub(provider, patch[field]))) throw new StoreError('provider_in_use');
    }
    Object.assign(user, clone(patch));
    await this._saved();
    return clone(user);
  }

  /** Removes the user and EVERYTHING that belongs to them. */
  async deleteUser(id) {
    const s = this.state;
    const existed = Boolean(s.users[id]);
    delete s.users[id];
    for (const [hash, row] of Object.entries(s.refreshTokens)) if (row.userId === id) delete s.refreshTokens[hash];
    for (const [hash, row] of Object.entries(s.resetTokens)) if (row.userId === id) delete s.resetTokens[hash];
    for (const [key, row] of Object.entries(s.records)) if (row.userId === id) delete s.records[key];
    await this._saved();
    return existed;
  }

  // ---- refresh tokens ----
  // row: { hash, userId, familyId, authTime, createdAt, expiresAt, usedAt, revoked }

  async insertRefreshToken(row) {
    this.state.refreshTokens[row.hash] = { usedAt: null, revoked: false, ...clone(row) };
    await this._saved();
  }

  async getRefreshToken(hash) {
    return clone(this.state.refreshTokens[hash]) ?? null;
  }

  /**
   * Marks a token as used, but only if it wasn't already. Returns true for
   * the one caller that got there first: that is what makes a refresh token
   * single-use even if two requests arrive together.
   */
  async useRefreshToken(hash, at) {
    const row = this.state.refreshTokens[hash];
    if (!row || row.usedAt !== null || row.revoked) return false;
    row.usedAt = at;
    await this._saved();
    return true;
  }

  async revokeRefreshFamily(familyId) {
    for (const row of Object.values(this.state.refreshTokens)) if (row.familyId === familyId) row.revoked = true;
    await this._saved();
  }

  async revokeAllRefreshTokens(userId) {
    for (const row of Object.values(this.state.refreshTokens)) if (row.userId === userId) row.revoked = true;
    await this._saved();
  }

  // ---- password reset tokens ----
  // row: { hash, userId, expiresAt }

  /** A new reset token replaces any older one for the same user. */
  async insertResetToken(row) {
    const s = this.state;
    for (const [hash, old] of Object.entries(s.resetTokens)) if (old.userId === row.userId) delete s.resetTokens[hash];
    s.resetTokens[row.hash] = clone(row);
    await this._saved();
  }

  /** Single use: returns the user id and deletes the token, or null if it's unknown or expired. */
  async consumeResetToken(hash, now) {
    const row = this.state.resetTokens[hash];
    if (!row) return null;
    delete this.state.resetTokens[hash];
    await this._saved();
    return row.expiresAt > now ? row.userId : null;
  }

  // ---- synced records ----
  // stored row: { userId, collection, id, updatedAt, deleted, data, bytes, seq }
  // `seq` is a number the SERVER hands out, bigger for every write. The sync
  // cursor is a seq: "give me everything written after this".

  async getRecord(userId, collection, id) {
    return clone(this.state.records[recordKey(userId, collection, id)]) ?? null;
  }

  async putRecord(userId, record) {
    this.state.seq += 1;
    const row = { userId, ...clone(record), seq: this.state.seq };
    this.state.records[recordKey(userId, record.collection, record.id)] = row;
    await this._saved();
    return clone(row);
  }

  /** Records written after `since`, oldest first, stopping at `limit` rows or `maxBytes`. */
  async listChanges(userId, { since = 0, collections, limit = 200, maxBytes = Infinity }) {
    const rows = Object.values(this.state.records)
      .filter((r) => r.userId === userId && r.seq > since && collections.includes(r.collection))
      .sort((a, b) => a.seq - b.seq);
    const out = [];
    let bytes = 0;
    for (const row of rows) {
      if (out.length >= limit || (out.length > 0 && bytes + row.bytes > maxBytes)) break;
      out.push(clone(row));
      bytes += row.bytes;
    }
    return { records: out, hasMore: out.length < rows.length };
  }

  /** Removes every synced record of one user (tombstones too). The account itself stays. */
  async deleteAllRecords(userId) {
    let removed = 0;
    for (const [key, row] of Object.entries(this.state.records)) {
      if (row.userId !== userId) continue;
      delete this.state.records[key];
      removed += 1;
    }
    if (removed > 0) await this._saved();
    return removed;
  }

  async getUsage(userId) {
    let count = 0;
    let bytes = 0;
    for (const row of Object.values(this.state.records)) {
      if (row.userId !== userId) continue;
      count += 1;
      bytes += row.bytes;
    }
    return { count, bytes };
  }

  async getMaxSeq(userId) {
    let max = 0;
    for (const row of Object.values(this.state.records)) if (row.userId === userId && row.seq > max) max = row.seq;
    return max;
  }

  // ---- housekeeping ----

  /** Throws away expired tokens. Safe to call any time. */
  async purgeExpired(now) {
    const s = this.state;
    let removed = 0;
    for (const [hash, row] of Object.entries(s.refreshTokens)) {
      if (row.expiresAt <= now) {
        delete s.refreshTokens[hash];
        removed += 1;
      }
    }
    for (const [hash, row] of Object.entries(s.resetTokens)) {
      if (row.expiresAt <= now) {
        delete s.resetTokens[hash];
        removed += 1;
      }
    }
    if (removed > 0) await this._saved();
    return removed;
  }
}
