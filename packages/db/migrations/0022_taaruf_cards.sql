-- Ta'aruf Cards: two question decks sold as digital products and read only
-- in the signed-in card viewer at /account/cards. They have no file, so
-- digital_file_url stays NULL, and stock is not tracked.
--
-- The products start as drafts so they can be reviewed and published from
-- the admin. Prices are KES (minor units); the base-currency row is derived
-- from the stored KES rate when one exists, as the admin editor does on save.

INSERT OR IGNORE INTO product (id, handle, title, subtitle, description_html, status, unit, product_type,
    delivery_type, option_title, option_display, shipping_size, editorial_reviews)
VALUES
  ('prd_taaruf-cards-for-him', 'taaruf-cards-for-him', 'Ta''aruf Cards: For Him',
   '66 questions for a brother to ask before marriage',
   '<p>66 question cards for a brother preparing to propose, arranged by section, each with when to ask it and a short tip. Read online in your account after purchase. There is no download.</p>',
   'draft', 'item', 'standard', 'digital', 'Format', 'buttons', 'small', '[]'),
  ('prd_taaruf-cards-for-her', 'taaruf-cards-for-her', 'Ta''aruf Cards: For Her',
   '68 questions for a sister to ask before marriage',
   '<p>68 question cards for a sister considering a proposal, arranged by section, each with when to ask it and a short tip. Read online in your account after purchase. There is no download.</p>',
   'draft', 'item', 'standard', 'digital', 'Format', 'buttons', 'small', '[]'),
  ('prd_taaruf-cards-bundle', 'taaruf-cards-bundle', 'Ta''aruf Cards: For Him and For Her',
   'Both decks, 134 questions',
   '<p>Both Ta''aruf Cards decks: 66 questions for him and 68 for her. Read online in your account after purchase. There is no download.</p>',
   'draft', 'item', 'standard', 'digital', 'Format', 'buttons', 'small', '[]');

INSERT OR IGNORE INTO variant (id, product_id, title, option_value, system_sku, manage_inventory, allow_backorder, rank)
VALUES
  ('var_taaruf-cards-for-him', 'prd_taaruf-cards-for-him', 'Online', 'Online', 'MR-TCHIM1', 0, 1, 0),
  ('var_taaruf-cards-for-her', 'prd_taaruf-cards-for-her', 'Online', 'Online', 'MR-TCHER1', 0, 1, 0),
  ('var_taaruf-cards-bundle', 'prd_taaruf-cards-bundle', 'Online', 'Online', 'MR-TCBND1', 0, 1, 0);

INSERT OR IGNORE INTO variant_price (variant_id, currency_code, kind, amount_minor)
VALUES
  ('var_taaruf-cards-for-him', 'kes', 'base', 200000),
  ('var_taaruf-cards-for-her', 'kes', 'base', 200000),
  ('var_taaruf-cards-bundle', 'kes', 'base', 350000);

-- fx_rate holds units of a currency per base unit, so base = kes / rate.
INSERT OR IGNORE INTO variant_price (variant_id, currency_code, kind, amount_minor)
  SELECT v.variant_id, 'usd', 'base', CAST(ROUND(v.kes_minor / r.rate) AS INTEGER)
    FROM (SELECT 'var_taaruf-cards-for-him' AS variant_id, 200000 AS kes_minor
          UNION ALL SELECT 'var_taaruf-cards-for-her', 200000
          UNION ALL SELECT 'var_taaruf-cards-bundle', 350000) v
    JOIN fx_rate r ON r.currency_code = 'kes' AND r.rate > 0;

INSERT OR IGNORE INTO product_category (product_id, category_id)
  SELECT p.id, c.id FROM product p JOIN category c ON c.handle = 'marriage-family'
   WHERE p.id IN ('prd_taaruf-cards-for-him', 'prd_taaruf-cards-for-her', 'prd_taaruf-cards-bundle');

UPDATE product SET primary_category_id = (SELECT id FROM category WHERE handle = 'marriage-family')
 WHERE id IN ('prd_taaruf-cards-for-him', 'prd_taaruf-cards-for-her', 'prd_taaruf-cards-bundle')
   AND primary_category_id IS NULL;

-- Which cards a reader has marked as asked, per deck: a JSON array of card
-- numbers. Kept per account so progress follows the reader across devices.
CREATE TABLE customer_card_progress (
  customer_id TEXT NOT NULL REFERENCES customer (id) ON DELETE CASCADE,
  deck        TEXT NOT NULL CHECK (deck IN ('him', 'her')),
  asked_json  TEXT NOT NULL DEFAULT '[]',
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (customer_id, deck)
);
