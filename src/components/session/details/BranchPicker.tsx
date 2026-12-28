import { useEffect, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, GitBranch } from 'lucide-react';
import { activeSessions } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk, sessionListQuery, sideChatsQuery } from '@/lib/queries';
import type { Folder } from '@/lib/types';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { TruncatedText } from '@/components/ui/truncated-text';
import { DetailsRow } from './DetailsBlock';
import { t } from '@/lib/i18n';

/** Switches the branch that is checked out in the project folder. */
export function BranchPicker({ folder, label, current }: { folder: Folder; label: string; current?: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<{ branch: string; agents: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const branchKey = qk.branches(folder.projectId);
  const mutationKey = ['switch-branch', folder.path];
  const switching = useIsMutating({ mutationKey }) > 0;
  const picking = useRef(false);
  // The trigger is disabled while switching, so focus that fell to the page goes back once it is enabled again.
  const [refocus, setRefocus] = useState(false);
  useEffect(() => {
    if (!refocus || switching) return;
    setRefocus(false);
    if (document.activeElement === document.body) trigger.current?.focus();
  }, [refocus, switching]);
  const branches = useQuery({
    queryKey: branchKey,
    queryFn: () => api.gitBranches(folder),
    enabled: open,
    staleTime: 0,
  });
  const switchBranch = useMutation({
    mutationKey,
    mutationFn: (branch: string) => api.projectSwitchBranch(folder, branch),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: branchKey }),
        qc.invalidateQueries({ queryKey: ['git-remote-status', folder.path] }),
        qc.invalidateQueries({ queryKey: ['files'] }),
        qc.invalidateQueries({ queryKey: ['git-history'] }),
        qc.invalidateQueries({ queryKey: ['projectFiles', folder.path] }),
      ]);
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  function switchTo(branch: string) {
    setRefocus(true);
    switchBranch.mutate(branch);
  }

  async function pick(branch: string) {
    // The lookup runs git, so a second pick meanwhile is ignored.
    if (picking.current) return;
    picking.current = true;
    try {
      const [peers, sessions, sideChats] = await Promise.all([api.sessionCheckoutPeers(folder), qc.fetchQuery(sessionListQuery), qc.fetchQuery(sideChatsQuery)]);
      const agents = activeSessions([...sessions, ...sideChats].filter(({ id }) => peers.includes(id))).length;
      if (agents > 0) setPending({ branch, agents });
      else switchTo(branch);
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      picking.current = false;
    }
  }

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <DetailsRow ref={trigger} aria-label={switching ? t('Switching branch') : t('Switch branch of the project folder ({label})', { label })} disabled={switching}>
            <GitBranch aria-hidden="true" />
            <TruncatedText className="min-w-0 flex-1 truncate text-left font-mono text-xs">{label}</TruncatedText>
            <span className="shrink-0 text-xs text-muted-foreground">{t('Project folder')}</span>
            <ChevronDown aria-hidden="true" className="size-3.5! text-muted-foreground" />
          </DetailsRow>
        </DropdownMenuTrigger>
        <DropdownMenuContent aria-label={t('Local branches')}>
          {branches.isPending && <DropdownMenuItem disabled>{t('Loading branches…')}</DropdownMenuItem>}
          {branches.isError && (
            <DropdownMenuItem onSelect={(event) => {
              event.preventDefault();
              void branches.refetch();
            }}>{t('Retry loading branches')}</DropdownMenuItem>
          )}
          {branches.isSuccess && (
            <DropdownMenuRadioGroup value={current ?? ''}>
              {branches.data.branches.length === 0 && <DropdownMenuItem disabled>{t('No local branches')}</DropdownMenuItem>}
              {branches.data.branches.map((name) => {
                const occupied = name !== current && branches.data.checked_out.includes(name);
                return (
                  <DropdownMenuRadioItem key={name} value={name} disabled={switching || occupied}
                    onSelect={() => { if (name !== current) void pick(name); }}>
                    <TruncatedText className="min-w-0 flex-1 truncate">{name}</TruncatedText>
                    {name === current && <Check aria-hidden="true" />}
                    {occupied && <span className="shrink-0 text-muted-foreground">{t('In use')}</span>}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(next) => { if (!next) setPending(undefined); }}
        title={t('Switch to “{branch}”?', { branch: pending?.branch ?? '' })}
        description={pending?.agents === 1 ? t('An agent is working in this Git checkout. Switching the branch changes its files.')
          : t('{agents} agents are working in this Git checkout. Switching the branch changes its files.', { agents: pending?.agents ?? 0 })}
        confirmLabel={t('Switch branch')}
        onConfirm={() => {
          setPending(undefined);
          if (pending) switchTo(pending.branch);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      />
    </>
  );
}
