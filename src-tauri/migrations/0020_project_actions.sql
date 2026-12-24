-- Actions replace the worktree postscript. Saved postscripts and their runs are deleted.
BEGIN;
DROP TABLE project_postscripts;
DROP TABLE worktree_postscripts;

CREATE TABLE project_actions (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  command             TEXT NOT NULL,
  -- 1 when it runs in each worktree that the app creates.
  on_worktree_create  INTEGER NOT NULL,
  created_at          INTEGER NOT NULL
);
PRAGMA user_version = 20;
COMMIT;
