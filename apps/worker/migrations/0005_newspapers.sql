-- State holds a user's feed URLs, schedule, issue number and deduplication checkpoint.
CREATE TABLE newspapers (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT '{}',
  lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX scheduled_newspapers ON newspapers(user_id)
  WHERE json_extract(state,'$.schedule.enabled')=1;
