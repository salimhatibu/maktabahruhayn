-- The Digital Products library: where each customer is in each book they own.
-- Ownership is never stored here; it is derived from paid orders every time
-- (see packages/db/src/library.ts), so deleting or cancelling an order
-- removes access at once. A row without ownership is simply never read.
CREATE TABLE IF NOT EXISTS library_progress (
  customer_id TEXT NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  -- Reader-specific position: a page number for PDF, a CFI for EPUB, seconds for audio.
  location TEXT NOT NULL DEFAULT '',
  percent REAL NOT NULL DEFAULT 0,
  bookmarks_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (customer_id, product_id)
);
