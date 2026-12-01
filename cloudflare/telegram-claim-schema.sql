-- Synthetic only. No user text, credentials, or reply payloads.
CREATE TABLE IF NOT EXISTS dev_telegram_claims (
 bot_scope TEXT NOT NULL,
 update_id INTEGER NOT NULL CHECK(update_id>=0),
 received_at INTEGER NOT NULL CHECK(received_at>=0),
 decision TEXT NOT NULL CHECK(decision IN ('claimed','rate-limited')),
 PRIMARY KEY(bot_scope,update_id)
);
CREATE INDEX IF NOT EXISTS dev_telegram_claim_rate ON dev_telegram_claims(bot_scope,decision,received_at);
