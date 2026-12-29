// Where a new session runs: the project folder, a worktree, or a new worktree for a new or an existing branch.
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Folder, FolderGit2, GitBranch, GitCommitHorizontal, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api } from '@/lib/api';
import { qk, useProjectSettings, useWorktrees } from '@/lib/queries';
import { folderName } from '@/lib/sessions';
import type { BaseRef, Place } from '@/lib/types';
import type { NewSession } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

type Choice = NonNullable<NewSession['place']>;
type Result = { place?: Place; hint: string; problem?: boolean };

const PROJECT_FOLDER: Choice = { kind: 'project' };
const NEW_WORKTREE: Choice = { kind: 'new', base: '' };
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

const ICONS: Record<Choice['kind'], LucideIcon> = {
  project: Folder, new: FolderGit2, branch: GitBranch, worktree: GitBranch,
};
export const placeIcon = ({ kind }: Choice) => ICONS[kind];

/** Where the agent works, as the line below the message box says it. */
export function PlaceLabel({ icon: Icon, label }: { icon?: LucideIcon; label: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {/* The same size in a button, so that nothing moves when the start takes the button away. */}
      {Icon && <Icon aria-hidden="true" className="size-3! shrink-0" />}
      <TruncatedText className="min-w-0 truncate">{label}</TruncatedText>
    </span>
  );
}

/**
 * What a choice means now: Git can have changed since the user made it. Without a choice the settings of the project count.
 * `place` is missing while nothing can be sent.
 */
export function usePlace(projectId: string, chosen: Choice | undefined, pickingBase: boolean) {
  const branches = useQuery({ queryKey: qk.branches(projectId), queryFn: () => api.gitBranches({ projectId }) });
  const trees = useWorktrees(projectId);
  const settings = useProjectSettings(projectId);
  const info = branches.data;
  const worktrees = trees.data;
  const wanted = chosen ?? (settings.data?.new_worktree ? NEW_WORKTREE : PROJECT_FOLDER);
  const choice = info && !info.is_repo ? PROJECT_FOLDER : wanted;
  const branch = choice.kind === 'branch' ? choice.branch : '';
  const base = 'base' in choice ? choice.base.trim() : '';
  const tree = worktrees?.find((tree) => choice.kind === 'worktree' ? tree.path === choice.path : !!branch && tree.branch === branch);
  const startsNew = choice.kind === 'new' || choice.kind === 'branch' && !choice.existing && !!info && !!worktrees && !tree
    && !info.checked_out.includes(branch) && !info.branches.includes(branch);
  const remotes = useQuery({
    queryKey: qk.remoteBranches(projectId),
    queryFn: () => api.gitRemoteBranches(projectId),
    enabled: startsNew && (pickingBase || (!!base && !COMMIT.test(base) && !!info && !info.branches.includes(base))),
    retry: false,
  });

  const problem = (hint: string) => ({ hint, problem: true });

  /** The start of a new branch: `name` for the user, and `ref` when it is not the default. */
  function start(): { name: string; ref?: BaseRef } | Result {
    if (!info) return branches.isError ? problem(t('Could not load branches.')) : { hint: t('Loading branches…') };
    if (!base) return info.default_base ? { name: info.default_base } : problem(t('No default branch is available.'));
    if (COMMIT.test(base)) return { name: base, ref: { kind: 'commit', sha: base } };
    if (info.branches.includes(base)) return { name: base, ref: { kind: 'local', name: base } };
    if (remotes.isLoading) return { hint: t('Loading remote branches…') };
    return remotes.data?.includes(base) ? { name: base, ref: { kind: 'remote', name: base } }
      : problem(t('Choose a branch or enter the full commit SHA.'));
  }

  function resolve(): Result {
    if (!chosen && settings.isPending) return { hint: t('Loading the settings of the project…') };
    if (choice.kind === 'project') return { place: choice, hint: t('The agent works in the project folder.') };
    if (choice.kind === 'worktree') {
      return worktrees && !tree ? problem(t('This worktree no longer exists.')) : { place: choice, hint: t('The agent works in this worktree.') };
    }
    if (choice.kind === 'branch') {
      if (!info || !worktrees) return branches.isError || trees.isError ? problem(t('Could not load branches.')) : { hint: t('Loading branches…') };
      if (tree) return { place: { kind: 'worktree', path: tree.path }, hint: t('The agent works in the worktree of this branch.') };
      if (info.current === branch) return problem(t('This branch is checked out in the project folder.'));
      if (info.checked_out.includes(branch)) return problem(t('This branch is already checked out.'));
      if (info.branches.includes(branch)) return { place: { kind: 'branch', branch }, hint: t('The agent works in a new worktree of this branch.') };
      if (choice.existing) return problem(t('This branch is no longer available.'));
    }
    const from = start();
    if ('hint' in from) return from;
    if (choice.kind === 'new') {
      return {
        // The first message is added when it is sent.
        place: { kind: 'named_branch', message: '', words: '', base_ref: from.ref },
        hint: t('The agent works in a new worktree. Its branch is named after your message and starts from {name}.', { name: from.name }),
      };
    }
    return {
      place: from.ref ? { kind: 'new_branch_from_ref', branch, base_ref: from.ref } : { kind: 'new_branch', branch },
      hint: t('The agent works in a new worktree. Its branch starts from {name}.', { name: from.name }),
    };
  }

  // The worktree that is already there, named after its folder as below the message box of a session.
  const folder = choice.kind === 'worktree' ? choice.path : tree?.path;
  const label = choice.kind === 'project' ? t('Project folder') : choice.kind === 'new' ? t('New worktree') : folder ? folderName(folder) : branch;
  const retry = () => { void branches.refetch(); void trees.refetch(); };
  return {
    ...resolve(), choice, label, icon: folder ? FolderGit2 : placeIcon(choice), tree, startsNew, base, info, worktrees, remotes, retry,
    failed: branches.isError || trees.isError,
  };
}

