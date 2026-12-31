-- Whether her Google event was last written with the "book the second session" mark.
ALTER TABLE appointments ADD COLUMN gcal_follow INTEGER NOT NULL DEFAULT 0;
