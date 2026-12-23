import { usePathLabel } from '@/lib/homePath';
import { TruncatedText } from '@/components/ui/truncated-text';
// ⌘K: search in the sessions of a project or of all projects, and application navigation.
import { useEffect, useId, useRef, useState } from 'react';
import * as D from '@radix-ui/react-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ALargeSmall, Folders, FolderPlus, Moon, NotebookPen, Paintbrush, PanelLeft, PanelRight, Plus, Search, Settings, X, ZoomIn, ZoomOut } from 'lucide-react';
import { contentPx, formatZoom } from '@/lib/uiZoom';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { closeTerminalOrDrawer, effectiveShortcut, matchShortcut, selectProjectTab, shortcutLabel, syncShortcutMenu, tabPositions, useShortcutBindings } from '@/lib/keyboardShortcuts';
import type { ShortcutId } from '@/lib/keyboardShortcuts';
import { openFindInView } from '@/lib/findInView';
import { IS_MAC } from '@/lib/platform';
import { runZoomAction } from '@/lib/zoomShortcuts';
import { api, errMsg } from '@/lib/api';
import { cycleTheme, openClaudeConversation, openInNeovim, openInZed, openSession, reopenSavedProject, requestClose, showNewSession } from '@/lib/actions';
import { useSavedProjects, useSessionList } from '@/lib/queries';
import { sessionPlace, sessionTime, sessionTitle, useView } from '@/lib/sessions';
import type { Project } from '@/lib/types';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { isDialogOpen, toggleSidebar } from '@/lib/sidebarShortcuts';
import { QuickOpenFiles, quickOpenNavigation } from '@/components/files/QuickOpenFiles';
import { RAIL_SCREENS } from '@/components/layout/NavigationRail';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';

const CATEGORIES = ['All', 'Sessions', 'Projects', 'Actions', 'Settings'] as const;
type Category = (typeof CATEGORIES)[number];
type Entry = { key: string; group: string; run: () => void; node: React.ReactNode };

function ResultText({ title, detail }: { title: string; detail?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col py-1 leading-snug">
      <TruncatedText className="truncate text-sm">{title}</TruncatedText>
      {detail && <TruncatedText className="truncate text-xs text-muted-foreground">{detail}</TruncatedText>}
    </span>
  );
}

function Hotkey({ children }: { children?: string }) {
  return children ? <kbd className="font-mono text-xs text-muted-foreground">{children}</kbd> : null;
}

