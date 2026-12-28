import { usePathLabel } from '@/lib/homePath';
import { TruncatedText } from '@/components/ui/truncated-text';
// ⌘K: search in the sessions of a project or of all projects, and application navigation.
import { useEffect, useId, useRef, useState } from 'react';
import * as D from '@radix-ui/react-dialog';
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ALargeSmall, BellDot, FileDiff, Folder, FolderPlus, FolderTree, GitBranch, History, Keyboard, Maximize2, Moon, NotebookPen, Paintbrush, PanelLeft, PanelRight, Plus, Search, Settings, SlidersHorizontal, SquareMenu, SquareTerminal, X, ZoomIn, ZoomOut } from 'lucide-react';
import { contentPx, formatZoom } from '@/lib/uiZoom';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { closeFocusedTab, effectiveShortcut, matchShortcut, offerPanelTabs, pressInChat, selectPanelTab, selectProjectTab, shortcutLabel, syncShortcutMenu, tabPositions, useShortcutBindings } from '@/lib/keyboardShortcuts';
import type { ShortcutId } from '@/lib/keyboardShortcuts';
import { openFindInView } from '@/lib/findInView';
import { IS_MAC } from '@/lib/platform';
import { runZoomAction } from '@/lib/zoomShortcuts';
import { api, errMsg } from '@/lib/api';
import { cycleTheme, newTerminal, openClaudeConversation, openInZed, openProject, openSession, requestClose, showNewSession, showNextSession, showWaitingSession, toggleTerminal } from '@/lib/actions';
import { useSavedProjects, useSessionList } from '@/lib/queries';
import { sessionPlace, sessionTime, sessionTitle, useView } from '@/lib/sessions';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { toast } from '@/components/ui/toast';
import type { CodexHistoryEntry, Provider } from '@/lib/types';
import { cn } from '@/lib/utils';
import { findProvider, isOn, needsName, useProviderStore } from '@/stores/useProviderStore';
import { usePanelStore } from '@/stores/usePanelStore';
import { isAsleep, isWaiting, useUiStore } from '@/stores/useUiStore';
import { focusArea, focusSidePanel, isDialogOpen, scrollPage, toggleDetails, toggleSidebar } from '@/lib/sidebarShortcuts';
import { useDetailsBeside, usePanelShows } from '@/lib/useLayoutWidths';
import { QuickOpenFiles, quickOpenNavigation } from '@/components/files/QuickOpenFiles';
import { RAIL_SCREENS } from '@/components/layout/NavigationRail';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Button, Kbd } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { NativeSelect } from '@/components/ui/input';
import { StatusDot } from '@/components/ui/status-dot';
import { t, type Text } from '@/lib/i18n';

const CATEGORIES = ['All', 'Threads', 'Projects', 'Actions', 'Settings'] as const;
type Category = (typeof CATEGORIES)[number];
type Entry = { key: string; group: Text; run: () => void; node: React.ReactNode; kbd?: string };
/** As many as the search of Claude conversations gives. */
const CONVERSATIONS = 50;
const codexTitle = ({ id, name, preview }: CodexHistoryEntry) => name.trim() || preview.trim() || t('Codex session {id}', { id: id.slice(0, 8) });
// As wide as the robot of a session.
const icon = 'mx-1 size-4.5 shrink-0 text-muted-foreground';

