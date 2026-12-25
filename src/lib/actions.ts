// Actions shared by the sidebar, title line and command menu.
import { isTauri } from '@tauri-apps/api/core';
import type { QueryClient } from '@tanstack/react-query';
import { api, errCode, errMsg, type PromptQueueAction } from './api';
import { qk, sessionListQuery } from './queries';
import { isLastInWorktree, sessionFolder } from './sessions';
import type { ClaudeHit, FolderRef, Place, Project, Session } from './types';
import { useFileStore } from '@/stores/useFileStore';
import { NEW_SESSION, newSessionChats, newSessionKey, useUiStore, type Theme } from '@/stores/useUiStore';
import { clearComposerDraft, moveComposerDraft, useDrafts } from '@/components/composer/Composer';
import { isNeovimTerminal } from '@/components/terminal/TerminalPanel';
import { toast } from '@/components/ui/toast';

const showError = (error: unknown) => toast(errMsg(error), 'error');

export function openInRex(folder: FolderRef | null) {
  if (isTauri()) void api.openInRex(folder).catch(showError);
  else toast('Rex is available in the desktop app.', 'error');
}

export const openInZed = (folder: FolderRef) => void api.openInZed(folder).catch(showError);
export const openInNeovim = (folder: FolderRef) => void api.openNeovimInRex(folder).catch(showError);

/** Puts a session that was just created in the list, so that it can be shown without waiting for the next fetch. */
export async function listSession(qc: QueryClient, session: Session) {
  await qc.cancelQueries({ queryKey: qk.sessionList, exact: true });
  qc.setQueryData<Session[]>(qk.sessionList, (sessions) => sessions && [...sessions.filter(({ id }) => id !== session.id), session]);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
  void qc.invalidateQueries({ queryKey: qk.allWorktrees });
}

export async function createSession(qc: QueryClient, values: Parameters<typeof api.sessionCreate>[0]) {
  const session = await api.sessionCreate(values);
  await listSession(qc, session);
  return session;
}

/**
 * Shows a chat for a new session: a draft, or by default an empty chat with the focus in its message box.
 * The chat it replaces stays as a draft when it has a message, and is dropped otherwise.
 */
export function showNewSession(projectId: string, chat?: string) {
  const ui = useUiStore.getState();
  const left = newSessionChats(ui, projectId).current;
  const shown = chat ?? `${newSessionKey(projectId)}:${crypto.randomUUID()}`;
  ui.openNewSession(projectId, shown);
  if (left !== shown && !useDrafts.getState().has(left) && !ui.newSessions[left]?.startedAt) ui.removeNewSession(projectId, left);
  if (!chat) requestAnimationFrame(() => document.getElementById(`composer-${shown}`)?.focus());
}

/** Shows a chat for a new session in the worktree of a pull request, which is made when the first message is sent. */
export async function showPullRequestChat(qc: QueryClient, projectId: string, pull: { number: number; branch: string; account: string }) {
  if (!qc.getQueryData<Project[]>(qk.projects)?.some(({ id }) => id === projectId)) await reopenSavedProject(qc, projectId);
  showNewSession(projectId);
  const ui = useUiStore.getState();
  ui.setNewSession(newSessionChats(ui, projectId).current, { place: { kind: 'pull_request', ...pull } });
}

/** Discards a draft, which Undo brings back. */
export function discardDraft(projectId: string, chat: string) {
  const ui = useUiStore.getState();
  const chosen = ui.newSessions[chat] ?? NEW_SESSION;
  ui.removeNewSession(projectId, chat);
  setTimeout(focusNewSession);
  // shortcut: the message stays in memory for Undo, drop it with the draft if large attachments pile up.
  if (useDrafts.getState().has(chat)) {
    toast('The draft was discarded.', 'info', { label: 'Undo', run: () => {
      ui.setNewSession(chat, chosen);
      showNewSession(projectId, chat);
    } });
  }
}

