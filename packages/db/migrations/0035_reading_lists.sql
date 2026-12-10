-- Reading lists chosen by a named scholar or teacher, such as "Reading before
-- your nikah". Each has a short note from whoever chose it, and each book on it
-- can carry a line on why it is there. Arruhayn links to these lists from its
-- fatwas and guides.
CREATE TABLE reading_list (
  id            TEXT PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  intro         TEXT,
  curator_name  TEXT,
  curator_title TEXT,
  curator_note  TEXT,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  rank          INTEGER NOT NULL DEFAULT 100,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX reading_list_status_idx ON reading_list (status, rank);

CREATE TABLE reading_list_item (
  list_id    TEXT NOT NULL REFERENCES reading_list (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  note       TEXT,
  rank       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (list_id, product_id)
);
CREATE INDEX reading_list_item_product_idx ON reading_list_item (product_id);
