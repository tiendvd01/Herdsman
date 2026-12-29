-- The ID of the last message that the coordinator sent to the worker. The outcome after it is a new one, of which the coordinator is told again.
ALTER TABLE worker_dispatches ADD COLUMN follow_up TEXT;
