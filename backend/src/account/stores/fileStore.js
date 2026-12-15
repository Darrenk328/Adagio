// FileStore: MemoryStore that also writes itself to one JSON file.
//
// FOR LOCAL DEVELOPMENT ONLY. Do not use it on Render: Render's disk is
// wiped on every deploy and restart, so every account would vanish. The
// real thing needs a database (see postgresStore.js and schema.sql).
//
// Writes are "atomic": the new contents go to a temporary file first and
// are then renamed over the old one, so a crash mid-write can never leave a
// half-written file behind. Writes are also queued one after another.

import { mkdirSync, readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MemoryStore } from './memoryStore.js';

export const FILE_NAME = 'adagio-accounts.dev.json';

export class FileStore extends MemoryStore {
  constructor(dir) {
    super();
    this.kind = 'file';
    this.file = path.join(dir, FILE_NAME);
    this._queue = Promise.resolve();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.users && parsed.records) {
        this.state = { users: {}, refreshTokens: {}, resetTokens: {}, records: {}, seq: 0, ...parsed };
      }
    } catch (err) {
      // No file yet is normal. A broken file is not: say so (no contents in the log).
      if (err.code !== 'ENOENT') console.error(`[account] could not read the dev store file (${err.code ?? err.name}); starting empty`);
    }
  }

  _saved() {
    const text = JSON.stringify(this.state);
    const run = async () => {
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, text, { mode: 0o600 });
      await rename(tmp, this.file);
    };
    // Keep the queue alive even if one write fails, but let the caller see the failure.
    const result = this._queue.then(run);
    this._queue = result.catch(() => {});
    return result;
  }
}
