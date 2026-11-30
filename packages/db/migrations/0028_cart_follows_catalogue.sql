-- A cart now follows the catalogue while the shopper is still shopping: a
-- change to a book's title, cover or price reaches carts that already hold
-- it, and a book taken off sale leaves them. Once a payment has started the
-- cart is left exactly as it is, so the amount paid still matches.
--
-- price_was_minor keeps the price the shopper first saw when it has changed
-- since, so the cart can say so rather than change it silently.
-- removed_titles lists books taken out of the cart because they are no
-- longer for sale (a JSON array), until the shopper next changes the cart.
ALTER TABLE cart_item ADD COLUMN price_was_minor INTEGER;
ALTER TABLE cart ADD COLUMN removed_titles TEXT;
