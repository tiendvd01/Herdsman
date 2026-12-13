import { ChevronRight, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Square } from 'lucide-react';
import { openOriginal, type WorktreePull } from '@/components/layout/PullRequests';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { TruncatedText } from '@/components/ui/truncated-text';
import { useSessions } from '@/lib/queries';
import type { Workspace } from '@/lib/types';
import type { useNavigationOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { sessionTabStatus, useUiStore } from '@/stores/useUiStore';
import { WorkspaceMenu } from './WorkspaceMenu';

const pullStatuses = {
  OPEN: { label: 'Open', icon: GitPullRequest, variant: 'success' },
  DRAFT: { label: 'Draft', icon: GitPullRequestDraft, variant: 'outline' },
  MERGED: { label: 'Merged', icon: GitMerge, variant: 'outline' },
  CLOSED: { label: 'Closed', icon: GitPullRequestClosed, variant: 'danger' },
} as const;

interface WorkspaceTreeItemProps {
  workspace: Workspace;
  reorder: Pick<ReturnType<typeof useNavigationOrder>, 'row' | 'item' | 'indicator'>;
  selected: boolean;
  repository?: string;
  linkedPulls?: WorktreePull[];
  onSelect: () => void;
  externalDrop?: Parameters<ReturnType<typeof useNavigationOrder>['item']>[1];
  moveTo?: React.ComponentProps<typeof WorkspaceMenu>['moveTo'];
  activeDescendant?: string | null;
  children?: ReactNode;
}

export function WorkspaceTreeItem({
  workspace,
  reorder,
  selected,
  repository,
  linkedPulls,
  onSelect,
  externalDrop,
  moveTo,
  activeDescendant,
  children,
}: WorkspaceTreeItemProps) {
  const [expanded, setExpanded] = useState(true);
  const childrenId = useId();
  useEffect(() => {
    if (activeDescendant) setExpanded(true);
  }, [activeDescendant]);
  const active = workspace.archived_at == null;
  const { data: sessions = [] } = useSessions(active ? workspace.id : null);
  const statuses = useUiStore((s) => s.statuses);
  const viewedCompletions = useUiStore((s) => s.viewedCompletions);
  const current = useUiStore((s) => s.sessionByWorkspace[workspace.id]);
  const temp = useUiStore((s) => s.tempTabs[workspace.id]);
  const historyTabs = useUiStore((s) => s.historyTabs[workspace.id]);
  const sessionStates = new Set<ReturnType<typeof sessionTabStatus>>();
  if (active) {
    const openIds = new Set(temp);
    if (current) openIds.add(current);
    const openSessions = sessions.filter((session) => !historyTabs?.[session.id] &&
      (openIds.has(session.id) || (session.pinned_tab && (statuses[session.id]?.state ?? session.status) !== 'done')));
    for (const { session } of Object.values(historyTabs ?? {})) openSessions.push(session);
    for (const session of openSessions) {
      sessionStates.add(sessionTabStatus(session, statuses[session.id], viewedCompletions[session.id]));
      openIds.delete(session.id);
    }
    // An open tab's live event can arrive before the session list refreshes.
    for (const id of openIds) {
      const status = statuses[id];
      if (status?.workspace_id === workspace.id && status.state !== 'done') sessionStates.add(status.state);
    }
  }
  const attention = sessionStates.has('blocked') ? 'blocked' : sessionStates.has('error') ? 'error' : null;
  const running = !attention && sessionStates.has('working');
  const indicator = attention ?? (!running && sessionStates.has('done') ? 'done' : null);
  const isWt = workspace.dir_kind === 'worktree';
  const WorkspaceIcon = isWt ? GitBranch : Square;
  return (
    <li>
      <WorkspaceMenu ws={workspace} moveTo={moveTo} row={
        <div {...reorder.row(workspace.id)} className={cn(reorder.indicator,
          'rounded-md transition-colors motion-reduce:transition-none hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground data-menu-open:bg-sidebar-accent data-menu-open:text-sidebar-accent-foreground',
          selected && 'bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent')}>
          <div className="flex min-h-8 items-center">
            {children && (
              <Button type="button" variant="ghost" size="icon-sm" className="shrink-0"
                aria-label={`${expanded ? 'Collapse' : 'Expand'} workers for ${workspace.name ?? 'workspace'}`}
                aria-expanded={expanded} aria-controls={childrenId} onClick={() => setExpanded(!expanded)}>
                <ChevronRight data-icon="inline-start" className={cn('text-muted-foreground', expanded && 'rotate-90')} />
              </Button>
            )}
            <button
              {...reorder.item(workspace.id, externalDrop)}
              type="button"
              aria-current={selected ? 'page' : undefined}
              title={isWt ? `Worktree · ${workspace.branch ?? workspace.work_dir}` : 'Project folder'}
              className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch touch-none select-none rounded-md text-left focus-visible:outline-2 focus-visible:outline-sidebar-ring focus-visible:-outline-offset-2"
              onClick={onSelect}
            >
              <span className={cn('flex size-7 shrink-0 items-center justify-center', selected ? 'text-sidebar-primary' : 'text-muted-foreground')}>
                {running ? <Spinner className="size-3.5" label="Agent running" /> : (
                  <WorkspaceIcon className="size-3.5" aria-label={isWt ? 'Worktree' : 'Project folder'} />
                )}
              </span>
              <TruncatedText className={cn('min-w-0 flex-1 truncate text-xs leading-5', selected && 'font-semibold')}>{workspace.name ?? 'New workspace'}</TruncatedText>
              <span className="flex size-7 shrink-0 items-center justify-center">
                {indicator && <StatusDot status={indicator} />}
              </span>
            </button>
          </div>
          {repository && linkedPulls?.length ? (
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pb-1 pl-8.5 pr-2">
              {linkedPulls.map((pull) => {
                const status = pullStatuses[pull.state === 'OPEN' && pull.isDraft ? 'DRAFT' : pull.state];
                return (
                  <button
                    key={pull.number}
                    type="button"
                    aria-label={`Open pull request #${pull.number} on GitHub · ${status.label}`}
                    title={`${status.label} pull request #${pull.number}`}
                    className={cn('inline-flex min-h-6 cursor-pointer items-center rounded-full hover:underline focus-visible:outline-2 focus-visible:outline-sidebar-ring focus-visible:-outline-offset-2',
                      pull.state === 'MERGED' && 'text-[color:color-mix(in_srgb,var(--git-graph-purple),var(--foreground)_25%)]')}
                    onClick={() => void openOriginal(repository, pull.number)}
                  >
                    <Badge variant={status.variant} className={cn('gap-1 rounded-full px-1.5 tabular-nums', pull.state === 'MERGED' && 'text-inherit')}>
                      <status.icon aria-hidden="true" />
                      #{pull.number}
                    </Badge>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      } />
      {children && (
        <div id={childrenId} hidden={!expanded} className="ml-8 border-l border-sidebar-border pl-1.5">
          {children}
        </div>
      )}
    </li>
  );
}
