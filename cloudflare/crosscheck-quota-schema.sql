-- Isolated synthetic quota; one database per shared provider key, not a production migration.
CREATE TABLE IF NOT EXISTS dev_crosscheck_attempts (
 id TEXT PRIMARY KEY NOT NULL,
 symbol TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('scheduled','extra')),
 reserved_at INTEGER NOT NULL CHECK(reserved_at>=0),
 outcome TEXT NOT NULL DEFAULT 'reserved' CHECK(outcome IN ('reserved','ok','failed','uncertain','rate-limited','denied')),
 settled_at INTEGER CHECK(settled_at>=reserved_at),
 CHECK((outcome='reserved')=(settled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS dev_crosscheck_attempts_time ON dev_crosscheck_attempts(reserved_at);
CREATE TABLE IF NOT EXISTS dev_crosscheck_guard (
 id INTEGER PRIMARY KEY CHECK(id=1),
 blocked_until INTEGER NOT NULL DEFAULT 0 CHECK(blocked_until>=0),
 halted INTEGER NOT NULL DEFAULT 0 CHECK(halted IN (0,1)),
 last_observed INTEGER NOT NULL DEFAULT 0 CHECK(last_observed>=0)
);
INSERT OR IGNORE INTO dev_crosscheck_guard(id) VALUES(1);

CREATE TABLE IF NOT EXISTS dev_crosscheck_dispatch (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 attempt_id TEXT NOT NULL UNIQUE,
 started_at INTEGER NOT NULL CHECK(started_at>=0)
);
