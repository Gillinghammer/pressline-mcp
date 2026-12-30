-- Every key and subscription created before this migration belongs to Polar Sandbox, so the
-- defaults mark them as sandbox. Nothing promotes a sandbox row to production later.
-- users.plan is legacy and no longer read. Access comes from production subscriptions.
ALTER TABLE api_keys ADD COLUMN billing_env TEXT NOT NULL DEFAULT 'sandbox';
ALTER TABLE api_keys ADD COLUMN is_operator INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN environment TEXT NOT NULL DEFAULT 'sandbox';
ALTER TABLE subscriptions ADD COLUMN checkout_id TEXT;
CREATE INDEX subscriptions_by_checkout ON subscriptions(checkout_id);

-- Fixed-window counters for daily and hourly limits. A daily job deletes expired rows.
CREATE TABLE counters (
  bucket TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  expires_ms INTEGER NOT NULL
);
CREATE INDEX counters_by_expiry ON counters(expires_ms);

-- Kindle addresses each account has proved it can read.
CREATE TABLE recipients (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT,
  code_expires_ms INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  PRIMARY KEY (user_id, email)
);

CREATE TABLE waitlist (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
