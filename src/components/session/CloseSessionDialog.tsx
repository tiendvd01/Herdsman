// Asks before a session is settled whose agent runs, or that is the last one in its worktree, and before one is deleted.
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { terminalName } from '@/components/terminal/TerminalPanel';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/ui/toast';
import { activeSessions, closeSession, focusNewSession, sideChatsOf } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk, useProjectSettings, useSessionList, useWorktrees } from '@/lib/queries';
import { isLastInWorktree, sessionFolder, sessionPlace, sessionTitle, useLiveStatus } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

export function CloseSessionDialog() {
  const closing = useUiStore((s) => s.closeRequest);
  const deleting = useUiStore((s) => s.deleteRequest);
  const session = deleting ?? closing;
  return session && <Question key={session.id} session={session} deleting={!!deleting} />;
}

function Question({ session, deleting }: { session: Session; deleting: boolean }) {
  const { id, project_id, work_dir } = session;
  const qc = useQueryClient();
  const invoker = useRef(document.activeElement);
  const state = useLiveStatus(session);
  const names = useUiStore((s) => s.terminalNames);
  const { data: sessions = [] } = useSessionList();
  const { data: worktrees } = useWorktrees(project_id);
  const { data: settings } = useProjectSettings(project_id);
  const [chosen, setChosen] = useState<boolean>();
  const checked = chosen ?? settings?.delete_on_close ?? false;
  const last = isLastInWorktree(session, sessions);
  const deleteWorktree = last && checked;
  const terminals = useQuery({
    queryKey: qk.folderTerminals(work_dir), queryFn: () => api.folderTerminalList(sessionFolder(session)), enabled: last,
  });
  const dirty = useQuery({ queryKey: ['worktree-dirty', id], queryFn: () => api.worktreeDirtyFiles(id), enabled: deleteWorktree, gcTime: 0, retry: false });
  const active = state === 'working' || state === 'blocked';
  const activeAside = activeSessions(sideChatsOf(qc, session)).length;

  const dismiss = () => useUiStore.setState((s) => (s.deleteRequest ?? s.closeRequest)?.id === id ? { closeRequest: null, deleteRequest: null } : s);
  const close = useMutation({
    mutationFn: () => closeSession(qc, session, deleting || deleteWorktree ? {
      ...(deleting && { delete_session: true }),
      ...(deleteWorktree && { delete_worktree: true, confirm_dirty: !!dirty.data?.length }),
    } : undefined),
    onSuccess: dismiss,
    onError: (error) => {
      toast(errMsg(error), 'error');
      if (deleteWorktree) void dirty.refetch();
    },
  });

  const ending = (last ? terminals.data ?? [] : []).map((terminal, index) => terminalName(terminal, names, index + 1));

  return (
    <ConfirmDialog open onOpenChange={dismiss} destructive={deleting || deleteWorktree}
      busy={close.isPending || (deleteWorktree && dirty.isFetching)}
      title={`${deleting ? 'Delete' : 'Settle'} “${sessionTitle(session)}”?`}
      description={[
        active && `The agent ${state === 'working' ? 'is working' : 'waits for your answer'} and will be stopped.`,
        activeAside > 0 && (activeAside === 1 ? 'A side chat is still going on and ends too.' : `${activeAside} side chats are still going on and end too.`),
        last && 'No other thread works in this worktree.',
        deleting ? 'The thread and its side chats are deleted from Herdsman, and you cannot undo it. The agent keeps its own transcript.'
          : session.title && 'The thread stays in Settled, where a message continues it.',
      ].filter(Boolean).join(' ')}
      confirmLabel={deleting ? deleteWorktree ? 'Delete thread and worktree' : 'Delete thread' : deleteWorktree ? 'Settle and delete worktree' : active || activeAside ? 'Stop and settle' : 'Settle thread'}
      onConfirm={() => close.mutate()}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const target = [invoker.current, document.querySelector(`[data-session-id="${id}"] button`)]
          .find((element) => element?.isConnected && element !== document.body);
        if (target instanceof HTMLElement) target.focus();
        else focusNewSession();
      }}>
      {ending.length > 0 && <p className="text-sm">These terminals end too: <span className="font-medium">{ending.join(', ')}</span></p>}
      {last && (
        <div className="flex flex-col gap-2 text-xs">
          <label className="flex items-center gap-2">
            <Checkbox checked={checked} disabled={close.isPending} onChange={(event) => setChosen(event.target.checked)} />
            <span className="min-w-0 wrap-anywhere">Also delete the worktree of <span className="font-mono">{sessionPlace(session, worktrees)}</span>. The branch stays.</span>
          </label>
          {deleteWorktree && dirty.isError && <p role="alert" className="text-destructive">{errMsg(dirty.error)}</p>}
          {deleteWorktree && !!dirty.data?.length && (
            <div role="alert" className="rounded-lg border border-border bg-code p-3">
              <p className="mb-1 font-medium text-destructive">
                {dirty.data.length === 1 ? 'This file has uncommitted changes that will be lost:' : `These ${dirty.data.length} files have uncommitted changes that will be lost:`}
              </p>
              <ul className="max-h-28 overflow-y-auto font-mono">
                {dirty.data.map((file) => <li key={file}>{file}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}
