-- A session can go on with another agent and return to the earlier one.
BEGIN;
-- The conversations that a session left when it changed its agent.
CREATE TABLE session_agents (
  session_id         TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  engine             TEXT NOT NULL,
  -- NULL when that agent never held a conversation.
  engine_session_id  TEXT,
  PRIMARY KEY (session_id, engine)
);
-- The last event before the last change of the agent.
ALTER TABLE sessions ADD COLUMN engine_since_seq INTEGER NOT NULL DEFAULT 0;
PRAGMA user_version = 21;
COMMIT;
