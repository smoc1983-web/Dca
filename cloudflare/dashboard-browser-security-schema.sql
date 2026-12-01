-- Synthetic only. No raw bearer, cookie or CSRF token persisted.
CREATE TABLE IF NOT EXISTS dev_dashboard_revoked_session (
 account_id TEXT NOT NULL,
 session_hash TEXT NOT NULL,
 revoked_at INTEGER NOT NULL,
 PRIMARY KEY(account_id,session_hash)
);

-- Existing synthetic cookies without an active registration fail closed.
CREATE TABLE IF NOT EXISTS dev_dashboard_active_session (
 account_id TEXT NOT NULL,
 session_hash TEXT NOT NULL,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>issued_at),
 PRIMARY KEY(account_id,session_hash)
);
CREATE INDEX IF NOT EXISTS dev_dashboard_session_expiry ON dev_dashboard_active_session(account_id,expires_at);
