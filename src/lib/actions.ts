// Actions shared by the sidebar, title line and command menu.
import { isTauri } from '@tauri-apps/api/core';
import type { QueryClient } from '@tanstack/react-query';
import { api, errCode, errMsg, type PromptQueueAction, type TerminalRef, type TerminalSplit } from './api';
import type { Citation } from './citations';
import { withoutImageMarks } from './imageMarks';
import { startOfDay } from './noteSchedule';
import { qk, refreshChoices, sessionListQuery, sideChatsQuery, workersQuery } from './queries';
import { isLastInWorktree, sessionShelves } from './sessions';
import { focusMessageBox, toggleSidebar } from './sidebarShortcuts';
import type { BranchInfo, ClaudeHit, Folder, FolderRef, Place, Project, Session } from './types';
import { nextOf } from './utils';
import { isUnsaved, tabOnView, usePanelStore, viewOf } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { NEW_SESSION, newSessionChats, newSessionKey, panelShows, useUiStore, waitingSessions, type NewSession, type Theme } from '@/stores/useUiStore';
import { addComposerCitation, clearComposerDraft, giveComposerDraft, moveComposerDraft, useDrafts, type Draft } from '@/components/composer/Composer';
import { toast } from '@/components/ui/toast';
import { t, translated } from '@/lib/i18n';

const showError = (error: unknown) => toast(errMsg(error), 'error');

/** Claude writes notes about a text. The first review is on the next day, when the text is no longer fresh in the mind. */
export async function writeNotes(qc: QueryClient, material: string, model: string) {
  const notes = await api.noteWrite(material, model, startOfDay(Date.now(), 1));
  await qc.invalidateQueries({ queryKey: qk.notes });
  return notes;
}

/** Writes notes about a passage while the user goes on. `message` is the one that the passage is from. */
export async function noteDown(qc: QueryClient, passage: string, message = passage) {
  const ui = useUiStore.getState();
  toast(t('Claude is writing a note…'));
  try {
    const notes = await writeNotes(qc, message === passage ? passage : `# Message\n${message}\n\n# Passage\n${passage}`, ui.notesModel);
    if (!notes.length) toast(t('Claude found nothing to remember in this text.'));
    else toast(notes.length === 1 ? t('Saved a note. The first review is tomorrow.') : t('Saved {count} notes. The first review is tomorrow.', { count: notes.length }), 'info',
      { label: t('View'), run: () => ui.setNoteDialog({ written: notes.map(({ id }) => id) }) });
  } catch (error) {
    showError(error);
  }
}

export function openInRex(folder: FolderRef | null) {
  if (isTauri()) void api.openInRex(folder).catch(showError);
  else toast(t('Rex is available in the desktop app.'), 'error');
}

export const openInZed = (folder: FolderRef) => void api.openInZed(folder).catch(showError);

/** Shows a terminal that has just started, without waiting for the next fetch of the list. */
export async function openTerminal(qc: QueryClient, folder: Folder, terminal: TerminalRef) {
  const queryKey = qk.folderTerminals(folder.path);
  await qc.cancelQueries({ queryKey });
  qc.setQueryData<TerminalRef[]>(queryKey, (items = []) => items.some(({ address }) => address === terminal.address)
    ? items.map((item) => item.address === terminal.address ? terminal : item)
    : [...items, terminal]);
  void qc.invalidateQueries({ queryKey });
  usePanelStore.getState().showTerminal(folder, terminal.address);
}

let startingTerminal = false;

/** Starts a shell in the folder, in a tab of its own or next to the terminals of one. A second press while it starts does nothing. */
export async function newTerminal(qc: QueryClient, folder: Folder, split?: TerminalSplit) {
  if (startingTerminal) return;
  startingTerminal = true;
  try {
    await openTerminal(qc, folder, await api.folderTerminalCreate(folder, split));
  } catch (error) {
    showError(error);
  } finally {
    startingTerminal = false;
  }
}

