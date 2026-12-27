-- Her own photos, replacing the stand-ins. Base64, because reading a BLOB from D1 is slow in a Worker.
CREATE TABLE photos (slot TEXT PRIMARY KEY, type TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
