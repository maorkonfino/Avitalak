-- Agreeing to promotions by email is not agreeing to them by SMS.
ALTER TABLE clients ADD COLUMN sms_opt_in INTEGER NOT NULL DEFAULT 0;
CREATE TABLE sms (
  id INTEGER PRIMARY KEY,
  priority INTEGER NOT NULL,
  phone TEXT NOT NULL,
  body TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed')),
  claimed_ms INTEGER,
  created_ms INTEGER NOT NULL,
  sent_ms INTEGER,
  error TEXT
);
CREATE INDEX sms_queue ON sms (status, priority, id);
