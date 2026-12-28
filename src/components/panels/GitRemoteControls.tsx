import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { openOriginal, type WorktreePull } from '@/components/layout/PullRequests';
import { Button } from '@/components/ui/button';
import { api, errMsg, type GitRemoteStatus } from '@/lib/api';
import type { Folder } from '@/lib/types';
import { t } from '@/lib/i18n';

export function useGitRemoteStatus(folder: Folder | null) {
  return useQuery({
    queryKey: ['git-remote-status', folder?.path],
    queryFn: () => api.gitRemoteStatus(folder!),
    enabled: !!folder,
    retry: false,
    refetchInterval: 15_000,
  });
}

export type WorktreePullsByProject = Record<string, {
  repository?: string;
  error?: string;
  stale?: boolean;
  worktreePulls?: WorktreePull[];
}>;

/** Pushes the branch that `status` shows, or publishes it when it has no upstream. */
export function usePushBranch(folder: Folder, { branch, head, upstream, remote, ahead, behind, writable }: GitRemoteStatus) {
  const queryClient = useQueryClient();
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState<string>();
  const canPush = writable && !!branch && !!head && !!remote
    && (!upstream || (ahead !== null && ahead > 0 && behind === 0));

  async function push() {
    if (!canPush || !branch || !head || pushing) return;
    setPushing(true);
    setError(undefined);
    try {
      await api.gitPushBranch(folder, branch, head);
    } catch (error) {
      setError(errMsg(error));
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['git-remote-status', folder.path] });
      setPushing(false);
    }
  }

  return { canPush, pushing, error, push };
}

export function GitRemoteControls({ folder, status, pullRequestsByProject }: {
  folder: Folder;
  status: GitRemoteStatus;
  pullRequestsByProject?: WorktreePullsByProject;
}) {
  const { canPush, pushing, error, push } = usePushBranch(folder, status);
  const { branch, head, upstream, remote, ahead, behind, writable, github_repository } = status;
  const publishedBranch = remote === 'origin' && upstream?.startsWith('origin/')
    ? upstream.slice('origin/'.length) : undefined;
  const openPull = writable && github_repository && publishedBranch
    ? Object.values(pullRequestsByProject ?? {}).find((project) =>
      project.repository?.toLowerCase() === github_repository.toLowerCase() && (!project.error || project.stale))
      ?.worktreePulls?.find((pull) => pull.state === 'OPEN' && pull.headRefName === publishedBranch)
    : undefined;

  return (
    <section aria-label={t('Git remote')} className="shrink-0 px-4 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 text-xs" title={upstream ?? remote ?? undefined}>
          <div className="truncate font-semibold">{branch ?? (head ? t('Detached HEAD') : t('No commits'))}</div>
          {upstream ? <div className="truncate text-muted-foreground">
            {upstream}{ahead !== null && behind !== null && t(' · {ahead} ahead · {behind} behind', { ahead, behind })}
          </div> : branch && remote && <div className="truncate text-muted-foreground">{t('No upstream on {remote}', { remote })}</div>}
        </div>
        {canPush && <Button size="xs" variant="outline" disabled={pushing} onClick={() => void push()}>
          {pushing ? t('Pushing…') : upstream ? t('Push') : t('Publish branch')}
        </Button>}
        {openPull && github_repository && <Button size="xs" variant="outline"
          onClick={() => void openOriginal(github_repository, openPull.number)}>
          {t('View PR #{number}', { number: openPull.number })}
        </Button>}
      </div>
      {error && <p role="alert" className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap break-words text-xs text-destructive">{error}</p>}
    </section>
  );
}
