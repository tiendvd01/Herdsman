import { useState } from 'react';
import { UserRound } from 'lucide-react';
import type { GitHubActor } from '@/lib/api';
import { cn } from '@/lib/utils';

/** The picture goes next to a name, so it has no text of its own. */
export function GitHubAvatar({ avatarUrl, className }: { avatarUrl?: GitHubActor['avatarUrl']; className?: string }) {
  const [failed, setFailed] = useState<string>();
  return avatarUrl && avatarUrl !== failed
    ? <img src={avatarUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(avatarUrl)}
        className={cn('size-4 shrink-0 rounded-full bg-muted object-cover', className)} />
    : <UserRound aria-hidden="true" className={cn('size-4 shrink-0', className)} />;
}

/** For an account of GitHub CLI, which gives only its name. The name of a bot can be that of another user here. */
export const accountAvatar = (login: string) => `https://github.com/${login}.png?size=80`;

export function GitHubAccountName({ login }: { login: string }) {
  return (
    <strong className="inline-flex min-w-0 items-center gap-1 align-bottom font-semibold text-foreground">
      <GitHubAvatar avatarUrl={accountAvatar(login)} />
      <span className="min-w-0 truncate">@{login}</span>
    </strong>
  );
}
