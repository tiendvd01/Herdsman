// The title bar: a tab for each open project, "+" to open another one, and the buttons of the details and of the side panel.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, PanelRight, Plus, SquareMenu, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { PanelSpace } from '@/components/layout/PanelReveal';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { AddProjectDialog } from '@/components/project/AddProjectDialog';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { RenameDialog } from '@/components/project/RenameDialog';
import { SessionDetails } from '@/components/session/SessionDetails';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { OverlayScrollbarX } from '@/components/ui/overlay-scrollbar';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusDot, type RobotState } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { ShortcutHint, Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { agentsWillStop, projectAgentCount, reopenSavedProject } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { usePathLabel } from '@/lib/homePath';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { IS_MAC, TRAFFIC_LIGHTS_PAD } from '@/lib/platform';
import { qk, useProjects, useSessionList, useSideChats } from '@/lib/queries';
import { useSessionOnView, useView } from '@/lib/sessions';
import { focusMessageBox, toggleDetails, toggleSidebar } from '@/lib/sidebarShortcuts';
import type { Project, Session } from '@/lib/types';
import { useDetailsBeside, useDetailsFit, useLayoutWidths, usePanelShows } from '@/lib/useLayoutWidths';
import { readProjectOrder, useNavigationOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { robotState, rowlessWorkers, useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

const selectProject = (id: string) => useUiStore.getState().selectProject(id);

export function ProjectBar() {
  const qc = useQueryClient();
  const { data: projects = [], isSuccess } = useProjects();
  const { data: sessions = [] } = useSessionList();
  const { data: sideChats = [] } = useSideChats();
  const workers = rowlessWorkers(sessions);
  const waitingAside = useUiStore(useShallow((s) => sideChats.filter(({ id, status }) => (s.statuses[id]?.state ?? status) === 'blocked')));
  const closing = useUiStore((s) => s.closing);
  const projectId = useUiStore((s) => s.projectId);
  const addOpen = useUiStore((s) => s.addProjectOpen);
  // The list of projects stands above the tabs, so no tab is selected while it shows.
  const listShown = useUiStore((s) => s.screen === 'project-list');
  const hasPanel = useUiStore((s) => s.screen === 'projects');
  const hasDetails = useUiStore((s) => s.screen === 'projects' && !s.panelMaximized) && projects.length > 0;
  const reorder = useNavigationOrder('projects', projects.map(({ id }) => id), 'horizontal', isSuccess);
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const bar = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const onView = useSessionOnView(projectId);
  const entry = useUiStore((s) => projectId ? s.sessionByProject[projectId] : undefined);

  // One of the open projects is always selected.
  useLayoutEffect(() => {
    if (isSuccess && !(projectId && projectsById.has(projectId))) useUiStore.setState({ projectId: reorder.order[0] ?? null });
  });
  // Without an entry the first session is on view. Keep it there when another one becomes the first.
  useLayoutEffect(() => {
    if (projectId && onView !== undefined && entry !== (onView?.id ?? null)) {
      useUiStore.getState().setSessionOnView(projectId, onView?.id ?? null);
    }
  });

  const [asking, setAsking] = useState<{ project: Project; agents: number }>();
  const invoker = useRef<Element | null>(null);
  const focusTabs = () => (bar.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? bar.current?.querySelector('button'))?.focus();

  const close = useMutation({
    mutationFn: ({ id }: Project) => api.projectDelete(id, false),
    onSuccess: async (_, { id, name }) => {
      await qc.cancelQueries({ queryKey: qk.projects, exact: true });
      const order = readProjectOrder((qc.getQueryData<Project[]>(qk.projects) ?? []).map((project) => project.id));
      const index = order.indexOf(id);
      const focused = document.activeElement?.closest<HTMLElement>('[data-reorder-id]')?.dataset.reorderId === id;
      if (useUiStore.getState().projectId === id) {
        useUiStore.setState({ projectId: order[index - 1] ?? order[index + 1] ?? null });
      }
      qc.setQueryData<Project[]>(qk.projects, (current) => current?.filter((project) => project.id !== id));
      if (focused) {
        // The query cache removes the tab in a timer of its own, which was set before this one.
        setTimeout(focusTabs);
      }
      setAsking(undefined);
      toast(t('Closed “{name}”.', { name }), 'info', {
        label: t('Undo'),
        run: () => void reopenSavedProject(qc, id).catch((error) => toast(errMsg(error), 'error')),
      });
      // Not awaited: every close button stays disabled until this mutation settles.
      void qc.invalidateQueries();
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  // Closing stops the agents of the project, so it asks first when any run.
  const requestClose = useMutation({
    mutationFn: ({ id }: Project) => projectAgentCount(qc, id),
    onSuccess: (agents, project) => {
      if (!agents) return close.mutate(project);
      invoker.current = document.activeElement;
      setAsking({ project, agents });
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
    const index = tabs.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[(next + tabs.length) % tabs.length].focus();
  }

  return (
    <header ref={bar} data-tauri-drag-region
      className={cn('flex h-shell-bar shrink-0 select-none items-center gap-2 pr-2',
        IS_MAC ? TRAFFIC_LIGHTS_PAD : 'pl-2')}>
      {projects.length > 0 && (
        <div className="glass group/scroller min-w-0 rounded-full p-1">
          {/* The selected tab sticks to the edges, so the scroll padding keeps it off a tab that gets the focus. */}
          <div ref={scroller} role="tablist" aria-label={t('Open projects')} data-project-tabs data-reorder-scroll onKeyDown={moveFocus}
            className="overflow-x-auto rounded-full scroll-px-29 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {/* As wide as the tabs at their minimum width, so that a tab sticks along the whole way. */}
            <div ref={track} className="flex gap-0.5"
              style={{ minWidth: `calc(var(--spacing) * ${reorder.order.length * 28.5})` }}>
              {reorder.order.map((id) => (
                <ProjectTab key={id} project={projectsById.get(id)!} selected={id === projectId && !listShown} tabStop={id === projectId} reorder={reorder}
                  sessions={[...sessions, ...waitingAside].filter((session) => session.project_id === id && !closing[session.id])} workers={workers}
                  closing={requestClose.isPending || close.isPending} onClose={requestClose.mutate} />
              ))}
            </div>
          </div>
          <OverlayScrollbarX target={scroller} content={track} />
        </div>
      )}
      <ClosedProjects projects={projects} />
      {/* Stays free next to many tabs, so that the user can move the window. */}
      <div data-tauri-drag-region className="min-w-16 flex-1 self-stretch" />
      {hasDetails && <DetailsToggle />}
      {hasPanel && <RightPanelToggle />}
      <AddProjectDialog open={addOpen} onOpenChange={useUiStore.getState().setAddProjectOpen} onAdded={selectProject} />
      {asking && (
        <ConfirmDialog open onOpenChange={() => { if (!close.isPending) setAsking(undefined); }} busy={close.isPending}
          title={t('Close project “{name}”?', { name: asking.project.name })}
          description={t('The project will stay in Herdsman. You can reopen it from Closed projects.{agents}', { agents: agentsWillStop(asking.agents) })}
          confirmLabel={t('Stop and close')}
          onConfirm={() => close.mutate(asking.project)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (invoker.current instanceof HTMLElement) invoker.current.focus();
            // The tab that had the focus is gone.
            if (document.activeElement === document.body) focusTabs();
          }} />
      )}
    </header>
  );
}

function ProjectTab({ project, selected, tabStop, reorder, sessions, workers, closing, onClose }: {
  project: Project;
  selected: boolean;
  /** The tab that the Tab key reaches, also while none is selected. */
  tabStop: boolean;
  reorder: ReturnType<typeof useNavigationOrder>;
  sessions: Session[];
  /** The IDs of those whose results the user does not have to see. */
  workers: Set<string>;
  closing: boolean;
  onClose: (project: Project) => void;
}) {
  const qc = useQueryClient();
  const pathLabel = usePathLabel();
  const statuses = useUiStore((s) => s.statuses);
  const viewed = useUiStore((s) => s.viewedCompletions);
  const [renaming, setRenaming] = useState(false);
  const states = sessions.map((session) => {
    const state = robotState(session, statuses[session.id], viewed[session.id]);
    return workers.has(session.id) && (state === 'done' || state === 'error') ? 'idle' : state;
  });

  return (
    <>
      <SidebarContextMenu label={t('Options for project {name}', { name: project.name })} row={
        <div {...reorder.row(project.id)} className={cn(reorder.indicator,
          'flex h-7 min-w-28 max-w-60 shrink items-center rounded-full pr-0.5 transition-colors motion-reduce:transition-none hover:bg-accent data-menu-open:bg-accent',
          selected && 'sticky inset-x-0 z-10 bg-selected backdrop-blur-xl hover:bg-selected data-menu-open:bg-selected')}>
          <button type="button" role="tab" aria-selected={selected} tabIndex={tabStop ? 0 : -1} {...reorder.item(project.id)}
            className={cn('flex h-full min-w-0 flex-1 touch-none items-center gap-1.5 rounded-full pr-0.5 pl-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
              selected ? 'font-semibold' : 'font-medium')}
            onClick={() => selectProject(project.id)}>
            {project.missing ? (
              <Tooltip content={t('The project folder no longer exists')}>
                <AlertTriangle role="img" aria-label={t('The project folder no longer exists')} className="size-4 shrink-0 text-destructive" />
              </Tooltip>
            ) : (
              <ProjectIcon project={project} />
            )}
            <TruncatedText className="min-w-0 truncate">{project.name}</TruncatedText>
            {' '}
            <Attention states={states} />
          </button>
          <Button variant="ghost" size="icon-sm" className="size-6 shrink-0 focus-visible:ring-inset focus-visible:ring-offset-0 [&_svg]:size-3"
            aria-label={t('Close project {name}', { name: project.name })} tabIndex={tabStop ? 0 : -1} disabled={closing} onClick={() => onClose(project)}>
            <X />
          </Button>
        </div>
      }>
        <DropdownMenuGroup>
          <DropdownMenuItem disabled className="font-mono text-xs text-muted-foreground data-[disabled]:opacity-100">{pathLabel(project.path)}</DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => setRenaming(true)}>{t('Rename')}</DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={closing} onSelect={() => onClose(project)}>{t('Close project')}</DropdownMenuItem>
        </DropdownMenuGroup>
      </SidebarContextMenu>
      <RenameDialog open={renaming} onOpenChange={setRenaming} title={t('Rename project')} initial={project.name}
        onSave={async (name) => {
          await api.projectRename(project.id, name);
          void qc.invalidateQueries({ queryKey: qk.projects });
        }} />
    </>
  );
}

const ATTENTION = { working: 'A thread is working', waiting: 'A thread waits for a background task', error: 'A thread has failed', done: 'A thread has finished' } as const;

/** The most urgent state of the sessions of a project. */
function Attention({ states }: { states: RobotState[] }) {
  const waiting = states.filter((state) => state === 'blocked').length;
  const status = (['working', 'waiting', 'error', 'done'] as const).find((state) => states.includes(state));
  return (
    // Its place opens and closes, so that the tabs after it do not jump.
    <span className={cn('flex shrink-0 justify-center transition-[width,margin] motion-reduce:transition-none', waiting || status ? 'w-5' : '-ml-1.5 w-0')}>
      {waiting ? (
        <Count attention className="appear">
          <span aria-hidden="true">{waiting}</span>
          <span className="sr-only">{waiting === 1 ? t('1 thread waits for an answer') : t('{waiting} threads wait for an answer', { waiting })}</span>
        </Count>
      ) : status && <StatusDot status={status} label={t(ATTENTION[status])} className="appear" />}
    </span>
  );
}

function ClosedProjects({ projects }: { projects: Project[] }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const qc = useQueryClient();
  const closed = useQuery({ queryKey: qk.removedProjects, queryFn: api.removedProjects, enabled: open });
  const reopen = useMutation({
    mutationFn: (id: string) => reopenSavedProject(qc, id),
    onSuccess: (_, id) => {
      selectProject(id);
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
        <Button variant="glass" size="icon" className="shrink-0" aria-label={t('Add or reopen a project')} title={t('Add or reopen a project')}>
          <Plus />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={t('Closed projects')} className="flex max-h-[min(26rem,var(--popup-height))] w-72 flex-col overflow-hidden p-0"
        onCloseAutoFocus={(event) => { if (useUiStore.getState().addProjectOpen) event.preventDefault(); }}>
        <div className="shrink-0 border-b border-border p-2">
          <Input aria-label={t('Search projects')} placeholder={t('Search projects…')} value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-1.5">
          <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">{t('Closed projects')}</h3>
          {closed.isPending && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">{t('Loading projects…')}</p>}
          {closed.isError && <p role="alert" className="px-2 py-2 text-xs text-destructive">{t('Could not load closed projects.')}</p>}
          {reopen.isError && <p role="alert" className="px-2 py-2 text-xs text-destructive">{errMsg(reopen.error)}</p>}
          {closed.isSuccess && matches.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">{query ? t('No matching projects') : t('No closed projects')}</p>}
          <ul>
            {matches.map((project) => (
              <li key={project.id}>
                <Button variant="ghost" size="sm" className="w-full justify-start px-2" title={project.path}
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
            <Plus data-icon="inline-start" /> {t('Add project')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Shows the details beside the session, or below this button while there is no room. It stands above the end of the centre. */
function DetailsToggle() {
  const binding = effectiveShortcut('session-details', useShortcutBindings());
  const fits = useDetailsFit();
  const over = useUiStore((s) => s.detailsOver);
  const shown = useDetailsBeside() || over;
  const { right } = useLayoutWidths();
  const { view } = useView();
  const before = useRef<HTMLElement | null>(null);
  // They were opened for what was on view then, and beside it they need no opening.
  useEffect(() => useUiStore.getState().setDetailsOver(false), [view, fits]);
  const label = shown ? t('Hide thread details') : t('Show thread details');
  return (
    <>
      <Popover open={over} onOpenChange={useUiStore.getState().setDetailsOver}>
        <Tooltip disableHoverableContent content={<ShortcutHint label={label} kbd={shortcutLabel(binding)} />}>
          <PopoverAnchor asChild>
            <Button variant="glass" size="icon" data-details-toggle="" className={cn('shrink-0', shown && 'text-tint')}
              aria-label={label} aria-keyshortcuts={shortcutLabel(binding, true)} aria-expanded={shown} onClick={toggleDetails}>
              <SquareMenu />
            </Button>
          </PopoverAnchor>
        </Tooltip>
        {/* The shortcuts go on working, as beside other details. */}
        <PopoverContent aria-label={t('Thread details')} data-beside="" sideOffset={10} className="p-0"
          onOpenAutoFocus={() => { before.current = document.activeElement as HTMLElement | null; }}
          onInteractOutside={(event) => { if (event.target instanceof Element && event.target.closest('[data-details-toggle]')) event.preventDefault(); }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // What the user went on to has the focus already.
            if (document.activeElement !== document.body) return;
            // WebKit gives a pressed button no focus, and takes it from the message box.
            if (before.current?.isConnected && before.current !== document.body) before.current.focus();
            else focusMessageBox();
          }}>
          <SessionDetails />
        </PopoverContent>
      </Popover>
      <PanelSpace width={right} />
    </>
  );
}

function RightPanelToggle() {
  const binding = effectiveShortcut('side-panel', useShortcutBindings());
  const rightOpen = usePanelShows();
  return (
    // The tooltip lies over the maximize button of the panel, so it must not stay when the mouse goes there.
    <Tooltip disableHoverableContent content={<ShortcutHint label={rightOpen ? t('Hide side panel') : t('Show side panel')} kbd={shortcutLabel(binding)} />}>
      <Button
        variant="glass"
        size="icon"
        className={cn('shrink-0', rightOpen && 'text-tint')}
        aria-label={rightOpen ? t('Hide side panel') : t('Show side panel')}
        aria-keyshortcuts={shortcutLabel(binding, true)}
        aria-expanded={rightOpen}
        onClick={() => toggleSidebar('right')}>
        <PanelRight />
      </Button>
    </Tooltip>
  );
}