export function CommandDialog() {
  const qc = useQueryClient();
  const view = useView();
  const latest = useRef(view);
  latest.current = view;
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
    /** Closes the terminal that has the focus, or else what the drawer shows, or else the session on view. */
    function closeOnView() {
      const { session } = latest.current;
      if (useUiStore.getState().screen === 'projects' && !closeTerminalOrDrawer() && session) requestClose(qc, session);
    }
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
      const { session, folder } = latest.current;
      const hasFolder = ui.screen === 'projects' && !!folder && !session?.folder_missing;
      if ((id === 'open-in-zed' || id === 'open-in-neovim' || id === 'workspace-terminal') && !hasFolder) return;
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
        case 'new-session': if (ui.projectId) showNewSession(ui.projectId); break;
        case 'new-note': ui.setNoteDialog({}); break;
        case 'open-in-zed': if (folder) openInZed(folder); break;
        case 'open-in-neovim': if (folder) openInNeovim(folder); break;
        case 'theme': cycleTheme(); break;
        case 'sidebar': toggleSidebar('left'); break;
        case 'side-panel': toggleSidebar('right'); break;
        case 'workspace-terminal': {
          const open = !ui.rightOpen || !ui.terminalsOpen;
          ui.setTerminalsOpen(open);
          if (open && !ui.rightOpen) ui.setRightOpen(true);
          break;
        }
        case 'in': case 'out': case 'reset': case 'text-in': case 'text-out': case 'text-reset':
          runZoomAction(id);
          break;
        case 'close-tab': closeOnView(); break;
        default: selectProjectTab(Number(id.slice('tab-'.length)));
      }
    };
    window.addEventListener('keydown', onKey, true);
    let stop: Promise<() => void> | undefined;
    if (isTauri()) {
      stop = listen<string>('ui-shortcut', ({ payload }) => {
        if (document.querySelector('[data-record-shortcut]')) return;
        if (payload === 'close-tab' && !isDialogOpen()) closeOnView();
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
  const hotkey = (id: ShortcutId) => {
    const binding = effectiveShortcut(id, bindings);
    return binding && shortcutLabel(binding);
  };
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [category, setCategory] = useState<Category>('All');
  const [everywhere, setEverywhere] = useState(false);
  const [activeKey, setActiveKey] = useState<string>();
  const resultsId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const projectId = useUiStore((s) => s.projectId);
  const statuses = useUiStore((s) => s.statuses);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const zoom = useUiStore((s) => s.zoom);
  const contentStep = useUiStore((s) => s.contentStep);
  const { session: onView } = useView();
  const projectsQuery = useSavedProjects();
  const sessionsQuery = useSessionList();
  const projects = projectsQuery.data ?? [];
  const project = projects.find((p) => p.id === projectId);
  const scoped = everywhere ? undefined : project;
  const query = q.trim();
  const needle = query.toLowerCase();
  const showsSessions = category === 'All' || category === 'Sessions';
  // The search waits until it is known what it is limited to.
  const scopeKnown = !projectId || !projectsQuery.isPending;
  const searchEnabled = showsSessions && scopeKnown && !!query && debounced === query;
  const browsing = showsSessions && scopeKnown && !query;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  const managed = useQuery({
    queryKey: ['palette-search', 'managed', query, scoped?.id],
    queryFn: () => api.search(query, scoped?.id),
    enabled: searchEnabled,
    retry: false,
    gcTime: 0,
  });
  const legacy = useQuery({
    queryKey: ['palette-search', 'claude', query, scoped?.id],
    queryFn: () => api.claudeSearch(query, scoped?.id),
    enabled: searchEnabled || browsing,
    retry: false,
    gcTime: 0,
  });

  const ui = useUiStore.getState();
  const entries: Entry[] = [];
  const shows = (kind: Category) => category === 'All' || category === kind;
  const matches = (...fields: (string | null | undefined)[]) =>
    fields.some((field) => field?.toLowerCase().includes(needle));

  async function openFoundSession(id: string) {
    try {
      await openSession(qc, await api.sessionGet(id));
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  async function openProject({ id, closed }: Project) {
    try {
      if (closed) await reopenSavedProject(qc, id);
      ui.selectProject(id);
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  const found = new Set<string>();
  if (showsSessions) {
    const listed = (sessionsQuery.data ?? []).filter(({ project_id }) => !scoped || project_id === scoped.id)
      .sort((a, b) => sessionTime(b) - sessionTime(a));
    for (const session of listed) {
      if (!matches(sessionTitle(session), session.branch, session.work_dir)) continue;
      found.add(session.id);
      entries.push({
        key: 's-' + session.id,
        group: 'Sessions',
        run: () => ui.showSession(session.project_id, session.id),
        node: <><StatusDot status={statuses[session.id]?.state ?? session.status} />
          <ResultText title={sessionTitle(session)}
            detail={[projects.find(({ id }) => id === session.project_id)?.name, sessionPlace(session)].filter(Boolean).join(' › ')} /></>,
      });
    }
    for (const hit of searchEnabled ? managed.data ?? [] : []) {
      if (found.has(hit.session_id)) continue;
      found.add(hit.session_id);
      entries.push({
        key: 's-' + hit.session_id,
        group: 'Sessions',
        run: () => void openFoundSession(hit.session_id),
        node: <ResultText title={hit.session_title ?? 'New session'} detail={[hit.project_name, hit.snippet].filter(Boolean).join(' · ')} />,
      });
    }
  }

  if (shows('Projects')) {
    const tabs = readProjectOrder(projects.filter(({ closed }) => !closed).map(({ id }) => id));
    for (const p of projects) {
      if (!matches(p.name, p.path, pathLabel(p.path))) continue;
      const position = tabPositions.find((position) => tabs[position - 1] === p.id);
      entries.push({
        key: 'p-' + p.id,
        group: 'Projects',
        run: () => void openProject(p),
        node: <><Folders className="size-4 shrink-0 text-muted-foreground" />
          <ResultText title={p.name} detail={pathLabel(p.path)} />
          {position && <Hotkey>{hotkey(`tab-${position}`)}</Hotkey>}</>,
      });
    }
  }

  for (const hit of searchEnabled || browsing ? legacy.data ?? [] : []) {
    const { session_id: sessionId } = hit;
    if (sessionId && found.has(sessionId)) continue;
    entries.push({
      key: 'h-' + hit.claude_session_id,
      group: 'Claude conversations',
      run: () => void (sessionId ? openFoundSession(sessionId) : openClaudeConversation(qc, hit)),
      node: <ResultText title={hit.title ?? 'Conversation'}
        detail={[hit.project_name ?? pathLabel(hit.cwd ?? ''), hit.snippet].filter(Boolean).join(' · ')} />,
    });
  }

  const commands: { label: string; category?: Category; kbd?: string; Icon: typeof Plus; run: () => void; show?: boolean; keywords?: string }[] = [
    { label: `New session in ${project?.name}`, kbd: hotkey('new-session'), Icon: Plus, run: () => { if (project) showNewSession(project.id); }, show: !!project && !project.closed },
    { label: 'Close session', kbd: hotkey('close-tab'), Icon: X, run: () => { if (onView) requestClose(qc, onView); }, show: !!onView },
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
          <Hotkey>{c.kbd}</Hotkey>
        </>
      ),
    });
  }
  const searching = showsSessions && !!query && (!searchEnabled || managed.isPending || legacy.isPending);
  const searchError = (searchEnabled && managed.isError) || ((searchEnabled || browsing) && legacy.isError);
  const offerAllSessions = searchEnabled && !!scoped && !searching && !searchError && found.size === 0 && !legacy.data?.length;
  const browsePending = (shows('Projects') && projectsQuery.isPending) || (showsSessions && sessionsQuery.isPending);
  const browseError = (shows('Projects') && projectsQuery.isError) || (showsSessions && sessionsQuery.isError);
  const selectedIndex = Math.max(0, entries.findIndex((entry) => entry.key === activeKey));
  const selectedEntry = entries[selectedIndex];
  const optionId = (key: string) => `${resultsId}-${encodeURIComponent(key)}`;

  useEffect(() => setActiveKey(undefined), [q, category, scoped?.id]);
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
      {showsSessions && (
        <label className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
          Session scope
          <select value={scoped ? 'project' : 'all'} onChange={(e) => setEverywhere(e.target.value === 'all')}
            className="min-w-0 rounded border border-border bg-background px-2 py-1 text-foreground">
            <option value="all">All sessions</option>
            <option value="project" disabled={!project}>{project ? `Current project — ${project.name}` : 'Current project — none selected'}</option>
          </select>
        </label>
      )}
      <div ref={listRef} id={resultsId} role="listbox" aria-label="Results" className="flex min-h-0 max-h-[420px] flex-col overflow-y-auto p-1">
        {/* The footer offer announces an empty scoped search; a second live region here would be read twice. */}
        {entries.length === 0 && !searching && !searchError && !browseError && !browsePending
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
      {searching && <p role="status" className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Searching sessions…</p>}
      {(searchError || browseError) && <p role="alert" className="border-t border-border px-3 py-2 text-xs">Some results could not be loaded.</p>}
      {offerAllSessions && (
        <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-1.5 text-xs">
          <p role="status" className="min-w-0 flex-1">No sessions in this project.</p>
          <Button variant="outline" size="xs" onClick={() => { setEverywhere(true); inputRef.current?.focus(); }}>
            Search all sessions
          </Button>
        </div>
      )}
    </>
  );
}
