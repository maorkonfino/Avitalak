-- The break she needs after each treatment; it replaces the one setting that held for all of them.
ALTER TABLE treatments ADD COLUMN buffer_min INTEGER NOT NULL DEFAULT 30;
ALTER TABLE appointments ADD COLUMN buffer_min INTEGER NOT NULL DEFAULT 30;
DELETE FROM settings WHERE key = 'gapMin';
-- Comma-separated treatment ids a special day is for, or NULL for all of them.
ALTER TABLE overrides ADD COLUMN treatments TEXT;
