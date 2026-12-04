-- Our own titles are printed and shipped abroad by Lulu; this names the
-- printed format (trim, paper, binding) Lulu quotes shipping for.
ALTER TABLE book ADD COLUMN lulu_pod_package_id TEXT;

-- A card payment charged in another currency than the cart's (Paystack
-- charges USD for a GBP cart, say) records the cart total it was quoted for,
-- so finalizePaidCart can check the payment still covers the cart.
ALTER TABLE payment ADD COLUMN quote_minor INTEGER;
ALTER TABLE payment ADD COLUMN quote_currency TEXT;