/** The first words of a message, without accents, as Git and folders can carry them. */
const words = (text: string) => (text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').match(/[a-z0-9]+/gi) ?? []).slice(0, 6).join(' ');

/** Starts the session of a new session chat. This goes on when the user leaves the chat, and then the view does not change. */
export async function startSession(qc: QueryClient, projectId: string, chat: string, place: Place, prompt: Extract<PromptQueueAction, { kind: 'enqueue' }>) {
  const ui = useUiStore.getState();
  const { provider, model, effort, fast, mode, startedAt } = ui.newSessions[chat] ?? NEW_SESSION;
  if (startedAt) return;
  ui.setNewSession(chat, { startedAt: Date.now(), steps: {}, error: '' });
  if (place.kind === 'named_branch') place = { ...place, message: prompt.text, words: words(prompt.text) };
  let session: Session;
  try {
    session = await createSession(qc, { projectId, place, provider, permissionMode: mode || undefined, startId: chat });
  } catch (error) {
    // The branch can exist by now, and then the next try has to use it instead of creating it. The list can still have the session.
    await Promise.all([qk.sessionList, qk.branches(projectId), qk.remoteBranches(projectId), qk.worktrees(projectId)]
      .map((queryKey) => qc.invalidateQueries({ queryKey, refetchType: 'all' })));
    ui.setNewSession(chat, { startedAt: 0, error: errCode(error) === 'cancelled' ? '' : errMsg(error) });
    return;
  }
  const { id } = session;
  try {
    if (model) await api.sessionSetModel(id, model);
    if (effort) await api.sessionSetReasoningEffort(id, effort, model || session.model, session.reasoning_effort ?? null);
    if (fast) await api.sessionSetFastMode(id, true);
    await api.sessionPromptQueue(id, prompt);
    clearComposerDraft(chat);
  } catch (error) {
    moveComposerDraft(chat, id, prompt.message_id);
    toast(`The session has started, but its first message was not sent. ${errMsg(error)}`, 'error');
  }
  const now = useUiStore.getState();
  const onView = now.sessionByProject[projectId] === null && newSessionChats(now, projectId).current === chat;
  ui.removeNewSession(projectId, chat);
  if (onView) ui.setSessionOnView(projectId, id);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
}

export async function reopenSavedProject(qc: QueryClient, id: string) {
  await api.projectRestore(id);
  await qc.invalidateQueries({ queryKey: qk.projects });
}

/** Shows a project, which gets a tab when it has none. */
export async function openProject(qc: QueryClient, id: string) {
  if (!qc.getQueryData<Project[]>(qk.projects)?.some((project) => project.id === id)) await reopenSavedProject(qc, id);
  useUiStore.getState().selectProject(id);
}

/** Shows a session in its project, which gets a tab when it has none. */
export async function openSession(qc: QueryClient, session: Session) {
  const projects = qc.getQueryData<Project[]>(qk.projects) ?? [];
  // It was closed, or it is new because a conversation was held in a folder without a project.
  if (!projects.some(({ id }) => id === session.project_id)) await reopenSavedProject(qc, session.project_id);
  qc.setQueryData(qk.session(session.id), session);
  useUiStore.getState().showSession(session.project_id, session.id);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
}

/** Closes a session. Asks first about unsaved edits, and when its agent runs or its worktree has no other session. */
export function requestClose(qc: QueryClient, session: Session) {
  if (useUiStore.getState().closing[session.id]) return;
  useFileStore.getState().leave(session.id, () => {
    if (!session.listed) return leaveSession(session);
    const sessions = qc.getQueryData<Session[]>(qk.sessionList) ?? [];
    if (isLastInWorktree(session, sessions) || activeSessions([session]).length) useUiStore.setState({ closeRequest: session });
    else void closeSession(qc, session).catch(showError);
  });
}

function leaveSession(session: Session) {
  useUiStore.getState().sessionClosed(session);
  useFileStore.getState().release(session.id);
}

export async function closeSession(qc: QueryClient, session: Session, options?: Parameters<typeof api.sessionClose>[1]) {
  const { id } = session;
  const setClosing = (closing: boolean) => useUiStore.setState((s) => ({ closing: { ...s.closing, [id]: closing } }));
  setClosing(true);
  try {
    // The backend ends the terminals of a worktree without asking. Only this way can Neovim refuse because of unsaved buffers.
    const folder = sessionFolder(session);
    const shown = useFileStore.getState().items[id];
    const neovims = isLastInWorktree(session, qc.getQueryData<Session[]>(qk.sessionList) ?? [])
      ? (await api.folderTerminalList(folder)).filter(isNeovimTerminal).map(({ address }) => address)
      : shown?.kind === 'neovim' ? [shown.address] : [];
    for (const address of neovims) await api.folderTerminalStop(folder, address);
    const worktreeKept = await api.sessionClose(id, options);
    await qc.cancelQueries({ queryKey: qk.sessionList, exact: true });
    leaveSession(session);
    qc.setQueryData<Session[]>(qk.sessionList, (sessions) => sessions?.filter((other) => other.id !== id));
    if (worktreeKept) toast(`The session is settled, but its worktree could not be deleted. ${worktreeKept}`, 'error');
    // The query cache removes the row in a timer of its own, which was set before this one.
    setTimeout(focusNewSession);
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

export async function projectAgentCount(qc: QueryClient, projectId: string) {
  const sessions = await qc.fetchQuery(sessionListQuery);
  return activeSessions(sessions.filter(({ project_id }) => project_id === projectId)).length;
}

export function agentsKeepRunning(count: number) {
  if (!count) return '';
  return count === 1 ? ' 1 agent keeps running.' : ` ${count} agents keep running.`;
}

export async function openClaudeConversation(qc: QueryClient, hit: ClaudeHit) {
  try {
    await openSession(qc, await api.claudeOpen(hit.claude_session_id, hit.provider_id));
  } catch (error) {
    showError(error);
  }
}

const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };

export function cycleTheme() {
  const ui = useUiStore.getState();
  ui.setTheme(NEXT_THEME[ui.theme]);
}
