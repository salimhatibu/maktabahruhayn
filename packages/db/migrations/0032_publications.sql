-- Print-ready editions of our own titles, as Lulu prints them: the cover and
-- interior PDFs, the POD package and page count, and the product they sell as.
CREATE TABLE publication (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  product_id      TEXT UNIQUE REFERENCES product (id) ON DELETE SET NULL,
  cover_url       TEXT,
  interior_url    TEXT,
  pod_package_id  TEXT,
  page_count      INTEGER,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Packages already set on a book move here; book.lulu_pod_package_id is no longer read.
INSERT INTO publication (id, title, product_id, pod_package_id, page_count)
  SELECT 'pub_' || lower(hex(randomblob(12))), p.title, p.id, b.lulu_pod_package_id, p.pages
    FROM book b JOIN product p ON p.id = b.product_id
   WHERE b.lulu_pod_package_id IS NOT NULL AND b.lulu_pod_package_id != '';
