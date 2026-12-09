CREATE TABLE IF NOT EXISTS users (
  username_lower TEXT PRIMARY KEY,
  username_display TEXT NOT NULL,
  auth_salt TEXT NOT NULL,
  auth_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  wrapped_key_pw TEXT NOT NULL,
  wrapped_key_rec TEXT NOT NULL,
  sec_question TEXT,
  sec_hash TEXT,
  wrapped_key_sec TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  username_lower TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(username_lower);

CREATE TABLE IF NOT EXISTS vaults (
  username_lower TEXT PRIMARY KEY,
  ct TEXT NOT NULL,
  iv TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS link_requests (
  id TEXT PRIMARY KEY,
  from_user TEXT NOT NULL,
  from_display TEXT NOT NULL,
  to_user TEXT NOT NULL,
  request_role TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_key TEXT NOT NULL,
  recipient_token TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_link_requests_to ON link_requests(to_user);
