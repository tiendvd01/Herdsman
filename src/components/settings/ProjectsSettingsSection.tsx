import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { open } from '@tauri-apps/plugin-dialog';
import { ChevronRight, Plus } from 'lucide-react';
import { ActionDialog } from '@/components/project/ActionDialog';
import { AddProjectDialog } from '@/components/project/AddProjectDialog';
import { DeleteProjectDialog } from '@/components/project/DeleteProjectDialog';
import { actionIcon } from '@/components/project/ProjectActions';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { field, Input, Label, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api, errMsg } from '@/lib/api';
import { projectIconQuery, qk, useProjectActions, useProjectSettings, useSavedProjects } from '@/lib/queries';
import type { Project, ProjectAction, ProjectSettings } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { ColorPicker } from './providerSettings';
import { GROUP, GROUP_TITLE, Row } from './Row';
import { t } from '@/lib/i18n';

const NOTICE = 'py-6 text-center text-sm text-muted-foreground';

export function ProjectsSettingsSection() {
  const projects = useSavedProjects();
  const [adding, setAdding] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const project = projects.data?.find((item) => item.id === projectId);

  if (project) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <nav aria-label={t('Breadcrumb')}>
          <ol className="flex min-w-0 items-center gap-2 px-4 text-sm">
            <li>
              <button type="button" className="rounded-sm text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setProjectId(null)}>
                {t('Projects')}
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
      <div className="flex flex-wrap items-center justify-between gap-2 pl-4">
        <p className="text-xs text-muted-foreground">{t('Manage project folders and their settings.')}</p>
        <Button size="sm" onClick={() => setAdding(true)}><Plus data-icon="inline-start" /> {t('Add or reopen project')}</Button>
      </div>
      {projects.isPending && <p role="status" className={NOTICE}>{t('Loading projects…')}</p>}
      {projects.isError && (
        <div className="flex items-center justify-center gap-2 py-6">
          <p role="alert" className="text-sm">{t('Could not load projects.')}</p>
          <Button size="sm" variant="outline" onClick={() => projects.refetch()}>{t('Retry')}</Button>
        </div>
      )}
      {projects.isSuccess && projects.data.length === 0 && <p className={NOTICE}>{t('No projects yet.')}</p>}
      {!!projects.data?.length && (
        <ul aria-label={t('Registered projects')} className={GROUP}>
          {projects.data.map((project) => (
            <li key={project.id}>
              <button type="button" className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-accent" onClick={() => setProjectId(project.id)}>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <TruncatedText className="truncate text-sm font-medium">{project.name}</TruncatedText>
                  <TruncatedText className="truncate font-mono text-xs text-muted-foreground">{project.path}</TruncatedText>
                  {project.missing && <span className="text-xs text-muted-foreground">{t('Folder missing')}</span>}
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
  const update = (updated: Project) => {
    qc.setQueryData<Project[]>(qk.savedProjects, (projects) => projects?.map((item) => item.id === updated.id ? updated : item));
    return qc.invalidateQueries({ queryKey: qk.projects });
  };
  const rename = useMutation({
    mutationFn: (name: string) => api.projectRename(project.id, name),
    onSuccess: (updated) => {
      setDraftName(null);
      return update(updated);
    },
  });
  const canSaveName = !!name.trim() && name.trim() !== project.name && !rename.isPending;
  const icon = useQuery({ ...projectIconQuery(project.id), enabled: false });
  // One after the other, so that the last choice is the one that stays.
  const scope = { id: `project-icon:${project.id}` };
  const setColor = useMutation({
    scope,
    mutationFn: (color: number | null) => api.projectColorSet(project.id, color),
    networkMode: 'always',
    onSuccess: update,
    onError: (error) => toast(errMsg(error), 'error'),
  });
  const setPicture = useMutation({
    scope,
    mutationFn: (file: string | null) => api.projectPictureSet(project.id, file),
    networkMode: 'always',
    onSuccess: async (updated, file) => {
      // The picture is read before the color goes, so that no other icon shows in between.
      const { data, error } = await icon.refetch();
      if (error) toast(errMsg(error), 'error');
      else if (!file) toast(data ? t('The icon is the one in the project folder.') : t('The project folder has no favicon or logo.'));
      return update(updated);
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  async function choosePicture() {
    // As in TYPES of project_icon.rs.
    const extensions = ['svg', 'png', 'ico', 'jpg', 'jpeg', 'webp', 'gif', 'avif'];
    const file = await open({ title: t('Choose a picture'), filters: [{ name: t('Pictures'), extensions }] });
    if (file) setPicture.mutate(file);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1 px-4">
        <h2 className="text-lg font-bold wrap-anywhere">{project.name}</h2>
        <p className="wrap-anywhere font-mono text-xs text-muted-foreground">{project.path}</p>
        {project.missing && <p className="text-xs text-muted-foreground">{t('Folder missing')}</p>}
        {project.closed && <p className="text-xs text-muted-foreground">{t('Closed')}</p>}
      </div>
      <div className={GROUP}>
        <form className="flex flex-col gap-2 px-4 py-3" onSubmit={(event) => {
          event.preventDefault();
          if (canSaveName) rename.mutate(name.trim());
        }}>
          <Label htmlFor={nameId}>{t('Project name')}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id={nameId} className="w-full max-w-sm" value={name} disabled={rename.isPending}
              onChange={(event) => { setDraftName(event.target.value); rename.reset(); }} />
            <Button type="submit" disabled={!canSaveName}>{t('Save name')}</Button>
          </div>
          {rename.isError && <Alert variant="destructive"><AlertDescription>{errMsg(rename.error)}</AlertDescription></Alert>}
        </form>
        <section className="flex flex-col items-start gap-2 px-4 py-3">
          <h3 className="text-sm font-medium">{t('Icon')}</h3>
          <p className="text-xs text-muted-foreground">{t('Choose a picture, or a color for the first letter of the name. Reset looks for a favicon or logo in the project folder again.')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <ProjectIcon project={project} className="size-9 rounded-md text-lg" />
            <Button size="sm" variant="outline" onClick={() => void choosePicture()}>{t('Choose picture…')}</Button>
            <Button size="sm" variant="outline" onClick={() => setPicture.mutate(null)}>{t('Reset icon')}</Button>
            <ColorPicker value={project.color ?? null} onChange={(color) => setColor.mutate(color)} />
          </div>
        </section>
      </div>
      <Worktrees projectId={project.id} />
      <Actions projectId={project.id} />
      {!project.closed && (
        <section className={cn(GROUP, 'flex items-center justify-between gap-6 divide-y-0 px-4 py-3')}>
          <div className="flex flex-col gap-0.5">
            <h3 className="text-sm font-medium">{t('Close project')}</h3>
            <p className="text-xs text-muted-foreground">{t('You can reopen it from Closed projects.')}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setClosing(true)}>{t('Close project')}</Button>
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
    // One after the other, each on top of what the one before has saved.
    scope: { id: `project-settings:${projectId}` },
    mutationFn: (change: Partial<ProjectSettings>) => {
      const { default_branch_instructions: _, ...current } = qc.getQueryData<typeof query.data>(qk.projectSettings(projectId))!;
      return api.projectSettingsSet(projectId, { ...current, ...change });
    },
    networkMode: 'always',
    // Shown at once, so that nothing has to be disabled and lose the focus while it is saved.
    onMutate: (change) => qc.setQueryData<typeof query.data>(qk.projectSettings(projectId), (settings) => settings && { ...settings, ...change }),
    onSuccess: (saved, change) => {
      qc.setQueryData(qk.projectSettings(projectId), saved);
      if ('branch_instructions' in change) {
        setDraft(undefined);
        toast(saved.branch_instructions ? t('Saved the instructions for branch names.') : t('Branch names follow the default instructions.'));
      }
    },
    onError: (error) => {
      toast(errMsg(error), 'error');
      void query.refetch();
    },
  });
  const settings = query.data;
  const saved = settings?.branch_instructions || settings?.default_branch_instructions || '';
  const instructions = draft ?? saved;
  const days = settings?.delete_after_days;

  return (
    <section className="flex flex-col gap-2">
      <h3 className={GROUP_TITLE}>{t('Worktrees')}</h3>
      {query.isError && (
        <div className="flex items-center gap-2 px-4">
          <p role="alert" className="text-sm">{t('Could not load the settings of this project.')}</p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t('Retry')}</Button>
        </div>
      )}
      <div className={GROUP}>
        <Row label={t('New threads start in')} htmlFor={`${id}-place`} hint={t('You can choose another place in each new thread.')}>
          <NativeSelect id={`${id}-place`} aria-describedby={`${id}-place-hint`} className="h-8 w-48" disabled={!settings}
            value={settings?.new_worktree ? 'worktree' : 'project'} onChange={(event) => save.mutate({ new_worktree: event.target.value === 'worktree' })}>
            <option value="project">{t('Project folder')}</option>
            <option value="worktree">{t('New worktree')}</option>
          </NativeSelect>
        </Row>
        <fieldset aria-describedby={`${id}-delete-hint`} disabled={!settings} className="flex flex-col gap-2 px-4 pb-3 text-sm">
          {/* The browser sets it above the padding of the fieldset, so it has that of the top itself. */}
          <legend className="pt-3 pb-1 font-medium">{t('Delete worktrees that are no longer needed')}</legend>
          <label className="flex items-center gap-2">
            <Checkbox checked={!!settings?.delete_merged} onChange={(event) => save.mutate({ delete_merged: event.target.checked })} />
            {t('When the pull request of the branch is merged')}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${id}-days`}>{t('When no thread used the worktree')}</label>
            <NativeSelect id={`${id}-days`} className="h-8 w-36" value={days ?? ''}
              onChange={(event) => save.mutate({ delete_after_days: Number(event.target.value) || null })}>
              <option value="">{t('Never')}</option>
              {[...new Set([1, 3, 7, 14, 30, 90, ...days ? [days] : []])].sort((a, b) => a - b)
                .map((days) => <option key={days} value={days}>{days === 1 ? t('for 1 day') : t('for {days} days', { days })}</option>)}
            </NativeSelect>
          </div>
          <p id={`${id}-delete-hint`} className="text-xs text-muted-foreground">
            {t('Only worktrees that the app made, and none with changes that are not committed or with a running agent or terminal. Ignored files such as .env are deleted too. The branch and the conversations stay, and a thread gets its worktree back when you continue it.')}
          </p>
        </fieldset>
        <label className="flex items-center gap-2 px-4 py-3 text-sm">
          <Checkbox checked={!!settings?.delete_on_close} disabled={!settings} onChange={(event) => save.mutate({ delete_on_close: event.target.checked })} />
          {t('Preselect “Also delete the worktree” when I settle its last thread')}
        </label>
        <form className="flex flex-col gap-2 px-4 py-3" onSubmit={(event) => {
          event.preventDefault();
          if (draft !== undefined && !save.isPending) save.mutate({ branch_instructions: draft });
        }}>
          <Label htmlFor={`${id}-names`}>{t('Instructions for branch names')}</Label>
          <p id={`${id}-names-hint`} className="text-xs text-muted-foreground">
            {t('Haiku follows them when it names the branch of a new worktree after your first message. The app adds that it must answer with the name only.')}
          </p>
          <textarea id={`${id}-names`} aria-describedby={`${id}-names-hint`} rows={8} spellCheck={false} disabled={!settings} value={instructions}
            className={cn(field, 'resize-y py-2 font-mono text-xs')}
            onChange={(event) => setDraft(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={!settings || save.isPending || instructions === saved}>{t('Save instructions')}</Button>
            <Button size="sm" variant="outline" disabled={!settings || save.isPending || instructions === settings.default_branch_instructions}
              onClick={() => {
                if (settings?.branch_instructions) save.mutate({ branch_instructions: null });
                else setDraft(undefined);
              }}>{t('Reset to default')}</Button>
          </div>
        </form>
      </div>
    </section>
  );
}

function Actions({ projectId }: { projectId: string }) {
  const actions = useProjectActions(projectId);
  const [editing, setEditing] = useState<ProjectAction | 'new'>();
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 pl-4">
        <div className="flex min-w-40 flex-1 flex-col gap-0.5">
          <h3 className="text-sm font-semibold">{t('Actions')}</h3>
          <p className="text-xs text-muted-foreground">{t('Commands that you run from the title line of a thread, or that prepare each new worktree.')}</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setEditing('new')}><Plus data-icon="inline-start" /> {t('Add action')}</Button>
      </div>
      {actions.isError && (
        <div className="flex items-center gap-2 px-4">
          <p role="alert" className="text-sm">{t('Could not load actions.')}</p>
          <Button size="sm" variant="outline" onClick={() => void actions.refetch()}>{t('Retry')}</Button>
        </div>
      )}
      {!!actions.data?.length && (
        <ul aria-label={t('Actions')} className={GROUP}>
          {actions.data.map((action) => {
            const Icon = actionIcon(action);
            return (
              <li key={action.id}>
                <button type="button" aria-label={t('Edit {name}', { name: action.name })} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-accent" onClick={() => setEditing(action)}>
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <TruncatedText className="truncate text-sm font-medium">{action.name}</TruncatedText>
                    <span className="truncate font-mono text-xs text-muted-foreground">{action.command}</span>
                  </span>
                  {action.on_worktree_create && <Badge>{t('New worktrees')}</Badge>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <ActionDialog projectId={projectId} action={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </section>
  );
}
