-- Asked, through the link, to be left off messages to many people.
ALTER TABLE clients ADD COLUMN unsubscribed INTEGER NOT NULL DEFAULT 0;
