import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { PanelReveal } from './PanelReveal';
import { usePathLabel } from '@/lib/homePath';
import { SidebarContextMenu } from './SidebarContextMenu';
import { SidebarLayout } from './SidebarLayout';
import { TruncatedText } from '@/components/ui/truncated-text';
import { toast } from '@/components/ui/toast';
// Left sidebar: app header, ⌘K search, projects → workspaces, hc status.
import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronsUpDown, ChevronRight, Plus, Search } from 'lucide-react';
import { agentsKeepRunning, projectAgentCount, reopenSavedProject } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk, usePaletteWorkspaces, useProjects, useWorkspaces } from '@/lib/queries';
import type { Project, Workspace } from '@/lib/types';
import { cn } from '@/lib/utils';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useUiStore } from '@/stores/useUiStore';
import { useFileStore } from '@/stores/useFileStore';
import { Button, Kbd } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip } from '@/components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CreateWorkspaceDialog } from '@/components/workspace/CreateWorkspaceDialog';
import { ProjectCodegraphDialog } from '@/components/project/ProjectCodegraphDialog';
import { WorktreePostscriptDialog } from '@/components/project/WorktreePostscriptDialog';
import { RenameDialog } from '@/components/project/RenameDialog';
import { AddProjectDialog } from '@/components/project/AddProjectDialog';
import { WorkspaceTreeItem } from '@/components/workspace/WorkspaceTreeItem';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { LEFT } from '@/lib/layout';
import { useLayoutWidths } from '@/lib/useLayoutWidths';
import { readProjectOrder, useNavigationOrder } from '@/lib/useNavigationOrder';
import type { WorktreePull } from './PullRequests';

type ProjectPulls = { repository?: string; error?: string; stale?: boolean; worktreePulls?: WorktreePull[] };
type MoveWorkspace = (workspace: Workspace, projectId: string) => void;

const focusDemo = import.meta.env.DEV
  && new URLSearchParams(location.search).has('mock') && new URLSearchParams(location.search).has('project-focus');

