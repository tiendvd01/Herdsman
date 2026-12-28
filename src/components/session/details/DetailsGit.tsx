import { useQuery } from '@tanstack/react-query';
import { ArrowUpDown, Check, FileDiff, GitBranch, LoaderCircle, X } from 'lucide-react';
import { DiffStat } from '@/components/conversation/Diff';
import { PULL_COLOR, PULL_STATE, pullOfBranch } from '@/components/layout/pullState';
import { files, useUncommitted } from '@/components/panels/DiffPanel';
import { useGitRemoteStatus, usePushBranch } from '@/components/panels/GitRemoteControls';
import { Button } from '@/components/ui/button';
import { TruncatedText } from '@/components/ui/truncated-text';
import type { GitRemoteStatus } from '@/lib/api';
import { pullRequestsQuery } from '@/lib/queries';
import type { Folder } from '@/lib/types';
import { cn } from '@/lib/utils';
import { usePanelStore, viewOf } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { BranchPicker } from './BranchPicker';
import { DetailsBlock, DetailsRow, detailsLine, leaveDetails } from './DetailsBlock';
import { t, translated } from '@/lib/i18n';

const PASSED = { label: 'Passed', icon: Check, color: 'text-diff-add-fg' };
const FAILED = { label: 'Failed', icon: X, color: 'text-destructive' };
const RUNNING = { label: 'Running', icon: LoaderCircle, color: 'text-st-working' };
const CHECKS: Record<string, typeof PASSED> = { SUCCESS: PASSED, FAILURE: FAILED, ERROR: FAILED, PENDING: RUNNING, EXPECTED: RUNNING };

/** The branch of the folder with its pull request, what is not committed and what is not pushed. */
export function DetailsGit({ folder }: { folder: Folder }) {
  const { data: status } = useGitRemoteStatus(folder);
  const uncommitted = useUncommitted(folder);
  if (!status) return null;
  const branch = status.branch ?? (status.head ? t('Detached HEAD') : t('No commits'));

  function showChanges() {
    const view = viewOf(folder);
    usePanelStore.getState().openDiff(view);
    usePanelStore.getState().setScope(view, { kind: 'uncommitted' });
    leaveDetails();
  }

  return (
    <DetailsBlock title={t('Git')}>
      {status.writable ? (
        <div className={detailsLine}>
          <GitBranch aria-hidden="true" />
          <TruncatedText className="min-w-0 flex-1 truncate font-mono text-xs">{branch}</TruncatedText>
        </div>
      ) : <BranchPicker folder={folder} label={branch} current={status.branch ?? undefined} />}
      {status.branch && <PullLine projectId={folder.projectId} branch={status.branch} />}
      {uncommitted && (uncommitted.files > 0 ? (
        <DetailsRow title={t('Show the uncommitted changes')} onClick={showChanges}>
          <FileDiff aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-left">{files(uncommitted.files)}{' '}<span className="sr-only">{t('not committed')}</span></span>
          <DiffStat add={uncommitted.added} del={uncommitted.deleted} />
        </DetailsRow>
      ) : <div className={cn(detailsLine, 'text-muted-foreground')}><FileDiff aria-hidden="true" />{t('Everything is committed')}</div>)}
      <PushLine folder={folder} status={status} />
    </DetailsBlock>
  );
}

function PullLine({ projectId, branch }: { projectId: string; branch: string }) {
  const githubAccount = useUiStore((s) => s.githubAccount);
  // Reads what the Pull Requests screen keeps fresh.
  const { data } = useQuery({ ...pullRequestsQuery(githubAccount), enabled: false });
  const project = data?.projects[projectId];
  const pull = pullOfBranch(project, branch);
  if (!pull || !project?.account) return null;
  const { account } = project;
  const { repository, number } = pull;
  const known = [...project.pulls, ...project.recentPulls ?? []].find((item) => item.number === number);
  const state = PULL_STATE[pull.state === 'OPEN' && pull.isDraft ? 'DRAFT' : pull.state];
  const checks = CHECKS[known?.ci ?? ''];

  function open() {
    const ui = useUiStore.getState();
    ui.setPullToOpen({ account, repository, number });
    ui.setScreen('pull-requests');
    leaveDetails();
  }

  return (
    <DetailsRow onClick={open}>
      <state.icon aria-hidden="true" className={PULL_COLOR[state.label]} />
      <span className={cn('shrink-0 tabular-nums', PULL_COLOR[state.label])}><span className="sr-only">{t('{label} pull request', { label: t(state.label) })}</span>{' '}#{number}</span>
      <TruncatedText className="min-w-0 flex-1 truncate text-left">{known?.title}</TruncatedText>
      {checks && (
        <span className={cn('flex shrink-0 items-center gap-1 text-xs [&_svg]:size-3.5', checks.color)}>
          <checks.icon aria-hidden="true" /><span className="sr-only">{t('Checks:')}</span>{' '}{translated(checks.label)}
        </span>
      )}
    </DetailsRow>
  );
}

const commits = (count: number) => count === 1 ? t('1 commit') : t('{count} commits', { count });

function PushLine({ folder, status }: { folder: Folder; status: GitRemoteStatus }) {
  const { canPush, pushing, error, push } = usePushBranch(folder, status);
  const { upstream, remote } = status;
  const ahead = status.ahead ?? 0;
  const behind = status.behind ?? 0;
  const text = !remote ? undefined
    : !upstream ? canPush && t('Not published')
    : ahead && behind ? t('{ahead} ahead · {behind} behind', { ahead, behind })
    : ahead ? t('{ahead} to push', { ahead: commits(ahead) })
    : behind ? t('{behind} behind', { behind: commits(behind) }) : undefined;
  return (
    <>
      {text && (
        <div className={detailsLine}>
          <ArrowUpDown aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{text}</span>
          {canPush && <Button size="xs" variant="outline" disabled={pushing} onClick={() => void push()}>
            {pushing ? t('Pushing…') : upstream ? t('Push') : t('Publish')}
          </Button>}
        </div>
      )}
      {error && <p role="alert" className="max-h-24 overflow-auto whitespace-pre-wrap break-words px-2 pb-1 text-xs text-destructive">{error}</p>}
    </>
  );
}
