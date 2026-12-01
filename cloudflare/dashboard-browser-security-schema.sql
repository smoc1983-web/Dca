-- Synthetic only. No raw bearer, cookie or CSRF token persisted.
CREATE TABLE IF NOT EXISTS dev_dashboard_revoked_session (
 account_id TEXT NOT NULL,
 session_hash TEXT NOT NULL,
 revoked_at INTEGER NOT NULL,
 PRIMARY KEY(account_id,session_hash)
);
