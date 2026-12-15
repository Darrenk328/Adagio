// Picks the AccountStore from the environment.
//
//   ACCOUNT_STORE=postgres  (or unset, with DATABASE_URL set)  -> PostgresStore
//   ACCOUNT_STORE=file      -> FileStore in ACCOUNT_DATA_DIR (local dev only)
//   ACCOUNT_STORE=memory    -> MemoryStore (local dev only; forgets on restart)
//   nothing set             -> null: the routes answer 503 "not_configured"
//
// On a real host (NODE_ENV=production, or Render) only Postgres is allowed:
// the file and memory stores would silently lose everybody's account at the
// next restart, and "not switched on" is a much better failure than that.

import path from 'node:path';
import { MemoryStore } from './memoryStore.js';
import { FileStore } from './fileStore.js';
import { PostgresStore } from './postgresStore.js';

export { MemoryStore, StoreError } from './memoryStore.js';
export { FileStore } from './fileStore.js';
export { PostgresStore } from './postgresStore.js';

export async function createStoreFromEnv(env = process.env, { loadPg } = {}) {
  const choice = String(env.ACCOUNT_STORE ?? '').trim().toLowerCase();
  const hosted = env.NODE_ENV === 'production' || Boolean(env.RENDER);

  if (choice === 'postgres' || (choice === '' && env.DATABASE_URL)) {
    return PostgresStore.fromEnv({ databaseUrl: env.DATABASE_URL, ...(loadPg ? { loadPg } : {}) });
  }
  if (hosted) return null;
  if (choice === 'file') return new FileStore(path.resolve(env.ACCOUNT_DATA_DIR || '.account-dev-data'));
  if (choice === 'memory') return new MemoryStore();
  return null;
}
