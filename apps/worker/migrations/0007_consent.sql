CREATE TABLE oauth_consent (
  token_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  step TEXT NOT NULL CHECK (step IN ('email','magic','consent')),
  grant_json TEXT NOT NULL,
  email TEXT,
  expires_ms INTEGER NOT NULL
);
CREATE INDEX oauth_consent_expiry ON oauth_consent(expires_ms);
