// Actions shared by the sidebar, title line and command menu.
import { isTauri } from '@tauri-apps/api/core';
import type { QueryClient } from '@tanstack/react-query';
import { api, errMsg } from './api';
import { qk, savedProjectsQuery, sessionListQuery } from './queries';
import { isLastInWorktree } from './sessions';
import type { ClaudeHit, Engine, Folder, Session, Workspace } from './types';
import { useUiStore, type Theme } from '@/stores/useUiStore';
import { toast } from '@/components/ui/toast';

const showError = (error: unknown) => toast(errMsg(error), 'error');

export function openInRex(folder: Parameters<typeof api.openInRex>[0]) {
  if (isTauri()) void api.openInRex(folder).catch(showError);
  else toast('Rex is available in the desktop app.', 'error');
}

export const openInZed = (folder: Folder) => void api.openInZed(folder).catch(showError);
export const openInNeovim = (folder: Folder) => void api.openNeovimInRex(folder).catch(showError);

export async function openWorkspaceInZed(workspaceId: string) {
  try {
    await api.workspaceOpenInZed(workspaceId);
  } catch (error) {
    toast(errMsg(error), 'error');
  }
}

export async function openWorkspaceInNeovim(workspaceId: string) {
  try {
    await api.workspaceOpenNeovimInRex(workspaceId);
  } catch (error) {
    toast(errMsg(error), 'error');
  }
}

export async function createWorkspaceSession(qc: QueryClient, workspaceId: string, engine: Engine, title?: string) {
  const session = await api.sessionCreate(workspaceId, engine, undefined, title);
  // WorkspacePane needs the new ID in the cache before it can select it.
  qc.setQueryData<Session[]>(qk.sessions(workspaceId), (old) => [
    ...(old ?? []).filter((s) => s.id !== session.id),
    session,
  ]);
  void qc.invalidateQueries({ queryKey: qk.sessions(workspaceId) });
  return session;
}

