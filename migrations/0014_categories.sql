-- Categories become hers to add to. The old column only allowed the six fixed ones, so it is replaced.
CREATE TABLE categories (key TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL);
INSERT INTO categories (key, name, sort) VALUES
  ('brows','גבות',1), ('lashes','ריסים',2), ('nails','ציפורניים',3),
  ('packages','חבילות טיפולים',4), ('specials','מיוחדים',5), ('courses','קורסים',6);
ALTER TABLE treatments RENAME COLUMN category TO category_fixed;
ALTER TABLE treatments ADD COLUMN category TEXT NOT NULL DEFAULT 'brows';
UPDATE treatments SET category = category_fixed;
ALTER TABLE treatments DROP COLUMN category_fixed;
