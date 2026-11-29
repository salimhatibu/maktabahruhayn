-- Card payments through Paystack.
--
-- SQLite cannot change a CHECK constraint, so the payment table is rebuilt
-- with 'paystack' allowed as a provider, keeping every row, index and
-- trigger. Nothing references payment, so it can be dropped and renamed.
PRAGMA defer_foreign_keys = on;

CREATE TABLE payment_new (
  id            TEXT PRIMARY KEY,
  order_id      TEXT REFERENCES "order" (id) ON DELETE CASCADE,
  cart_id       TEXT,
  provider      TEXT NOT NULL CHECK (provider IN ('stripe','mpesa','manual','paystack')),
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','authorized','captured','failed','cancelled','refunded')),
  amount_minor  INTEGER NOT NULL,
  currency_code TEXT NOT NULL,
  reference     TEXT,                 -- M-Pesa request id, Paystack reference
  raw           TEXT,                 -- json: last provider payload
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO payment_new (id, order_id, cart_id, provider, status, amount_minor, currency_code, reference, raw, created_at, updated_at)
  SELECT id, order_id, cart_id, provider, status, amount_minor, currency_code, reference, raw, created_at, updated_at FROM payment;

DROP TABLE payment;
ALTER TABLE payment_new RENAME TO payment;

CREATE INDEX payment_order_idx ON payment (order_id);
CREATE UNIQUE INDEX payment_ref_idx ON payment (provider, reference) WHERE reference IS NOT NULL;
CREATE UNIQUE INDEX payment_one_pending_manual_per_cart_idx
  ON payment (cart_id)
  WHERE provider = 'manual' AND status = 'pending' AND order_id IS NULL AND cart_id IS NOT NULL;

-- A card payment cannot start while an M-Pesa prompt for the same cart is
-- in flight (the trigger from 0015, now covering Paystack too).
CREATE TRIGGER mpesa_checkout_block_card_start
BEFORE INSERT ON payment
WHEN NEW.provider IN ('stripe', 'paystack') AND NEW.cart_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM mpesa_checkout m JOIN cart c ON c.id = m.cart_id
    WHERE m.cart_id = NEW.cart_id AND c.completed_order_id IS NULL
      AND m.status IN ('starting', 'pending', 'confirmed', 'review')
)
BEGIN
  SELECT RAISE(ABORT, 'M-Pesa payment is being processed');
END;
