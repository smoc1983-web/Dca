-- Synthetic-only bounded cache; never migrate production with this schema.
CREATE TABLE IF NOT EXISTS dev_crosscheck_candles (
 source TEXT NOT NULL CHECK(source IN ('primary','candidate')),
 symbol TEXT NOT NULL,
 interval TEXT NOT NULL,
 time INTEGER NOT NULL CHECK(time>=0),
 close_time INTEGER NOT NULL CHECK(close_time>=time),
 open REAL NOT NULL CHECK(open>0),
 high REAL NOT NULL CHECK(high>=open AND high>=close),
 low REAL NOT NULL CHECK(low>0 AND low<=open AND low<=close),
 close REAL NOT NULL CHECK(close>0),
 observed_at INTEGER NOT NULL CHECK(observed_at>close_time),
 evidence TEXT NOT NULL,
 PRIMARY KEY(source,symbol,interval,time)
);
CREATE INDEX IF NOT EXISTS dev_crosscheck_candles_time ON dev_crosscheck_candles(time);
CREATE TRIGGER IF NOT EXISTS dev_crosscheck_candle_conflict
 BEFORE INSERT ON dev_crosscheck_candles
 WHEN EXISTS(SELECT 1 FROM dev_crosscheck_candles c
 WHERE c.source=NEW.source AND c.symbol=NEW.symbol AND c.interval=NEW.interval AND c.time=NEW.time
 AND (c.close_time<>NEW.close_time OR c.open<>NEW.open OR c.high<>NEW.high OR c.low<>NEW.low OR c.close<>NEW.close))
 BEGIN
  SELECT RAISE(ABORT,'conflicting immutable candle');
 END;
