-- Time she closed herself from the management calendar.
CREATE TABLE blocks (
  id INTEGER PRIMARY KEY,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX blocks_time ON blocks (start_ms);
