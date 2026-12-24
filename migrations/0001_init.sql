CREATE TABLE clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  unsub_token TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  created_at INTEGER NOT NULL
);
CREATE TABLE treatments (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('brows','lashes','nails','packages','specials','courses')),
  duration_min INTEGER NOT NULL CHECK (duration_min > 0),
  price_ils INTEGER NOT NULL CHECK (price_ils >= 0),
  description TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  days TEXT
);
CREATE TABLE weekly_hours (
  id INTEGER PRIMARY KEY,
  weekday INTEGER NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL
);
CREATE TABLE overrides (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  closed INTEGER NOT NULL,
  start_min INTEGER,
  end_min INTEGER
);
CREATE INDEX overrides_date ON overrides (date);
CREATE TABLE appointments (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  treatment_id INTEGER NOT NULL REFERENCES treatments(id),
  treatment_name TEXT NOT NULL,
  price_ils INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled','done','no_show')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX appointments_time ON appointments (start_ms);
CREATE INDEX appointments_client ON appointments (client_id);
CREATE TABLE waitlist (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  treatment_id INTEGER NOT NULL REFERENCES treatments(id),
  date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (client_id, treatment_id, date)
);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_ms INTEGER NOT NULL);
CREATE TABLE codes (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_ms INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_ms INTEGER NOT NULL,
  ip TEXT NOT NULL
);
CREATE INDEX codes_email ON codes (email, created_ms);
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  priority INTEGER NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed')),
  claimed_ms INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_ms INTEGER NOT NULL,
  sent_ms INTEGER,
  error TEXT
);
CREATE INDEX outbox_queue ON outbox (status, priority, id);
CREATE INDEX outbox_sent ON outbox (sent_ms);
CREATE TABLE templates (key TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
