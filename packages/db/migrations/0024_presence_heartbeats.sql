-- Presence counts a browser only once it has sent a second heartbeat with
-- the same cookie: one-off requests and clients that drop the cookie (most
-- bots, scripted requests) never reach the count.
ALTER TABLE presence ADD COLUMN beats INTEGER NOT NULL DEFAULT 1;
ALTER TABLE presence ADD COLUMN first_seen INTEGER;
