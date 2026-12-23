-- A session stores the folder in which it works, so workspaces are not needed. Sessions stored until now are deleted.
BEGIN;
-- Their agents and terminals still run. The app ends those after its start.
CREATE TABLE retired (id TEXT PRIMARY KEY);
INSERT INTO retired SELECT id FROM sessions UNION SELECT id FROM workspaces;

DROP TABLE message_fts;
DROP TABLE worker_dispatches;
DROP TABLE workspace_postscripts;
DROP TABLE sessions;
DROP TABLE workspaces;

CREATE TABLE sessions (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_dir           TEXT NOT NULL,
  worktree           INTEGER NOT NULL,
  branch             TEXT,
  engine             TEXT NOT NULL CHECK (engine IN ('claude', 'codex', 'echo')),
  hc_terminal        TEXT,
  title              TEXT,
  -- 1 while the title is the first message.
  title_from_prompt  INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'working', 'blocked', 'done', 'error')),
  permission_mode    TEXT NOT NULL CHECK (permission_mode IN ('ask', 'accept_edits', 'auto', 'bypass') OR (engine = 'codex' AND permission_mode = 'custom')),
  model              TEXT,
  reasoning_effort   TEXT,
  engine_session_id  TEXT,
  last_seen_seq      INTEGER NOT NULL DEFAULT 0,
  indexed_seq        INTEGER NOT NULL DEFAULT 0,
  -- 0 once the user has closed the session.
  listed             INTEGER NOT NULL DEFAULT 1,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  ended_at           INTEGER
);

CREATE TABLE worker_dispatches (
  id                      TEXT PRIMARY KEY,
  coordinator_session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  request_id              TEXT NOT NULL,
  worker_session_id       TEXT UNIQUE REFERENCES sessions(id) ON DELETE SET NULL,
  title                   TEXT NOT NULL,
  spec                    TEXT NOT NULL,
  engine                  TEXT NOT NULL CHECK (engine IN ('claude', 'codex')),
  branch                  TEXT NOT NULL,
  state                   TEXT NOT NULL CHECK (state IN ('starting', 'delivering', 'running', 'succeeded', 'failed')),
  note                    TEXT,
  result                  TEXT,
  created_at              INTEGER NOT NULL,
  started_at              INTEGER,
  finished_at             INTEGER,
  stopped_at              INTEGER,
  wake                    TEXT,
  UNIQUE (coordinator_session_id, request_id)
);

CREATE TABLE worktree_postscripts (
  work_dir    TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  stdout      TEXT NOT NULL DEFAULT '',
  stderr      TEXT NOT NULL DEFAULT '',
  error       TEXT
);

CREATE VIRTUAL TABLE message_fts USING fts5(
  session_id UNINDEXED,
  project_id UNINDEXED,
  seq UNINDEXED,
  role UNINDEXED,
  text,
  tokenize = 'unicode61 remove_diacritics 2'
);
PRAGMA user_version = 19;
COMMIT;
