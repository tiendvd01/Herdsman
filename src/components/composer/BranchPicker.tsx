import { useEffect, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, GitBranch } from 'lucide-react';
import { activeAgentCount } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { TruncatedText } from '@/components/ui/truncated-text';

export function BranchLabel({ label }: { label: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <GitBranch aria-hidden="true" className="size-3 shrink-0" />
      <TruncatedText className="min-w-0 truncate">{label}</TruncatedText>
    </span>
  );
}

export function BranchPicker({ projectId, workspaceId, workDir, label, current }: { projectId: string; workspaceId?: string; workDir: string; label: string; current?: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<{ branch: string; agents: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const scope = workspaceId ? [workspaceId] as const : [] as const;
  const branchKey = ['branches', projectId, ...scope];
  const mutationKey = ['switch-branch', projectId, ...scope];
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
    queryFn: () => api.gitBranches(projectId, ...scope),
    enabled: open,
    staleTime: 0,
  });
  const switchBranch = useMutation({
    mutationKey,
    mutationFn: (branch: string) => api.projectSwitchBranch(projectId, branch, ...scope),
    onSuccess: async (_, name) => {
      const queryKey = qk.projectCheckout(projectId, ...scope);
      await qc.cancelQueries({ queryKey });
      qc.setQueryData(queryKey, { kind: 'branch', name });
      await Promise.all([
        qc.invalidateQueries({ queryKey: branchKey }),
        qc.invalidateQueries({ queryKey: ['files'] }),
        qc.invalidateQueries({ queryKey: ['git-history'] }),
        qc.invalidateQueries({ queryKey: ['projectFiles', projectId] }),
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
      const agents = await activeAgentCount(qc, await api.workspaceCheckoutPeers(workDir));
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
          <Button ref={trigger} variant="muted" size="xs" className="max-w-full font-normal"
            aria-label={switching ? 'Switching branch' : `Switch branch (${label})`} disabled={switching}>
            <BranchLabel label={label} />
            <ChevronDown aria-hidden="true" className="shrink-0" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" aria-label="Local branches">
          {branches.isPending && <DropdownMenuItem disabled>Loading branches…</DropdownMenuItem>}
          {branches.isError && (
            <DropdownMenuItem onSelect={(event) => {
              event.preventDefault();
              void branches.refetch();
            }}>Retry loading branches</DropdownMenuItem>
          )}
          {branches.isSuccess && (
            <DropdownMenuRadioGroup value={current ?? ''}>
              {branches.data.branches.length === 0 && <DropdownMenuItem disabled>No local branches</DropdownMenuItem>}
              {branches.data.branches.map((name) => {
                const occupied = name !== current && branches.data.checked_out.includes(name);
                return (
                  <DropdownMenuRadioItem key={name} value={name} disabled={switching || occupied}
                    onSelect={() => { if (name !== current) void pick(name); }}>
                    <TruncatedText className="min-w-0 flex-1 truncate">{name}</TruncatedText>
                    {name === current && <Check aria-hidden="true" />}
                    {occupied && <span className="shrink-0 text-muted-foreground">In use</span>}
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
        title={`Switch to “${pending?.branch}”?`}
        description={`${pending?.agents === 1 ? 'An agent is' : `${pending?.agents} agents are`} working in this Git checkout. Switching the branch changes its files.`}
        confirmLabel="Switch branch"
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
