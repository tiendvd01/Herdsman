// Asks before a session is settled whose agent runs, or that is the last one in its worktree, and before one or a worker is deleted.
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { terminalName } from '@/components/terminal/TerminalPanel';
import { pullOfBranch } from '@/components/layout/pullState';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/ui/toast';
import { activeSessions, closeSession, focusNewSession, sideChatsOf } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { pullRequestsQuery, qk, useProjectSettings, useSessionList, useWorktrees } from '@/lib/queries';
import { isLastInWorktree, sessionFolder, sessionPlace, sessionTitle, useLiveStatus } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { rich, t } from '@/lib/i18n';

export function CloseSessionDialog() {
  const closing = useUiStore((s) => s.closeRequest);
  const deleting = useUiStore((s) => s.deleteRequest);
  const deletesWorker = useUiStore((s) => s.deletesWorker);
  const session = deleting ?? closing;
  return session && <Question key={session.id} session={session} deleting={!!deleting} worker={!!deleting && deletesWorker} />;
}

/** What goes away with a worktree or a branch. */
function Lost({ title, className, children }: { title: string; className?: string; children: string[] }) {
  return (
    <div>
      <p className="mb-1 font-medium text-destructive">{title}</p>
      <ul className={cn('max-h-28 overflow-y-auto', className)}>
        {children.map((line, index) => <li key={index} className="wrap-anywhere">{line}</li>)}
      </ul>
    </div>
  );
}

function Question({ session, deleting, worker }: { session: Session; deleting: boolean; worker: boolean }) {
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
  const deleteWorktree = worker || (last && checked);
  const terminals = useQuery({
    queryKey: qk.folderTerminals(work_dir), queryFn: () => api.folderTerminalList(sessionFolder(session)), enabled: last,
  });
  const dirty = useQuery({ queryKey: ['worktree-dirty', id], queryFn: () => api.worktreeDirtyFiles(id), enabled: deleteWorktree, gcTime: 0, retry: false });
  const githubAccount = useUiStore((s) => s.githubAccount);
  // Reads what the Pull Requests screen keeps fresh.
  const { data: pulls } = useQuery({ ...pullRequestsQuery(githubAccount), enabled: false });
  const place = sessionPlace(session, worktrees);
  const pull = pullOfBranch(pulls?.projects[project_id], place);
  const merged = pull?.state === 'MERGED' ? pull.headRefOid : undefined;
  const branch = useQuery({ queryKey: ['worker-branch', id, merged], queryFn: () => api.workerBranchEnd(id, merged), enabled: worker, gcTime: 0, retry: false });
  const active = state === 'working' || state === 'blocked';
  const activeAside = activeSessions(sideChatsOf(qc, session)).length;

  const dismiss = () => useUiStore.setState((s) => (s.deleteRequest ?? s.closeRequest)?.id === id ? { closeRequest: null, deleteRequest: null } : s);
  const close = useMutation({
    mutationFn: () => closeSession(qc, session, deleting || deleteWorktree ? {
      ...(deleting && { delete_session: true }),
      ...(deleteWorktree && { delete_worktree: true, confirm_dirty: !!dirty.data?.length }),
      ...(branch.data && { delete_branch: branch.data.head }),
    } : undefined),
    onSuccess: dismiss,
    onError: (error) => {
      toast(errMsg(error), 'error');
      if (deleteWorktree) void dirty.refetch();
      if (worker) void branch.refetch();
    },
  });

  const lostFiles = deleteWorktree && dirty.data || [];
  const lostCommits = branch.data?.commits ?? [];
  const ending = (last ? terminals.data ?? [] : []).map((terminal, index) => terminalName(terminal, names, index + 1));

  return (
    <ConfirmDialog open onOpenChange={dismiss} destructive={deleting || deleteWorktree}
      busy={close.isPending || (deleteWorktree && dirty.isFetching) || branch.isFetching}
      title={deleting ? t('Delete “{title}”?', { title: sessionTitle(session) }) : t('Settle “{title}”?', { title: sessionTitle(session) })}
      description={[
        active && (state === 'blocked' ? t('The agent waits for your answer and will be stopped.')
          : session.waiting ? t('The agent waits for a background task and will be stopped.') : t('The agent is working and will be stopped.')),
        activeAside > 0 && (activeAside === 1 ? t('A side chat is still going on and ends too.') : t('{activeAside} side chats are still going on and end too.', { activeAside })),
        last && !worker && t('No other thread works in this worktree.'),
        worker ? t('Its thread, worktree and branch are deleted, and you cannot undo it.') : deleting ? t('The thread and its side chats are deleted from Herdsman, and you cannot undo it. The agent keeps its own transcript.')
          : session.title && t('The thread stays in Settled, where a message continues it.'),
      ].filter(Boolean).join(' ')}
      confirmLabel={worker ? t('Delete worker') : deleting ? deleteWorktree ? t('Delete thread and worktree') : t('Delete thread') : deleteWorktree ? t('Settle and delete worktree') : active || activeAside ? t('Stop and settle') : t('Settle thread')}
      onConfirm={() => close.mutate()}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const target = [invoker.current, document.querySelector(`[data-session-id="${id}"] button`)]
          .find((element) => element?.isConnected && element !== document.body);
        if (target instanceof HTMLElement) target.focus();
        else focusNewSession();
      }}>
      {ending.length > 0 && <p className="text-sm">{t('These terminals end too:')} <span className="font-medium">{ending.join(', ')}</span></p>}
      {(last || worker) && (
        <div className="flex flex-col gap-2 text-xs">
          {!worker && (
            <label className="flex items-center gap-2">
              <Checkbox checked={checked} disabled={close.isPending} onChange={(event) => setChosen(event.target.checked)} />
              <span className="min-w-0 wrap-anywhere">{rich('Also delete the worktree of {branch}. The branch stays.', { branch: <span className="font-mono">{place}</span> })}</span>
            </label>
          )}
          {deleteWorktree && dirty.isError && <p role="alert" className="text-destructive">{errMsg(dirty.error)}</p>}
          {branch.isError && <p role="alert" className="text-destructive">{t('The branch stays. {error}', { error: errMsg(branch.error) })}</p>}
          {lostFiles.length + lostCommits.length > 0 && (
            <div role="alert" className="flex flex-col gap-3 rounded-xl bg-code p-3">
              {lostFiles.length > 0 && (
                <Lost className="font-mono" title={lostFiles.length === 1 ? t('This file has uncommitted changes that will be lost:')
                  : t('These {count} files have uncommitted changes that will be lost:', { count: lostFiles.length })}>{lostFiles}</Lost>
              )}
              {lostCommits.length > 0 && (
                <Lost title={lostCommits.length === 1 ? t('This commit is only on its branch and will be lost:')
                  : t('These {count} commits are only on its branch and will be lost:', { count: lostCommits.length })}>{lostCommits}</Lost>
              )}
            </div>
          )}
          {branch.data && dirty.data && !lostFiles.length && !lostCommits.length && (
            <p className="text-muted-foreground">
              {merged ? rich('Nothing is lost: {branch} was merged in #{number}.', { branch: <span className="font-mono text-foreground">{place}</span>, number: pull?.number })
                : t('Nothing is lost: its commits are on another branch too.')}
            </p>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}