export async function createSession(qc: QueryClient, workspaceId: string, engine: Engine = 'claude') {
  try {
    const s = await createWorkspaceSession(qc, workspaceId, engine);
    useUiStore.getState().selectSession(workspaceId, s.id);
    return s;
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

export async function reopenSavedProject(qc: QueryClient, id: string) {
  await api.projectRestore(id);
  await qc.invalidateQueries({ queryKey: qk.projects });
}

/** Shows a session in its project, which is reopened when it was closed. */
export async function openSession(qc: QueryClient, session: Session) {
  const projects = await qc.fetchQuery(savedProjectsQuery);
  if (projects.some(({ id, closed }) => id === session.project_id && closed)) await reopenSavedProject(qc, session.project_id);
  qc.setQueryData(qk.session(session.id), session);
  useUiStore.getState().showSession(session.project_id, session.id);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
}

/** Closes a session, and asks first when its agent runs or its worktree has no other session. */
export function requestClose(qc: QueryClient, session: Session) {
  const ui = useUiStore.getState();
  if (ui.closing[session.id]) return;
  if (!session.listed) return ui.sessionClosed(session);
  const sessions = qc.getQueryData<Session[]>(qk.sessionList) ?? [];
  if (isLastInWorktree(session, sessions) || activeSessions([session]).length) useUiStore.setState({ closeRequest: session });
  else void closeSession(qc, session).catch(showError);
}

export async function closeSession(qc: QueryClient, session: Session, options?: Parameters<typeof api.sessionClose>[1]) {
  const { id } = session;
  const setClosing = (closing: boolean) => useUiStore.setState((s) => ({ closing: { ...s.closing, [id]: closing } }));
  setClosing(true);
  try {
    const worktreeKept = await api.sessionClose(id, options);
    await qc.cancelQueries({ queryKey: qk.sessionList, exact: true });
    useUiStore.getState().sessionClosed(session);
    qc.setQueryData<Session[]>(qk.sessionList, (sessions) => sessions?.filter((other) => other.id !== id));
    if (worktreeKept) toast(`The session is closed, but its worktree could not be deleted. ${worktreeKept}`, 'error');
    requestAnimationFrame(focusNewSession);
  } finally {
    setClosing(false);
    void qc.invalidateQueries({ queryKey: qk.allSessions });
    void qc.invalidateQueries({ queryKey: qk.allWorktrees });
  }
}

/** For a focus that went away with the row of a closed session. */
export function focusNewSession() {
  if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-new-session]')?.focus();
}

/** The sessions whose agent is working or waiting for the user. */
export function activeSessions(sessions: Session[]) {
  const { statuses } = useUiStore.getState();
  return sessions.filter(({ id, status }) => ['working', 'blocked'].includes(statuses[id]?.state ?? status));
}

/** Counts the sessions of these workspaces whose agent is working or waiting for the user. */
export async function activeAgentCount(qc: QueryClient, workspaceIds: string[]) {
  const lists = await Promise.all(workspaceIds.map((id) =>
    qc.fetchQuery({ queryKey: qk.sessions(id), queryFn: () => api.sessionHistory(id) })));
  const states = new Map(lists.flat().map((session) => [session.id, session.status]));
  // Live statuses win, and one can arrive before the session list has its session.
  for (const [id, live] of Object.entries(useUiStore.getState().statuses)) {
    if (states.has(id) || (live.workspace_id && workspaceIds.includes(live.workspace_id))) states.set(id, live.state);
  }
  return [...states.values()].filter((state) => state === 'working' || state === 'blocked').length;
}

export async function projectAgentCount(qc: QueryClient, projectId: string) {
  const sessions = await qc.fetchQuery(sessionListQuery);
  return activeSessions(sessions.filter(({ project_id }) => project_id === projectId)).length;
}

export function agentsKeepRunning(count: number) {
  if (!count) return '';
  return count === 1 ? ' 1 agent keeps running.' : ` ${count} agents keep running.`;
}

type StoredSession = { workspace: Workspace; session: Session };

export async function openHistorySession(qc: QueryClient, entry: StoredSession) {
  const projectId = entry.workspace.project_id;
  const projects = await qc.fetchQuery(savedProjectsQuery);
  if (projects.some((project) => project.id === projectId && project.closed)) {
    await reopenSavedProject(qc, projectId);
  }
  await openStoredSession(qc, entry);
}

export async function openStoredSession(qc: QueryClient, { workspace, session }: StoredSession) {
  const { id, project_id: projectId } = workspace;
  const ui = useUiStore.getState();
  qc.setQueryData<Workspace[]>(qk.workspaces(projectId, true), (old) =>
    [workspace, ...(old ?? []).filter((w) => w.id !== id)]);
  qc.setQueryData<Session[]>(qk.sessions(id), (old) =>
    [session, ...(old ?? []).filter((s) => s.id !== session.id)]);
  if (session.status === 'done') {
    ui.setStatus(session.id, { state: 'done' });
    ui.addTempTab(id, session.id);
  }
  if (workspace.deleted_at != null) ui.selectWorkspace(projectId, id);
  else ui.reopenWorkspace(projectId, id);
  ui.selectSession(id, session.id);
  await Promise.all([
    qc.invalidateQueries({ queryKey: qk.projects }),
    qc.invalidateQueries({ queryKey: qk.allWorkspaces }),
    qc.invalidateQueries({ queryKey: qk.allSessions }),
    qc.invalidateQueries({ queryKey: ['palette-search'] }),
  ]);
}

export async function openClaudeConversation(qc: QueryClient, hit: ClaudeHit) {
  try {
    await openHistorySession(qc, await api.claudeOpen(hit.claude_session_id, hit.workspace_id ?? undefined));
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };

export function cycleTheme() {
  const ui = useUiStore.getState();
  ui.setTheme(NEXT_THEME[ui.theme]);
}
