-- The start time the client approved; it stops matching if the appointment moves.
ALTER TABLE appointments ADD COLUMN confirmed_start INTEGER;
