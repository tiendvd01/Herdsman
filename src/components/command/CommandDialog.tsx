import { usePathLabel } from '@/lib/homePath';
import { TruncatedText } from '@/components/ui/truncated-text';
// ⌘K: scoped conversation search and application navigation.
import { useEffect, useId, useRef, useState } from 'react';
import * as D from '@radix-ui/react-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ALargeSmall, Folder, Folders, FolderPlus, Moon, NotebookPen, Paintbrush, PanelLeft, PanelRight, Plus, Search, Settings, SquarePlus, ZoomIn, ZoomOut } from 'lucide-react';
import { contentPx, formatZoom } from '@/lib/uiZoom';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { effectiveShortcut, matchShortcut, runTabShortcut, shortcutLabel, syncShortcutMenu, tabPositions, useShortcutBindings } from '@/lib/keyboardShortcuts';
import type { ShortcutId } from '@/lib/keyboardShortcuts';
import { openFindInView } from '@/lib/findInView';
import { IS_MAC } from '@/lib/platform';
import { runZoomAction } from '@/lib/zoomShortcuts';
import { api, errMsg } from '@/lib/api';
import { cycleTheme, openClaudeConversation, openHistorySession, openWorkspaceInNeovim, openWorkspaceInZed, reopenSavedProject } from '@/lib/actions';
import { qk, usePaletteWorkspaces, useSavedProjects, useSessions } from '@/lib/queries';
import type { Workspace } from '@/lib/types';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { isDialogOpen, toggleSidebar } from '@/lib/sidebarShortcuts';
import { QuickOpenFiles, quickOpenNavigation } from '@/components/files/QuickOpenFiles';
import { RAIL_SCREENS } from '@/components/layout/NavigationRail';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';

const CATEGORIES = ['All', 'Workspaces', 'Projects', 'Actions', 'Settings'] as const;
type Category = (typeof CATEGORIES)[number];
type Scope = 'all' | 'project' | 'workspace';
type Entry = { key: string; group: string; run: () => void; node: React.ReactNode };

function ResultText({ title, detail }: { title: string; detail?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col py-1 leading-snug">
      <TruncatedText className="truncate text-sm">{title}</TruncatedText>
      {detail && <TruncatedText className="truncate text-xs text-muted-foreground">{detail}</TruncatedText>}
    </span>
  );
}

