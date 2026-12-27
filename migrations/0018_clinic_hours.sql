-- She works in two places. Weekly hours, and special opening hours, belong to one of them; a closed day to both.
ALTER TABLE weekly_hours ADD COLUMN address_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE overrides ADD COLUMN address_id INTEGER;
UPDATE overrides SET address_id = 1 WHERE closed = 0;
