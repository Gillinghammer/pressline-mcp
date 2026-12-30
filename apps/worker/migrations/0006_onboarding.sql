-- Legacy keys have no verified login identity. Never match on Kindle address.
ALTER TABLE users ADD COLUMN login_email TEXT COLLATE NOCASE;
CREATE UNIQUE INDEX users_by_login ON users(login_email);
ALTER TABLE users ADD COLUMN preview_tests INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recipients ADD COLUMN approved_at TEXT;
ALTER TABLE recipients ADD COLUMN test_sent_at TEXT;