function ResultText({ title, detail, Icon, mark }: { title: string; detail?: string; Icon?: typeof Plus; mark?: React.ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col leading-snug">
      <TruncatedText className="truncate">{title}</TruncatedText>
      {detail && (
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
          {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
          {mark}
          <TruncatedText className="truncate">{detail}</TruncatedText>
        </span>
      )}
    </span>
  );
}

/** The shortcuts that the palette offers as commands too. */
function runOnView(id: ShortcutId, qc: QueryClient, { session, folder, view }: ReturnType<typeof useView>) {
  const ui = useUiStore.getState();
  switch (id) {
    case 'waiting': void showWaitingSession(qc, session); break;
    case 'model': pressInChat('[data-model-picker]'); break;
    case 'files':
      if (view) usePanelStore.getState().openFiles(view);
      requestAnimationFrame(() => focusSidePanel());
      break;
    case 'diff': if (view) usePanelStore.getState().openDiff(view); break;
    case 'new-terminal': if (folder) void newTerminal(qc, folder); break;
    case 'maximize-panel':
      if (!ui.panelMaximized) ui.setRightOpen(true);
      ui.setPanelMaximized(!ui.panelMaximized);
      // The conversation under the panel loses the focus.
      if (!document.activeElement?.closest('[data-panel-tabs]')) requestAnimationFrame(() => focusSidePanel());
      break;
    case 'shortcuts': ui.setSettingsOpen(true, 'keyboard-shortcuts'); break;
  }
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
    /** Closes the terminal or the tab in which the focus is, or else the session on view. */
    function closeOnView() {
      const { session } = latest.current;
      if (useUiStore.getState().screen === 'projects' && !closeFocusedTab() && session) requestClose(qc, session);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector('[data-record-shortcut]')) return;
      const find = (e.code === 'KeyF' || e.key?.toLowerCase() === 'f') && !e.altKey && !e.shiftKey
        && (IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
      if (find && !isDialogOpen() && openFindInView(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if ((e.key === 'PageUp' || e.key === 'PageDown') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !isDialogOpen() && scrollPage(e)) {
        e.preventDefault();
        return;
      }
      const ui = useUiStore.getState();
      if (ui.cmdOpen && modeRef.current && quickOpenNavigation(e)) return;
      const id = matchShortcut(e);
      if (!id) return;
      const { session, folder } = latest.current;
      const onProject = ui.screen === 'projects' && !!folder;
      if ((id === 'open-in-zed' || id === 'workspace-terminal') && (!onProject || session?.folder_missing)) return;
      if ((id === 'new-terminal' || id === 'files' || id === 'diff' || id === 'maximize-panel') && !onProject) return;
      const inside = (selector: string) => e.target instanceof Element ? e.target.closest(selector) : null;
      // The text of a file has a use for these keys: a comment, and the next occurrence of a word.
      if (id === 'shortcuts' && inside('.cm-editor')) return;
      if ((id === 'split-right' || id === 'split-down') && !inside('[data-terminal-pane]')) return;
      const zoom = id === 'in' || id === 'out' || id === 'reset' || id.startsWith('text-');
      const dialog = isDialogOpen();
      // The theme changes in place, so Settings can show it.
      const worksInDialog = zoom || id === 'theme' || (ui.cmdOpen && (id === 'palette' || id === 'quick-open' || id === 'settings'));
      if (dialog && !worksInDialog && id !== 'close-tab' && !id.startsWith('tab-')) return;
      e.preventDefault();
      e.stopPropagation();
      if ((e.repeat && !zoom) || (dialog && !worksInDialog)) return;
      switch (id) {
        case 'quick-open':
          ui.setCmdOpen(!ui.cmdOpen || !modeRef.current);
          changeMode(true);
          break;
        case 'palette':
          ui.setCmdOpen(!ui.cmdOpen || modeRef.current);
          changeMode(false);
          break;
        case 'settings': ui.setCmdOpen(false); ui.setSettingsOpen(true); break;
        case 'add-project': ui.setScreen('projects'); ui.setAddProjectOpen(true); break;
        case 'new-session': if (ui.projectId) showNewSession(ui.projectId); break;
        case 'new-note': ui.setNoteDialog({ text: window.getSelection()?.toString() }); break;
        case 'open-in-zed': if (folder) openInZed(folder); break;
        case 'theme': cycleTheme(); break;
        case 'sidebar': toggleSidebar('left'); break;
        case 'side-panel': toggleSidebar('right'); break;
        case 'session-details': toggleDetails(); break;
        case 'workspace-terminal': if (folder) void toggleTerminal(qc, folder); break;
        case 'in': case 'out': case 'reset': case 'text-in': case 'text-out': case 'text-reset':
          runZoomAction(id);
          break;
        case 'close-tab': closeOnView(); break;
        case 'next': if (!selectPanelTab(1)) showNextSession(qc, session, 1); break;
        case 'previous': if (!selectPanelTab(-1)) showNextSession(qc, session, -1); break;
        case 'allow': case 'deny': pressInChat(`[data-decision="${id}"]`); break;
        case 'focus-left': focusArea(-1); break;
        case 'focus-right': focusArea(1); break;
        case 'split-right': case 'split-down':
          inside('[data-panel-tabs]')?.querySelector<HTMLElement>(`[data-split="${id}"]`)?.click();
          break;
        case 'new-terminal': if (!offerPanelTabs() && !session?.folder_missing) runOnView(id, qc, latest.current); break;
        case 'waiting': case 'model': case 'files': case 'diff': case 'maximize-panel': case 'shortcuts':
          runOnView(id, qc, latest.current);
          break;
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
          className="command-palette glass fixed inset-x-0 top-[min(12%,120px)] z-50 mx-auto flex max-h-[82%] w-[min(600px,calc(100%-32px))] flex-col overflow-hidden rounded-3xl focus:outline-none"
        >
          <D.Title className="sr-only">{fileMode ? t('Quick Open File') : t('Command menu')}</D.Title>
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
  const providers = useProviderStore((s) => s.providers);
  const statuses = useUiStore((s) => s.statuses);
  const rightOpen = usePanelShows();
  const detailsBeside = useDetailsBeside();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const zoom = useUiStore((s) => s.zoom);
  const contentStep = useUiStore((s) => s.contentStep);
  const view = useView();
  const { session: onView, folder } = view;
  const onProject = useUiStore((s) => s.screen === 'projects') && !!folder;
  const maximized = useUiStore((s) => s.panelMaximized);
  const projectsQuery = useSavedProjects();
  const sessionsQuery = useSessionList();
  const projects = projectsQuery.data ?? [];
  const project = projects.find((p) => p.id === projectId);
  const scoped = everywhere ? undefined : project;
  const query = q.trim();
  const needle = query.toLowerCase();
  const showsSessions = category === 'All' || category === 'Threads';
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

  // One question for each Codex provider, so that one that cannot be read holds back no other.
  const codexProviders = providers.filter((provider) => isOn(provider) && provider.engine === 'codex');
  const codex = useQueries({
    queries: codexProviders.map(({ id }) => ({
      queryKey: ['palette-codex', id, scoped?.id],
      queryFn: () => api.historyCodex(id, scoped?.id),
      enabled: showsSessions && scopeKnown,
      retry: false,
      staleTime: 30_000,
    })),
  });

  const ui = useUiStore.getState();
  const entries: Entry[] = [];
  const shows = (kind: Category) => category === 'All' || category === kind;
  const matches = (...fields: (string | null | undefined)[]) =>
    fields.some((field) => field?.toLowerCase().includes(needle));

  async function openCodexConversation(entry: CodexHistoryEntry, provider: Provider) {
    try {
      const session = await api.codexHistoryOpen(entry.id, entry.cwd, codexTitle(entry), provider.id);
      await openSession(qc, session);
      if (session.work_dir !== entry.cwd) toast(t('The folder of this conversation no longer exists. It continues in the project folder.'));
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  async function openFoundSession(id: string) {
    try {
      await openSession(qc, await api.sessionGet(id));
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
        group: 'Threads',
        run: () => ui.showSession(session.project_id, session.id),
        node: <><StatusDot status={isAsleep(session, statuses[session.id]) ? 'asleep' : isWaiting(session, statuses[session.id]) ? 'waiting' : statuses[session.id]?.state ?? session.status} className="size-6.5" />
          <ResultText title={sessionTitle(session)} Icon={session.worktree ? GitBranch : Folder}
            detail={[projects.find(({ id }) => id === session.project_id)?.name, sessionPlace(session)].filter(Boolean).join(' › ')} /></>,
      });
    }
    for (const hit of searchEnabled ? managed.data ?? [] : []) {
      if (found.has(hit.session_id)) continue;
      found.add(hit.session_id);
      entries.push({
        key: 's-' + hit.session_id,
        group: 'Threads',
        run: () => void openFoundSession(hit.session_id),
        node: <><History aria-hidden="true" className={icon} />
          <ResultText title={hit.session_title ?? t('New thread')} detail={[hit.project_name, hit.side_chat && t('Side chat'), hit.snippet].filter(Boolean).join(' · ')} /></>,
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
        run: () => void openProject(qc, p.id).catch((error) => toast(errMsg(error), 'error')),
        kbd: position && hotkey(`tab-${position}`),
        node: <><ProjectIcon project={p} className="size-6.5" />
          <ResultText title={p.name} detail={pathLabel(p.path)} /></>,
      });
    }
  }

  for (const hit of searchEnabled || browsing ? legacy.data ?? [] : []) {
    const { session_id: sessionId } = hit;
    if (sessionId && found.has(sessionId)) continue;
    const provider = findProvider(providers, hit.provider_id, 'claude');
    const named = needsName(providers, provider);
    entries.push({
      key: 'h-' + hit.claude_session_id,
      group: 'Claude conversations',
      run: () => void (sessionId ? openFoundSession(sessionId) : openClaudeConversation(qc, hit)),
      node: <><History aria-hidden="true" className={icon} />
        <ResultText title={hit.title ?? t('Conversation')}
          mark={named && <span aria-hidden="true" className="flex shrink-0"><EngineIcon engine={provider.engine} provider={provider.id} tooltip={false} /></span>}
          detail={[named && provider.name, hit.project_name ?? pathLabel(hit.cwd ?? ''), hit.snippet].filter(Boolean).join(' · ')} /></>,
    });
  }

  // Two providers that share a folder know the same threads.
  const threads = new Set<string>();
  codexProviders.forEach((provider, index) => {
    const named = needsName(providers, provider);
    for (const entry of showsSessions ? codex[index]?.data ?? [] : []) {
      const { session_id: sessionId } = entry;
      if (threads.size >= CONVERSATIONS || threads.has(entry.id) || (sessionId && found.has(sessionId)) || !matches(entry.name, entry.preview)) continue;
      threads.add(entry.id);
      const title = codexTitle(entry);
      entries.push({
        key: 'x-' + entry.id,
        group: 'Codex conversations',
        run: () => void (sessionId ? openFoundSession(sessionId) : openCodexConversation(entry, provider)),
        node: <><History aria-hidden="true" className={icon} />
          <ResultText title={title}
            mark={named && <span aria-hidden="true" className="flex shrink-0"><EngineIcon engine="codex" provider={provider.id} tooltip={false} /></span>}
            detail={[named && provider.name, entry.project_name ?? pathLabel(entry.cwd), entry.preview !== title && entry.preview].filter(Boolean).join(' · ')} /></>,
      });
    }
  });
  const unreadCodex = showsSessions ? codexProviders.flatMap((provider, index) => {
    const { error } = codex[index] ?? {};
    return error ? [t('Could not read the Codex conversations of {name}. {error}', { name: provider.name, error: errMsg(error) })] : [];
  }) : [];

  const commands: { label: string; category?: Category; kbd?: string; Icon: typeof Plus; run: () => void; show?: boolean; keywords?: string }[] = [
    { label: t('New thread in {name}', { name: project?.name ?? '' }), kbd: hotkey('new-session'), Icon: Plus, run: () => { if (project) showNewSession(project.id); }, show: !!project && !project.closed },
    { label: t('Settle thread'), kbd: hotkey('close-tab'), Icon: X, run: () => { if (onView) requestClose(qc, onView); }, show: !!onView },
    { label: t('Next thread waiting for you'), kbd: hotkey('waiting'), Icon: BellDot, keywords: 'blocked approve request', run: () => runOnView('waiting', qc, view) },
    { label: t('Choose model and permissions'), kbd: hotkey('model'), Icon: SlidersHorizontal, keywords: 'effort mode', run: () => runOnView('model', qc, view), show: onProject },
    { label: t('Quick Open File'), kbd: hotkey('quick-open'), Icon: Search, run: openFiles },
    { label: t('Open files'), kbd: hotkey('files'), Icon: FolderTree, run: () => runOnView('files', qc, view), show: onProject },
    { label: t('Open diff'), kbd: hotkey('diff'), Icon: FileDiff, keywords: 'changes git review', run: () => runOnView('diff', qc, view), show: onProject },
    { label: t('New terminal'), kbd: hotkey('new-terminal'), Icon: SquareTerminal, keywords: 'shell', run: () => runOnView('new-terminal', qc, view), show: onProject && !onView?.folder_missing },
    { label: t('Add project'), kbd: hotkey('add-project'), Icon: FolderPlus, run: () => { ui.setScreen('projects'); ui.setAddProjectOpen(true); } },
    { label: sidebarOpen ? t('Hide sidebar') : t('Show sidebar'), kbd: hotkey('sidebar'), Icon: PanelLeft, run: () => toggleSidebar('left') },
    { label: rightOpen ? t('Hide side panel') : t('Show side panel'), kbd: hotkey('side-panel'), Icon: PanelRight, run: () => toggleSidebar('right') },
    { label: detailsBeside ? t('Hide thread details') : t('Show thread details'), kbd: hotkey('session-details'), Icon: SquareMenu, keywords: 'actions git plan agents usage',
      run: toggleDetails, show: onProject && !maximized },
    { label: maximized ? t('Restore side panel') : t('Maximize side panel'), kbd: hotkey('maximize-panel'), Icon: Maximize2, run: () => runOnView('maximize-panel', qc, view), show: onProject },
    { label: t('New note'), kbd: hotkey('new-note'), Icon: NotebookPen, keywords: 'notes concept learn remember ai write', run: () => ui.setNoteDialog({}) },
    { label: t('Open notes'), Icon: NotebookPen, keywords: 'notes concepts learned review spaced repetition', run: () => ui.setScreen('notes') },
    // Notes already have their own Open command.
    ...RAIL_SCREENS.filter(({ id }) => id !== 'notes')
      .map(({ id, name, Icon }) => ({ label: t('Open {name}', { name: t(name) }), Icon, run: () => ui.setScreen(id) })),
    { label: t('Toggle theme'), kbd: hotkey('theme'), Icon: Moon, run: cycleTheme },
    // zoom and content text size
    { label: t('Zoom in ({zoom})', { zoom: formatZoom(zoom) }), kbd: hotkey('in'), Icon: ZoomIn, run: ui.zoomIn, keywords: 'zoom bigger larger' },
    { label: t('Zoom out ({zoom})', { zoom: formatZoom(zoom) }), kbd: hotkey('out'), Icon: ZoomOut, run: ui.zoomOut, keywords: 'zoom smaller' },
    { label: t('Reset zoom'), kbd: hotkey('reset'), Icon: ZoomIn, run: ui.zoomReset, keywords: 'zoom actual size 100%' },
    { label: t('Increase text size ({size}px)', { size: contentPx(contentStep) }), kbd: hotkey('text-in'), Icon: ALargeSmall, run: ui.contentBigger, keywords: 'font text size bigger' },
    { label: t('Decrease text size ({size}px)', { size: contentPx(contentStep) }), kbd: hotkey('text-out'), Icon: ALargeSmall, run: ui.contentSmaller, keywords: 'font text size smaller' },
    { label: t('Reset text size'), kbd: hotkey('text-reset'), Icon: ALargeSmall, run: ui.contentReset, keywords: 'font text size default' },
    { label: t('Open settings'), category: 'Settings', kbd: hotkey('settings'), Icon: Settings, run: () => ui.setSettingsOpen(true) },
    { label: t('Keyboard shortcuts'), category: 'Settings', kbd: hotkey('shortcuts'), Icon: Keyboard, keywords: 'keys hotkeys', run: () => runOnView('shortcuts', qc, view) },
    { label: t('Appearance'), category: 'Settings', Icon: Paintbrush, keywords: 'settings theme font', run: () => ui.setSettingsOpen(true, 'appearance') },
  ];
  for (const c of commands) {
    const group = c.category ?? 'Actions';
    if (!shows(group) || c.show === false) continue;
    if (needle && !`${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(needle)) continue;
    entries.push({
      key: `c-${c.label}`,
      group,
      run: c.run,
      kbd: c.kbd,
      node: <><c.Icon className={icon} /><span className="min-w-0 flex-1 truncate">{c.label}</span></>,
    });
  }
  const searching = showsSessions && !!query && (!searchEnabled || managed.isPending || legacy.isPending);
  const searchError = (searchEnabled && managed.isError) || ((searchEnabled || browsing) && legacy.isError);
  const offerAllSessions = searchEnabled && !!scoped && !searching && !searchError && found.size === 0 && !legacy.data?.length && !threads.size;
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
      <div className="flex h-15 shrink-0 items-center gap-3 px-4">
        <Search aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={entries.length > 0}
          aria-controls={resultsId}
          aria-activedescendant={selectedEntry ? optionId(selectedEntry.key) : undefined}
          aria-label={t('Search threads, projects or commands')}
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
          placeholder={t('Type a command or search…')}
          className="h-full min-w-0 flex-1 bg-transparent text-lg text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <Button variant="ghost" size="xs" className="shrink-0 px-1.5" onClick={close}><Kbd>Esc</Kbd></Button>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 pb-3">
        <div role="group" aria-label={t('Result category')} className="flex max-w-full gap-0.5 overflow-x-auto p-0.5">
          {CATEGORIES.map((item) => (
            <Button key={item} variant={category === item ? 'secondary' : 'ghost'} size="xs" aria-pressed={category === item}
              onClick={() => { setCategory(item); setActiveKey(undefined); }}
              className={cn('focus-visible:ring-inset', category !== item && 'text-muted-foreground')}>
              {t(item)}
            </Button>
          ))}
        </div>
        {showsSessions && (
          <label className="flex max-w-full">
            <span className="sr-only">{t('Thread scope')}</span>
            <NativeSelect value={scoped ? 'project' : 'all'} onChange={(e) => setEverywhere(e.target.value === 'all')}
              className="h-7 w-auto max-w-full text-xs font-medium [&>select]:rounded-full">
              <option value="all">{t('All threads')}</option>
              <option value="project" disabled={!project}>{project ? t('Current project — {name}', { name: project.name }) : t('Current project — none selected')}</option>
            </NativeSelect>
          </label>
        )}
      </div>
      {/* A margin and not a padding: scrollIntoView moves the active row to the very edge of the scroll area. */}
      <div ref={listRef} id={resultsId} role="listbox" aria-label={t('Results')} className="mb-2 flex min-h-0 max-h-[510px] flex-col overflow-y-auto px-2 pt-1">
        {/* The footer offer announces an empty scoped search; a second live region here would be read twice. */}
        {entries.length === 0 && !searching && !searchError && !browseError && !browsePending
          ? <p role={offerAllSessions ? undefined : 'status'} className="px-2 py-8 text-center text-sm text-muted-foreground">{t('No results')}</p> : null}
        {entries.map((e, i) => {
          const header = e.group !== lastGroup;
          lastGroup = e.group;
          return (
            <div key={e.key} role="presentation" className="flex flex-col">
              {header ? <span aria-hidden="true" className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">{t(e.group)}</span> : null}
              <button
                type="button"
                role="option"
                id={optionId(e.key)}
                aria-selected={i === selectedIndex}
                tabIndex={-1}
                data-active={i === selectedIndex}
                onMouseMove={() => setActiveKey(e.key)}
                onClick={() => pick(e)}
                className={cn('flex min-h-9 items-center gap-2 rounded-lg px-2 py-1 text-left text-sm font-medium',
                  i === selectedIndex && 'bg-selected')}
              >
                {e.node}
                {e.kbd ? <Kbd className={cn('shrink-0', i === selectedIndex && 'text-foreground')}>{e.kbd}</Kbd> : i === selectedIndex && <Kbd aria-hidden="true" className="shrink-0 text-foreground">↵</Kbd>}
              </button>
            </div>
          );
        })}
      </div>
      {searching && <p role="status" className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('Searching threads…')}</p>}
      {(searchError || browseError) && <p role="alert" className="border-t border-border bg-failed/15 px-4 py-2 text-xs text-st-error">{t('Some results could not be loaded.')}</p>}
      {unreadCodex.map((text) => <p key={text} role="alert" className="border-t border-border px-4 py-2 text-xs text-st-error">{text}</p>)}
      {offerAllSessions && (
        <div className="flex shrink-0 items-center gap-2 border-t border-border px-4 py-1.5 text-xs">
          <p role="status" className="min-w-0 flex-1">{t('No threads in this project.')}</p>
          <Button variant="outline" size="xs" onClick={() => { setEverywhere(true); inputRef.current?.focus(); }}>
            {t('Search all threads')}
          </Button>
        </div>
      )}
    </>
  );
}
