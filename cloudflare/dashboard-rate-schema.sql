-- Isolated synthetic browser quotas only; no tokens, IPs or request contents.
CREATE TABLE IF NOT EXISTS dev_dashboard_rate (
 account_id TEXT NOT NULL,
 bucket TEXT NOT NULL CHECK(bucket IN ('issue','read')),
 window_start INTEGER NOT NULL CHECK(window_start>=0),
 used INTEGER NOT NULL CHECK(used BETWEEN 1 AND 1000),
 PRIMARY KEY(account_id,bucket)
);

CREATE TABLE IF NOT EXISTS dev_dashboard_api_rate (
 account_id TEXT NOT NULL,
 bucket TEXT NOT NULL CHECK(bucket='read'),
 window_start INTEGER NOT NULL CHECK(window_start>=0),
 used INTEGER NOT NULL CHECK(used BETWEEN 1 AND 1000),
 PRIMARY KEY(account_id,bucket)
);
