// Keeps streaming while it is mounted, also when another session is on view.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { motion } from 'motion/react';
import { Folder as FolderIcon, GitBranch, RotateCcw } from 'lucide-react';
import { askAside, listSession, noteDown, openTerminal } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { changedAgent, hasSideChats, sessionPlace, useLiveStatus } from '@/lib/sessions';
import type { Folder, Session, UserQuestion } from '@/lib/types';
import { useDetailsBeside } from '@/lib/useLayoutWidths';
import { cn } from '@/lib/utils';
import { ENGINE_LABEL, isOn, TURN_ON, useProvider, useProviderStore } from '@/stores/useProviderStore';
import { agentView, selectSendingPrompt, useSessionStore, type PermissionReq } from '@/stores/useSessionStore';
import { isAsleep, useUiStore } from '@/stores/useUiStore';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useProjects, useWorktrees, workersQuery } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { PlaceLabel } from '@/components/session/PlacePicker';
import { engineStart, STARTING, WakeSteps } from '@/components/session/StartSteps';
import { COLUMN, MessageList, type CiteMessage } from './MessageList';
import { OverMessages } from './MessageScroller';
import { CitationCard } from './CitationCard';
import { RunCommand } from './CodeBlock';
import { SessionFolder } from './fileLinks';
import { readCitations, SIDE_CHAT, withCitations, type Citation } from '@/lib/citations';
import { EmptySession } from './EmptySession';
import { BackgroundCommands } from './SessionTasks';
import { SetupStrip } from './SetupStrip';
import { StuckWorkers } from './ActiveWorkers';
import { WaitingSideChats } from './WaitingSideChats';
import { addComposerCitation, Composer } from '@/components/composer/Composer';
import { isForMessageBox, useOpenQuestions } from '@/components/permission/openQuestion';
import { QuestionCard } from '@/components/permission/QuestionCard';
import { PermissionCard } from '@/components/permission/PermissionCard';
import { t, translated } from '@/lib/i18n';

function RequestCard({ req, keys, ...props }: { sessionId: string; req: PermissionReq; agentName: string; focusSessionId?: string; keys: boolean }) {
  return req.tool === 'UserQuestion'
    ? <QuestionCard requestId={req.id} questions={req.input.questions as UserQuestion[]} {...props} />
    : <PermissionCard req={req} keys={keys} {...props} />;
}

