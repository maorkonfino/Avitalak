-- After how many weeks a client is due for this treatment again; empty = never reminded.
ALTER TABLE treatments ADD COLUMN return_weeks INTEGER;
UPDATE treatments SET return_weeks = 3 WHERE category IN ('nails', 'lashes');
UPDATE treatments SET return_weeks = 5 WHERE category = 'brows';
UPDATE treatments SET return_weeks = 52 WHERE category = 'brows' AND name LIKE '%מיקרובליידינג%';
