BEGIN;
ALTER TABLE worker_dispatches ADD COLUMN stopped_at INTEGER;
PRAGMA user_version = 17;
COMMIT;
