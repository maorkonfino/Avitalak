-- What customers themselves did on the site, kept for two months for her activity page.
CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  -- The appointment as it was then, for the actions that are about one.
  treatment_name TEXT,
  start_ms INTEGER
);
CREATE INDEX activity_time ON activity (at_ms);
CREATE INDEX activity_client ON activity (client_id, kind, at_ms);
INSERT INTO activity (client_id, kind, at_ms) SELECT id, 'signup', signed_up_ms FROM clients WHERE signed_up_ms > 0;
