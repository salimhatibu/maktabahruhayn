-- Why an order email last failed, and how many times it has been tried, so
-- the admin can see the reason and the hourly job can retry a few times
-- without retrying forever.
ALTER TABLE order_notification ADD COLUMN error TEXT;
ALTER TABLE order_notification ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
