import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import { ActionDialog } from '@/components/project/ActionDialog';
import { AddProjectDialog } from '@/components/project/AddProjectDialog';
import { DeleteProjectDialog } from '@/components/project/DeleteProjectDialog';
import { actionIcon } from '@/components/project/ProjectActions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Label, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api, errMsg } from '@/lib/api';
import { qk, useProjectActions, useProjectSettings, useSavedProjects } from '@/lib/queries';
import type { Project, ProjectAction, ProjectSettings } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

export function ProjectsSettingsSection() {
  const projects = useSavedProjects();
  const [adding, setAdding] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const project = projects.data?.find((item) => item.id === projectId);

  if (project) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <nav aria-label="Breadcrumb">
          <ol className="flex min-w-0 items-center gap-2 text-sm">
            <li>
              <button type="button" className="rounded-sm text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setProjectId(null)}>
                Projects
              </button>
            </li>
            <li className="flex min-w-0 items-center gap-2">
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <TruncatedText aria-current="page" className="truncate">{project.name}</TruncatedText>
            </li>
          </ol>
        </nav>
        <ProjectSettings key={project.id} project={project} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-display text-[15px] font-extrabold">Projects</h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Manage project folders and their settings.</p>
        <Button size="sm" onClick={() => setAdding(true)}><Plus data-icon="inline-start" /> Add or reopen project</Button>
      </div>
      {projects.isPending && <p role="status" className="text-sm text-muted-foreground">Loading projects…</p>}
      {projects.isError && (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-sm">Could not load projects.</p>
          <Button size="sm" variant="outline" onClick={() => projects.refetch()}>Retry</Button>
        </div>
      )}
      {projects.isSuccess && projects.data.length === 0 && <p className="text-sm text-muted-foreground">No projects yet.</p>}
      {!!projects.data?.length && (
        <ul aria-label="Registered projects" className="divide-y divide-border overflow-hidden rounded-lg border-[1.5px] border-edge bg-surface">
          {projects.data.map((project) => (
            <li key={project.id} className="first:*:rounded-t-md last:*:rounded-b-md">
              <button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent" onClick={() => setProjectId(project.id)}>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <TruncatedText className="truncate text-sm font-semibold">{project.name}</TruncatedText>
                  <TruncatedText className="truncate font-mono text-xs text-muted-foreground">{project.path}</TruncatedText>
                  {project.missing && <span className="text-xs text-muted-foreground">Folder missing</span>}
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddProjectDialog open onOpenChange={setAdding} onAdded={(projectId) => useUiStore.setState({ projectId })} />}
    </div>
  );
}

function ProjectSettings({ project }: { project: Project }) {
  const qc = useQueryClient();
  const nameId = useId();
  const [draftName, setDraftName] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const name = draftName ?? project.name;
  const rename = useMutation({
    mutationFn: (name: string) => api.projectRename(project.id, name),
    onSuccess: (updated) => {
      qc.setQueryData<Project[]>(qk.savedProjects, (projects) => projects?.map((item) => item.id === updated.id ? updated : item));
      setDraftName(null);
      return qc.invalidateQueries({ queryKey: qk.projects });
    },
  });
  const canSaveName = !!name.trim() && name.trim() !== project.name && !rename.isPending;

  return (
    <div className="divide-y divide-border">
      <div className="flex min-w-0 flex-col gap-1 pb-4">
        <h2 className="font-display text-[17px] font-extrabold wrap-anywhere">{project.name}</h2>
        <p className="wrap-anywhere font-mono text-xs text-muted-foreground">{project.path}</p>
        {project.missing && <p className="text-xs text-muted-foreground">Folder missing</p>}
        {project.closed && <p className="text-xs text-muted-foreground">Closed</p>}
      </div>
      <form className="flex flex-col gap-2 py-4" onSubmit={(event) => {
        event.preventDefault();
        if (canSaveName) rename.mutate(name.trim());
      }}>
        <Label htmlFor={nameId} className="font-semibold">Project name</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input id={nameId} className="w-full max-w-sm" value={name} disabled={rename.isPending}
            onChange={(event) => { setDraftName(event.target.value); rename.reset(); }} />
          <Button type="submit" disabled={!canSaveName}>Save name</Button>
        </div>
        {rename.isError && <Alert variant="destructive"><AlertDescription>{errMsg(rename.error)}</AlertDescription></Alert>}
      </form>
      <Worktrees projectId={project.id} />
      <Actions projectId={project.id} />
      {!project.closed && (
        <section className="flex flex-col items-start gap-2 py-4">
          <h3 className="font-display text-[15px] font-extrabold">Close project</h3>
          <p className="text-xs text-muted-foreground">You can reopen it from Closed projects.</p>
          <Button size="sm" variant="outline" onClick={() => setClosing(true)}>Close project</Button>
          {closing && <DeleteProjectDialog open project={project} onOpenChange={setClosing} />}
        </section>
      )}
    </div>
  );
}

function Worktrees({ projectId }: { projectId: string }) {
  const id = useId();
  const qc = useQueryClient();
  const query = useProjectSettings(projectId);
  const [draft, setDraft] = useState<string>();
  const save = useMutation({
    mutationFn: (change: Partial<ProjectSettings>) => {
      const { new_worktree, branch_instructions } = query.data!;
      return api.projectSettingsSet(projectId, { new_worktree, branch_instructions, ...change });
    },
    onSuccess: (saved, change) => {
      qc.setQueryData(qk.projectSettings(projectId), saved);
      if ('branch_instructions' in change) {
        setDraft(undefined);
        toast(saved.branch_instructions ? 'Saved the instructions for branch names.' : 'Branch names follow the default instructions.');
      }
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  const settings = query.data;
  const saved = settings?.branch_instructions ?? settings?.default_branch_instructions ?? '';
  const instructions = draft ?? saved;
  const busy = !settings || save.isPending;

  return (
    <section className="flex flex-col gap-4 py-4">
      <h3 className="font-display text-[15px] font-extrabold">Worktrees</h3>
      {query.isError && (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-sm">Could not load the settings of this project.</p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Retry</Button>
        </div>
      )}
      <div className="flex max-w-2xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-40 flex-1 flex-col gap-0.5">
          <Label htmlFor={`${id}-place`} className="font-semibold">New sessions start in</Label>
          <p id={`${id}-place-hint`} className="text-xs text-muted-foreground">You can choose another place in each new session.</p>
        </div>
        <NativeSelect id={`${id}-place`} aria-describedby={`${id}-place-hint`} className="h-8.5 w-48" disabled={busy}
          value={settings?.new_worktree ? 'worktree' : 'project'} onChange={(event) => save.mutate({ new_worktree: event.target.value === 'worktree' })}>
          <option value="project">Project folder</option>
          <option value="worktree">New worktree</option>
        </NativeSelect>
      </div>
      <form className="flex max-w-2xl flex-col gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (!busy) save.mutate({ branch_instructions: instructions });
      }}>
        <Label htmlFor={`${id}-names`} className="font-semibold">Instructions for branch names</Label>
        <p id={`${id}-names-hint`} className="text-xs text-muted-foreground">
          Haiku follows them when it names the branch of a new worktree after your first message. The app adds that it must answer with the name only.
        </p>
        <textarea id={`${id}-names`} aria-describedby={`${id}-names-hint`} rows={8} spellCheck={false} disabled={busy} value={instructions}
          className="w-full resize-y rounded-md border-[1.5px] border-input bg-code p-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          onChange={(event) => setDraft(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy || instructions === saved}>Save instructions</Button>
          <Button size="sm" variant="outline" disabled={busy || instructions === settings?.default_branch_instructions}
            onClick={() => {
              if (settings?.branch_instructions) save.mutate({ branch_instructions: null });
              else setDraft(undefined);
            }}>Reset to default</Button>
        </div>
      </form>
    </section>
  );
}

function Actions({ projectId }: { projectId: string }) {
  const actions = useProjectActions(projectId);
  const [editing, setEditing] = useState<ProjectAction | 'new'>();
  return (
    <section className="flex flex-col items-start gap-2 py-4">
      <h3 className="font-display text-[15px] font-extrabold">Actions</h3>
      <p className="text-xs text-muted-foreground">Commands that you run from the title line of a session, or that prepare each new worktree.</p>
      {actions.isError && (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-sm">Could not load actions.</p>
          <Button size="sm" variant="outline" onClick={() => void actions.refetch()}>Retry</Button>
        </div>
      )}
      {!!actions.data?.length && (
        <ul aria-label="Actions" className="w-full max-w-2xl divide-y divide-border overflow-hidden rounded-lg border-[1.5px] border-edge bg-surface">
          {actions.data.map((action) => {
            const Icon = actionIcon(action);
            return (
              <li key={action.id} className="first:*:rounded-t-md last:*:rounded-b-md">
                <button type="button" aria-label={`Edit ${action.name}`} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent" onClick={() => setEditing(action)}>
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <TruncatedText className="truncate text-sm font-semibold">{action.name}</TruncatedText>
                    <span className="truncate font-mono text-xs text-muted-foreground">{action.command}</span>
                  </span>
                  {action.on_worktree_create && <Badge>New worktrees</Badge>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Button size="sm" variant="outline" onClick={() => setEditing('new')}><Plus data-icon="inline-start" /> Add action</Button>
      {editing && <ActionDialog projectId={projectId} action={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </section>
  );
}
