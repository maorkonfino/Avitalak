-- When she was told this client signed up; NULL until they do. Those signed in already are not news.
ALTER TABLE clients ADD COLUMN signed_up_ms INTEGER;
UPDATE clients SET signed_up_ms = 0 WHERE email IN (SELECT email FROM sessions);
