// Where a new session runs: the project folder, a worktree, or a branch that gets a worktree of its own.
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Folder, GitBranch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api } from '@/lib/api';
import { qk, useWorktrees } from '@/lib/queries';
import { folderName } from '@/lib/sessions';
import type { Place } from '@/lib/types';
import type { NewSession } from '@/stores/useUiStore';

type Choice = NewSession['place'];
type Result = { place?: Place; hint: string; problem?: boolean };

const PROJECT_FOLDER: Choice = { kind: 'project' };
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

/** What a choice means now: Git can have changed since the user made it. `place` is missing while nothing can be sent. */
export function usePlace(projectId: string, chosen: Choice, picking: boolean) {
  const branches = useQuery({ queryKey: qk.branches(projectId), queryFn: () => api.gitBranches({ projectId }) });
  const trees = useWorktrees(projectId);
  const info = branches.data;
  const worktrees = trees.data;
  const choice = info && !info.is_repo ? PROJECT_FOLDER : chosen;
  const branch = choice.kind === 'branch' ? choice.branch : '';
  const base = choice.kind === 'branch' ? choice.base.trim() : '';
  const tree = worktrees?.find((tree) => choice.kind === 'worktree' ? tree.path === choice.path : !!branch && tree.branch === branch);
  const startsNew = choice.kind === 'branch' && !choice.existing && !!info && !!worktrees && !tree
    && !info.checked_out.includes(branch) && !info.branches.includes(branch);
  const remotes = useQuery({
    queryKey: qk.remoteBranches(projectId),
    queryFn: () => api.gitRemoteBranches(projectId),
    enabled: startsNew && (picking || (!!base && !COMMIT.test(base))),
    retry: false,
  });

  function resolve(): Result {
    const problem = (hint: string) => ({ hint, problem: true });
    if (choice.kind === 'project') return { place: choice, hint: 'The agent works in the project folder.' };
    if (choice.kind === 'worktree') {
      return worktrees && !tree ? problem('This worktree no longer exists.') : { place: choice, hint: 'The agent works in this worktree.' };
    }
    if (!info || !worktrees) return branches.isError || trees.isError ? problem('Could not load branches.') : { hint: 'Loading branches…' };
    if (tree) return { place: { kind: 'worktree', path: tree.path }, hint: 'The agent works in the worktree of this branch.' };
    if (info.current === branch) return problem('This branch is checked out in the project folder.');
    if (info.checked_out.includes(branch)) return problem('This branch is already checked out.');
    if (info.branches.includes(branch)) return { place: { kind: 'branch', branch }, hint: 'The agent works in a new worktree of this branch.' };
    if (choice.existing) return problem('This branch is no longer available.');
    const startsFrom = (name: string) => `The agent works in a new worktree. Its branch starts from ${name}.`;
    if (!base) {
      return info.default_branch ? { place: { kind: 'new_branch', branch }, hint: startsFrom(info.default_branch) }
        : problem('No default branch is available.');
    }
    if (COMMIT.test(base)) return { place: { kind: 'new_branch_from_ref', branch, base_ref: { kind: 'commit', sha: base } }, hint: startsFrom(base) };
    if (remotes.isLoading) return { hint: 'Loading remote branches…' };
    return remotes.data?.includes(base)
      ? { place: { kind: 'new_branch_from_ref', branch, base_ref: { kind: 'remote', name: base } }, hint: startsFrom(base) }
      : problem('Choose a remote branch or enter the full commit SHA.');
  }

  const label = choice.kind === 'project' ? 'Project folder'
    : choice.kind === 'branch' ? branch : tree?.branch ?? folderName(choice.path);
  const retry = () => { void branches.refetch(); void trees.refetch(); };
  return { ...resolve(), choice, label, startsNew, info, worktrees, remotes, failed: branches.isError || trees.isError, retry };
}

export function PlacePicker({ where, disabled, open, onOpenChange, onChange }: {
  where: ReturnType<typeof usePlace>;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (choice: Choice) => void;
}) {
  const Icon = where.choice.kind === 'project' ? Folder : GitBranch;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="min-w-0 max-w-56 px-1.5" disabled={disabled}>
          <Icon aria-hidden="true" />
          <span className="sr-only">Where to run: </span>
          <span className="truncate">{where.label}</span>
          <ChevronDown aria-hidden="true" className="size-3.5! text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" aria-label="Where to run" className="flex w-80 flex-col gap-2 p-3">
        {where.info && !where.info.is_repo
          ? <p className="text-sm">This project is not a Git repository. The agent works in the project folder.</p>
          : <Choices where={where} onChange={onChange} onDone={() => onOpenChange(false)} />}
      </PopoverContent>
    </Popover>
  );
}

