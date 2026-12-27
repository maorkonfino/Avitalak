-- The Gmail account the site sends from. `token` is Google's refresh token, encrypted. Left out of backups.
CREATE TABLE gmail (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  email TEXT NOT NULL,
  token TEXT NOT NULL,
  broken INTEGER NOT NULL DEFAULT 0
);
