-- Synthetic confirmation state; no raw code, chat messages or exchange secrets.
CREATE TABLE IF NOT EXISTS dev_capital_confirmation (
 account_id TEXT NOT NULL,
 scope TEXT NOT NULL,
 code_hash TEXT NOT NULL,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 consumed INTEGER NOT NULL CHECK(consumed IN (0,1)),
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(account_id,scope)
);

CREATE INDEX IF NOT EXISTS dev_capital_confirmation_expiry ON dev_capital_confirmation(account_id,expires_at);
