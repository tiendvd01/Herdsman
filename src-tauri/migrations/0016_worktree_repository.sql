BEGIN;
ALTER TABLE workspaces ADD COLUMN worktree_repo TEXT;
UPDATE workspaces SET worktree_repo = (SELECT path FROM projects WHERE id = workspaces.project_id)
  WHERE dir_kind = 'worktree';
DROP INDEX workspaces_branch;
CREATE UNIQUE INDEX workspaces_branch ON workspaces(worktree_repo, branch)
  WHERE dir_kind = 'worktree' AND deleted_at IS NULL;
PRAGMA user_version = 16;
COMMIT;
