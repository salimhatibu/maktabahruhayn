-- Email verification.
--
-- Signing up proves nothing about the address, so anything granted by
-- matching an order's email to an account (Ta'aruf Cards bought as a guest,
-- orders shown in the account) waits until the address is verified.
-- Existing customers start unverified; what they own through their account
-- (order.customer_id) is unaffected.
ALTER TABLE customer ADD COLUMN email_verified_at TEXT;

-- Single-use links, stored only as a hash like customer_session, and bound
-- to the address they were sent to.
CREATE TABLE email_verification (
  token_hash  TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customer (id) ON DELETE CASCADE,
  email       TEXT NOT NULL COLLATE NOCASE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX email_verification_customer_idx ON email_verification (customer_id, created_at DESC);
