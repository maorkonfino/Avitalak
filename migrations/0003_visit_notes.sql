-- A private note on one visit, such as the shade used. Never shown to the client.
ALTER TABLE appointments ADD COLUMN note TEXT NOT NULL DEFAULT '';
