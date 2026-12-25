-- A provider is one account of Claude or Codex, with its own settings.
BEGIN;
CREATE TABLE providers (
  id          TEXT PRIMARY KEY,
  engine      TEXT NOT NULL CHECK (engine IN ('claude', 'codex')),
  -- JSON. Values of secret variables live in the Keychain.
  settings    TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL,
  removed_at  INTEGER
);
-- Their IDs are the names of the engines, so everything that was stored without a provider belongs to them.
INSERT INTO providers (id, engine, created_at) VALUES ('claude', 'claude', 0), ('codex', 'codex', 0);

-- NULL means the provider with the ID of the engine.
ALTER TABLE sessions ADD COLUMN provider_id TEXT;
-- Only the version before this one changes the engine alone, and it runs the account from the start.
CREATE TRIGGER sessions_engine_without_provider AFTER UPDATE OF engine ON sessions
WHEN NEW.engine <> OLD.engine AND NEW.provider_id IS OLD.provider_id
BEGIN
  UPDATE sessions SET provider_id = NULL WHERE id = NEW.id;
END;

-- A session can leave two providers of one engine. The version before writes rows without a provider, which must not be refused.
CREATE TABLE session_agents_new (
  session_id         TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  engine             TEXT NOT NULL,
  -- NULL when that agent never held a conversation.
  engine_session_id  TEXT,
  provider_id        TEXT
);
INSERT INTO session_agents_new (session_id, engine, engine_session_id)
  SELECT session_id, engine, engine_session_id FROM session_agents ORDER BY rowid;
DROP TABLE session_agents;
ALTER TABLE session_agents_new RENAME TO session_agents;
CREATE INDEX session_agents_session ON session_agents(session_id);
PRAGMA user_version = 22;
COMMIT;
