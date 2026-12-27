-- A waiting client can ask for several days and a part of the day. No date_to means just `date`.
ALTER TABLE waitlist ADD COLUMN date_to TEXT;
ALTER TABLE waitlist ADD COLUMN part TEXT NOT NULL DEFAULT 'any';
