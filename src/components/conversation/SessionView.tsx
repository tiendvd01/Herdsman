// Keep streaming after the tab is first shown, until its panel is removed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { motion } from 'motion/react';
import { RotateCcw } from 'lucide-react';
import { api, errMsg } from '@/lib/api';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import type { OrchestrationWorker, Session, Workspace } from '@/lib/types';
import { selectSendingPrompt, useSessionStore, type PermissionReq } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { qk } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { useLiveStatus } from '@/components/layout/WorkspaceView';
import { ENGINE_LABEL } from '@/components/ui/engine-icon';
import { COLUMN, MessageList, type ConversationQuote } from './MessageList';
import { EmptySession } from './EmptySession';
import { SessionTasks } from './SessionTasks';
import { CoordinatorBar, WorkerStrip } from './WorkerStrip';
import { BranchPicker, BranchLabel } from '@/components/composer/BranchPicker';
import { Composer, setComposerQuote } from '@/components/composer/Composer';
import { QuestionCard, type UserQuestion } from '@/components/permission/QuestionCard';
import { PermissionCard } from '@/components/permission/PermissionCard';

/** Reads the transcript here, so SessionView does not render again for every agent event. */
function LiveSessionTasks({ session, workers, live }: { session: Session; workers?: OrchestrationWorker[]; live: boolean }) {
  const items = useSessionStore((s) => live ? s.sessions[session.id]?.items : undefined);
  return <SessionTasks session={session} workers={workers} items={items} />;
}

function RequestCard({ req, ...props }: { sessionId: string; req: PermissionReq; agentName: string; focusSessionId?: string }) {
  return req.tool === 'UserQuestion'
    ? <QuestionCard requestId={req.id} questions={req.input.questions as UserQuestion[]} {...props} />
    : <PermissionCard req={req} {...props} />;
}

