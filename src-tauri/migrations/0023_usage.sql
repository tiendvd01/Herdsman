-- The tokens of each agent turn and model, for the Dashboard. No foreign keys: the numbers outlive their session and project.
BEGIN;
CREATE TABLE usage_turns (
  session_id          TEXT NOT NULL,
  -- The seq of the turn_end.
  seq                 INTEGER NOT NULL,
  model               TEXT NOT NULL DEFAULT '',
  project_id          TEXT NOT NULL,
  provider_id         TEXT NOT NULL,
  engine              TEXT NOT NULL,
  ended_at            INTEGER NOT NULL,
  -- Without cache reads and cache writes.
  input_tokens        INTEGER NOT NULL,
  cache_read_tokens   INTEGER NOT NULL,
  cache_write_tokens  INTEGER NOT NULL,
  output_tokens       INTEGER NOT NULL,
  PRIMARY KEY (session_id, seq, model)
);
CREATE INDEX usage_turns_time ON usage_turns(ended_at);

-- The cumulative model_usage of the last Claude turn of each provider in a session, from which the next turn counts.
CREATE TABLE usage_cursors (
  session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  provider_id  TEXT NOT NULL,
  totals       TEXT NOT NULL,
  PRIMARY KEY (session_id, provider_id)
);
PRAGMA user_version = 23;
COMMIT;
