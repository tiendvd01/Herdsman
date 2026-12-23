import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Folder, GitBranch, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Composer, clearComposerDraft, moveComposerDraft } from '@/components/composer/Composer';
import { modeLabel, modesFor } from '@/components/composer/ModeSwitcher';
import { Dialog, DialogClose, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api, errMsg, type DirChoice, type PromptQueueAction } from '@/lib/api';
import { openStoredSession } from '@/lib/actions';
import { findModel, modelLabel } from '@/lib/model';
import { useUiStore } from '@/stores/useUiStore';
import type { Engine, PermissionMode, Project } from '@/lib/types';

type Created = Awaited<ReturnType<typeof api.workspaceCreate>>;

export function CreateWorkspaceDialog({ project, open, onOpenChange }: {
  project: Project; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const [branchInput, setBranchInput] = useState('');
  const [baseInput, setBaseInput] = useState('');
  const [branchOpen, setBranchOpen] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const branchListId = useId();
  const [wasExisting, setWasExisting] = useState(false);
  const [engine, setEngine] = useState<Engine>('claude');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [mode, setMode] = useState<PermissionMode | ''>('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created>();
  const [err, setErr] = useState<string | null>(null);
  const applied = useRef({ model: false, effort: false });
  const draftKey = `new-workspace:${project.id}`;
  const branchKey = ['branches', project.id];
  const { data: info, isError: branchListFailed, refetch: refetchBranches } = useQuery({
    queryKey: branchKey,
    queryFn: () => api.gitBranches(project.id),
    enabled: open,
  });
  const catalog = useQuery({
    queryKey: ['workspace-model-catalog', project.id, engine],
    queryFn: () => api.workspaceModelCatalog(project.id, engine),
    enabled: open && engine !== 'echo',
    staleTime: 60_000,
    retry: false,
  });
  const modeSetting = `${engine}_permission_mode_preference`;
  const savedMode = useQuery({
    queryKey: ['settings', modeSetting],
    queryFn: () => api.settingsGet(modeSetting),
    enabled: open && engine !== 'echo',
    staleTime: 0,
  });
  // New sessions take the saved mode, else DEFAULT_MODE in src-tauri/src/store.rs.
  const defaultMode = savedMode.isSuccess ? `Default (${modeLabel(engine, savedMode.data ?? 'auto')})` : 'Default permissions';
  const models = catalog.data?.models;
  const preferredModel = catalog.data?.current;
  const defaultModel = preferredModel ?? catalog.data?.default_model;
  const efforts = (!model && !preferredModel && catalog.data?.default_reasoning_efforts)
    || findModel(model || defaultModel, models)?.reasoning_efforts || [];
  const branches = info?.branches ?? [];
  const branch = branchInput.trim();
  const suggestions = suggesting
    ? branches.filter((name) => !info?.checked_out.includes(name) && name.toLowerCase().includes(branch.toLowerCase()))
    : [];
  const showSuggestions = suggestions.length > 0;
  const activeId = suggestions[activeIndex] ? `${branchListId}-${activeIndex}` : undefined;
  const existing = branches.includes(branch);
  const unavailable = info?.checked_out.includes(branch);
  const missing = wasExisting && !existing;
  const defaultBase = info?.default_branch;
  const choosingBase = !!branch && !existing && !missing;
  const remoteBranches = useQuery({
    queryKey: ['remote-branches', project.id],
    queryFn: () => api.gitRemoteBranches(project.id),
    enabled: open && branchOpen && !!info?.is_repo && choosingBase,
    retry: false,
  });
  const base = baseInput.trim();
  const baseRef = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(base) ? { kind: 'commit' as const, sha: base }
    : remoteBranches.data?.includes(base) ? { kind: 'remote' as const, name: base } : undefined;
  const canCreate = !branch || (!branchListFailed && !!info?.is_repo && !unavailable && !missing
    && (existing || (base ? !!baseRef : !!defaultBase)));
  const branchHint = unavailable ? 'This branch is already checked out.'
    : missing ? 'This branch is no longer available.'
    : !branch ? 'Leave blank to work in the project folder.'
    : existing ? 'Use this existing branch.'
    : baseRef ? `New branches start from ${base}.`
    : base ? 'Choose a remote branch or enter the full commit SHA.'
    : defaultBase ? `New branches start from ${defaultBase}.`
    : 'No default branch is available.';

  useEffect(() => {
    if (branchOpen && showSuggestions) document.getElementById(activeId ?? branchListId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId, branchListId, branchOpen, showSuggestions]);

  function closeSuggestions() {
    setSuggesting(false);
    setActiveIndex(-1);
  }

  function updateBranch(value: string) {
    setBranchInput(value);
    if (!value.trim() || branches.includes(value.trim())) setBaseInput('');
    setWasExisting(branches.includes(value.trim()));
    setErr(null);
    setActiveIndex(-1);
  }

  function pickBranch(value: string) {
    updateBranch(value);
    closeSuggestions();
    setBranchOpen(false);
  }

  function showWorkspace(workspace: Created) {
    useUiStore.getState().setCollapsed(project.id, false);
    const session = { ...workspace.session,
      ...(applied.current.model && { model }),
      ...(applied.current.effort && { reasoning_effort: effort }),
    };
    void openStoredSession(qc, { ...workspace, session });
    onOpenChange(false);
  }

  async function submit(prompt: Extract<PromptQueueAction, { kind: 'enqueue' }>) {
    if (busy || (!created && !canCreate)) return;
    setBusy(true);
    setErr(null);
    const dir: DirChoice = !branch ? { kind: 'project' }
      : existing ? { kind: 'existing_worktree', branch }
      : baseRef ? { kind: 'worktree_from_ref', branch, base_ref: baseRef }
      : { kind: 'worktree', branch };
    const name = Array.from(prompt.text.replace(/\s+/g, ' ')).slice(0, 80).join('').trimEnd();
    try {
      const result = created ?? await api.workspaceCreate({
        projectId: project.id, engine, permissionMode: mode || undefined, dir,
        // Worktrees keep their branch name; project workspaces take Claude's title later.
        ...(dir.kind === 'project' && { name, nameFromPrompt: true }),
      });
      setCreated(result);
      const { session } = result;
      if (model && !applied.current.model) {
        await api.sessionSetModel(session.id, model);
        applied.current.model = true;
      }
      if (effort && !applied.current.effort) {
        await api.sessionSetReasoningEffort(session.id, effort, model || session.model, session.reasoning_effort ?? null);
        applied.current.effort = true;
      }
      await api.sessionPromptQueue(session.id, prompt);
      clearComposerDraft(draftKey);
      showWorkspace(result);
    } catch (error) {
      setErr(errMsg(error));
      void qc.invalidateQueries({ queryKey: ['workspaces', project.id] });
      if (dir.kind === 'worktree_from_ref') void qc.invalidateQueries({ queryKey: ['remote-branches', project.id] });
    } finally {
      if (dir.kind !== 'project') void qc.invalidateQueries({ queryKey: branchKey });
      setBusy(false);
    }
  }

  const locked = busy || !!created;
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return;
      if (!next && created) {
        // The first prompt was not queued: keep it as the draft of the new session.
        moveComposerDraft(draftKey, created.session.id);
        showWorkspace(created);
      } else onOpenChange(next);
    }}>
      <DialogContent hideClose className="w-[min(760px,calc(100%-32px))]" bodyClassName="gap-0 overflow-x-hidden p-0">
        <div className="sr-only"><DialogHeader title="New workspace" description="Write the first prompt and choose how to run it." /></div>
        <div className="flex min-w-0 items-center justify-between gap-3 border-b border-border px-4 py-2">
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{project.name}</span>
          </span>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <Popover open={branchOpen} onOpenChange={setBranchOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="min-w-0" disabled={locked}>
                  <GitBranch aria-hidden="true" />
                  <span className="truncate">{branch || 'Project folder'}</span>
                  <ChevronDown aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="flex w-72 flex-col gap-2 p-3" aria-label="Working directory"
                onEscapeKeyDown={(event) => {
                  if (showSuggestions) {
                    event.preventDefault();
                    closeSuggestions();
                  }
                }}>
                {branchListFailed ? (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span role="alert">Could not load branches.</span>
                    <Button variant="ghost" size="xs" onClick={() => void refetchBranches()}>Retry</Button>
                  </div>
                ) : !info ? <p role="status" className="text-sm">Loading branches…</p>
                  : !info.is_repo ? <p className="text-sm">This project is not a Git repository.</p>
                  : <>
                    <Label htmlFor={`${branchListId}-input`}>Worktree branch</Label>
                    <div className="flex flex-col gap-1">
                      <Input
                        id={`${branchListId}-input`}
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={showSuggestions}
                        aria-controls={showSuggestions ? branchListId : undefined}
                        aria-activedescendant={activeId}
                        value={branchInput}
                        onFocus={() => setSuggesting(true)}
                        onClick={() => setSuggesting(true)}
                        onBlur={closeSuggestions}
                        onChange={(e) => {
                          updateBranch(e.target.value);
                          setSuggesting(true);
                        }}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            setSuggesting(true);
                            const step = e.key === 'ArrowDown' ? 1 : -1;
                            setActiveIndex(showSuggestions ? Math.max(0, Math.min(suggestions.length - 1, activeIndex + step)) : 0);
                          } else if (e.key === 'Enter' && suggestions[activeIndex]) {
                            e.preventDefault();
                            pickBranch(suggestions[activeIndex]);
                          }
                        }}
                        placeholder="Select or enter a branch"
                        aria-describedby={`${branchListId}-hint`}
                        aria-invalid={!!unavailable || missing}
                        autoComplete="off"
                        autoFocus
                      />
                      {showSuggestions && (
                        <ul
                          id={branchListId}
                          role="listbox"
                          aria-label="Available branches"
                          className="max-h-32 overflow-y-auto overscroll-contain rounded-lg border border-border bg-code p-1"
                        >
                          {suggestions.map((name, index) => (
                            <li
                              key={name}
                              id={`${branchListId}-${index}`}
                              role="option"
                              aria-selected={index === activeIndex}
                              title={name}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => pickBranch(name)}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent aria-selected:bg-accent"
                            >
                              <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                              <span className="truncate">{name}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    {choosingBase && <>
                      <Label htmlFor={`${branchListId}-base`}>Branch from</Label>
                      <Input
                        id={`${branchListId}-base`}
                        list={remoteBranches.data?.length ? `${branchListId}-remote` : undefined}
                        placeholder={defaultBase || 'Remote branch or full commit SHA'}
                        value={baseInput}
                        aria-invalid={!!base && !baseRef}
                        aria-describedby={`${branchListId}-hint`}
                        onChange={(event) => { setBaseInput(event.target.value); setErr(null); }}
                      />
                      <datalist id={`${branchListId}-remote`}>
                        {remoteBranches.data?.map((name) => <option key={name} value={name} />)}
                      </datalist>
                      {remoteBranches.isError && <p className="text-xs text-muted-foreground">Could not load remote branches.</p>}
                    </>}
                    <p id={`${branchListId}-hint`} className="text-xs text-muted-foreground">{branchHint}</p>
                  </>}
                {branch && <div className="flex justify-between gap-2">
                  <Button variant="ghost" size="xs" onClick={() => pickBranch('')}>Use project folder</Button>
                  <Button size="xs" disabled={!canCreate} onClick={() => pickBranch(branch)}>Use branch</Button>
                </div>}
              </PopoverContent>
            </Popover>
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close" disabled={busy}><X aria-hidden="true" /></Button>
            </DialogClose>
          </div>
        </div>
        <div className="px-4 py-3">
          <Composer
            launch={{
              canCreate: !!created || canCreate,
              draftKey,
              onCreate: submit,
              controls: <>
                <ToolbarSelect aria-label="Agent" value={engine} disabled={locked} onChange={(value) => {
                  setEngine(value as Engine);
                  setModel('');
                  setEffort('');
                  setMode('');
                }}>
                  <SelectItem value="claude">Claude</SelectItem>
                  <SelectItem value="codex">Codex</SelectItem>
                  {import.meta.env.DEV && <SelectItem value="echo">Echo</SelectItem>}
                </ToolbarSelect>
                {engine !== 'echo' && <>
                  <ToolbarSelect aria-label="Model" value={model} disabled={locked || !models?.length}
                    onChange={(value) => { setModel(value); setEffort(''); }}>
                    <SelectItem value="default">{catalog.isPending ? 'Loading models…' : defaultModel ? modelLabel(defaultModel, models) + (preferredModel ? ' (saved)' : ' (default)') : 'Default model'}</SelectItem>
                    {models?.map((option) => <SelectItem key={option.value} value={option.value}>{option.display_name}</SelectItem>)}
                  </ToolbarSelect>
                  <ToolbarSelect aria-label="Reasoning effort" value={effort} disabled={locked || !efforts.length}
                    onChange={setEffort}>
                    <SelectItem value="default">Default effort</SelectItem>
                    {efforts.map(({ value }) => <SelectItem key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</SelectItem>)}
                  </ToolbarSelect>
                  <ToolbarSelect aria-label="Permission mode" value={mode} disabled={locked}
                    onChange={(value) => setMode(value as PermissionMode | '')}>
                    <SelectItem value="default">{defaultMode}</SelectItem>
                    {/* Bypass is only turned on from the session menu, behind its confirmation. */}
                    {Object.keys(modesFor(engine)).filter((m) => m !== 'bypass').map((m) => <SelectItem key={m} value={m}>{modeLabel(engine, m)}</SelectItem>)}
                  </ToolbarSelect>
                </>}
              </>,
            }}
          />
        </div>
        {catalog.isError && <div className="flex items-center gap-2 px-4 pb-2 text-xs text-muted-foreground">
          <span role="status">Could not load models. You can use the agent default.</span>
          <Button variant="ghost" size="xs" disabled={locked} onClick={() => void catalog.refetch()}>Retry</Button>
        </div>}
        {!canCreate && !created && !branchOpen && <p role="status" className="px-4 pb-3 text-xs text-destructive">{branchListFailed ? 'Could not load branches.' : branchHint}</p>}
        {err && <p role="alert" className="px-4 pb-3 text-sm text-destructive">
          {created ? `Workspace created. Could not start the first prompt: ${err}` : err}
        </p>}
      </DialogContent>
    </Dialog>
  );
}

function ToolbarSelect({ 'aria-label': label, value, disabled, onChange, children }: {
  'aria-label': string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <Select value={value || 'default'} disabled={disabled} onValueChange={(next) => onChange(next === 'default' ? '' : next)}>
      <SelectTrigger aria-label={label} className="h-7 min-w-0 max-w-40 justify-start gap-1.5 border-0 bg-transparent px-1.5 text-xs disabled:opacity-50 [&>span:last-child]:shrink-0">
        <span className="min-w-0 truncate"><SelectValue /></span>
      </SelectTrigger>
      <SelectContent side="top" aria-label={label}>{children}</SelectContent>
    </Select>
  );
}