/** Shows the terminal of the folder that the user was in last, or a new one. While one is on view, brings back what was there before. */
export async function toggleTerminal(qc: QueryClient, folder: Folder) {
  const ui = useUiStore.getState();
  const { panels, select, showTerminal } = usePanelStore.getState();
  const view = viewOf(folder);
  const { terminal, active } = panels[view] ?? {};
  if (terminal && panelShows(ui)) {
    if (terminal === 'revealed') toggleSidebar('right');
    else focusMessageBox();
    select(view, active);
    return;
  }
  try {
    const terminals = await qc.fetchQuery({ queryKey: qk.folderTerminals(folder.path), queryFn: () => api.folderTerminalList(folder) });
    const last = terminals.find(({ address }) => address === ui.selectedTerminals[folder.path]) ?? terminals[0];
    if (last) showTerminal(folder, last.address);
    else await newTerminal(qc, folder);
  } catch (error) {
    showError(error);
  }
}

/** Puts a session that was just created in the list, so that it can be shown without waiting for the next fetch. A side chat has a tab instead. */
export async function listSession(qc: QueryClient, session: Session) {
  const queryKey = session.side_of ? qk.session(session.id) : qk.sessionList;
  await qc.cancelQueries({ queryKey, exact: true });
  if (session.side_of) qc.setQueryData(queryKey, session);
  else qc.setQueryData<Session[]>(queryKey, (sessions) => sessions && [...sessions.filter(({ id }) => id !== session.id), session]);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
  void qc.invalidateQueries({ queryKey: qk.allWorktrees });
}

