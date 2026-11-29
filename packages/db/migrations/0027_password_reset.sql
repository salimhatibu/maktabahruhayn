-- Password reset links. Like sessions and email verification, only a hash of
-- the token is stored, so this table cannot be used to reset anyone's
-- password. A link works once, for an hour, and only for the address it was
-- sent to; asking for a new one retires the old.
CREATE TABLE password_reset (
  token_hash  TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customer (id) ON DELETE CASCADE,
  email       TEXT NOT NULL COLLATE NOCASE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  ip_hash     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX password_reset_customer_idx ON password_reset (customer_id, created_at DESC);
