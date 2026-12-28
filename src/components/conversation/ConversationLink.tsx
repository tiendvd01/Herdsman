import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleDot, GitPullRequest } from 'lucide-react';
import { copyLinks } from '@/components/layout/CopyGitHubLinkButton';
import { PULL_COLOR, PULL_STATE } from '@/components/layout/pullState';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { pullRequestsQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { openWeb, WebLink } from './WebLink';
import { t } from '@/lib/i18n';

/** A link to a comment, a commit or a file of a pull request is not one: only GitHub can go there. */
const ITEM = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/(\d+)\/?$/i;

export function ConversationLink({ href, children }: { href?: string; children: ReactNode }) {
  const item = ITEM.exec(href ?? '');
  return item
    ? <GitHubLink url={item[0]} repository={item[1]} pull={item[2].toLowerCase() === 'pull'} number={Number(item[3])}>{children}</GitHubLink>
    : <WebLink href={href}>{children}</WebLink>;
}

/** A pull request or an issue, which opens in the app when it is of a project. */
function GitHubLink({ url, repository, pull, number, children }: {
  url: string;
  repository: string;
  pull: boolean;
  number: number;
  children: ReactNode;
}) {
  const githubAccount = useUiStore((s) => s.githubAccount);
  // Reads what the Pull Requests screen keeps fresh.
  const { data } = useQuery({ ...pullRequestsQuery(githubAccount), enabled: false });
  const project = Object.values(data?.projects ?? {}).find((project) => project.account
    && project.repository?.toLowerCase() === repository.toLowerCase() && (!project.error || project.stale));
  const known = pull ? [...project?.pulls ?? [], ...project?.recentPulls ?? []].find((item) => item.number === number) : undefined;
  const status = (known?.state?.toUpperCase() ?? 'OPEN') as 'OPEN' | 'CLOSED' | 'MERGED';
  const state = known && PULL_STATE[status === 'OPEN' && known.isDraft ? 'DRAFT' : status];
  const Icon = state?.icon ?? (pull ? GitPullRequest : CircleDot);

  function open() {
    if (!project) return openWeb(url);
    const item = { account: project.account!, repository: project.repository!, number };
    const ui = useUiStore.getState();
    if (pull) ui.setPullToOpen(item);
    else ui.setIssueToOpen(item);
    ui.setScreen(pull ? 'pull-requests' : 'issue-mentions');
  }

  return (
    <SidebarContextMenu label={t('Link actions')} row={(
      <span>
        {/* The icon lies in the padding, so that a line cannot end between it and the words. */}
        <WebLink href={url} onOpen={project && open} className="relative rounded-sm bg-secondary py-0.5 pl-6 pr-1 font-medium text-secondary-foreground">
          <Icon aria-hidden="true" className={cn('absolute left-1.5 top-1 size-3.5', state && PULL_COLOR[state.label])} />
          {children}
          {state && <>{' '}<span data-find-ignore="">· {t(state.label)}</span></>}
        </WebLink>
      </span>
    )}>
      {project && <DropdownMenuItem onSelect={open}>{t('Open in Herdsman')}</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => openWeb(url)}>{t('Open on GitHub')}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void copyLinks(url)}>{t('Copy link')}</DropdownMenuItem>
    </SidebarContextMenu>
  );
}
