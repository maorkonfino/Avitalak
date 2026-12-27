CREATE TABLE addresses (id INTEGER PRIMARY KEY, text TEXT NOT NULL);
INSERT INTO addresses (id, text) VALUES (1, 'שוהם 11 דירה 14, עלי זהב'), (2, 'אזמרגד 22, עלי זהב');
ALTER TABLE treatments ADD COLUMN address_id INTEGER NOT NULL DEFAULT 1;
-- Each appointment keeps the address it was booked with.
ALTER TABLE appointments ADD COLUMN address TEXT NOT NULL DEFAULT '';
UPDATE appointments SET address = (SELECT text FROM addresses WHERE id = 1);
