// The line below the message box of a session: the folder in which its agent works, with the details on hover.
import { FileDiff, Folder as FolderIcon, FolderGit2, GitBranch } from 'lucide-react';
import { DiffStat } from '@/components/conversation/Diff';
import { files, useUncommitted } from '@/components/panels/DiffPanel';
import { useGitRemoteStatus } from '@/components/panels/GitRemoteControls';
import { Tooltip } from '@/components/ui/tooltip';
import { usePathLabel } from '@/lib/homePath';
import { t } from '@/lib/i18n';
import { folderName, sessionFolder } from '@/lib/sessions';
import type { Folder, Session } from '@/lib/types';

export function SessionPlace({ session }: { session: Session }) {
  const Icon = session.worktree ? FolderGit2 : FolderIcon;
  return (
    <Tooltip side="top" align="start" contentClassName="max-w-[min(28rem,90vw)] rounded-2xl p-3" content={<PlaceDetails folder={sessionFolder(session)} />}>
      <span tabIndex={0} className="inline-flex min-w-0 items-center gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Icon aria-hidden="true" className="size-3 shrink-0" />
        {/* The empty title keeps WebKit from showing its own tooltip for a cut text. */}
        <span title="" className="min-w-0 truncate">{session.worktree ? folderName(session.work_dir) : t('Project folder')}</span>
      </span>
    </Tooltip>
  );
}

const line = 'flex min-w-0 items-start gap-2 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground';

/** Asks Git only while it shows. */
function PlaceDetails({ folder }: { folder: Folder }) {
  const pathLabel = usePathLabel();
  const { data: status } = useGitRemoteStatus(folder);
  const uncommitted = useUncommitted(folder);
  return (
    <span className="flex flex-col gap-2">
      <span className={line}><FolderIcon aria-hidden="true" /><span className="min-w-0 break-all">{pathLabel(folder.path)}</span></span>
      {/* Both lines are there while Git answers, so that the card does not grow. It is null outside of a repository. */}
      {uncommitted !== null && <>
        <span className={line}>
          <GitBranch aria-hidden="true" />
          <span className="min-w-0 break-all">{status ? status.branch ?? (status.head ? t('Detached HEAD') : t('No commits')) : '…'}</span>
        </span>
        <span className={line}>
          <FileDiff aria-hidden="true" />
          {!uncommitted ? '…' : uncommitted.files === 0 ? t('Everything is committed')
            : <span>{files(uncommitted.files)} {t('not committed')} <DiffStat add={uncommitted.added} del={uncommitted.deleted} /></span>}
        </span>
      </>}
    </span>
  );
}
