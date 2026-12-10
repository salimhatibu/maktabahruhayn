-- Delivery belongs to the format, not the book. One product can now sell a
-- Paperback (shipped) and an eBook (digital, read in the buyer's Digital
-- Products library) side by side, each with its own price and, for the
-- digital format, its own file.
--
-- product.delivery_type and product.digital_file_url stay as a summary the
-- admin keeps in step on save ('digital' only when every format is digital).

ALTER TABLE variant ADD COLUMN delivery_type TEXT NOT NULL DEFAULT 'physical'
  CHECK (delivery_type IN ('physical', 'digital'));
ALTER TABLE variant ADD COLUMN digital_file_url TEXT;

UPDATE variant SET
  delivery_type = COALESCE((SELECT p.delivery_type FROM product p WHERE p.id = variant.product_id), 'physical'),
  digital_file_url = (SELECT p.digital_file_url FROM product p WHERE p.id = variant.product_id AND p.delivery_type = 'digital');

-- Digital formats have no stock to count.
UPDATE variant SET manage_inventory = 0 WHERE delivery_type = 'digital';

-- An order line remembers what was bought, so editing or removing a format
-- later never changes what a customer owns.
ALTER TABLE order_item ADD COLUMN product_id TEXT;
ALTER TABLE order_item ADD COLUMN delivery_type TEXT;

UPDATE order_item SET
  product_id = (SELECT v.product_id FROM variant v WHERE v.id = order_item.variant_id),
  delivery_type = (SELECT v.delivery_type FROM variant v WHERE v.id = order_item.variant_id);

CREATE INDEX order_item_product_idx ON order_item (product_id, delivery_type);
