-- Adagio accounts + sync: PostgreSQL schema.
--
-- NOT YET RUN AGAINST A REAL DATABASE. Written to match postgresStore.js;
-- have an adult developer review it and try it on a test database first.
--
-- Run once on a new database:   psql "$DATABASE_URL" -f schema.sql

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,                 -- random UUID made by the server
  email         TEXT UNIQUE,                      -- lower-case; NULL when Apple gave us none
  password_hash TEXT,                             -- scrypt$N$r$p$salt$hash; NULL for Apple/Google-only accounts
  display_name  TEXT,
  providers     TEXT[] NOT NULL DEFAULT '{}',     -- any of: email, apple, google
  apple_sub     TEXT UNIQUE,                      -- Apple's id for this person
  google_sub    TEXT UNIQUE,                      -- Google's id for this person
  email_verified    BOOLEAN NOT NULL DEFAULT FALSE,  -- TRUE once Apple/Google vouched for the email, or a reset email was used
  tokens_not_before BIGINT,                          -- access tokens made before this (Unix ms) are refused (set by a password reset)
  created_at    BIGINT NOT NULL                   -- Unix ms
);

-- Refresh tokens. Only the SHA-256 hash is stored, never the token.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  hash       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id  TEXT NOT NULL,                       -- all tokens descended from one sign-in
  auth_time  BIGINT NOT NULL,                     -- when the person actually signed in (Unix ms)
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at    BIGINT,                              -- set once the token has been swapped for a new one
  revoked    BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_family ON refresh_tokens(family_id);

-- Password reset tokens (hashed, 30 minutes, single use).
CREATE TABLE IF NOT EXISTS reset_tokens (
  hash       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS reset_tokens_user ON reset_tokens(user_id);

-- Synced records: runs, settings, saved workouts, plans.
CREATE SEQUENCE IF NOT EXISTS records_seq;
CREATE TABLE IF NOT EXISTS records (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collection TEXT NOT NULL,                       -- runs | settings | workouts | plans
  id         TEXT NOT NULL,
  updated_at BIGINT NOT NULL,                     -- Unix ms, from the phone that made the change
  deleted    BOOLEAN NOT NULL DEFAULT FALSE,      -- TRUE = tombstone (the record was deleted)
  data       JSONB,                               -- NULL for tombstones
  bytes      INTEGER NOT NULL DEFAULT 0,          -- size of data, for the per-user limit
  seq        BIGINT NOT NULL DEFAULT nextval('records_seq'),  -- server write order; the sync cursor
  PRIMARY KEY (user_id, collection, id)
);
CREATE INDEX IF NOT EXISTS records_user_seq ON records(user_id, seq);
