-- Regulars, marked by her, and the categories only they are shown.
ALTER TABLE clients ADD COLUMN permanent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE categories ADD COLUMN permanent_only INTEGER NOT NULL DEFAULT 0;
UPDATE categories SET permanent_only = 1 WHERE name = 'ציפורניים';
