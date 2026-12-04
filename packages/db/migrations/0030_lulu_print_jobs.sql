-- Tracks Lulu Print API print jobs linked to orders.
CREATE TABLE lulu_print_job (
  id             TEXT PRIMARY KEY,
  order_id       TEXT NOT NULL REFERENCES "order"(id) ON DELETE CASCADE,
  lulu_job_id    INTEGER NOT NULL UNIQUE,
  status         TEXT NOT NULL DEFAULT 'CREATED',
  shipping_level TEXT NOT NULL,
  tracking_id    TEXT,
  tracking_url   TEXT,
  error          TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_lulu_print_job_order ON lulu_print_job(order_id);
CREATE INDEX idx_lulu_print_job_lulu_id ON lulu_print_job(lulu_job_id);
