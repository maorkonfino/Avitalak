-- The updated_at that was last written to her Google calendar; different (or empty) means it still has to be sent.
ALTER TABLE appointments ADD COLUMN gcal_ms INTEGER;
