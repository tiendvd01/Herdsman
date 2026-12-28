// Bridges events from the Rust backend into stores/query cache, plus OS notifications.
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useQueryClient } from '@tanstack/react-query';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import contract from '../../sidecar/src/runtime-contract.json';
import { runtimeContract } from '../../sidecar/src/runtime-contract.mjs';
import { toast } from '@/components/ui/toast';
import { loadProviders } from '@/stores/useProviderStore';
import { tabOnView, usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { panelShows, useUiStore, type StartStep, type StepState, type WakeStep } from '@/stores/useUiStore';
import { openSession } from './actions';
import { api } from './api';
import { IS_MAC } from './platform';
import { qk, sessionListQuery } from './queries';
import { folderName, sessionFolder, sessionPlace } from './sessions';
import type { AgentEvent, Session, SessionStatus } from './types';
import { t, translated, type Text } from '@/lib/i18n';

const { eventDisposition } = runtimeContract(contract);

const NOTIFY: Partial<Record<SessionStatus, Text>> = {
  blocked: 'Agent needs your input',
  error: 'Agent hit an error',
};

const notifiedTurns = new Map<string, number>();

interface Completion {
  seq: number;
  ts: number;
  title: string | null;
}

async function completionTitle(sessionId: string, title?: string | null) {
  if (title?.trim()) return title;
  // Allow the backend's five-second title watcher to pick up a newly saved name.
  for (let attempt = 0; attempt <= 6; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1000));
    const session = await api.sessionGet(sessionId).catch(() => null);
    if (session?.title?.trim()) return session.title;
  }
  return t('Thread');
}

/** Whether the user sees this session: in the centre, or as a side chat in the side panel. */
function isOnView(id: string) {
  const ui = useUiStore.getState();
  const session = ui.screen === 'projects' && !ui.settingsOpen && ui.projectId ? ui.sessionByProject[ui.projectId] : undefined;
  return !!session && (session === id || (panelShows(ui) && tabOnView(usePanelStore.getState().panels[session]) === id));
}

let notifyReady: Promise<boolean> | null = null;
async function notify(title: string, body: string, sound?: string, sessionId?: string) {
  // The plugin's macOS path uses the retired NSUserNotificationCenter and fails silently.
  if (IS_MAC && await api.notify(title, body, !!sound, sessionId).catch(() => false)) return;
  notifyReady ??= (async () => (await isPermissionGranted()) || (await requestPermission()) === 'granted')()
    .finally(() => { notifyReady = null; });
  if (await notifyReady) sendNotification({ title, body, ...(sound ? { sound } : {}) });
}