type Where = ReturnType<typeof usePlace>;
interface PickerProps {
  where: Where;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Without a choice the settings of the project count. */
  onChange: (choice: Choice | undefined) => void;
}

export function PlacePicker({ where, disabled, open, onOpenChange, onChange }: PickerProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Trigger label={t('Where to run:')} text={where.label} icon={where.icon} disabled={disabled} />
      <PopoverContent side="top" align="start" aria-label={t('Where to run')} className="flex w-80 flex-col gap-2 p-3">
        {where.info && !where.info.is_repo
          ? <p className="text-sm">{t('This project is not a Git repository. The agent works in the project folder.')}</p>
          : <Places where={where} onChange={onChange} onDone={() => onOpenChange(false)} />}
      </PopoverContent>
    </Popover>
  );
}

/** Where the new branch starts. Only for a place that makes one. */
export function BasePicker({ where, disabled, open, onOpenChange, onChange }: PickerProps) {
  const { choice, base, info, remotes, startsNew, problem, hint } = where;
  if (!startsNew || (choice.kind !== 'new' && choice.kind !== 'branch')) return null;
  const pick = (base: string) => onChange({ ...choice, base });
  const names = [...new Set([info?.default_base, ...remotes.data ?? [], ...info?.branches ?? []])].filter((name) => !!name) as string[];
  const local = new Set(info?.branches);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Trigger label={t('Branch starts')} text={t('From {base}', { base: COMMIT.test(base) ? base.slice(0, 7) : base || info?.default_base || '…' })} disabled={disabled} />
      <PopoverContent side="top" align="start" aria-label={t('Start of the branch')} className="flex w-80 flex-col gap-2 p-3">
        <SearchList label={t('Branch from')} listLabel={t('Branches')} placeholder={info?.default_base || t('Branch or full commit SHA')} value={base} invalid={problem}
          hint={remotes.isError ? t('Could not load remote branches.') : problem ? hint : t('A remote branch is fetched first. You can also enter a full commit SHA.')}
          options={names.map((name) => ({
            key: name, label: name, icon: GitCommitHorizontal, value: name === info?.default_base ? '' : name,
            note: name === info?.default_base ? t('Default') : local.has(name) ? t('Local') : t('Remote'),
          }))}
          onType={pick} onPick={(name) => { pick(name); onOpenChange(false); }} onEnter={() => { if (!problem) onOpenChange(false); }} />
      </PopoverContent>
    </Popover>
  );
}

function Trigger({ label, text, icon, disabled }: { label: string; text: string; icon?: LucideIcon; disabled: boolean }) {
  return (
    <PopoverTrigger asChild>
      <Button variant="muted" size="xs" className="-ml-1 h-6 min-w-0 px-1" disabled={disabled}>
        <span className="sr-only">{label} </span>
        <PlaceLabel icon={icon} label={text} />
        <ChevronDown aria-hidden="true" className="size-3.5!" />
      </Button>
    </PopoverTrigger>
  );
}