export function Sidebar({ pullRequestsByProject }: { pullRequestsByProject?: Record<string, ProjectPulls> } = {}) {
  const paletteKey = effectiveShortcut('palette', useShortcutBindings());
  const { data: projects = [], isSuccess: projectsLoaded } = useProjects();
  const projectOrder = useNavigationOrder('projects', projects.map((p) => p.id), 'vertical', projectsLoaded);
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  const selectedId = useUiStore((s) => s.projectId);
  const focusedProject = projectsById.get(selectedId ?? '') ?? projects[0];
  const open = useUiStore((s) => s.sidebarOpen);
  const newWsFor = useUiStore((s) => s.newWorkspaceFor);
  const addOpen = useUiStore((s) => s.addProjectOpen);
  const creatingFor = projects.find((p) => p.id === newWsFor) ?? null;
  const { left: width, leftMax } = useLayoutWidths();
  const ui = useUiStore.getState;
  const qc = useQueryClient();
  const removeProject = useMutation({
    mutationFn: async ({ id }: Project) => {
      const agents = await projectAgentCount(qc, id);
      await api.projectDelete(id, false);
      return agents;
    },
    onSuccess: async (agents, { id, name }) => {
      await qc.cancelQueries({ queryKey: qk.projects, exact: true });
      const order = readProjectOrder((qc.getQueryData<Project[]>(qk.projects) ?? []).map((project) => project.id));
      const index = order.indexOf(id);
      const nextId = order[index - 1] ?? order[index + 1];
      qc.setQueryData<Project[]>(qk.projects, (current) => current?.filter((project) => project.id !== id));
      if (ui().projectId === id) {
        if (nextId) {
          selectProject(nextId, qc.getQueryData<Workspace[]>(qk.workspaces(nextId, true)));
          ui().setCollapsed(nextId, false);
        } else {
          ui().selectWorkspace('', null);
        }
      }
      toast(`Closed “${name}”.${agentsKeepRunning(agents)}`, 'info', {
        label: 'Undo',
        run: () => void reopenSavedProject(qc, id).catch((error) => toast(errMsg(error), 'error')),
      });
      await qc.invalidateQueries();
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  const moveWorkspace = useMutation({
    mutationFn: ({ workspace, projectId }: { workspace: Workspace; projectId: string }) =>
      api.workspaceMove(workspace.id, workspace.project_id, projectId),
    onSuccess: async (moved, { workspace }) => {
      await qc.cancelQueries({ queryKey: qk.allWorkspaces });
      const source = workspace.project_id;
      const target = moved.project_id;
      for (const archived of [true, false]) {
        qc.setQueryData<Workspace[]>(qk.workspaces(source, archived), (items) =>
          items?.filter((item) => item.id !== moved.id));
        if (archived || moved.archived_at == null) {
          qc.setQueryData<Workspace[]>(qk.workspaces(target, archived), (items) =>
            [moved, ...(items ?? []).filter((item) => item.id !== moved.id)]);
        }
      }
      useFileStore.getState().moveWorkspace(moved.id, target, workspace.work_dir === projectsById.get(source)?.path);
      useUiStore.setState((state) => ({
        collapsed: { ...state.collapsed, [target]: false },
        ...(state.workspaceId === moved.id && { projectId: target }),
        historyTabs: Object.fromEntries(Object.entries(state.historyTabs).map(([id, tabs]) => [
          id, Object.fromEntries(Object.entries(tabs).map(([sid, tab]) => [
            sid, tab.workspace.id === moved.id ? { ...tab, workspace: moved } : tab,
          ])),
        ])),
      }));
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.allWorkspaces }),
        qc.invalidateQueries({ queryKey: qk.historySessions }),
        qc.invalidateQueries({ queryKey: ['history-claude'] }),
        qc.invalidateQueries({ queryKey: ['history-codex'] }),
        qc.invalidateQueries({ queryKey: qk.allOrchestrationWorkspaceLinks }),
        qc.invalidateQueries({ queryKey: ['palette-search'] }),
      ]);
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  const move: MoveWorkspace = (workspace, projectId) => {
    if (!moveWorkspace.isPending) moveWorkspace.mutate({ workspace, projectId });
  };

  return (
    <>
      <PanelReveal width={open ? width : 0} side="left" splitter={
        <ResizeHandle
          side="left"
          label="Resize sidebar"
          value={width}
          min={LEFT.min}
          max={leftMax}
          onChange={(px) => ui().setSidebarWidth(px)}
          onReset={() => ui().setSidebarWidth(LEFT.def)}
        />
      }>
        <SidebarLayout aria-label="Sidebar" style={{ width }} className="gap-2 pb-2">
          <button
            type="button"
            onClick={() => ui().setCmdOpen(true)}
            aria-keyshortcuts={shortcutLabel(paletteKey, true)}
            className="mx-2 flex h-9 items-center gap-2 rounded-lg border border-input bg-surface px-2 text-left text-muted-foreground hover:bg-accent"
          >
            <Search className="size-4 shrink-0" />
            <TruncatedText className="flex-1 truncate text-xs">Search conversations, commands…</TruncatedText>
            <Kbd>{shortcutLabel(paletteKey)}</Kbd>
          </button>

          {focusDemo && focusedProject ? (
            <nav className="mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto py-1" aria-label="Project workspaces">
              <ProjectNode key={focusedProject.id} project={focusedProject} reorder={projectOrder} pulls={pullRequestsByProject?.[focusedProject.id]} removeProject={removeProject}
                switcher={<FocusProjectSwitcher project={focusedProject} projects={projects} />} />
            </nav>
          ) : <div data-reorder-scroll className="mx-1 my-1 min-h-0 flex-1 overflow-y-auto px-1">
            <div className="sticky top-0 z-10 flex h-8 items-center justify-between bg-sidebar pl-2">
              <span className="text-sm font-medium text-muted-foreground">Projects</span>
              <RecentProjects projects={projects} />
            </div>
            <nav className="flex flex-col gap-2" aria-label="Projects">
              {projects.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">No projects yet. Click + to add or reopen a project.</p>
              ) : (
                projectOrder.order.map((id) => <ProjectNode key={id} project={projectsById.get(id)!} reorder={projectOrder}
                  projects={projects} pullsByProject={pullRequestsByProject} removeProject={removeProject} moveWorkspace={move} />)
              )}
            </nav>
          </div>}
        </SidebarLayout>
      </PanelReveal>
      {creatingFor ? <CreateWorkspaceDialog project={creatingFor} open onOpenChange={(o) => !o && ui().setNewWorkspaceFor(null)} /> : null}
      <AddProjectDialog open={addOpen} onOpenChange={(o) => ui().setAddProjectOpen(o)} />
    </>
  );
}

type ProjectRemoval = { mutate: (project: Project) => void; isPending: boolean };

function selectProject(id: string, workspaces: Workspace[] = []) {
  const ui = useUiStore.getState();
  const available = workspaces.filter((ws) => ws.project_id === id && ws.deleted_at == null
    && (ws.archived_at == null || ui.reopenedWorkspaceIds.includes(ws.id)));
  const recent = ui.recentWorkspaceIds.find((workspaceId) => available.some((ws) => ws.id === workspaceId));
  ui.selectWorkspace(id, recent ?? available[0]?.id ?? null);
}

function RecentProjects({ projects }: { projects: Project[] }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const qc = useQueryClient();
  const closed = useQuery({ queryKey: qk.removedProjects, queryFn: api.removedProjects, enabled: open });
  const reopen = useMutation({
    mutationFn: (id: string) => api.projectRestore(id),
    onSuccess: async (project) => {
      const ui = useUiStore.getState();
      ui.selectWorkspace(project.id, null);
      ui.setCollapsed(project.id, false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.projects }),
        qc.invalidateQueries({ queryKey: qk.allWorkspaces }),
        qc.invalidateQueries({ queryKey: qk.historySessions }),
      ]);
      setOpen(false);
    },
  });
  const openIds = new Set(projects.map(({ id }) => id));
  const query = search.trim().toLowerCase();
  const matches = (closed.data ?? []).filter(({ id, name, path }) =>
    !openIds.has(id) && (name.toLowerCase().includes(query) || path.toLowerCase().includes(query)));

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) setSearch(''); }}>
      <PopoverTrigger asChild>
        <Button variant="muted" size="icon-sm" aria-label="Add or reopen a project" title="Add or reopen a project">
          <Plus />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Closed projects" className="flex max-h-[min(26rem,var(--popup-height))] w-72 flex-col overflow-hidden p-0"
        onCloseAutoFocus={(event) => { if (useUiStore.getState().addProjectOpen) event.preventDefault(); }}>
        <div className="shrink-0 border-b border-border p-2">
          <Input aria-label="Search projects" placeholder="Search projects…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-1.5">
          <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">Closed projects</h3>
          {closed.isPending && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">Loading projects…</p>}
          {closed.isError && <p role="alert" className="px-2 py-2 text-xs text-destructive">Could not load closed projects.</p>}
          {reopen.isError && <p role="alert" className="px-2 py-2 text-xs text-destructive">{errMsg(reopen.error)}</p>}
          {closed.isSuccess && matches.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">{query ? 'No matching projects' : 'No closed projects'}</p>}
          <ul>
            {matches.map((project) => (
              <li key={project.id}>
                <Button variant="ghost" size="sm"
                  className="w-full justify-start px-2" title={project.path}
                  disabled={reopen.isPending} onClick={() => reopen.mutate(project.id)}>
                  <TruncatedText className="truncate">{project.name}</TruncatedText>
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <div className="shrink-0 border-t border-border p-1.5">
          <Button variant="ghost" size="sm" className="w-full justify-start px-2" disabled={reopen.isPending} onClick={() => {
            setOpen(false);
            useUiStore.getState().setAddProjectOpen(true);
          }}>
            <Plus data-icon="inline-start" /> Add project
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function FocusProjectSwitcher({ project, projects }: { project: Project; projects: Project[] }) {
  const { data: workspaces } = usePaletteWorkspaces();

  useEffect(() => {
    if (!workspaces || projects.some(({ id }) => id === useUiStore.getState().projectId)) return;
    selectProject(project.id, workspaces);
  }, [project.id, projects, workspaces]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" aria-label={`Switch project: ${project.name}`} className="min-w-0 flex-1 justify-between">
          <TruncatedText className="truncate">{project.name}</TruncatedText>
          <ChevronsUpDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {projects.map(({ id, name }) => (
          <DropdownMenuItem key={id} onSelect={() => { if (id !== project.id) selectProject(id, workspaces); }}>
            <span className="flex-1">{name}</span>
            {id === project.id && <Check aria-label="Current project" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useUiStore.getState().setAddProjectOpen(true)}><Plus /> Add or manage projects</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProjectNode({ project, reorder, switcher, pulls, projects = [], pullsByProject, removeProject, moveWorkspace }: {
  project: Project;
  reorder: ReturnType<typeof useNavigationOrder>;
  switcher?: ReactNode;
  pulls?: ProjectPulls;
  projects?: Project[];
  pullsByProject?: Record<string, ProjectPulls>;
  removeProject: ProjectRemoval;
  moveWorkspace?: MoveWorkspace;
}) {
  const pathLabel = usePathLabel();
  const collapsed = useUiStore((s) => !!s.collapsed[project.id]);
  const toggle = useUiStore((s) => s.toggleCollapsed);
  const selectedProject = useUiStore((s) => s.projectId === project.id);
  const selectedWs = useUiStore((s) => s.workspaceId);
  const reopenedWorkspaceIds = useUiStore((s) => s.reopenedWorkspaceIds);
  const { data: projectWorkspaces = [], isSuccess: workspacesLoaded } = useWorkspaces(project.id, true);
  const workspaces = projectWorkspaces.filter((w) => w.deleted_at == null && (w.archived_at == null || reopenedWorkspaceIds.includes(w.id)));
  const { data: links = [], isSuccess: linksLoaded } = useQuery({
    queryKey: qk.orchestrationWorkspaceLinks(project.id),
    queryFn: () => api.orchestrationWorkspaceLinks(project.id),
    enabled: workspaces.length > 0,
    retry: false,
  });
  const workspacesById = new Map(workspaces.map((w) => [w.id, w]));
  const parents = new Map<string, string>();
  for (const link of links) {
    if (!workspacesById.has(link.workspace_id) || !workspacesById.has(link.parent_workspace_id)) continue;
    // A coordinator session can move to another workspace after dispatch.
    let ancestor: string | undefined = link.parent_workspace_id;
    while (ancestor && ancestor !== link.workspace_id) ancestor = parents.get(ancestor);
    if (!ancestor) parents.set(link.workspace_id, link.parent_workspace_id);
  }
  const childrenByParent = new Map<string, string[]>();
  const selectedAncestors = new Set<string>();
  for (const { id: child } of workspaces) {
    const parent = parents.get(child);
    if (!parent) continue;
    const children = childrenByParent.get(parent) ?? [];
    children.push(child);
    childrenByParent.set(parent, children);
  }
  for (let parent = selectedWs ? parents.get(selectedWs) : undefined; parent; parent = parents.get(parent)) {
    selectedAncestors.add(parent);
  }
  const roots = workspaces.filter((w) => !parents.has(w.id)).map((w) => w.id);
  const workspaceOrder = useNavigationOrder(`workspaces:${project.id}`, roots, 'vertical', workspacesLoaded && (linksLoaded || !workspaces.length));
  const [renaming, setRenaming] = useState(false);
  const [editingPostscript, setEditingPostscript] = useState(false);
  const [showCodegraph, setShowCodegraph] = useState(false);
  const qc = useQueryClient();
  const destinations = projects.filter((item) => item.id !== project.id && !item.missing && !item.closed);

  function renderWorkspace(id: string, order: ReturnType<typeof useNavigationOrder>): ReactNode {
    const workspace = workspacesById.get(id)!;
    const children = childrenByParent.get(id);
    const repoProject = workspace.worktree_repo && workspace.worktree_repo !== project.path
      ? projects.find((item) => item.path === workspace.worktree_repo) : project;
    const repoPulls = repoProject?.id === project.id ? pulls ?? pullsByProject?.[project.id]
      : repoProject && pullsByProject?.[repoProject.id];
    const repository = repoProject && !repoProject.missing && (!repoPulls?.error || repoPulls.stale) ? repoPulls?.repository : undefined;
    const linkedPulls = workspace.dir_kind === 'worktree' && !workspace.worktree_removed && workspace.branch
      ? repoPulls?.worktreePulls?.filter((pull) => pull.headRefName === workspace.branch)
        .sort((a, b) => Number(b.state === 'OPEN') - Number(a.state === 'OPEN') || b.number - a.number)
      : undefined;
    const moveTo = moveWorkspace && destinations.length ? (projectId: string) => moveWorkspace(workspace, projectId) : undefined;
    return (
      <WorkspaceTreeItem key={id} workspace={workspace} reorder={order} selected={selectedWs === id}
        repository={repository} linkedPulls={linkedPulls}
        moveTo={moveTo && { projects: destinations, run: moveTo }}
        externalDrop={moveTo && {
          target: (element) => {
            const header = element?.closest<HTMLElement>('[data-workspace-drop-project]');
            return header && destinations.some((p) => p.id === header.dataset.workspaceDropProject) ? header : null;
          },
          move: (header) => moveTo(header.dataset.workspaceDropProject!),
        }}
        activeDescendant={selectedAncestors.has(id) ? selectedWs : undefined}
        onSelect={() => useUiStore.getState().selectWorkspace(project.id, id)}>
        {children && <WorkerWorkspaces parentId={id} ids={children} renderWorkspace={renderWorkspace} />}
      </WorkspaceTreeItem>
    );
  }

  return (
    <div className="flex flex-col">
      <SidebarContextMenu label={`Options for project ${project.name}`} row={
        <div {...(switcher ? {} : reorder.row(project.id))}
          data-workspace-drop-project={moveWorkspace && !project.missing ? project.id : undefined}
          className={cn('flex items-center rounded-lg transition-colors motion-reduce:transition-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-menu-open:bg-sidebar-accent data-menu-open:text-sidebar-accent-foreground data-[reorder-drop]:bg-sidebar-accent data-[reorder-drop]:outline-2 data-[reorder-drop]:outline-sidebar-primary data-[reorder-drop]:-outline-offset-2',
          selectedProject && (selectedWs ? 'bg-muted/55' : 'bg-sidebar-accent font-medium text-sidebar-accent-foreground ring-1 ring-inset ring-sidebar-primary/25'), reorder.indicator)}>
          {!switcher && (
            <Button type="button" variant="ghost" size="icon-sm" className="shrink-0"
              aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${project.name}`} aria-expanded={!collapsed}
              onClick={() => toggle(project.id)}>
              <ChevronRight className={cn('text-muted-foreground transition-transform duration-150 motion-reduce:transition-none', !collapsed && 'rotate-90')} />
            </Button>
          )}
          {switcher ?? <button
            {...reorder.item(project.id)}
            type="button"
            className="flex h-8 min-w-0 flex-1 touch-none select-none items-center gap-1.5 rounded-lg px-1.5 text-left focus-visible:outline-2 focus-visible:outline-sidebar-ring focus-visible:-outline-offset-2"
            aria-current={selectedProject ? 'true' : undefined}
            onClick={() => {
              if (!selectedProject) {
                useUiStore.getState().selectWorkspace(project.id, workspaceOrder.order[0] ?? null);
                if (collapsed) toggle(project.id);
              }
            }}
          >
            <TruncatedText className={cn('min-w-0 flex-1 truncate text-sm leading-5 font-medium', selectedProject && 'font-semibold')}>{project.name}</TruncatedText>
            {project.missing ? (
              <Tooltip content="The project folder no longer exists">
                <AlertTriangle className="size-3.5 shrink-0 text-st-blocked" />
              </Tooltip>
            ) : null}
          </button>}
          <Tooltip content={`New workspace in ${project.name}`}>
            <Button
              variant="muted"
              size="icon-sm"
              className="shrink-0"
              onClick={() => useUiStore.getState().setNewWorkspaceFor(project.id)}
              aria-label={`New workspace in ${project.name}`}
              disabled={project.missing}
            >
              <Plus />
            </Button>
          </Tooltip>
        </div>
      }>
        <DropdownMenuGroup>
          <DropdownMenuItem disabled className="font-mono text-xs">{pathLabel(project.path)}</DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
          <DropdownMenuItem disabled={project.missing} onSelect={() => setShowCodegraph(true)}>CodeGraph Index</DropdownMenuItem>
          <DropdownMenuItem disabled={project.missing} onSelect={() => setEditingPostscript(true)}>Worktree Postscript</DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={removeProject.isPending} onSelect={() => removeProject.mutate(project)}>
            Close project
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </SidebarContextMenu>
      <AnimatePresence initial={false}>
        {(switcher || !collapsed) && <ProjectList>
          {workspaces.length === 0 ? <li className="px-2 py-1.5 text-xs text-muted-foreground">No workspaces yet</li> : null}
          {workspaceOrder.order.map((id) => renderWorkspace(id, workspaceOrder))}
        </ProjectList>}
      </AnimatePresence>
      <RenameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="Rename project"
        initial={project.name}
        onSave={async (name) => {
          await api.projectRename(project.id, name);
          qc.invalidateQueries({ queryKey: qk.projects });
        }}
      />
      {showCodegraph && <ProjectCodegraphDialog project={project} onClose={() => setShowCodegraph(false)} />}
      {editingPostscript && <WorktreePostscriptDialog projectId={project.id} onClose={() => setEditingPostscript(false)} />}
    </div>
  );
}

function WorkerWorkspaces({ parentId, ids, renderWorkspace }: {
  parentId: string;
  ids: string[];
  renderWorkspace: (id: string, order: ReturnType<typeof useNavigationOrder>) => ReactNode;
}) {
  const order = useNavigationOrder(`worker-workspaces:${parentId}`, ids, 'vertical');
  return (
    <ul aria-label="Worker workspaces" className="flex flex-col gap-0.5">
      {order.order.map((id) => renderWorkspace(id, order))}
    </ul>
  );
}

function ProjectList({ children }: { children: React.ReactNode }) {
  const reduced = useReduceInterfaceMotion();
  const present = useIsPresent();
  return (
    <motion.ul
      className="ml-4 flex flex-col gap-0.5 overflow-clip before:pointer-events-none before:h-0.5 before:shrink-0 before:content-['']"
      {...(!present && { inert: '' })}
      aria-hidden={!present || undefined}
      initial={{ height: reduced ? 'auto' : 0 }}
      animate={{ height: 'auto' }}
      exit={{ height: 0, transition: interfaceTransition(reduced, true) }}
      transition={interfaceTransition(reduced)}
    >
      {children}
    </motion.ul>
  );
}
