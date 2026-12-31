-- Extra minutes for someone's first visit to a treatment in the category.
ALTER TABLE categories ADD COLUMN first_visit_min INTEGER NOT NULL DEFAULT 0;
UPDATE categories SET first_visit_min = 30 WHERE name = 'טיפולי פנים';
ALTER TABLE waitlist ADD COLUMN first_visit INTEGER NOT NULL DEFAULT 0;
