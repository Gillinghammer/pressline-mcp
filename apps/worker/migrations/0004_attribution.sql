-- Links a campaign visit to the key it led to, and to that key's checkout, purchase and first send.
ALTER TABLE utm_visits ADD COLUMN visit_id TEXT;
ALTER TABLE utm_visits ADD COLUMN twclid TEXT;
CREATE UNIQUE INDEX visits_by_id ON utm_visits(visit_id);
ALTER TABLE users ADD COLUMN visit_id TEXT;
ALTER TABLE waitlist ADD COLUMN visit_id TEXT;

-- The first time each account reaches a step. environment is sandbox, production or operator.
CREATE TABLE conversions (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('signup','checkout','purchase','first_send')),
  environment TEXT NOT NULL,
  visit_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, kind)
);
CREATE INDEX conversions_by_time ON conversions(created_at);
