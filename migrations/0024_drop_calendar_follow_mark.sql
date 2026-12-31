-- The calendar no longer marks names, so what was last written there need not be remembered.
ALTER TABLE appointments DROP COLUMN gcal_follow;
