-- The upper end, for a treatment whose price is a range; NULL for a set price.
ALTER TABLE treatments ADD COLUMN price_max_ils INTEGER;
ALTER TABLE appointments ADD COLUMN price_max_ils INTEGER;
