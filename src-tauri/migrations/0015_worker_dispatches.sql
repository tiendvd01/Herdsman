CREATE TABLE worker_dispatches (
  id                      TEXT PRIMARY KEY,
  coordinator_session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  request_id              TEXT NOT NULL,
  worker_session_id       TEXT UNIQUE REFERENCES sessions(id) ON DELETE SET NULL,
  workspace_id            TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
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
  UNIQUE (coordinator_session_id, request_id)
);