function Choices({ where, onChange, onDone }: {
  where: ReturnType<typeof usePlace>;
  onChange: (choice: Choice) => void;
  onDone: () => void;
}) {
  const id = useId();
  // Undefined until the user types, so that the popover opens with every place.
  const [search, setSearch] = useState<string>();
  const [active, setActive] = useState(-1);
  const { choice, info, worktrees = [], remotes } = where;
  const query = search?.trim().toLowerCase() ?? '';
  const places: { label: string; note?: string | null; branch?: string | null; choice: Choice }[] = [
    { label: 'Project folder', note: info?.current, branch: info?.current, choice: PROJECT_FOLDER },
    ...worktrees.map(({ path, branch }) => ({ label: branch ?? folderName(path), note: 'Worktree', choice: { kind: 'worktree' as const, path } })),
    ...(info?.branches ?? []).filter((branch) => !info?.checked_out.includes(branch))
      .map((branch) => ({ label: branch, choice: { kind: 'branch' as const, branch, base: '', existing: true } })),
  ];
  const options = places.filter(({ label, branch }) => [label, branch].some((name) => name?.toLowerCase().includes(query)));
  const activeId = options[active] ? `${id}-${active}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  function type(value: string) {
    const branch = value.trim();
    const existing = !!info?.branches.includes(branch);
    setSearch(value);
    setActive(-1);
    onChange(branch ? { kind: 'branch', branch, base: choice.kind === 'branch' && !existing ? choice.base : '', existing } : PROJECT_FOLDER);
  }

  function pick(next: Choice) {
    onChange(next);
    onDone();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (options[active]) pick(options[active].choice);
      else if (where.place) onDone();
    }
  }

  return (
    <>
      {where.failed && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span role="alert">Could not load branches.</span>
          <Button variant="ghost" size="xs" onClick={where.retry}>Retry</Button>
        </div>
      )}
      <Label htmlFor={`${id}-input`}>Folder or branch</Label>
      <Input id={`${id}-input`} className="shrink-0" role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0}
        aria-controls={options.length > 0 ? id : undefined} aria-activedescendant={activeId}
        aria-describedby={`${id}-hint`} aria-invalid={where.problem && !where.startsNew} autoComplete="off" autoFocus
        placeholder="Select or enter a branch" value={search ?? (choice.kind === 'project' ? '' : where.label)}
        onChange={(event) => type(event.target.value)} onKeyDown={onKeyDown} />
      {options.length > 0 && (
        <ul id={id} role="listbox" aria-label="Folders and branches"
          className="max-h-40 shrink-0 overflow-y-auto overscroll-contain rounded-md border border-border bg-code p-1">
          {options.map(({ label, note, choice }, index) => (
            <li key={choice.kind === 'worktree' ? choice.path : label} id={`${id}-${index}`} role="option" aria-selected={index === active} title={label}
              onMouseDown={(event) => event.preventDefault()} onClick={() => pick(choice)}
              className="flex cursor-pointer items-center gap-2 rounded-sm border-[1.5px] border-transparent px-2 py-1 text-sm hover:bg-accent aria-selected:border-edge aria-selected:bg-selected">
              {choice.kind === 'project' ? <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                : <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {note && <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">{note}</span>}
            </li>
          ))}
        </ul>
      )}
      {where.startsNew && choice.kind === 'branch' && <>
        <Label htmlFor={`${id}-base`}>Branch from</Label>
        <Input id={`${id}-base`} className="shrink-0" list={remotes.data?.length ? `${id}-remote` : undefined} autoComplete="off"
          placeholder={info?.default_branch || 'Remote branch or full commit SHA'} value={choice.base}
          aria-invalid={where.problem} aria-describedby={`${id}-hint`}
          onChange={(event) => onChange({ ...choice, base: event.target.value })} />
        <datalist id={`${id}-remote`}>{remotes.data?.map((name) => <option key={name} value={name} />)}</datalist>
        {remotes.isError && <p className="text-xs text-muted-foreground">Could not load remote branches.</p>}
      </>}
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{where.hint}</p>
      {choice.kind === 'branch' && <Button size="xs" className="self-end" disabled={!where.place} onClick={onDone}>Use branch</Button>}
    </>
  );
}