export function CommandDialog() {
  const qc = useQueryClient();
  const open = useUiStore((s) => s.cmdOpen);
  const setOpen = useUiStore((s) => s.setCmdOpen);
  const [fileMode, setFileMode] = useState(false);
  const modeRef = useRef(false);
  function changeMode(files: boolean) {
    modeRef.current = files;
    setFileMode(files);
  }
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      if (fileMode) changeMode(false);
      return;
    }
    const frame = requestAnimationFrame(() => content.current?.querySelector('input')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, fileMode]);

  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector('[data-record-shortcut]')) return;
      if (e.target instanceof Element && e.target.closest('[data-neovim-terminal]') && !(IS_MAC && e.metaKey)) return;
      const find = (e.code === 'KeyF' || e.key?.toLowerCase() === 'f') && !e.altKey && !e.shiftKey
        && (IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
      if (find && !isDialogOpen() && openFindInView(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const ui = useUiStore.getState();
      if (ui.cmdOpen && modeRef.current && quickOpenNavigation(e)) return;
      const id = matchShortcut(e);
      if (!id) return;
      if ((id === 'open-in-zed' || id === 'open-in-neovim') && (ui.screen !== 'projects' || !ui.workspaceId)) return;
      if (id === 'workspace-terminal') {
        const workspace = qc.getQueryData<Workspace[]>(qk.workspaces(ui.projectId ?? '', true))?.find((entry) => entry.id === ui.workspaceId);
        if (ui.screen !== 'projects' || !workspace || workspace.archived_at != null) return;
      }
      const zoom = id === 'in' || id === 'out' || id === 'reset' || id.startsWith('text-');
      const dialog = isDialogOpen();
      const insidePalette = ui.cmdOpen && (id === 'palette' || id === 'quick-open' || id === 'settings');
      if (dialog && !insidePalette && !zoom && id !== 'close-tab' && !id.startsWith('tab-')) return;
      e.preventDefault();
      e.stopPropagation();
      if ((e.repeat && !zoom) || (dialog && !insidePalette && !zoom)) return;
      switch (id) {
        case 'quick-open':
          ui.setCmdOpen(!ui.cmdOpen || !modeRef.current);
          changeMode(true);
          break;
        case 'palette':
          ui.setCmdOpen(!ui.cmdOpen || modeRef.current);
          changeMode(false);
          break;
        case 'settings': ui.setCmdOpen(false); ui.setScreen('settings'); break;
        case 'add-project': ui.setScreen('projects'); ui.setAddProjectOpen(true); break;
        case 'new-workspace': if (ui.projectId) { ui.setScreen('projects'); ui.setNewWorkspaceFor(ui.projectId); } break;
        case 'new-session': {
          const workspace = qc.getQueryData<Workspace[]>(qk.workspaces(ui.projectId ?? '', true))?.find((entry) => entry.id === ui.workspaceId);
          if (workspace && workspace.archived_at == null) ui.setSessionLauncherOpen(true);
          break;
        }
        case 'new-note': ui.setNoteDialog({}); break;
        case 'open-in-zed': if (ui.workspaceId) void openWorkspaceInZed(ui.workspaceId); break;
        case 'open-in-neovim': if (ui.workspaceId) void openWorkspaceInNeovim(ui.workspaceId); break;
        case 'theme': cycleTheme(); break;
        case 'sidebar': toggleSidebar('left'); break;
        case 'side-panel': toggleSidebar('right'); break;
        case 'workspace-terminal': {
          const open = !ui.rightOpen || !ui.workspaceTerminalOpen;
          ui.setWorkspaceTerminalOpen(open);
          if (open && !ui.rightOpen) ui.setRightOpen(true);
          break;
        }
        case 'in': case 'out': case 'reset': case 'text-in': case 'text-out': case 'text-reset':
          runZoomAction(id);
          break;
        default: runTabShortcut(id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    let stop: Promise<() => void> | undefined;
    if (isTauri()) {
      stop = listen<string>('ui-shortcut', ({ payload }) => {
        if (document.querySelector('[data-record-shortcut]')) return;
        if (payload === 'close-tab' && !isDialogOpen()) runTabShortcut(payload);
        if (payload === 'in' || payload === 'out' || payload === 'reset') runZoomAction(payload);
      });
      void stop.catch((error) => toast(errMsg(error), 'error'));
      void syncShortcutMenu().catch((error) => toast(errMsg(error), 'error'));
    }
    return () => {
      window.removeEventListener('keydown', onKey, true);
      void stop?.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [qc]);

  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Portal>
        <D.Overlay className="command-backdrop fixed inset-0 z-50 bg-scrim" />
        <D.Content
          ref={content}
          aria-describedby={undefined}
          {...(!open && { inert: '' })}
          onOpenAutoFocus={() => {
            previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = previousFocus.current;
            previousFocus.current = null;
            if (!target || useUiStore.getState().cmdOpen || document.activeElement !== document.body) return;
            const destination = target.isConnected && !target.closest('[inert], [hidden]')
              ? target
              : document.querySelector<HTMLElement>('main');
            destination?.focus({ preventScroll: true });
          }}
          className="command-palette fixed left-1/2 top-[min(12%,120px)] z-50 flex max-h-[82%] w-[min(600px,calc(100%-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-surface focus:outline-none"
        >
          <D.Title className="sr-only">{fileMode ? 'Quick Open File' : 'Command menu'}</D.Title>
          {fileMode
            ? <QuickOpenFiles close={() => setOpen(false)} />
            : <CommandBody close={() => setOpen(false)} openFiles={() => { changeMode(true); setOpen(true); }} />}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function CommandBody({ close, openFiles }: { close: () => void; openFiles: () => void }) {
  const pathLabel = usePathLabel();
  const bindings = useShortcutBindings();
  const hotkey = (id: ShortcutId) => shortcutLabel(effectiveShortcut(id, bindings));
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [category, setCategory] = useState<Category>('All');
  const [scope, setScope] = useState<Scope | null>(null);
  const [activeKey, setActiveKey] = useState<string>();
  const resultsId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const projectId = useUiStore((s) => s.projectId);
  const workspaceId = useUiStore((s) => s.workspaceId);
  const recentWorkspaceIds = useUiStore((s) => s.recentWorkspaceIds);
  const statuses = useUiStore((s) => s.statuses);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const zoom = useUiStore((s) => s.zoom);
  const contentStep = useUiStore((s) => s.contentStep);
  const projectsQuery = useSavedProjects();
  const workspacesQuery = usePaletteWorkspaces();
  const projects = projectsQuery.data ?? [];
  const workspaces = workspacesQuery.data ?? [];
  const { data: sessions = [] } = useSessions(workspaceId);
  const project = projects.find((p) => p.id === projectId);
  const ws = workspaces.find((w) => w.id === workspaceId && w.project_id === projectId);
  const selectedScope = scope ?? (ws ? 'workspace' : project ? 'project' : 'all');
  const invalidScope = (selectedScope === 'workspace' && !ws) || (selectedScope === 'project' && !project);
  const contextPending = scope === null && (
    (!!projectId && projectsQuery.isPending) || (!!workspaceId && workspacesQuery.isPending)
  );
  const query = q.trim();
  const needle = query.toLowerCase();
  const browseSessions = category === 'All' && !query && !invalidScope && !contextPending;
  const searchEnabled = category === 'All' && !!query && !invalidScope && !contextPending && debounced === query;
  const browseDetached = browseSessions && selectedScope !== 'workspace';
  const scopedProjectId = selectedScope === 'project' ? project?.id : undefined;
  const scopedWorkspaceId = selectedScope === 'workspace' ? ws?.id : undefined;

  useEffect(() => {
    if (!contextPending && scope === null) setScope(selectedScope);
  }, [contextPending, scope, selectedScope]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  const managed = useQuery({
    queryKey: ['palette-search', 'managed', query, scopedProjectId, scopedWorkspaceId],
    queryFn: () => api.search(query, scopedWorkspaceId, scopedProjectId),
    enabled: searchEnabled || browseDetached,
    retry: false,
    gcTime: 0,
  });
  const legacy = useQuery({
    queryKey: ['palette-search', 'claude', query, scopedProjectId, scopedWorkspaceId],
    queryFn: () => api.claudeSearch(query, { workspaceId: scopedWorkspaceId, projectId: scopedProjectId }),
    enabled: searchEnabled || browseSessions,
    retry: false,
    gcTime: 0,
  });

  const ui = useUiStore.getState();
  const entries: Entry[] = [];
  const shows = (kind: Category) => category === 'All' || category === kind;
  const matches = (...fields: (string | null | undefined)[]) =>
    fields.some((field) => field?.toLowerCase().includes(needle));
  const location = (projectName: string, workspaceName: string | null) =>
    [projectName, workspaceName ?? 'New workspace'].join(' › ');

  function openSession(projectId: string, workspaceId: string, sessionId: string, done: boolean) {
    ui.reopenWorkspace(projectId, workspaceId);
    if (done) ui.addTempTab(workspaceId, sessionId);
    ui.selectSession(workspaceId, sessionId);
  }

  async function openFoundSession(projectId: string, workspaceId: string, sessionId: string) {
    try {
      if (workspaces.some((w) => w.id === workspaceId && w.deleted_at != null)) {
        await openHistorySession(qc, await api.sessionRehome(sessionId));
        ui.setScreen('projects');
        return;
      }
      if (projects.some((project) => project.id === projectId && project.closed)) {
        await reopenSavedProject(qc, projectId);
      }
      const session = await api.sessionGet(sessionId);
      openSession(projectId, workspaceId, sessionId, (statuses[sessionId]?.state ?? session.status) === 'done');
      ui.setScreen('projects');
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  async function openProjectDestination(id: string, destination: string | null) {
    try {
      if (projects.some((project) => project.id === id && project.closed)) {
        await reopenSavedProject(qc, id);
      }
      ui.setCollapsed(id, false);
      if (id !== projectId || destination !== workspaceId) ui.selectWorkspace(id, destination);
      ui.setScreen('projects');
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  function workspaceEntry(workspace: Workspace, group: string): Entry {
    const name = projects.find((p) => p.id === workspace.project_id)?.name;
    return {
      key: 'w-' + workspace.id,
      group,
      run: () => void openProjectDestination(workspace.project_id, workspace.id),
      node: <><Folder className="size-4 shrink-0 text-muted-foreground" />
        <ResultText title={workspace.name ?? 'New workspace'} detail={name} /></>,
    };
  }

  const availableWorkspaces = workspaces.filter((w) => w.archived_at === null);
  if (shows('Workspaces')) {
    const recentIds = new Set([...(workspaceId ? [workspaceId] : []), ...recentWorkspaceIds]);
    if (category === 'All' && !needle) {
      for (const id of recentIds) {
        const workspace = availableWorkspaces.find((w) => w.id === id);
        if (workspace) entries.push(workspaceEntry(workspace, 'Recent workspaces'));
      }
    }
    for (const workspace of availableWorkspaces) {
      if (category === 'All' && !needle && recentIds.has(workspace.id)) continue;
      if (matches(workspace.name ?? 'New workspace', workspace.branch, workspace.work_dir)) {
        entries.push(workspaceEntry(workspace, 'Workspaces'));
      }
    }
  }

  if (shows('Projects')) {
    for (const p of projects) {
      if (!matches(p.name, p.path, pathLabel(p.path))) continue;
      entries.push({
        key: 'p-' + p.id,
        group: 'Projects',
        run: () => void openProjectDestination(
          p.id, p.id === projectId ? workspaceId : availableWorkspaces.find((w) => w.project_id === p.id)?.id ?? null,
        ),
        node: <><Folders className="size-4 shrink-0 text-muted-foreground" />
          <ResultText title={p.name} detail={pathLabel(p.path)} /></>,
      });
    }
  }

  if (category === 'All' && !needle && ws && project) {
    for (const session of [...sessions].sort((a, b) => b.updated_at - a.updated_at)) {
      const status = statuses[session.id]?.state ?? session.status;
      entries.push({
        key: 's-' + session.id,
        group: 'Sessions',
        run: () => { ui.setScreen('projects'); openSession(project.id, ws.id, session.id, status === 'done'); },
        node: <><StatusDot status={status} />
          <ResultText title={session.title ?? 'New session'} detail={location(project.name, ws.name)} /></>,
      });
    }
  }

  const managedHits = searchEnabled || browseDetached ? managed.data ?? [] : [];
  for (const hit of managedHits) {
    const detached = workspaces.some((w) => w.id === hit.workspace_id && w.deleted_at != null);
    entries.push({
      key: 's-' + hit.session_id,
      group: detached ? 'Sessions without a workspace' : 'Sessions',
      run: () => void openFoundSession(hit.project_id, hit.workspace_id, hit.session_id),
      node: <ResultText title={hit.session_title ?? 'New session'}
        detail={[detached ? hit.project_name : location(hit.project_name, hit.workspace_name), !detached && hit.workspace_archived && 'Archived', hit.snippet].filter(Boolean).join(' · ')} />,
    });
  }
  for (const hit of searchEnabled || browseSessions ? legacy.data ?? [] : []) {
    if (browseSessions && sessions.some((s) => s.engine_session_id === hit.claude_session_id)) continue;
    if (managedHits.some((s) => s.session_id === hit.session_id
      || (!hit.session_id && s.engine_session_id === hit.claude_session_id))) continue;
    const { session_id: sessionId, project_id: foundProject, workspace_id: foundWorkspace } = hit;
    entries.push({
      key: 'h-' + hit.claude_session_id,
      group: 'Claude conversations',
      run: () => {
        if (sessionId && foundProject && foundWorkspace) void openFoundSession(foundProject, foundWorkspace, sessionId);
        else { ui.setScreen('projects'); void openClaudeConversation(qc, hit); }
      },
      node: <ResultText title={hit.title ?? 'Conversation'}
        detail={[hit.project_name, hit.workspace_name ?? pathLabel(hit.cwd ?? ''), hit.snippet].filter(Boolean).join(' · ')} />,
    });
  }

  const commands: { label: string; category?: Category; kbd?: string; Icon: typeof Plus; run: () => void; show?: boolean; keywords?: string }[] = [
    { label: `New workspace in ${project?.name ?? 'project'}`, kbd: hotkey('new-workspace'), Icon: Plus, run: () => { if (project) { ui.setScreen('projects'); ui.setNewWorkspaceFor(project.id); } }, show: !!project },
    { label: 'New session in workspace', kbd: hotkey('new-session'), Icon: SquarePlus, run: () => ui.setSessionLauncherOpen(true), show: !!ws && ws.archived_at === null },
    { label: 'Quick Open File', kbd: hotkey('quick-open'), Icon: Search, run: openFiles },
    { label: 'Add project', kbd: hotkey('add-project'), Icon: FolderPlus, run: () => { ui.setScreen('projects'); ui.setAddProjectOpen(true); } },
    { label: sidebarOpen ? 'Hide sidebar' : 'Show sidebar', kbd: hotkey('sidebar'), Icon: PanelLeft, run: () => toggleSidebar('left') },
    { label: rightOpen ? 'Hide side panel' : 'Show side panel', kbd: hotkey('side-panel'), Icon: PanelRight, run: () => toggleSidebar('right') },
    { label: 'New note', kbd: hotkey('new-note'), Icon: NotebookPen, keywords: 'notes concept learn ai write', run: () => ui.setNoteDialog({}) },
    { label: 'Open notes', Icon: NotebookPen, keywords: 'notes concepts learned', run: () => ui.setScreen('notes') },
    // Notes and Settings already have their own Open commands.
    ...RAIL_SCREENS.filter(({ id }) => id !== 'notes' && id !== 'settings')
      .map(({ id, name, Icon }) => ({ label: `Open ${name}`, Icon, run: () => ui.setScreen(id) })),
    { label: 'Toggle theme', kbd: hotkey('theme'), Icon: Moon, run: cycleTheme },
    // zoom and content text size
    { label: `Zoom in (${formatZoom(zoom)})`, kbd: hotkey('in'), Icon: ZoomIn, run: ui.zoomIn, keywords: 'zoom bigger larger' },
    { label: `Zoom out (${formatZoom(zoom)})`, kbd: hotkey('out'), Icon: ZoomOut, run: ui.zoomOut, keywords: 'zoom smaller' },
    { label: 'Reset zoom', kbd: hotkey('reset'), Icon: ZoomIn, run: ui.zoomReset, keywords: 'zoom actual size 100%' },
    { label: `Increase text size (${contentPx(contentStep)}px)`, kbd: hotkey('text-in'), Icon: ALargeSmall, run: ui.contentBigger, keywords: 'font text size bigger' },
    { label: `Decrease text size (${contentPx(contentStep)}px)`, kbd: hotkey('text-out'), Icon: ALargeSmall, run: ui.contentSmaller, keywords: 'font text size smaller' },
    { label: 'Reset text size', kbd: hotkey('text-reset'), Icon: ALargeSmall, run: ui.contentReset, keywords: 'font text size default' },
    { label: 'Open settings', category: 'Settings', kbd: hotkey('settings'), Icon: Settings, run: () => ui.setScreen('settings') },
    ...tabPositions.map((position) => {
      const id = `tab-${position}` as const;
      return { label: `Switch to tab ${position}`, kbd: hotkey(id), Icon: SquarePlus,
        show: ui.screen === 'projects' && !!document.querySelector('[data-workspace-tabs]')?.querySelectorAll('[role="tab"]')[position - 1],
        run: () => requestAnimationFrame(() => runTabShortcut(id)) };
    }),
    { label: 'Close tab', kbd: hotkey('close-tab'), Icon: SquarePlus,
      show: ui.screen === 'projects' && !!document.querySelector('[data-workspace-tabs] [aria-selected="true"]'),
      run: () => requestAnimationFrame(() => runTabShortcut('close-tab')) },
    { label: 'Appearance', category: 'Settings', Icon: Paintbrush, keywords: 'settings theme font', run: () => ui.setScreen('settings') },
  ];
  for (const c of commands) {
    const group = c.category ?? 'Actions';
    if (!shows(group) || c.show === false) continue;
    if (needle && !`${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(needle)) continue;
    entries.push({
      key: `c-${c.label}`,
      group,
      run: c.run,
      node: (
        <>
          <c.Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex-1 text-sm">{c.label}</span>
          {c.kbd ? <kbd className="font-mono text-xs text-muted-foreground">{c.kbd}</kbd> : null}
        </>
      ),
    });
  }
  const searching = category === 'All' && !!query && !invalidScope
    && (!searchEnabled || managed.isPending || legacy.isPending);
  const searchError = ((searchEnabled || browseDetached) && managed.isError)
    || ((searchEnabled || browseSessions) && legacy.isError);
  const offerAllSessions = searchEnabled && selectedScope !== 'all' && !searching && !searchError
    && managedHits.length === 0 && !legacy.data?.length;
  const browsePending = (shows('Projects') && projectsQuery.isPending)
    || (shows('Workspaces') && workspacesQuery.isPending);
  const browseError = (shows('Projects') && projectsQuery.isError)
    || (shows('Workspaces') && workspacesQuery.isError);
  const selectedIndex = Math.max(0, entries.findIndex((entry) => entry.key === activeKey));
  const selectedEntry = entries[selectedIndex];
  const optionId = (key: string) => `${resultsId}-${encodeURIComponent(key)}`;

  useEffect(() => setActiveKey(undefined), [q, category, selectedScope, scopedProjectId, scopedWorkspaceId]);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedEntry?.key]);

  function pick(e: Entry) {
    close();
    e.run();
  }

  let lastGroup = '';
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 text-muted-foreground">
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-code px-2 has-[:focus-visible]:inset-ring-2 has-[:focus-visible]:inset-ring-ring">
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={entries.length > 0}
            aria-controls={resultsId}
            aria-activedescendant={selectedEntry ? optionId(selectedEntry.key) : undefined}
            aria-label="Search sessions, projects or commands"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveKey(entries[Math.min(entries.length - 1, selectedIndex + 1)]?.key);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveKey(entries[Math.max(0, selectedIndex - 1)]?.key);
              } else if (e.key === 'Enter' && selectedEntry) {
                e.preventDefault();
                pick(selectedEntry);
              }
            }}
            placeholder="Type a command or search…"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>
        <button type="button" onClick={close} className="h-[24px] shrink-0 rounded border border-border bg-muted px-1.5 font-mono text-xs text-muted-foreground">
          Esc
        </button>
      </div>
      <div role="group" aria-label="Result category" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 py-2">
        {CATEGORIES.map((item) => (
          <button key={item} type="button" aria-pressed={category === item}
            onClick={() => { setCategory(item); setActiveKey(undefined); }}
            className={cn('rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent', category === item && 'bg-accent text-foreground')}>
            {item}
          </button>
        ))}
      </div>
      {category === 'All' && (
        <label className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
          Session scope
          <select value={selectedScope} onChange={(e) => { setScope(e.target.value as Scope); setActiveKey(undefined); }}
            className="min-w-0 rounded border border-border bg-background px-2 py-1 text-foreground">
            <option value="all">All sessions</option>
            <option value="project" disabled={!project}>{project ? `Current project — ${project.name}` : 'Current project — none selected'}</option>
            <option value="workspace" disabled={!ws}>{ws ? `Current workspace — ${ws.name ?? 'New workspace'}` : 'Current workspace — none selected'}</option>
          </select>
        </label>
      )}
      <div ref={listRef} id={resultsId} role="listbox" aria-label="Results" className="flex min-h-0 max-h-[420px] flex-col overflow-y-auto p-1">
        {/* The footer offer announces an empty scoped search; a second live region here would be read twice. */}
        {entries.length === 0 && !searching && !searchError && !browseError && !browsePending && (category !== 'All' || !invalidScope)
          ? <p role={offerAllSessions ? undefined : 'status'} className="px-2 py-6 text-center text-xs text-muted-foreground">No results</p> : null}
        {entries.map((e, i) => {
          const header = e.group !== lastGroup;
          const divider = header && lastGroup !== '';
          lastGroup = e.group;
          return (
            <div key={e.key} role="presentation" className="flex flex-col">
              {divider ? <div aria-hidden="true" className="-mx-1 my-1 h-px bg-border" /> : null}
              {header ? <span aria-hidden="true" className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{e.group}</span> : null}
              <button
                type="button"
                role="option"
                id={optionId(e.key)}
                aria-selected={i === selectedIndex}
                tabIndex={-1}
                data-active={i === selectedIndex}
                onMouseMove={() => setActiveKey(e.key)}
                onClick={() => pick(e)}
                className={cn('flex min-h-9 items-center gap-2 rounded-md px-2 text-left', i === selectedIndex && 'bg-accent')}
              >
                {e.node}
              </button>
            </div>
          );
        })}
      </div>
      {category === 'All' && invalidScope && <p role="status" className="border-t border-border px-3 py-2 text-xs">Choose an available session scope.</p>}
      {searching && <p role="status" className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Searching sessions…</p>}
      {(searchError || browseError) && <p role="alert" className="border-t border-border px-3 py-2 text-xs">Some results could not be loaded.</p>}
      {offerAllSessions && (
        <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-1.5 text-xs">
          <p role="status" className="min-w-0 flex-1">{`No sessions in this ${selectedScope}.`}</p>
          <Button variant="outline" size="xs" onClick={() => { setScope('all'); inputRef.current?.focus(); }}>
            Search all sessions
          </Button>
        </div>
      )}
    </>
  );
}
