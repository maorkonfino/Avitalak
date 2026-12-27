-- A removed treatment stays in the table: past and coming appointments still point to it.
ALTER TABLE treatments ADD COLUMN removed INTEGER NOT NULL DEFAULT 0;