export function useBackendEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    const refreshWorktrees = () => void qc.invalidateQueries({ queryKey: qk.allWorktrees });
    const refreshSessions = () => {
      void qc.invalidateQueries({ queryKey: qk.allSessions });
      refreshWorktrees();
    };
    // Branches are switched and worktrees deleted outside the app too.
    window.addEventListener('focus', refreshSessions);
    const offs = [
      listen<{
        session_id: string;
        events: AgentEvent[];
        delivery_id?: string;
        closed?: boolean;
        error?: { message: string };
        sync_error?: string;
        synced?: boolean;
        clear_streaming?: boolean;
      }>('session:events', (e) => {
        const { session_id, events, delivery_id, closed, error, sync_error, synced, clear_streaming } = e.payload;
        const store = useSessionStore.getState();
        if (typeof session_id !== 'string' || !session_id
            || (delivery_id !== undefined && (typeof delivery_id !== 'string' || !store.sessions[session_id]))) return;
        const verified: AgentEvent[] = [];
        const invalidMessage = t('The agent sent an invalid message. Reconnect or restart the agent.');
        let contractError = Array.isArray(events) ? undefined : invalidMessage;
        for (const event of Array.isArray(events) ? events : []) {
          const disposition = eventDisposition(event);
          if (disposition === 'invalid' || disposition === 'unsupported') {
            contractError = disposition === 'unsupported'
              ? t('This thread contains an unsupported required update. Update Herdsman to continue.')
              : invalidMessage;
            break;
          }
          verified.push(disposition === 'optional'
            ? { type: 'history_checkpoint', seq: event.seq, ts: event.ts }
            : event);
        }
        const appliedSeq = store.applyEvents(session_id, verified, {
          closed, error: error?.message, sequenced: delivery_id !== undefined,
          syncError: contractError ?? sync_error, synced: synced && !contractError, clearStreaming: clear_streaming,
        });
        if (delivery_id) void api.sessionAckEvents(session_id, delivery_id, appliedSeq).catch(console.error);
      }),
      listen<{ session_id: string; project_id: string; state: SessionStatus; kind?: string | null; completion?: Completion; completion_seq?: number; completion_ts?: number }>('status:changed', (e) => {
        const { session_id, project_id, state, kind, completion, completion_seq, completion_ts } = e.payload;
        const ui = useUiStore.getState();
        const prev = ui.statuses[session_id]?.state;
        // Codex can go on working after a question.
        const asks = kind === 'question' && ui.statuses[session_id]?.kind !== 'question';
        const seq = completion?.seq ?? completion_seq;
        const ts = completion?.ts ?? completion_ts;
        ui.setStatus(session_id, { state, kind, project_id, completionSeq: seq, completionTs: ts });
        qc.invalidateQueries({ queryKey: qk.allSessions });
        // The agent can have checked out another branch in its turn.
        if (prev === 'working' && state !== 'working' && state !== 'blocked') refreshWorktrees();
        // The session can be a worker whose requests show in its coordinator session.
        if ((prev === 'blocked') !== (state === 'blocked')) qc.invalidateQueries({ queryKey: qk.orchestration });
        const sessionTitle = () => qc.fetchQuery({
          queryKey: ['session', session_id],
          queryFn: () => api.sessionGet(session_id),
          retry: false,
        }).then((session) => session.title ?? t('Thread'), () => t('Thread'));
        if (
          (state === 'idle' || kind === 'turn_complete') && seq !== undefined && ts !== undefined && ts >= performance.timeOrigin
          && seq > (notifiedTurns.get(session_id) ?? 0)
        ) {
          notifiedTurns.set(session_id, seq);
          if (ui.completionNotifications) {
            const sound = ui.completionSound ? (IS_MAC ? 'Tink' : 'message-new-instant') : undefined;
            void completionTitle(session_id, completion?.title)
              .then((title) => notify(t('Agent finished'), title, sound, session_id)).catch(console.error);
          }
        }
        const title = asks ? t('Agent has a question')
          : state === 'error' && kind === 'stopped_by_restart' ? t('Agent stopped when hc restarted') : NOTIFY[state] && t(NOTIFY[state]);
        if (title && (asks || prev !== state) && (!document.hasFocus() || !isOnView(session_id))) {
          void sessionTitle().then((body) => notify(title, body, undefined, session_id)).catch(console.error);
        }
      }),
      listen<{ session_id?: string; issue_thread?: string; pull_thread?: string }>('notification:open', (e) => {
        const { session_id: sessionId, issue_thread: issueThread, pull_thread: pullThread } = e.payload ?? {};
        const ui = useUiStore.getState();
        if (issueThread) {
          ui.setIssueToOpen(issueThread);
          ui.setScreen('issue-mentions');
        }
        if (pullThread) {
          ui.setPullToOpen(pullThread);
          ui.setScreen('pull-requests');
        }
        if (typeof sessionId !== 'string' || !sessionId) return;
        void api.sessionGet(sessionId).then((session) => openSession(qc, session)).catch(console.error);
      }),
      listen('sessions:changed', refreshSessions),
      listen<{ branch: string; reason: 'merged' | 'unused' }>('worktree:deleted', ({ payload: { branch, reason } }) => {
        const text = reason === 'merged' ? t('Deleted the worktree of {branch}, because its pull request is merged. The branch stays.', { branch })
          : t('Deleted the worktree of {branch}, because no thread used it for a while. The branch stays.', { branch });
        toast(text);
        // It is mostly deleted while nobody looks, and the toast goes after some seconds.
        if (!document.hasFocus()) void notify(t('Worktree deleted'), text).catch(console.error);
      }),
      listen<{ id: string | null; step: StartStep | WakeStep } & StepState>('session:starting', ({ payload: { id, step, state, detail } }) => {
        const ui = useUiStore.getState();
        const chat = id ? ui.newSessions[id] : undefined;
        if (id && chat?.startedAt) ui.setNewSession(id, { steps: { ...chat.steps, [step]: { state, detail } } });
        // Otherwise the ID names a session whose agent starts again.
        else if (id && step !== 'name' && step !== 'fetch' && step !== 'worktree') ui.setWakeStep(id, step, { state, detail });
        // The chat gives way to the session soon after.
        if (state === 'warning') toast(translated(detail));
      }),
      listen<{ folder: string; name: string; error: string; address?: string }>('setup:failed', ({ payload }) => {
        const { folder, name, error, address } = payload;
        const tell = (session?: Session) => toast(
          t('“{name}” failed in {place}. {error}', { name, place: session ? sessionPlace(session) : folderName(folder), error: translated(error) }), 'error',
          session && address ? { label: t('Show terminal'), run: () => {
            usePanelStore.getState().showTerminal(sessionFolder(session), address);
            void openSession(qc, session).catch(console.error);
          } } : undefined,
        );
        void qc.fetchQuery(sessionListQuery).then((sessions) => tell(sessions.find(({ work_dir }) => work_dir === folder)), () => tell());
      }),
      listen('orchestration:changed', () => qc.invalidateQueries({ queryKey: qk.orchestration })),
      listen('hc:connection', () => {
        qc.invalidateQueries({ queryKey: qk.orchestration });
        qc.invalidateQueries({ queryKey: qk.appInfo });
        qc.invalidateQueries({ queryKey: qk.allFolderTerminals });
      }),
      listen<{ folder: string }>('terminals:changed', ({ payload }) =>
        qc.invalidateQueries({ queryKey: qk.folderTerminals(payload.folder) })),

      listen('agents:changed', () => qc.invalidateQueries({ queryKey: ['agentTree'] })),
      listen('providers:changed', () => {
        void loadProviders().catch(console.error);
        // A picker asks again when it is opened. Until then no CLI has to start for each click in the settings.
        void qc.invalidateQueries({ queryKey: ['model-catalog'], refetchType: 'none' });
      }),
    ];
    return () => {
      window.removeEventListener('focus', refreshSessions);
      offs.forEach((p) => p.then((off) => off()));
    };
  }, [qc]);
}
