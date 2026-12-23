// Asks before a session is closed whose agent runs, or that is the last one in its worktree.
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isNeovimTerminal } from '@/components/terminal/WorkspaceTerminalPanel';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { toast } from '@/components/ui/toast';
import { closeSession, focusNewSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk, useSessionList, useWorktrees } from '@/lib/queries';
import { isLastInWorktree, sessionFolder, sessionPlace, sessionTitle } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

export function CloseSessionDialog() {
  const session = useUiStore((s) => s.closeRequest);
  return session && <Question key={session.id} session={session} />;
}

function Question({ session }: { session: Session }) {
  const { id, project_id, work_dir } = session;
  const qc = useQueryClient();
  const invoker = useRef(document.activeElement);
  const state = useUiStore((s) => s.statuses[id]?.state) ?? session.status;
  const names = useUiStore((s) => s.workspaceTerminalNames);
  const { data: sessions = [] } = useSessionList();
  const { data: worktrees } = useWorktrees(project_id);
  const [checked, setChecked] = useState(false);
  const last = isLastInWorktree(session, sessions);
  const deleteWorktree = last && checked;
  const folder = sessionFolder(session);
  const terminals = useQuery({ queryKey: qk.folderTerminals(work_dir), queryFn: () => api.folderTerminalList(folder), enabled: last });
  const dirty = useQuery({ queryKey: ['worktree-dirty', id], queryFn: () => api.worktreeDirtyFiles(id), enabled: deleteWorktree, gcTime: 0, retry: false });
  const active = state === 'working' || state === 'blocked';

  const dismiss = () => useUiStore.setState((s) => s.closeRequest?.id === id ? { closeRequest: null } : s);
  const close = useMutation({
    mutationFn: async () => {
      // The backend ends every terminal of the folder. Only this way can Neovim refuse because of unsaved changes.
      const neovim = last ? (await api.folderTerminalList(folder)).filter(isNeovimTerminal) : [];
      for (const { address } of neovim) await api.folderTerminalStop(folder, address);
      await closeSession(qc, session, deleteWorktree ? { delete_worktree: true, confirm_dirty: !!dirty.data?.length } : undefined);
    },
    onSuccess: dismiss,
    onError: (error) => {
      toast(errMsg(error), 'error');
      if (deleteWorktree) void dirty.refetch();
    },
  });

  let shells = 0;
  const ending = (last ? terminals.data ?? [] : []).map((terminal) => {
    if (isNeovimTerminal(terminal)) return 'Neovim';
    shells += 1;
    return names[terminal.address] ?? `Terminal ${shells}`;
  });

  return (
    <ConfirmDialog open onOpenChange={dismiss} destructive={deleteWorktree}
      busy={close.isPending || (deleteWorktree && dirty.isFetching)}
      title={`Close “${sessionTitle(session)}”?`}
      description={[
        active && `The agent ${state === 'working' ? 'is working' : 'waits for your answer'} and will be stopped.`,
        last && 'No other session works in this worktree.',
        session.title && 'The conversation stays in History.',
      ].filter(Boolean).join(' ')}
      confirmLabel={deleteWorktree ? 'Close and delete worktree' : active ? 'Stop and close' : 'Close session'}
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
            <input type="checkbox" checked={checked} disabled={close.isPending} onChange={(event) => setChecked(event.target.checked)} />
            <span>Also delete the worktree of <span className="font-mono">{sessionPlace(session, worktrees)}</span>. The branch stays.</span>
          </label>
          {deleteWorktree && dirty.isError && <p role="alert" className="text-destructive">{errMsg(dirty.error)}</p>}
          {deleteWorktree && !!dirty.data?.length && (
            <div role="alert" className="rounded-md border border-warn-border bg-warn-bg p-3 text-warn-fg">
              <p className="mb-1 font-medium">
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