export async function createSession(qc: QueryClient, values: Parameters<typeof api.sessionCreate>[0]) {
  const session = await api.sessionCreate(values);
  useUiStore.getState().setLastProvider(values.projectId, values.provider);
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

/** Discards a draft, which Undo brings back. */
export function discardDraft(projectId: string, chat: string) {
  const ui = useUiStore.getState();
  const chosen = ui.newSessions[chat] ?? NEW_SESSION;
  ui.removeNewSession(projectId, chat);
  setTimeout(focusNewSession);
  // shortcut: the message stays in memory for Undo, drop it with the draft if large attachments pile up.
  if (useDrafts.getState().has(chat)) {
    toast(t('The draft was discarded.'), 'info', { label: t('Undo'), run: () => {
      ui.setNewSession(chat, chosen);
      showNewSession(projectId, chat);
    } });
  }
}

/** The first words of a message, without accents, as Git and folders can carry them. */
const words = (text: string) => (text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').match(/[a-z0-9]+/gi) ?? []).slice(0, 6).join(' ');

/** What has to be done before the agent of a new worktree can start; nothing for a folder that is there. */
function plannedSteps(place: Place, info?: BranchInfo): NewSession['steps'] {
  if (place.kind === 'project' || place.kind === 'worktree') return {};
  const first = info?.default_base;
  const base = 'base_ref' in place && place.base_ref ? place.base_ref.kind === 'remote' && place.base_ref.name
    : place.kind !== 'branch' && first && !info.branches.includes(first) && first;
  return {
    ...(place.kind === 'named_branch' && { name: { state: 'waiting', detail: '' } }),
    ...(base && { fetch: { state: 'waiting', detail: base } }),
    worktree: { state: 'waiting', detail: '' },
  };
}

/** Starts the session of a new session chat. This goes on when the user leaves the chat, and then the view does not change. */
export async function startSession(qc: QueryClient, projectId: string, chat: string, place: Place, prompt: Extract<PromptQueueAction, { kind: 'enqueue' }>) {
  const ui = useUiStore.getState();
  const { provider, model, effort, fast, mode, startedAt } = ui.newSessions[chat] ?? NEW_SESSION;
  if (startedAt) return;
  ui.setNewSession(chat, { startedAt: Date.now(), steps: plannedSteps(place, qc.getQueryData(qk.branches(projectId))), error: '' });
  if (place.kind === 'named_branch') place = { ...place, message: prompt.text, words: words(withoutImageMarks(prompt.text)) };
  const { sendingPrompts, startSendingPrompt, finishSendingPrompt } = useSessionStore.getState();
  const sending = sendingPrompts[chat];
  let session: Session;
  try {
    session = await createSession(qc, { projectId, place, provider, permissionMode: mode || undefined, startId: chat });
  } catch (error) {
    // The branch can exist by now, and then the next try has to use it instead of creating it. The list can still have the session.
    await Promise.all([qk.sessionList, qk.branches(projectId), qk.remoteBranches(projectId), qk.worktrees(projectId)]
      .map((queryKey) => qc.invalidateQueries({ queryKey, refetchType: 'all' })));
    finishSendingPrompt(chat, prompt.message_id);
    ui.setNewSession(chat, { startedAt: 0, error: errCode(error) === 'cancelled' ? '' : errMsg(error) });
    return;
  }
  const { id } = session;
  let sent = false;
  try {
    if (model) await api.sessionSetModel(id, model);
    if (effort) await api.sessionSetReasoningEffort(id, effort, model || session.model, session.reasoning_effort ?? null);
    if (fast) await api.sessionSetFastMode(id, true);
    await api.sessionPromptQueue(id, prompt);
    sent = true;
    clearComposerDraft(chat);
  } catch (error) {
    moveComposerDraft(chat, id, prompt.message_id);
    toast(t('The thread has started, but its first message was not sent. {error}', { error: errMsg(error) }), 'error');
  }
  const now = useUiStore.getState();
  const onView = now.sessionByProject[projectId] === null && newSessionChats(now, projectId).current === chat;
  // The session shows the message from its first frame, until its log has it.
  if (sent && onView && sending) startSendingPrompt(id, { ...sending, steps: now.newSessions[chat]?.steps });
  ui.removeNewSession(projectId, chat);
  if (onView) ui.setSessionOnView(projectId, id);
  finishSendingPrompt(chat, prompt.message_id);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
  refreshChoices(qc);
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

/** Shows a session in its project, which gets a tab when it has none. A side chat shows beside its session. */
export async function openSession(qc: QueryClient, session: Session): Promise<void> {
  if (session.side_of) {
    await openSession(qc, await api.sessionGet(session.side_of));
    usePanelStore.getState().openSideChat(session.side_of, { kind: 'side', id: session.id });
    return;
  }
  const projects = qc.getQueryData<Project[]>(qk.projects) ?? [];
  // It was closed, or it is new because a conversation was held in a folder without a project.
  if (!projects.some(({ id }) => id === session.project_id)) await reopenSavedProject(qc, session.project_id);
  qc.setQueryData(qk.session(session.id), session);
  useUiStore.getState().showSession(session.project_id, session.id);
  void qc.invalidateQueries({ queryKey: qk.allSessions });
}

/** Shows a worker in place of the session that started it. */
export async function openWorkerThread(qc: QueryClient, worker: Session | Promise<Session>) {
  let id: string;
  try {
    const session = await worker;
    id = session.id;
    await openSession(qc, session);
  } catch (error) {
    return showError(error);
  }
  const panel = usePanelStore.getState().panels[id];
  // An empty panel would take the room that the user wants for the worker.
  if (!panel?.tabs.length && !panel?.terminal) useUiStore.getState().setRightOpen(false);
}

/** Shows the session below the one on view in the sidebar, or above it, with the focus in its message box. */
export function showNextSession(qc: QueryClient, onView: Session | null | undefined, step: 1 | -1) {
  const { projectId, statuses, showSession } = useUiStore.getState();
  const { listed, working } = sessionShelves(
    (qc.getQueryData<Session[]>(qk.sessionList) ?? []).filter(({ project_id }) => project_id === projectId), statuses);
  const rows = [...listed, ...working].map(({ session }) => session);
  // A worker has no row: from it, this goes on from the session that started it.
  const next = nextOf(rows, rows.findIndex(({ id }) => id === onView?.id || id === onView?.coordinator_id), step);
  if (!next) return;
  showSession(next.project_id, next.id);
  requestAnimationFrame(focusMessageBox);
}

/** Shows the next session or side chat of any project that waits for the user, and after those the ones with a result that they have not seen. */
export async function showWaitingSession(qc: QueryClient, onView: Session | null | undefined) {
  const ui = useUiStore.getState();
  const waiting = waitingSessions(qc.getQueryData<Session[]>(qk.sessionList), qc.getQueryData<Session[]>(qk.sideChats), ui);
  const aside = onView && panelShows(ui) ? tabOnView(usePanelStore.getState().panels[onView.id]) : undefined;
  const isOnView = ({ id }: Session) => ui.screen === 'projects' && !!onView && (id === onView.id || id === aside);
  // From the last one on view, so that each press goes on, and round the end.
  const at = waiting.reduce((last, session, index) => isOnView(session) ? index : last, -1);
  const next = [...waiting.slice(at + 1), ...waiting].find((session) => !isOnView(session));
  if (!next) {
    toast(t('No other thread is waiting for you.'));
    return;
  }
  try {
    await openSession(qc, next);
    // The side panel takes the focus for a side chat.
    if (!next.side_of) requestAnimationFrame(focusMessageBox);
  } catch (error) {
    showError(error);
  }
}

/** Closes a session. Asks first about unsaved edits, and when its agent runs or its worktree has no other session. */
export function requestClose(qc: QueryClient, session: Session) {
  if (useUiStore.getState().closing[session.id]) return;
  usePanelStore.getState().leave(session.id, () => {
    if (!session.listed) {
      // They end with a session that closes. A settled one closes only its view.
      for (const tab of usePanelStore.getState().panels[session.id]?.tabs ?? []) {
        if (tab.kind === 'side' && !tab.starting) void api.sessionClose(tab.id).catch(showError);
      }
      return leaveSession(session);
    }
    const sessions = qc.getQueryData<Session[]>(qk.sessionList) ?? [];
    if (isLastInWorktree(session, sessions) || activeSessions([session, ...sideChatsOf(qc, session)]).length) useUiStore.setState({ closeRequest: session });
    else void closeSession(qc, session).catch(showError);
  });
}

/** Asks before it deletes a session, listed or settled, because nothing brings it back. As a worker, it goes with its worktree and its branch. */
export function requestDelete(session: Session, deletesWorker = false) {
  if (useUiStore.getState().closing[session.id]) return;
  usePanelStore.getState().leave(session.id, () => useUiStore.setState({ deleteRequest: session, deletesWorker }));
}

function leaveSession(session: Session) {
  useUiStore.getState().sessionClosed(session);
  usePanelStore.getState().release(session.id);
}

/** The workers that have reported and do nothing now, without those whose files have unsaved edits. */
async function endedWorkers(qc: QueryClient, { id }: Session) {
  const workers = (qc.getQueryData<Session[]>(qk.sessionList) ?? []).filter(({ coordinator_id }) => coordinator_id === id);
  if (!workers.length) return [];
  const reports = await qc.fetchQuery(workersQuery(id)).catch(() => []);
  const active = activeSessions(workers);
  return workers.filter((worker) => !active.includes(worker)
    && reports.some(({ worker_session_id, finished_at }) => worker_session_id === worker.id && finished_at !== null)
    && !usePanelStore.getState().panels[worker.id]?.tabs.some(isUnsaved));
}

export async function closeSession(qc: QueryClient, session: Session, options?: Parameters<typeof api.sessionClose>[1]) {
  const { id } = session;
  const setClosing = (closing: boolean) => useUiStore.setState((s) => ({ closing: { ...s.closing, [id]: closing } }));
  setClosing(true);
  try {
    const workers = await endedWorkers(qc, session);
    const kept = await api.sessionClose(id, options);
    await qc.cancelQueries({ queryKey: qk.sessionList, exact: true });
    leaveSession(session);
    if (options?.delete_session) {
      clearComposerDraft(id);
      if (session.coordinator_id) usePanelStore.getState().close(session.coordinator_id, id);
    }
    qc.setQueryData<Session[]>(qk.sessionList, (sessions) => sessions?.filter((other) => other.id !== id));
    if (kept) toast(`${options?.delete_session ? options.delete_branch ? t('The thread is deleted, but its worktree or branch could not be deleted.') : t('The thread is deleted, but its worktree could not be deleted.')
      : options?.delete_branch ? t('The thread is settled, but its worktree or branch could not be deleted.') : t('The thread is settled, but its worktree could not be deleted.')} ${translated(kept)}`, 'error');
    // Without the session above them, they would show up in the list as threads of their own.
    for (const worker of workers) void closeSession(qc, worker).catch(showError);
    // The query cache removes the row in a timer of its own, which was set before this one.
    setTimeout(focusNewSession);
  } finally {
    setClosing(false);
    void qc.invalidateQueries({ queryKey: qk.allSessions });
    void qc.invalidateQueries({ queryKey: qk.allWorktrees });
    if (session.coordinator_id) void qc.invalidateQueries({ queryKey: qk.orchestration });
  }
}

export const sideChatsOf = (qc: QueryClient, { id }: Session) => (qc.getQueryData<Session[]>(qk.sideChats) ?? []).filter(({ side_of }) => side_of === id);

/**
 * Opens a side chat, which knows the conversation of the session up to now and goes on by itself. `draft` goes into its
 * message box, from where `send` sends it. False when none was opened.
 */
export async function openSideChat(qc: QueryClient, session: Session, draft?: Partial<Draft>, send = false) {
  const { id: view } = session;
  const panel = usePanelStore.getState();
  const place = crypto.randomUUID();
  panel.openSideChat(view, { kind: 'side', id: place, starting: true });
  let chat: Session;
  try {
    chat = await api.sideChatOpen(view);
  } catch (error) {
    panel.close(view, place);
    showError(error);
    return false;
  }
  qc.setQueryData(qk.session(chat.id), chat);
  if (draft) giveComposerDraft(chat.id, draft);
  if (!panel.replaceSideChat(view, place, { kind: 'side', id: chat.id, first: send ? 'send' : 'start' })) {
    // The user has closed the tab or the session in the meantime.
    clearComposerDraft(chat.id);
    void api.sessionClose(chat.id).catch(showError);
    return false;
  }
  void closeUnusedSideChats(qc, session, chat.id);
  return true;
}

/** One that was never used gives way to the next, because it does not know what was said since. */
async function closeUnusedSideChats(qc: QueryClient, session: Session, except: string) {
  const unsent = (id: string) => useDrafts.getState().has(id);
  for (const tab of usePanelStore.getState().panels[session.id]?.tabs ?? []) {
    if (tab.kind !== 'side' || tab.starting || tab.id === except || unsent(tab.id)) continue;
    // The backend knows first of a message.
    const chat = await api.sessionGet(tab.id).catch(() => undefined);
    if (chat && !chat.title && !unsent(chat.id)) void closeSideChat(qc, session, chat);
  }
}

/** Takes a passage to the side chat on view while that is unused and knows the latest messages, else to a new one. */
export function askAside(qc: QueryClient, session: Session, citation: Omit<Citation, 'id'>) {
  const active = tabOnView(usePanelStore.getState().panels[session.id]);
  const chat = active && panelShows(useUiStore.getState()) ? qc.getQueryData<Session>(qk.session(active)) : undefined;
  if (chat && !chat.title && chat.created_at > session.updated_at) addComposerCitation(chat.id, citation);
  else void openSideChat(qc, session, { citations: [{ ...citation, id: crypto.randomUUID() }] });
}

/** Closes a side chat and ends its agent. Undo brings it back, or opens a new one with the message that was not sent. */
export async function closeSideChat(qc: QueryClient, session: Session, chat: Session) {
  // shortcut: the message stays in memory for Undo, as in discardDraft.
  const draft = useDrafts.getState().get(chat.id);
  usePanelStore.getState().close(session.id, chat.id);
  if (chat.title || draft) {
    toast(chat.title ? t('Closed the side chat “{title}”.', { title: chat.title }) : t('Closed the side chat.'), 'info', { label: t('Undo'), run: () => {
      if (chat.title) usePanelStore.getState().openSideChat(session.id, { kind: 'side', id: chat.id });
      else void openSideChat(qc, session, draft);
    } });
  }
  try {
    await api.sessionClose(chat.id);
  } catch (error) {
    showError(error);
  } finally {
    void qc.invalidateQueries({ queryKey: qk.allSessions });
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

/** The agents that run in a project, also those that wait for the next message. Closing the project stops them. */
export async function projectAgentCount(qc: QueryClient, projectId: string) {
  const sessions = (await Promise.all([qc.fetchQuery(sessionListQuery), qc.fetchQuery(sideChatsQuery)])).flat();
  const { statuses } = useUiStore.getState();
  return sessions.filter(({ id, project_id, status }) => project_id === projectId && !['done', 'error'].includes(statuses[id]?.state ?? status)).length;
}

export function agentsWillStop(count: number) {
  if (!count) return '';
  return count === 1 ? t(' 1 agent still runs and will be stopped.') : t(' {count} agents still run and will be stopped.', { count });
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
