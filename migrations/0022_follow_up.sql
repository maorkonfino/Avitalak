-- A treatment done in two sessions: after the first, she is reminded to book this one.
ALTER TABLE treatments ADD COLUMN follow_up_id INTEGER;
-- Set when she says this client will not need it.
ALTER TABLE appointments ADD COLUMN no_follow_up INTEGER NOT NULL DEFAULT 0;