export function SessionView({ session, visible = true, beside, first, onFirst }: {
  session: Session;
  visible?: boolean;
  /** For a worker in the side panel: the session beside it, which started it. */
  beside?: string;
  /** What a side chat does that has just been opened. See `SideTab`. */
  first?: 'start' | 'send';
  onFirst?: () => void;
}) {
  const reducedMotion = useReduceInterfaceMotion();
  const qc = useQueryClient();
  const view = useSessionStore(useShallow((s) => {
    const sessionView = s.sessions[session.id];
    if (!sessionView) return undefined;
    const { closed, error, items, loaded, pending, promptQueue, streaming, syncError } = sessionView;
    return { closed, error, hasItems: items.length > 0, loaded, mode: agentView(s, session)?.mode, pending, hasQueuedPrompts: !!promptQueue?.entries.length,
      hasStream: !!streaming, syncError };
  }));
  const sending = useSessionStore((s) => selectSendingPrompt(s, session.id));
  // The session beside a worker asks for it, unless the panel lies over that session.
  const askedBeside = useUiStore((s) => !!beside && !s.panelMaximized);
  const answering = !!useOpenQuestions(session.id)?.some((question) => !askedBeside || !('tool' in question));
  const status = useLiveStatus(session);
  const stoppedByRestart = useUiStore((s) => s.statuses[session.id]?.kind === 'stopped_by_restart');
  // A message wakes a sleeping or a settled session, so neither says that its agent stopped.
  const asleep = useUiStore((s) => isAsleep(session, s.statuses[session.id]));
  const quiet = asleep || !session.listed;
  const wakeSteps = useUiStore((s) => s.waking[session.id]);
  const wakeFailed = Object.values(wakeSteps ?? {}).some((step) => step?.state === 'failed');
  const [opening, setOpening] = useState(true);
  const [resuming, setResuming] = useState(false);
  /** Set while a sleeping agent starts again, which one line says instead of its steps. */
  const [wakeLabel, setWakeLabel] = useState<string>();
  const [nonce, setNonce] = useState(0);
  const [sendCount, setSendCount] = useState(0);
  const [edited, setEdited] = useState<{ seq: number; text: string; citations: Citation[]; id: string }>();
  const [resending, setResending] = useState(false);
  const agentName = ENGINE_LABEL[session.engine] ?? t('Agent');
  const provider = useProvider(session.provider_id, session.engine);
  const pickProvider = useProviderStore((s) => s.providers.some(isOn)) ? t('Pick a model of another provider to continue the conversation.') : t(TURN_ON);
  const folderGone = session.folder_missing;
  const projectGone = useProjects().data?.find(({ id }) => id === session.project_id)?.missing;
  const cannotContinue = folderGone && !!projectGone;
  const { data: worktrees } = useWorktrees(session.worktree ? session.project_id : null);
  const restores = useQuery({
    // Below the sessions, so that it is read again when the window gets the focus.
    queryKey: [...qk.allSessions, 'restores-worktree', session.id],
    queryFn: () => api.sessionRestoresWorktree(session.id),
    enabled: visible && folderGone && session.worktree && !cannotContinue,
    networkMode: 'always',
    gcTime: 0,
  });

  const { data: workers } = useQuery({ ...workersQuery(session.id), enabled: visible });

  // A side chat shows neither the place nor the setup of the folder, which its session shows.
  const { side_of: sideOf } = session;
  const panelView = beside ?? sideOf ?? session.id;
  // Then the setup is in the details. A side chat keeps its own, because the details are those of its session.
  const inDetails = useDetailsBeside() && !sideOf && !beside;

  useEffect(() => {
    let active = true;
    const shown = useSessionStore.getState().sessions[session.id];
    // When its agent starts again, the conversation stays, and only what is new comes in.
    if (shown?.loaded && !shown.error && !shown.syncError) {
      useSessionStore.getState().applyEvents(session.id, [], { synced: true });
    } else {
      setOpening(true);
      useSessionStore.getState().reset(session.id);
    }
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
    };
  }, [session.id, session.listed, nonce]);
  // Frees the memory. Opening the session again replays its log.
  useEffect(() => () => useSessionStore.getState().release(session.id), [session.id]);

  const busy = status === 'working' || status === 'blocked';
  const over = status === 'error' || status === 'done';
  const stopped = !opening && !!view?.closed && over;
  // Nobody can start the agent of a provider that was removed, but the session can go on with another one.
  const orphaned = stopped && provider.removed && !cannotContinue;
  // A view of a removed provider that failed, for example on an agent of another account, is left like an ended one.
  const leaves = provider.removed && !!view?.error;
  // An agent that still runs in a folder that is gone starts again with the next message, where the notice says.
  const moves = !opening && !view?.closed && folderGone && !busy;
  const needsResume = (stopped || moves) && !cannotContinue && !orphaned;
  const notice = view?.error ? {
    title: session.listed ? t('Could not connect to the agent') : t('Could not load the whole conversation'), text: translated(view.error), failed: true,
  } : orphaned ? { title: t('{name} was removed', { name: provider.name }), text: pickProvider } : folderGone && restores.data ? {
    title: t('The worktree of this thread was deleted'), text: t('It is made again from {data} when you continue.', { data: restores.data }),
  } : folderGone ? {
    title: t('The folder of this thread no longer exists'),
    text: cannotContinue ? t('The thread cannot continue without the project folder.')
      : restores.isLoading ? t('Checking where the thread can continue…') : t('The thread continues in the project folder.'),
  } : stopped && !quiet ? {
    title: stoppedByRestart ? t('The agent stopped when hc restarted')
      : status === 'error' ? t('The agent stopped unexpectedly') : t('The agent is stopped'),
    text: t('Resume to continue the conversation.'), failed: status === 'error' && !stoppedByRestart,
  } : undefined;

  /** For an agent that starts while the view is closed. A session that was not listed opens again when it is. */
  const reopen = () => { if (session.listed) setNonce((n) => n + 1); };

  async function resumeAgent() {
    await listSession(qc, await api.sessionResume(session.id));
    reopen();
  }

  const waking = useRef<Promise<void> | null>(null);
  /** One start for all who need the agent. The error reaches them, so that a message that needed it stays in the box. */
  function resume() {
    waking.current ??= (async () => {
      useUiStore.getState().setWakeStep(session.id);
      setWakeLabel(asleep && !folderGone ? `${engineStart(session)}…` : undefined);
      setResuming(true);
      try {
        await resumeAgent();
      } catch (error) {
        setWakeLabel(undefined);
        throw error;
      } finally {
        setResuming(false);
        waking.current = null;
      }
    })();
    return waking.current;
  }

  // The agent of a new side chat sleeps, and only now the view knows that.
  const doesFirst = visible && needsResume ? first : undefined;
  useEffect(() => {
    if (!doesFirst) return;
    onFirst?.();
    if (doesFirst === 'start') resume().catch((error) => toast(errMsg(error), 'error'));
  }, [doesFirst]);

  const requests = view && !view.closed && !view.error ? view.pending.filter((p) => !isForMessageBox(p)) : [];
  /** The card on top, which the keys for Allow and Deny answer. */
  const topRequest = requests[0] ?? workers?.find(({ worker_session_id: workerSession, pending }) => workerSession && pending.length)?.pending[0];

  const isEmpty = view?.loaded && !view.hasItems && !view.hasStream && !workers?.length;
  const working = busy && !view?.closed && !view?.error;
  const awake = working || (!resuming && !sending && !!view && !view.closed);
  useEffect(() => { if (awake) setWakeLabel(undefined); }, [awake]);
  const steps = sending && 'steps' in sending ? sending.steps : undefined;
  const label = wakeLabel ?? (steps && !view?.hasItems ? t(STARTING) : undefined);
  // A message that waits for a compaction is not in the conversation yet, but its agent starts too.
  const starts = useMemo(() => label && (sending || (resuming && wakeLabel)) ? { label, steps } : undefined, [sending, resuming, wakeLabel, label, steps]);
  // The status of the agent follows its message a moment later, and the line must not go in between.
  const [held, setHeld] = useState(starts);
  useEffect(() => {
    if (starts) return setHeld(starts);
    const timer = setTimeout(() => setHeld(undefined), 1000);
    return () => clearTimeout(timer);
  }, [starts]);
  // Codex has a steered message at once.
  const takesBack = !!sending && ('waits' in sending && !!sending.waits || sending.source === 'steer' && session.engine === 'claude');
  const cancelSending = useCallback(async (messageId: string) => {
    try {
      await api.sessionPromptQueue(session.id, { kind: 'cancel', message_id: messageId });
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }, [session.id]);
  const startLine = working || wakeFailed ? undefined : starts ?? held;

  const switching = useIsMutating({ mutationKey: qk.switchAgent(session.id) }) > 0;
  const canCompose = !!wakeLabel || !opening && !switching && !view?.error && (needsResume || (!view?.closed && !cannotContinue));
  const forkRef = useRef<((throughSeq: number) => Promise<void>) | null>(null);
  const forkConversation = useCallback(async (throughSeq: number) => { await forkRef.current?.(throughSeq); }, []);
  const jumpToCitationRef = useRef<((source: string, text: string) => boolean) | null>(null);
  const cite = useCallback<CiteMessage>((citation, options) => addComposerCitation(session.id, citation, options), [session.id]);
  const askBeside = useCallback((citation: Omit<Citation, 'id'>) => askAside(qc, session, citation), [qc, session]);
  const note = useCallback((passage: string, message?: string) => void noteDown(qc, passage, message), [qc]);
  const addToChat = useCallback((text: string) => {
    if (!sideOf) return;
    addComposerCitation(sideOf, { author: SIDE_CHAT, text });
    // The message box can lie under the side panel.
    useUiStore.getState().setPanelMaximized(false);
  }, [sideOf]);
  const jumpToCitation = useCallback(({ source, text }: Citation) => {
    if (!source || !jumpToCitationRef.current?.(source, text)) toast(t('The cited message is no longer in this conversation.'), 'error');
  }, []);
  const folder = useMemo<Folder>(() => ({ projectId: session.project_id, sessionId: beside ? session.id : panelView, path: session.work_dir }),
    [beside, session.id, panelView, session.project_id, session.work_dir]);
  const starting = useRef(false);
  const runCommand = useCallback(async (command: string) => {
    // A double click must not run it twice.
    if (starting.current) return;
    starting.current = true;
    try {
      await openTerminal(qc, folder, await api.folderCommandRun(folder, command));
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      starting.current = false;
    }
  }, [qc, folder]);
  const canFork = canCompose && !resending && session.engine === 'claude' && !changedAgent(session) && !working && !view?.hasQueuedPrompts;
  const canEdit = session.engine !== 'echo' && canCompose && !resending && (needsResume || (!view?.closed && status === 'idle')) && !view?.syncError && !view?.hasQueuedPrompts;
  const editMessage = useCallback((message: string, seq: number) => {
    const { text, citations } = readCitations(message);
    setEdited({ text, citations, seq, id: crypto.randomUUID() });
  }, []);
  const editedMessage = edited && (!!edited.text.trim() || edited.citations.length > 0);

  async function resend() {
    if (!edited || !editedMessage || !canEdit) return;
    const { id, seq } = edited;
    const text = withCitations(edited.text.trim(), edited.citations);
    const shown = () => useSessionStore.getState().sessions[session.id];
    const { startSendingPrompt, finishSendingPrompt } = useSessionStore.getState();
    const original = shown()?.items.find((item) => item.kind === 'user' && item.seq === seq);
    startSendingPrompt(session.id, { id, text, attachments: original?.kind === 'user' ? original.images : [], replaces: seq });
    setSendCount((count) => count + 1);
    // This closes the dialog. It keeps the text, and opens again with it when the message could not be sent.
    setResending(true);
    try {
      if (needsResume) await resume();
      await api.sessionEditPrompt(session.id, seq, text, id);
      setEdited(undefined);
      // Otherwise the message itself ends it, so that the old conversation does not show again until then.
      if (!shown() || shown()?.submissions[id]?.status === 'accepted') finishSendingPrompt(session.id, id);
    } catch (error) {
      finishSendingPrompt(session.id, id);
      if (shown()?.submissions[id]?.status === 'accepted') setEdited(undefined);
      toast(errMsg(error), 'error');
    } finally {
      setResending(false);
    }
  }

  return (
    <motion.div
      data-slot="chat"
      className="relative isolate flex min-h-0 flex-1 flex-col"
      // A new thread takes over from the chat that sent its first message, which looks the same.
      initial={reducedMotion || sending ? false : { opacity: 0.75 }}
      animate={{ opacity: visible || reducedMotion ? 1 : 0.75 }}
      transition={interfaceTransition(reducedMotion || !visible)}
    >
      {!view?.loaded && !view?.error && !sending ? (
        <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">
          {/* Most conversations are there sooner, and then no text flashes up. */}
          <span className="appear [animation-delay:400ms]">{quiet ? t('Loading conversation…') : t('Connecting to agent…')}</span>
        </div>
      ) : isEmpty && !working && !sending ? (
        <EmptySession sideChat={!!sideOf} />
      ) : (
        <SessionFolder.Provider value={folderGone ? null : folder}>
          <RunCommand.Provider value={folderGone || beside ? null : runCommand}>
            <MessageList key={session.id} sessionId={session.id} panelView={panelView} visible={visible} besideDetails={inDetails} projectId={session.project_id} provider={session.provider_id} workDir={session.work_dir} working={working} agentName={agentName}
              background={visible ? (idle) => <BackgroundCommands session={session} view={panelView} idle={idle} /> : undefined} starting={startLine} onCancelSending={takesBack ? cancelSending : undefined}
              sendCount={sendCount} workers={workers} onCite={canCompose && !answering ? cite : undefined} jumpToCitationRef={jumpToCitationRef}
              onAsk={hasSideChats(session) && !beside ? askBeside : undefined} onAddToChat={sideOf ? addToChat : undefined} onNote={note}
              onEditMessage={canEdit ? editMessage : undefined} onFork={canFork ? forkConversation : undefined} />
          </RunCommand.Provider>
        </SessionFolder.Provider>
      )}
      <OverMessages>
        {view?.syncError && !view.error ? (
          <div className={`${COLUMN} pb-2`}>
            <div role="status" className="glass rounded-2xl px-4 py-2 text-xs break-words text-muted-foreground">
              {t('Conversation synchronization is incomplete. {syncError}', { syncError: translated(view.syncError) })}
            </div>
          </div>
        ) : null}
        {notice ? (
          <div className={`${COLUMN} pb-2`}>
            <div role="status" className="glass rounded-3xl appear">
              <div className={cn('flex items-center gap-3 rounded-[inherit] px-4 py-3', notice.failed && 'bg-failed/15')}>
                {notice.failed && <StatusDot status="error" label="" className="size-6 self-start" />}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-semibold">{notice.title}</span>
                  <span className="text-xs break-words text-muted-foreground">{notice.text}</span>
                </div>
                {(view?.error || (needsResume && !quiet)) && !orphaned && (
                  <Button size="sm" variant="outline" onClick={() => resume().catch((e) => toast(errMsg(e), 'error'))} disabled={resuming || switching}>
                    <RotateCcw /> {resuming ? t('Resuming…') : t('Resume')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        ) : null}
        {/* The agent of an empty side chat starts while the user writes. */}
        {wakeSteps && ((resuming && !wakeLabel && (!sideOf || sending)) || wakeFailed) && (
          <div className={`${COLUMN} pb-2`}><div className="glass rounded-3xl px-4 py-3"><WakeSteps session={session} steps={wakeSteps} /></div></div>
        )}
        {!sideOf && !inDetails && <SetupStrip session={session} visible={visible} />}
        {requests.length > 0 && !askedBeside && (
          <div data-slot="session-requests" className="min-h-0 shrink overflow-y-auto">
            {requests.map((p) =>
              <RequestCard key={`${session.id}:${p.id}`} sessionId={session.id} req={p} agentName={agentName} keys={visible && p === topRequest} />)}
          </div>
        )}
        {!!workers?.length && (
          <div className="min-h-0 shrink overflow-y-auto">
            {workers.flatMap(({ title, worker_session_id: workerSession, pending }) => workerSession ? pending.map((p) =>
              <RequestCard key={`${workerSession}:${p.id}`} sessionId={workerSession} req={p} agentName={t('Worker “{title}”', { title })}
                focusSessionId={session.id} keys={visible && p === topRequest} />) : [])}
          </div>
        )}
        {visible && !sideOf && !beside && <>
          {workers && <StuckWorkers sessionId={session.id} workers={workers} />}
          <WaitingSideChats sessionId={session.id} />
        </>}
        <Composer
          session={session}
          visible={visible}
          forkRef={forkRef}
          onJumpToCitation={jumpToCitation}
          status={status}
          mode={view?.mode ?? session.permission_mode}
          disabled={!canCompose}
          unavailable={cannotContinue ? t('The project folder no longer exists.') : switching ? t('Changing the agent…') : orphaned ? pickProvider : undefined}
          onNeedResume={needsResume ? resume : undefined}
          // Until the conversation is loaded, only the status tells that the agent does not run.
          ended={leaves || ((stopped || (over && !view?.loaded)) && !asleep)}
          onSwitched={((stopped && !view?.error && !asleep) || leaves) && !cannotContinue && !switching && !resuming ? reopen : undefined}
          onSend={() => setSendCount((count) => count + 1)}
          sendNow={doesFirst === 'send' && canCompose}
          resending={resending}
          askedBeside={askedBeside}
          agentName={agentName}
          place={!sideOf && !folderGone && <PlaceLabel icon={session.worktree ? GitBranch : FolderIcon} label={sessionPlace(session, worktrees)} />}
        />
      </OverMessages>
      <Dialog open={visible && !!edited && !resending} onOpenChange={(open) => { if (!open) setEdited(undefined); }}>
        <DialogContent>
          <DialogHeader title={t('Edit message')} description={t('Sending again replaces this message and the conversation that follows it. File changes are kept.')} />
          <form className="flex flex-col gap-4" onSubmit={(event) => {
            event.preventDefault();
            void resend();
          }}>
            {!!edited?.citations.length && (
              <ul aria-label={t('Citations')} className="flex flex-col gap-1.5">
                {edited.citations.map((citation) => (
                  <li key={citation.id} className="flex flex-col gap-0.5 text-sm">
                    <CitationCard citation={citation} />
                    {citation.comment && <span className="whitespace-pre-wrap">{citation.comment}</span>}
                  </li>
                ))}
              </ul>
            )}
            <textarea
              aria-label={t('Message')}
              className="min-h-24 resize-y rounded-xl bg-code p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={edited?.text ?? ''}
              onChange={(event) => setEdited((current) => current && { ...current, text: event.target.value })}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEdited(undefined)}>{t('Cancel')}</Button>
              <Button type="submit" disabled={!canEdit || !editedMessage}>{t('Resend')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}
