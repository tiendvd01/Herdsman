BEGIN;
ALTER TABLE worker_dispatches ADD COLUMN wake TEXT;
UPDATE worker_dispatches SET wake = 'read' WHERE state IN ('succeeded', 'failed');
PRAGMA user_version = 18;
COMMIT;
