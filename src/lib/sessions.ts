// The sessions of a project as the UI shows them: their names, their order, and which one is on view.
import { useLayoutEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { newSessionChats, newSessionKey, useUiStore } from '@/stores/useUiStore';
import { api } from './api';
import { qk, useProjects, useSessionList, useSideChats } from './queries';
import type { Folder, Session, SessionStatus, Worktree } from './types';
import { t } from '@/lib/i18n';

/** A session has no title before its first message. */
export const sessionTitle = ({ title }: Session) => title ?? t('New thread');

export const folderName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Where a session works, as rows and the title line say it: the branch that Git has checked out there now. */
export function sessionPlace({ work_dir, worktree, branch }: Session, worktrees: Worktree[] = []) {
  if (!worktree) return t('Project folder');
  const tree = worktrees.find(({ path }) => path === work_dir);
  return (tree ? tree.branch : branch) ?? folderName(work_dir);
}

export const useNewSessionChats = (projectId: string) =>
  newSessionChats({ newSessionChats: useUiStore((s) => s.newSessionChats) }, projectId);

/** Whether another agent held a part of the conversation. */
export const changedAgent = ({ earlier_threads }: Session) => earlier_threads.some((thread) => !!thread.engine_session_id);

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

/** The two parts of the sidebar: below the others are those whose session works. */
export function sessionShelves(sessions: Session[], statuses: Record<string, { state: SessionStatus } | undefined>) {
  const groups = sessionGroups(sessions);
  const works = ({ session }: (typeof groups)[number]) => (statuses[session.id]?.state ?? session.status) === 'working';
  return { listed: groups.filter((group) => !works(group)), working: groups.filter(works) };
}

/** What is on view in a project: a session, null for a new session chat, undefined while that is not known. */
export function useSessionOnView(projectId: string | null): Session | null | undefined {
  const entry = useUiStore((s) => projectId ? s.sessionByProject[projectId] : undefined);
  const { data: sessions } = useSessionList();
  const listed = entry ? sessions?.find(({ id }) => id === entry) : undefined;
  // A settled session that was opened from the sidebar or the palette is not in the list.
  const opened = useQuery({
    queryKey: qk.session(entry ?? ''), queryFn: () => api.sessionGet(entry!), enabled: !!entry && !!sessions && !listed,
  });
  if (entry === null) return null;
  const session = listed ?? opened.data;
  if (entry && (session || !opened.isError)) return session;
  if (!projectId || !sessions) return undefined;
  return sessionGroups(sessions.filter(({ project_id }) => project_id === projectId))[0]?.session ?? null;
}

/** Whether the user can open a side chat, which starts from the conversation. A session has its title from its first message. */
export const hasSideChats = ({ engine, title, side_of, folder_missing }: Session) =>
  engine === 'claude' && !!title && !side_of && !folder_missing;

/** The side chats of a session that wait for the user. */
export function useWaitingSideChats(sessionId: string) {
  const { data: chats = [] } = useSideChats();
  return useUiStore(useShallow((s) => chats.filter(({ id, side_of, status }) =>
    side_of === sessionId && (s.statuses[id]?.state ?? status) === 'blocked')));
}

/** The user sees the result of a finished turn when the session is on view and the window has the focus. */
export function useSeen(session: Session | undefined, onView: boolean) {
  const status = useUiStore((s) => onView && session ? s.statuses[session.id] : undefined);
  useLayoutEffect(() => {
    if (!onView || !session) return;
    const acknowledge = () => useUiStore.getState().acknowledgeCompletion(session);
    if (document.hasFocus()) acknowledge();
    window.addEventListener('focus', acknowledge);
    return () => window.removeEventListener('focus', acknowledge);
  }, [onView, session, status]);
}

/** The project on view, what is on view in it, and the folder that the files, Git and the terminals show for it. */
export function useView() {
  const { data: projects } = useProjects();
  const projectId = useUiStore((s) => s.projectId);
  const project = projects?.find(({ id }) => id === projectId);
  const session = useSessionOnView(project?.id ?? null);
  const folder: Folder | null = session ? sessionFolder(session)
    : project && session === null ? { projectId: project.id, path: project.path } : null;
  /** Names what is on view, for its review notes and its tabs in the side panel, which the new session chats share; '' without a project, undefined while unknown. */
  const view = session?.id ?? (project && session === null ? newSessionKey(project.id) : projects && !project ? '' : undefined);
  return { project, session, folder, view };
}

export function useLiveStatus(session: Session): SessionStatus {
  const live = useUiStore((s) => s.statuses[session.id]?.state);
  // A closed session has no agent, and what its agent last said is old.
  return (session.listed && live) || session.status;
}
