-- "Only for regulars" is ticked on each treatment now, starting from what the categories said.
-- The category column is left unread: dropping it would break the running site until the new code is up.
ALTER TABLE treatments ADD COLUMN permanent_only INTEGER NOT NULL DEFAULT 0;
UPDATE treatments SET permanent_only = 1 WHERE category IN (SELECT key FROM categories WHERE permanent_only = 1);