function Places({ where, onChange, onDone }: { where: Where; onChange: PickerProps['onChange']; onDone: () => void }) {
  const { choice, info, worktrees = [] } = where;
  const base = 'base' in choice ? choice.base : '';
  const options: Option<Choice>[] = [
    { key: 'Project folder', label: t('Project folder'), note: info?.current, also: info?.current, icon: Folder, value: PROJECT_FOLDER },
    { key: 'New worktree', label: t('New worktree'), note: t('New branch'), icon: FolderGit2, value: { kind: 'new', base } },
    ...worktrees.map(({ path, branch }) => ({ key: path, label: folderName(path), note: branch ?? t('Worktree'), also: branch, icon: FolderGit2, value: { kind: 'worktree' as const, path } })),
    ...(info?.branches ?? []).filter((branch) => !info?.checked_out.includes(branch))
      .map((branch) => ({ key: branch, label: branch, icon: GitBranch, value: { kind: 'branch' as const, branch, base: '', existing: true } })),
  ];

  function type(value: string) {
    const branch = value.trim();
    const existing = !!info?.branches.includes(branch);
    onChange(branch ? { kind: 'branch', branch, base: existing ? '' : base, existing } : undefined);
  }

  return (
    <>
      {where.failed && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span role="alert">{t('Could not load branches.')}</span>
          <Button variant="ghost" size="xs" onClick={where.retry}>{t('Retry')}</Button>
        </div>
      )}
      <SearchList label={t('Folder or branch')} listLabel={t('Folders and branches')} placeholder={t('Select or enter a branch')}
        value={choice.kind === 'branch' || choice.kind === 'worktree' ? where.label : ''} invalid={where.problem && !where.startsNew} hint={where.hint}
        options={options} onType={type} onPick={(choice) => { onChange(choice); onDone(); }} onEnter={() => { if (where.place) onDone(); }} />
      {choice.kind === 'branch' && <Button size="xs" className="self-end" disabled={!where.place} onClick={onDone}>{t('Use branch')}</Button>}
    </>
  );
}

interface Option<T> {
  key: string;
  label: string;
  note?: string | null;
  /** Found by this text too. */
  also?: string | null;
  icon: LucideIcon;
  value: T;
}

/** A text field with the options that match it. The user can also enter what is not among them. */
export function SearchList<T>({ label, listLabel, placeholder, value, invalid, hint, options, onType, onPick, onEnter }: {
  label: string;
  listLabel: string;
  placeholder: string;
  value: string;
  invalid?: boolean;
  hint: string;
  options: Option<T>[];
  onType: (text: string) => void;
  onPick: (value: T) => void;
  /** Enter without an option. */
  onEnter: () => void;
}) {
  const id = useId();
  // Undefined until the user types, so that the popover opens with every option.
  const [search, setSearch] = useState<string>();
  const [active, setActive] = useState(-1);
  const query = search?.trim().toLowerCase() ?? '';
  const shown = options.filter(({ label, also }) => [label, also].some((name) => name?.toLowerCase().includes(query)));
  const activeId = shown[active] ? `${id}-${active}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown[active]) onPick(shown[active].value);
      else onEnter();
    }
  }

  return (
    <>
      <Label htmlFor={`${id}-input`}>{label}</Label>
      <Input id={`${id}-input`} className="shrink-0" role="combobox" aria-autocomplete="list" aria-expanded={shown.length > 0}
        aria-controls={shown.length > 0 ? id : undefined} aria-activedescendant={activeId}
        aria-describedby={`${id}-hint`} aria-invalid={invalid} autoComplete="off" autoFocus
        placeholder={placeholder} value={search ?? value}
        onChange={(event) => { setSearch(event.target.value); setActive(-1); onType(event.target.value); }} onKeyDown={onKeyDown} />
      {shown.length > 0 && (
        <ul id={id} role="listbox" aria-label={listLabel}
          className="max-h-40 shrink-0 overflow-y-auto overscroll-contain rounded-xl bg-code p-1">
          {shown.map(({ key, label, note, also, icon: Icon, value }, index) => (
            <li key={key} id={`${id}-${index}`} role="option" aria-selected={index === active} title={[label, also].filter(Boolean).join(' · ')}
              onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(value)}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-accent aria-selected:bg-selected">
              <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {note && <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">{note}</span>}
            </li>
          ))}
        </ul>
      )}
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>
    </>
  );
}
