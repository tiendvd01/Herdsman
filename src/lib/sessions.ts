// The sessions of a project as the UI shows them: their names, their order, and which one is on view.
import { useQuery } from '@tanstack/react-query';
import { useUiStore } from '@/stores/useUiStore';
import { api } from './api';
import { qk, useSessionList } from './queries';
import type { Folder, Session, Worktree } from './types';

/** A session has no title before its first message. */
export const sessionTitle = ({ title }: Session) => title ?? 'New session';

/** Where a session works, as rows and the title line say it: the branch that Git has checked out there now. */
export function sessionPlace({ work_dir, worktree, branch }: Session, worktrees: Worktree[] = []) {
  if (!worktree) return 'Project folder';
  const tree = worktrees.find(({ path }) => path === work_dir);
  return (tree ? tree.branch : branch) ?? work_dir.slice(work_dir.lastIndexOf('/') + 1);
}

export const sessionFolder = ({ id, project_id, work_dir }: Session): Folder => ({ projectId: project_id, sessionId: id, path: work_dir });

/** Whether the terminals of a worktree end with this session, and the worktree can be deleted with it. */
export const isLastInWorktree = ({ id, worktree, work_dir, folder_missing }: Session, sessions: Session[]) =>
  worktree && !folder_missing && !sessions.some((other) => other.id !== id && other.work_dir === work_dir);

/** The time in a row, which also orders the list: the end of the last finished turn, else the start. */
export const sessionTime = ({ completed_at, created_at }: Session) => completed_at ?? created_at;

/** Newest first, each with the workers that it started. A worker whose coordinator is not listed stands alone. */
export function sessionGroups(sessions: Session[]) {
  const newestFirst = [...sessions].sort((a, b) => sessionTime(b) - sessionTime(a));
  const ids = new Set(sessions.map(({ id }) => id));
  return newestFirst
    .filter(({ coordinator_id }) => !coordinator_id || !ids.has(coordinator_id))
    .map((session) => ({ session, workers: newestFirst.filter(({ coordinator_id }) => coordinator_id === session.id) }));
}

/** What is on view in a project: a session, null for the new session chat, undefined while that is not known. */
export function useSessionOnView(projectId: string | null): Session | null | undefined {
  const entry = useUiStore((s) => projectId ? s.sessionByProject[projectId] : undefined);
  const { data: sessions } = useSessionList();
  const listed = entry ? sessions?.find(({ id }) => id === entry) : undefined;
  // A session that was opened from History is not in the list.
  const opened = useQuery({
    queryKey: qk.session(entry ?? ''), queryFn: () => api.sessionGet(entry!), enabled: !!entry && !!sessions && !listed,
  });
  if (entry === null) return null;
  const session = listed ?? opened.data;
  if (entry && (session || !opened.isError)) return session;
  if (!projectId || !sessions) return undefined;
  return sessionGroups(sessions.filter(({ project_id }) => project_id === projectId))[0]?.session ?? null;
}