export function SessionView({ session, ws, visible = true }: { session: Session; ws: Workspace; visible?: boolean }) {
  const reducedMotion = useReduceInterfaceMotion();
  const qc = useQueryClient();
  const view = useSessionStore(useShallow((s) => {
    const sessionView = s.sessions[session.id];
    if (!sessionView) return undefined;
    const { closed, error, items, loaded, mode, pending, promptQueue, streaming, syncError } = sessionView;
    return { closed, error, hasItems: items.length > 0, loaded, mode, pending, hasQueuedPrompts: !!promptQueue?.entries.length,
      hasStream: !!streaming, syncError };
  }));
  const sending = useSessionStore((s) => ws.deleted_at == null && !!selectSendingPrompt(s, session.id));
  const status = useLiveStatus(session);
  const stoppedByRestart = useUiStore((s) => s.statuses[session.id]?.kind === 'stopped_by_restart');
  const [opening, setOpening] = useState(true);
  const [resuming, setResuming] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [sendCount, setSendCount] = useState(0);
  const [edited, setEdited] = useState<{ seq: number; text: string; id: string }>();
  const [resending, setResending] = useState(false);
  const agentName = ENGINE_LABEL[session.engine] ?? 'Agent';
  const historyOnly = ws.deleted_at != null;

  const { data: workers } = useQuery({
    queryKey: qk.orchestrationWorkers(session.id),
    queryFn: () => api.orchestrationWorkers(session.id),
    enabled: visible,
    refetchInterval: (query) => query.state.data?.some((worker) => worker.finished_at === null) ? 3000 : false,
    retry: false,
  });

  const projectPath = qc.getQueryData<{ id: string; path: string }[]>(qk.projects)?.find((p) => p.id === ws.project_id)?.path;
  const branchScope = ws.work_dir && projectPath && ws.work_dir !== projectPath ? [ws.id] as const : [] as const;
  const watchCheckout = visible && !historyOnly && ws.dir_kind === 'project';
  const { data: checkout, refetch: refetchCheckout } = useQuery({
    queryKey: qk.projectCheckout(ws.project_id, ...branchScope),
    queryFn: () => api.projectCheckout(ws.project_id, ...branchScope),
    enabled: watchCheckout,
    refetchInterval: 5000,
  });
  useEffect(() => {
    if (!watchCheckout) return;
    const refresh = () => { void refetchCheckout(); };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [watchCheckout, refetchCheckout]);

  const branch = ws.dir_kind === 'project'
    ? checkout?.kind === 'branch' ? checkout.name : checkout ? 'Detached HEAD' : null
    : ws.worktree_removed ? null : ws.branch;

  useEffect(() => {
    let active = true;
    setOpening(true);
    useSessionStore.getState().reset(session.id);
    api.sessionOpen(session.id)
      .catch((e) => {
        if (active) toast(errMsg(e), 'error');
      })
      .finally(() => {
        if (active) setOpening(false);
      });
    return () => {
      active = false;
      api.sessionCloseView(session.id).catch(() => {});
      useSessionStore.getState().release(session.id); // free memory; reopening replays from the event log
    };
  }, [session.id, historyOnly, nonce]);

  const needsResume = !opening && !!view?.closed && (status === 'error' || status === 'done');
  const stoppedTitle = stoppedByRestart ? 'The agent stopped when hc restarted'
    : status === 'error' ? 'The agent stopped unexpectedly' : 'The agent is stopped';

  async function resumeAgent() {
    await api.sessionResume(session.id);
    qc.invalidateQueries({ queryKey: qk.sessions(ws.id) });
    setNonce((n) => n + 1);
  }

  async function resume() {
    setResuming(true);
    try {
      await resumeAgent();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setResuming(false);
    }
  }

  const isEmpty = view?.loaded && !view.hasItems && !view.hasStream && !workers?.length;
  const working = !historyOnly && !view?.closed && !view?.error && (status === 'working' || status === 'blocked');

  const canCompose = !historyOnly && !opening && !view?.error && (!view?.closed || needsResume);
  const forkRef = useRef<((throughSeq: number) => Promise<void>) | null>(null);
  const forkConversation = useCallback(async (throughSeq: number) => { await forkRef.current?.(throughSeq); }, []);
  const jumpToQuoteRef = useRef<((rowKey: string) => boolean) | null>(null);
  const quoteMessage = useCallback((quote: ConversationQuote) => setComposerQuote(session.id, quote), [session.id]);
  const jumpToQuote = useCallback((rowKey: string) => {
    if (!jumpToQuoteRef.current?.(rowKey)) toast('The quoted message is no longer in this conversation.', 'error');
  }, []);
  const canFork = canCompose && session.engine === 'claude' && !working && !view?.hasQueuedPrompts;
  const canEdit = session.engine !== 'echo' && canCompose && (needsResume || (!view?.closed && status === 'idle')) && !view?.syncError && !view?.hasQueuedPrompts;
  const editMessage = useCallback((text: string, seq: number) => setEdited({ text, seq, id: crypto.randomUUID() }), []);

  async function resend() {
    if (!edited?.text.trim() || resending || !canEdit) return;
    setResending(true);
    try {
      if (needsResume) await resumeAgent();
      await api.sessionEditPrompt(session.id, edited.seq, edited.text.trim(), edited.id);
      setEdited(undefined);
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      setResending(false);
    }
  }

  return (
    <motion.div
      data-slot="chat"
      className="relative isolate flex min-h-0 flex-1 flex-col"
      initial={reducedMotion ? false : { opacity: 0.75 }}
      animate={{ opacity: visible || reducedMotion ? 1 : 0.75 }}
      transition={interfaceTransition(reducedMotion || !visible)}
    >
      <CoordinatorBar sessionId={session.id} visible={visible} />
      {!view?.loaded && !view?.error && !sending ? (
        <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">{historyOnly ? 'Loading conversation…' : 'Connecting to agent…'}</div>
      ) : isEmpty && !working && !sending ? (
        <EmptySession />
      ) : (
        <MessageList key={session.id} sessionId={session.id} visible={visible} workspaceId={ws.id} workDir={ws.work_dir} working={working} agentName={agentName}
          sendCount={sendCount} workers={workers} onQuote={canCompose ? quoteMessage : undefined} jumpToQuoteRef={jumpToQuoteRef}
          onEditMessage={canEdit ? editMessage : undefined} onFork={canFork ? forkConversation : undefined} />
      )}
      {view?.syncError && !view.error ? (
        <div role="status" className={`${COLUMN} pb-2 text-sm text-muted-foreground`}>
          Conversation synchronization is incomplete. {view.syncError}
        </div>
      ) : null}
      {historyOnly && view?.error ? (
        <div role="status" className={`${COLUMN} pb-2 text-sm text-muted-foreground`}>
          Conversation synchronization is incomplete. {view.error}
        </div>
      ) : null}
      {!historyOnly && (view?.error || needsResume) ? (
        <div className={`${COLUMN} pb-2`}>
          <div role="status" className="flex items-start gap-3 rounded-lg border border-border bg-background py-3 pl-4 pr-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium">{view?.error ? 'Could not connect to the agent' : stoppedTitle}</span>
              <span className="text-xs text-muted-foreground">{view?.error ?? 'Resume to continue the conversation.'}</span>
            </div>
            <Button size="sm" variant="outline" onClick={resume} disabled={resuming}>
              <RotateCcw /> {resuming ? 'Resuming…' : 'Resume'}
            </Button>
          </div>
        </div>
      ) : null}
      {!view?.closed && !view?.error && !!view?.pending.length && (
        <div data-slot="session-requests" className="min-h-0 shrink overflow-y-auto">
          {view.pending.map((p) =>
            <RequestCard key={`${session.id}:${p.id}`} sessionId={session.id} req={p} agentName={agentName} />)}
        </div>
      )}
      {!historyOnly && !!workers?.length && (
        // One scroll area, so a low window can still reach both the requests and the controls.
        <div className="min-h-0 shrink overflow-y-auto">
          {workers.flatMap(({ title, worker_session_id: workerSession, pending }) => workerSession ? pending.map((p) =>
            <RequestCard key={`${workerSession}:${p.id}`} sessionId={workerSession} req={p} agentName={`Worker “${title}”`}
              focusSessionId={session.id} />) : [])}
          <WorkerStrip sessionId={session.id} workers={workers} />
        </div>
      )}
      {visible && !historyOnly && (
        <LiveSessionTasks key={`tasks:${session.id}`} session={session} workers={workers}
          live={!!view?.loaded && !view.closed && !view.error && !view.syncError} />
      )}
      <Dialog open={!!edited} onOpenChange={(open) => { if (!open && !resending) setEdited(undefined); }}>
        <DialogContent hideClose={resending}>
          <DialogHeader title="Edit message" description="Sending again replaces this message and the conversation that follows it. File changes are kept." />
          <form className="flex flex-col gap-4" onSubmit={(event) => {
            event.preventDefault();
            void resend();
          }}>
            <textarea
              aria-label="Message"
              className="min-h-24 resize-y rounded-md border border-input bg-background p-3 text-sm"
              disabled={resending}
              value={edited?.text ?? ''}
              onChange={(event) => setEdited((current) => current && { ...current, text: event.target.value })}
            />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={resending} onClick={() => setEdited(undefined)}>Cancel</Button>
              <Button type="submit" disabled={!canEdit || resending || !edited?.text.trim()}>
                {resending ? 'Resending…' : 'Resend'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {!historyOnly && <Composer
        session={session}
        visible={visible}
        forkRef={forkRef}
        onJumpToQuote={jumpToQuote}
        projectId={ws.project_id}
        status={status}
        mode={view?.mode ?? session.permission_mode}
        disabled={!canCompose}
        onNeedResume={needsResume ? resume : undefined}
        onSend={() => setSendCount((count) => count + 1)}
        agentName={agentName}
        firstPrompt={!!isEmpty}
        branch={branch && (ws.dir_kind === 'project'
          ? <BranchPicker projectId={ws.project_id} workspaceId={branchScope[0]} workDir={ws.work_dir} label={branch} current={checkout?.kind === 'branch' ? checkout.name : undefined} />
          : <BranchLabel label={branch} />)}
      />}
    </motion.div>
  );
}
