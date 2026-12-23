import { WorkspaceToolbar } from '@/components/workspace/WorkspaceToolbar';
import { WorkspaceTab, WorkspaceTabClose, WorkspaceTabTrigger } from '@/components/workspace/WorkspaceTab';
import { LayoutGroup, motion } from 'motion/react';
import { useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { toggleSidebar } from '@/lib/sidebarShortcuts';
import { usePathLabel } from '@/lib/homePath';
import { FileChanges } from '@/components/files/FileChanges';
import { gitIndexAreaLabel } from '@/components/files/gitPatch';
import { FileEditor } from '@/components/files/FileEditor';
import { useFileClose } from '@/components/files/FileCloseDialog';
import { isDirty, useFileStore } from '@/stores/useFileStore';
import { TruncatedText } from '@/components/ui/truncated-text';
// Center column: workspace header, session tab row, conversation.
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { FileDiff, FileText, PanelLeft, PanelRight, Plus, SquareTerminal, X } from 'lucide-react';
import { Button, Kbd } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Tooltip } from '@/components/ui/tooltip';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { OverlayScrollbarX } from '@/components/ui/overlay-scrollbar';
import { SessionLog } from '@/components/conversation/SessionLog';
import { SessionView } from '@/components/conversation/SessionView';
import { activateWorkspaceTerminalTab, isNeovimTerminal, useWorkspaceTerminals } from '@/components/terminal/WorkspaceTerminalPanel';
import { api, errMsg, type WorkspaceTerminalRef } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import { createSession } from '@/lib/actions';
import { qk, useProjects, useSessions, useWorkspaces } from '@/lib/queries';
import type { Project, Session, SessionStatus, Workspace } from '@/lib/types';
import { useNavigationOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { sessionTabStatus, useUiStore } from '@/stores/useUiStore';

const WorkspaceTerminal = lazy(() => import('@/components/terminal/WorkspaceTerminal'));
const terminalKey = (address: string) => `terminal:${address}`;

export function useLiveStatus(s: Session | undefined): SessionStatus {
  const live = useUiStore((st) => (s ? st.statuses[s.id]?.state : undefined));
  return live ?? s?.status ?? 'idle';
}

export function WorkspaceView({ visible = true }: { visible?: boolean } = {}) {
  const projectId = useUiStore((s) => s.projectId);
  const workspaceId = useUiStore((s) => s.workspaceId);
  const { data: projects = [] } = useProjects();
  const { data: workspaces = [] } = useWorkspaces(projectId, true);
  const standaloneFile = useFileStore((state) => state.tabs.find((file) => file.id === state.active['']));
  const project = projects.find((p) => p.id === projectId);
  const ws = workspaces.find((w) => w.id === workspaceId);

  if (!project) {
    return (
      <>
        <TopBar />
        {standaloneFile ? (
          <>
            <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1">
              <TruncatedText className="min-w-0 truncate text-sm">{standaloneFile.name}</TruncatedText>
              <Button variant="ghost" size="icon-sm" aria-label="Close file"
                onClick={() => useFileStore.getState().close(standaloneFile.id)}>
                <X />
              </Button>
            </div>
            <FileEditor key={standaloneFile.id} file={standaloneFile} />
          </>
        ) : projects.length > 0 ? <CreateWorkspaceEmptyState projects={projects} /> : <EmptyState />}
      </>
    );
  }
  return <WorkspacePane key={ws?.id ?? project.id} project={project} ws={ws} visible={visible} />;
}

function SidebarToggle() {
  const binding = effectiveShortcut('sidebar', useShortcutBindings());
  const open = useUiStore((s) => s.sidebarOpen);
  return (
    <Tooltip content={<ShortcutHint label={open ? 'Collapse sidebar' : 'Expand sidebar'} kbd={shortcutLabel(binding)} />}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'}
        aria-keyshortcuts={shortcutLabel(binding, true)}
        aria-expanded={open}
        onClick={() => toggleSidebar('left')}>
        <PanelLeft />
      </Button>
    </Tooltip>
  );
}

function RightPanelToggle({ buttonRef }: { buttonRef?: React.Ref<HTMLButtonElement> } = {}) {
  const binding = effectiveShortcut('side-panel', useShortcutBindings());
  const rightOpen = useUiStore((s) => s.rightOpen);
  return (
    <Tooltip content={<ShortcutHint label={rightOpen ? 'Hide side panel' : 'Show side panel'} kbd={shortcutLabel(binding)} />}>
      <Button
        variant="ghost"
        size="icon"
        aria-expanded={rightOpen}
        onClick={() => toggleSidebar('right')}
        ref={buttonRef}
        data-right-panel-toggle=""
        aria-label={rightOpen ? 'Hide side panel' : 'Show side panel'}
        aria-keyshortcuts={shortcutLabel(binding, true)}
      >
        <PanelRight />
      </Button>
    </Tooltip>
  );
}

/** Tooltip text with its keyboard shortcut. */
function ShortcutHint({ label, kbd }: { label: string; kbd: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      <Kbd className="border-primary-foreground/25 bg-transparent text-primary-foreground/80">{kbd}</Kbd>
    </span>
  );
}

function TopBar() {
  return (
    <WorkspaceToolbar className="gap-2">
      <SidebarToggle />
      <span className="flex-1 self-stretch" />
      <RightPanelToggle />
    </WorkspaceToolbar>
  );
}

const contentTabFrame = 'm-2 min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg';

function WorkspacePane({ project, ws, visible }: { project: Project; ws?: Workspace; visible: boolean }) {
  const reduced = useReduceInterfaceMotion();
  const pathLabel = usePathLabel();
  const workspaceId = ws?.id ?? null;
  const qc = useQueryClient();
  const tabScope = workspaceId ?? project.id;
  const fileTabs = useFileStore((state) => state.tabs);
  const workspaceFiles = fileTabs.filter((file) => (file.tabWorkspaceId ?? file.projectId) === tabScope);
  const fileId = useFileStore((state) => state.active[tabScope]);
  const diffs = useFileStore((state) => state.diffs);
  const workspaceDiffs = diffs.filter((diff) => diff.workspaceId === workspaceId && diff.projectId === project.id);
  const selectedDiff = workspaceDiffs.find((diff) => diff.id === fileId);
  const selectedFile = workspaceFiles.find((file) => file.id === fileId);
  const selectedDocument = selectedFile ?? selectedDiff;
  const canCreateSession = ws != null && ws.archived_at == null;
  const terminalTabs = useWorkspaceTerminals(canCreateSession ? ws.id : undefined, visible, true);
  const terminalSelection = useUiStore((s) => workspaceId ? s.workspaceTerminalTab[workspaceId] : undefined);
  const terminalNames = useUiStore((s) => s.workspaceTerminalNames);
  const launcherOpen = useUiStore((s) => s.sessionLauncherOpen);
  const setLauncherOpen = useUiStore((s) => s.setSessionLauncherOpen);
  const launcherShortcut = effectiveShortcut('new-session', useShortcutBindings());
  // Set when the launcher menu starts a session, so closing it leaves focus for the new composer.
  const launched = useRef(false);
  function launchAgent(engine: 'claude' | 'codex') {
    if (!workspaceId) return;
    launched.current = true;
    void createSession(qc, workspaceId, engine).then((session) => {
      if (!session) return;
      useFileStore.getState().activate(tabScope);
    });
  }

  function launchTerminal() {
    if (!workspaceId || terminalTabs.creating) return;
    launched.current = true;
    terminalTabs.create.mutate(workspaceId, {
      onError: () => { if (inContext()) newSessionRef.current?.focus(); },
    });
  }

  const activeFileTab = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const tabTrackRef = useRef<HTMLDivElement>(null);
  const newSessionRef = useRef<HTMLButtonElement>(null);
  const rightPanelRef = useRef<HTMLButtonElement>(null);
  const closeTrigger = useRef<HTMLButtonElement | null>(null);
  const closedFocus = useRef<string>();
  const tabPrefix = useId();
  const domId = (key: string, part: 'tab' | 'panel') => `${tabPrefix}-${part}-${encodeURIComponent(key)}`;
  const inContext = () => {
    const ui = useUiStore.getState();
    return ui.projectId === project.id && ui.workspaceId === workspaceId;
  };
  function focusAfterClose(key: string) {
    requestAnimationFrame(() => {
      if (!inContext() || !rowRef.current) return;
      const target = document.getElementById(domId(key, 'tab'))
        ?? rowRef.current.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
        ?? newSessionRef.current ?? rightPanelRef.current;
      target?.focus();
    });
  }
  function restoreCloseFocus(event: Event) {
    event.preventDefault();
    const key = closedFocus.current;
    const trigger = closeTrigger.current;
    closedFocus.current = undefined;
    closeTrigger.current = null;
    if (key !== undefined) focusAfterClose(key);
    else if (inContext()) trigger?.focus();
  }
  const fileClose = useFileClose(restoreCloseFocus);
  const { data: sessions = [], isSuccess: sessionsLoaded, isLoading: sessionsLoading } = useSessions(workspaceId);
  const statuses = useUiStore((s) => s.statuses);
  const viewedCompletions = useUiStore((s) => s.viewedCompletions);
  const current = useUiStore((s) => workspaceId ? s.sessionByWorkspace[workspaceId] : undefined);
  const temp = useUiStore((s) => workspaceId ? s.tempTabs[workspaceId] : undefined) ?? [];
  const historyTabs = useUiStore((s) => workspaceId ? s.historyTabs[workspaceId] : undefined);
  const historyEntries = Object.values(historyTabs ?? {});
  const sourceIds = [...new Set(historyEntries.map(({ workspace }) => workspace.id))];
  const sources = useQueries({ queries: sourceIds.map((id) => ({
    queryKey: qk.sessions(id), queryFn: () => api.sessionHistory(id),
  })) });
  const historySessions = historyEntries.map(({ session, workspace }) =>
    sources[sourceIds.indexOf(workspace.id)]?.data?.find((item) => item.id === session.id) ?? session);

  const [pendingClose, setPendingClose] = useState<{ id: string; wasDone: boolean } | null>(null);
  const closePending = pendingClose !== null;
  const statusOf = (s: Session) => statuses[s.id]?.state ?? s.status;
  const tabs = sessions
    .filter((s) => !historyTabs?.[s.id] &&
      (s.id === current || s.id === pendingClose?.id || temp.includes(s.id) || (s.pinned_tab && statusOf(s) !== 'done')))
    .sort((a, b) => a.created_at - b.created_at)
    .concat(historySessions);
  // Never fall back to the tab being closed, or the effect below would select it again.
  const active = tabs.find((s) => s.id === current) ?? tabs.find((s) => s.id !== pendingClose?.id);
  const activeTerminal = terminalTabs.terminals.find(({ address }) => address === terminalSelection?.address);
  const selectedTerminal = selectedDocument ? undefined : activeTerminal ?? (!active ? terminalTabs.terminals[0] : undefined);
  useEffect(() => {
    if (workspaceId && terminalSelection && !activeTerminal && terminalTabs.list.isSuccess) {
      useUiStore.getState().selectWorkspaceTerminalTab(workspaceId);
    }
  }, [activeTerminal, terminalSelection, terminalTabs.list.isSuccess, workspaceId]);
  // Keep the selected tab visible in the scrolling tab row.
  useEffect(() => {
    activeFileTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [fileId, workspaceId, active?.id, selectedTerminal?.address]);
  const visibleSession = visible && !selectedDocument && !selectedTerminal ? active : undefined;
  const sessionKey = (id: string) => `session:${id}`;
  const fileKey = (id: string) => `file:${id}`;
  const diffKey = (id: string) => `diff:${id}`;
  const tabKeys = [
    ...tabs.map((session) => sessionKey(session.id)),
    ...terminalTabs.terminals.map(({ address }) => terminalKey(address)),
    ...workspaceFiles.map((file) => fileKey(file.id)),
    ...workspaceDiffs.map((diff) => diffKey(diff.id)),
  ];
  // Reopened file and diff tabs have a new position even if another workspace had them open.
  const reorderKeys = new Map([
    ...workspaceFiles.map((file) => [fileKey(file.id), fileKey(file.openedId ?? file.id)] as const),
    ...workspaceDiffs.map((diff) => [diffKey(diff.id), diffKey(diff.openedId ?? diff.id)] as const),
  ]);
  const reorderKey = (key: string) => reorderKeys.get(key) ?? key;
  const tabByReorderKey = new Map(tabKeys.map((key) => [reorderKey(key), key]));
  const tabReorder = useNavigationOrder(workspaceId ? `tabs:${workspaceId}` : `project-tabs:${project.id}`,
    [...tabByReorderKey.keys()], 'horizontal', !workspaceId || (sessionsLoaded && (!canCreateSession || !terminalTabs.list.isPending)));
  const order = tabReorder.order.map((key) => tabByReorderKey.get(key)!);
  const currentOrder = useRef(order);
  useLayoutEffect(() => { currentOrder.current = order; }, [order]);

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'tab') return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const index = items.indexOf(event.target as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index + items.length - 1) % items.length; break;
      case 'ArrowRight': next = (index + 1) % items.length; break;
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  function nextTab(key: string, prior: string[]) {
    const index = prior.indexOf(key);
    const candidates = index < 0 ? prior : [...prior.slice(index + 1), ...prior.slice(0, index).reverse()];
    return candidates.find((candidate) => {
      if (candidate.startsWith('terminal:')) {
        return workspaceId && qc.getQueryData<WorkspaceTerminalRef[]>(qk.workspaceTerminals(workspaceId))
          ?.some(({ address }) => terminalKey(address) === candidate);
      }
      if (candidate.startsWith('diff:')) return useFileStore.getState().diffs.some((diff) => diffKey(diff.id) === candidate);
      if (candidate.startsWith('file:')) return useFileStore.getState().tabs.some((file) => fileKey(file.id) === candidate);
      const ui = useUiStore.getState();
      if (workspaceId && ui.historyTabs[workspaceId]?.[candidate.slice(8)]) return true;
      return !!workspaceId && (qc.getQueryData<Session[]>(qk.sessions(workspaceId)) ?? []).some((session) =>
        sessionKey(session.id) === candidate &&
        (ui.tempTabs[workspaceId]?.includes(session.id) || (session.pinned_tab && (ui.statuses[session.id]?.state ?? session.status) !== 'done') || ui.sessionByWorkspace[workspaceId] === session.id));
    });
  }

  function selectNeighbor(key: string | undefined) {
    if (key?.startsWith('terminal:') && workspaceId) {
      activateWorkspaceTerminalTab(workspaceId, key.slice(9));
    } else if (key?.startsWith('file:') || key?.startsWith('diff:')) {
      useFileStore.getState().activate(tabScope, key.slice(5));
    } else if (key?.startsWith('session:') && workspaceId) {
      useFileStore.getState().activate(tabScope);
      useUiStore.getState().selectSession(workspaceId, key.slice(8));
    }
  }

  function closeTerminal(address: string) {
    if (!workspaceId) return;
    const key = terminalKey(address);
    const wasSelected = selectedTerminal?.address === address;
    terminalTabs.close.mutate({ id: workspaceId, address }, {
      onSuccess: () => {
        const ui = useUiStore.getState();
        const selection = ui.workspaceTerminalTab[workspaceId];
        if (selection?.address === address) ui.selectWorkspaceTerminalTab(workspaceId);
        if (!inContext()) return;
        const stillSelected = wasSelected && (!selection || selection.address === address)
          && !useFileStore.getState().active[tabScope]
          && ui.sessionByWorkspace[workspaceId] === current;
        const target = stillSelected ? nextTab(key, order) : undefined;
        if (target) selectNeighbor(target);
        focusAfterClose(target ?? '');
      },
    });
  }

  function requestFileClose(file: typeof workspaceFiles[number], trigger: HTMLButtonElement) {
    const key = fileKey(file.id);
    closeTrigger.current = trigger;
    const dirty = isDirty(file);
    fileClose.close(file, () => {
      if (!inContext()) return;
      const target = file.id === fileId ? nextTab(key, order) : undefined;
      if (file.id === fileId) selectNeighbor(target);
      if (dirty) closedFocus.current = target ?? '';
      else {
        closeTrigger.current = null;
        focusAfterClose(target ?? '');
      }
    });
  }

  function closeDiff(id: string) {
    const key = diffKey(id);
    useFileStore.getState().closeDiff(id);
    if (id === fileId) {
      const target = nextTab(key, order);
      selectNeighbor(target);
      focusAfterClose(target ?? '');
    } else {
      focusAfterClose('');
    }
  }

  const previousSession = useRef(current);
  useEffect(() => {
    if (current && previousSession.current !== current) {
      void useFileStore.getState().activate(tabScope);
    }
    previousSession.current = current;
  }, [current, tabScope]);

  useEffect(() => {
    if (workspaceId && !selectedDocument && !selectedTerminal && active && active.id !== current) {
      useUiStore.getState().selectSession(workspaceId, active.id);
    }
  }, [active, current, selectedDocument, selectedTerminal, workspaceId]);

  // A stopped session is listed only while selected, so keep its tab for when another one is selected.
  const stoppedId = active && active.id === current && !closePending && (statusOf(active) === 'done' || !active.pinned_tab)
    ? active.id : undefined;
  useEffect(() => {
    if (workspaceId && stoppedId) useUiStore.getState().addTempTab(workspaceId, stoppedId);
  }, [stoppedId, workspaceId]);

  const [closing, setClosing] = useState<Session | null>(null);

  function requestClose(s: Session, trigger: HTMLButtonElement) {
    if (workspaceId && historyTabs?.[s.id]) {
      const ui = useUiStore.getState();
      ui.hideHistoryTab(workspaceId, s.id);
      const target = !selectedDocument && !selectedTerminal && active?.id === s.id ? nextTab(sessionKey(s.id), order) : undefined;
      selectNeighbor(target);
      focusAfterClose(target ?? '');
      return;
    }
    closeTrigger.current = trigger;
    const st = statusOf(s);
    if (st === 'working' || st === 'blocked') {
      setClosing(s);
    } else {
      void closeTab(s);
    }
  }

  async function closeTab(s: Session) {
    if (!ws) return;
    const wasSelected = !selectedDocument && !selectedTerminal && active?.id === s.id;
    let unpinned = false;
    const hadDialog = !!closing;
    setPendingClose({ id: s.id, wasDone: statusOf(s) === 'done' });
    const key = qk.sessions(ws.id);
    try {
      await api.sessionSetPinned(s.id, false);
      unpinned = true;
      await api.sessionCloseTab(s.id);
      qc.setQueryData<Session[]>(key, (items) =>
        items?.map((item) => item.id === s.id ? { ...item, pinned_tab: false } : item),
      );
      const ui = useUiStore.getState();
      const files = useFileStore.getState();
      const activeId = files.active[ws.id];
      const hasDocument = files.tabs.some((file) => file.id === activeId)
        || files.diffs.some((diff) => diff.id === activeId && diff.workspaceId === ws.id);
      const stillSelected = wasSelected && !hasDocument
        && !ui.workspaceTerminalTab[ws.id]
        && (ui.sessionByWorkspace[ws.id] ?? s.id) === s.id;
      ui.removeTempTab(ws.id, s.id);
      if (ui.sessionByWorkspace[ws.id] === s.id) ui.selectSession(ws.id, null);
      if (inContext()) {
        const neighbor = nextTab(sessionKey(s.id), currentOrder.current);
        const target = stillSelected ? neighbor : undefined;
        if (target) selectNeighbor(target);
        if (hadDialog) closedFocus.current = target ?? '';
        else {
          closeTrigger.current = null;
          focusAfterClose(target ?? '');
        }
      }
      setClosing(null);
    } catch (error) {
      if (unpinned && s.pinned_tab) {
        await api.sessionSetPinned(s.id, true).catch((rollbackError) => toast(errMsg(rollbackError), 'error'));
      }
      const ui = useUiStore.getState();
      if ((ui.statuses[s.id]?.state ?? s.status) === 'done') ui.addTempTab(ws.id, s.id);
      toast(errMsg(error), 'error');
      if (!hadDialog) {
        const trigger = closeTrigger.current;
        requestAnimationFrame(() => { if (inContext()) trigger?.focus(); });
      }
    } finally {
      void qc.invalidateQueries({ queryKey: key });
      setPendingClose(null);
    }
  }

  const tabNodes = new Map([
    ...tabs.map((s) => {
      const key = sessionKey(s.id);
      const indicator = sessionTabStatus(s, statuses[s.id], viewedCompletions[s.id]);
      const selected = !selectedDocument && !selectedTerminal && s.id === active?.id;
      return (
        <WorkspaceTab
          key={key}
          {...tabReorder.row(reorderKey(key))}
          selected={selected}
          animateSelection={!reduced}
          className={tabReorder.indicator}
        >
          <WorkspaceTabTrigger
            {...tabReorder.item(reorderKey(key))}
            id={domId(sessionKey(s.id), 'tab')}
            aria-controls={domId(sessionKey(s.id), 'panel')}
            tabIndex={selected ? 0 : -1}
            aria-selected={selected}
            ref={selected ? activeFileTab : undefined}
            onClick={() => {
              useFileStore.getState().activate(tabScope);
              if (workspaceId) useUiStore.getState().selectSession(workspaceId, s.id);
            }}
          >
            <span className="flex size-3 shrink-0 items-center justify-center">
              {pendingClose?.id === s.id && !pendingClose.wasDone
                ? <Spinner label="Closing session" className="text-muted-foreground" />
                : <StatusDot status={indicator} spin />}
            </span>
            <TruncatedText className="truncate">{s.title ?? 'New session'}</TruncatedText>
            <EngineIcon engine={s.engine} />
          </WorkspaceTabTrigger>
          <WorkspaceTabClose
            onClick={(event) => requestClose(s, event.currentTarget)}
            tabIndex={selected ? 0 : -1}
            disabled={closePending}
            aria-label={`Close tab ${s.title ?? 'session'}`}
          />
        </WorkspaceTab>
      );
    }),
    ...terminalTabs.terminals.map((terminal, index) => {
      const { address } = terminal;
      const key = terminalKey(address);
      const selected = selectedTerminal?.address === address;
      const defaultName = !isNeovimTerminal(terminal) ? `Terminal ${index + 1}`
        : terminal.labels?.['herdsman.nvim_native_tui'] === '1' ? 'Neovim' : 'Neovim (previous session)';
      const name = terminalNames[address] ?? defaultName;
      return (
        <WorkspaceTab key={key} {...tabReorder.row(key)} className={tabReorder.indicator} selected={selected}>
          <WorkspaceTabTrigger {...tabReorder.item(key)} id={domId(key, 'tab')} aria-controls={domId(key, 'panel')}
            aria-selected={selected} tabIndex={selected ? 0 : -1} ref={selected ? activeFileTab : undefined}
            onClick={() => { if (workspaceId) activateWorkspaceTerminalTab(workspaceId, address); }}>
            <SquareTerminal data-icon="inline-start" />
            <TruncatedText className="truncate">{name}</TruncatedText>
          </WorkspaceTabTrigger>
          <WorkspaceTabClose aria-label={`Close ${name}`} onClick={() => closeTerminal(address)}
            tabIndex={selected ? 0 : -1} disabled={terminalTabs.close.isPending} />
        </WorkspaceTab>
      );
    }),
    ...workspaceFiles.map((file) => {
      const key = fileKey(file.id);
      return (
        <WorkspaceTab key={key} {...tabReorder.row(reorderKey(key))} className={tabReorder.indicator} selected={file.id === fileId}>
          <WorkspaceTabTrigger ref={file.id === fileId ? activeFileTab : undefined} {...tabReorder.item(reorderKey(key))} aria-selected={file.id === fileId} title={pathLabel(file.path)}
            id={domId(fileKey(file.id), 'tab')} aria-controls={domId(fileKey(file.id), 'panel')}
            tabIndex={file.id === fileId ? 0 : -1}
            onClick={() => useFileStore.getState().activate(tabScope, file.id)}>
            <FileText data-icon="inline-start" />
            <TruncatedText className="truncate">{file.name}</TruncatedText>
            {isDirty(file) ? <Badge variant="outline" aria-label="Unsaved changes">Unsaved</Badge> : null}
          </WorkspaceTabTrigger>
          <WorkspaceTabClose aria-label={`Close ${pathLabel(file.path)}`} onClick={(event) => requestFileClose(file, event.currentTarget)} disabled={file.saving} tabIndex={file.id === fileId ? 0 : -1}
          />
        </WorkspaceTab>
      );
    }),
    ...workspaceDiffs.map((diff) => {
      const key = diffKey(diff.id);
      const selected = diff.id === fileId;
      const detail = diff.commit ? diff.commit.shortId : diff.base ? `vs ${diff.base.label}` : gitIndexAreaLabel[diff.area];
      return (
        <WorkspaceTab key={key} {...tabReorder.row(reorderKey(key))} className={tabReorder.indicator} selected={selected}>
          <WorkspaceTabTrigger ref={selected ? activeFileTab : undefined}
            {...tabReorder.item(reorderKey(key))}
            aria-selected={selected} title={diff.commit ? `${pathLabel(diff.path)} (${diff.commit.id})` : diff.base ? `${pathLabel(diff.path)} (vs ${diff.base.label})` : pathLabel(diff.path)}
            aria-label={`Changes: ${pathLabel(diff.path)} (${detail})`}
            id={domId(key, 'tab')} aria-controls={domId(key, 'panel')}
            tabIndex={selected ? 0 : -1}
            onClick={() => useFileStore.getState().activate(tabScope, diff.id)}>
            <FileDiff data-icon="inline-start" />
            <TruncatedText className="truncate">{diff.name} · {detail}</TruncatedText>
          </WorkspaceTabTrigger>
          <WorkspaceTabClose aria-label={`Close changes for ${pathLabel(diff.path)}`}
            onClick={() => closeDiff(diff.id)} tabIndex={selected ? 0 : -1} />
        </WorkspaceTab>
      );
    }),
  ].map((node) => [node.key, node]));

  const empty = order.length === 0 && !sessionsLoading && (!canCreateSession || !terminalTabs.list.isPending);
  const showEmptySessionLauncher = empty && canCreateSession;
  const sessionLauncher = canCreateSession ? (
    <DropdownMenu open={visible && launcherOpen} onOpenChange={setLauncherOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant={showEmptySessionLauncher ? 'default' : 'muted'}
          size={showEmptySessionLauncher ? 'default' : 'icon-sm'} ref={newSessionRef}
          className="shrink-0" aria-label={showEmptySessionLauncher ? undefined : 'New session in workspace'}
          aria-keyshortcuts={shortcutLabel(launcherShortcut, true)}
          onClick={(event) => {
            // Assistive technology can activate the trigger with a click alone.
            if (event.detail === 0) setLauncherOpen(!launcherOpen);
          }}>
          <Plus data-icon="inline-start" />
          {showEmptySessionLauncher && 'Create new session'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent onCloseAutoFocus={(event) => {
        if (!launched.current) return;
        launched.current = false;
        event.preventDefault();
      }} onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const choice = event.key.toLowerCase();
        if (choice !== 't' && choice !== '1' && choice !== '2') return;
        event.preventDefault();
        if (event.repeat || (choice === 't' && terminalTabs.creating)) return;
        setLauncherOpen(false);
        if (choice === 't') launchTerminal();
        else launchAgent(choice === '1' ? 'claude' : 'codex');
      }}>
        <DropdownMenuItem aria-keyshortcuts="T" disabled={terminalTabs.creating} onSelect={launchTerminal}>
          <SquareTerminal aria-hidden="true" /> Terminal
          <Kbd aria-hidden="true" className="ml-auto">T</Kbd>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {(['claude', 'codex'] as const).map((engine, index) => (
          <DropdownMenuItem key={engine} aria-keyshortcuts={String(index + 1)} onSelect={() => launchAgent(engine)}>
            <EngineIcon engine={engine} /> {engine === 'claude' ? 'Claude Code' : 'Codex'}
            <Kbd aria-hidden="true" className="ml-auto">{index + 1}</Kbd>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {fileClose.dialog}
      <ConfirmDialog
        open={!!closing}
        onOpenChange={(o) => !o && !closePending && setClosing(null)}
        busy={closePending}
        onCloseAutoFocus={restoreCloseFocus}
        destructive
        title="Close a session that is still running?"
        description="Closing the tab stops the agent. You can resume it later from history."
        confirmLabel="Stop and close"
        onConfirm={() => { if (closing) void closeTab(closing); }}
      />
      <WorkspaceToolbar className="gap-1">
        <SidebarToggle />
        <LayoutGroup>
          <div className="group/scroller relative flex min-w-0 items-center">
            <motion.div layoutScroll ref={rowRef} data-workspace-tabs data-reorder-scroll onKeyDown={navigateTabs} className="min-w-0 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={ws ? "Workspace tabs" : "Project tabs"}>
              {/* Keep the animated selection from adding to the horizontal scroll range. */}
              <div ref={tabTrackRef} className="flex w-max items-center gap-1 overflow-x-clip py-0.5">
                {order.map((key) => tabNodes.get(key))}
              </div>
            </motion.div>
            <OverlayScrollbarX target={rowRef} content={tabTrackRef} />
          </div>
        </LayoutGroup>
        {!showEmptySessionLauncher && sessionLauncher}
        <span className="min-w-4 flex-1 self-stretch" />
        <RightPanelToggle buttonRef={rightPanelRef} />
      </WorkspaceToolbar>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {ws && tabs.map((session) => (
          <SessionTabPanel key={session.id} session={session} ws={historyTabs?.[session.id]?.workspace ?? ws}
            id={domId(sessionKey(session.id), 'panel')} tabId={domId(sessionKey(session.id), 'tab')}
            visible={session.id === visibleSession?.id} />
        ))}
        {ws && terminalTabs.terminals.map((terminal) => {
          const key = terminalKey(terminal.address);
          return (
            <TerminalTabPanel key={key} terminal={terminal} workspaceId={ws.id}
              id={domId(key, 'panel')} tabId={domId(key, 'tab')}
              visible={visible && selectedTerminal?.address === terminal.address}
              focusRequest={terminalSelection?.address === terminal.address ? terminalSelection : undefined} />
          );
        })}
        {selectedFile ? (
          <div role="tabpanel" id={domId(fileKey(selectedFile.id), 'panel')} aria-labelledby={domId(fileKey(selectedFile.id), 'tab')}
            className={cn('flex', contentTabFrame)}>
            <FileEditor key={selectedFile.id} file={selectedFile} workspaceId={workspaceId ?? undefined} />
          </div>
        ) : null}
        {selectedDiff ? (
          <div role="tabpanel" id={domId(diffKey(selectedDiff.id), 'panel')} aria-labelledby={domId(diffKey(selectedDiff.id), 'tab')}
            className={cn('flex', contentTabFrame)}>
            <FileChanges key={selectedDiff.id} tab={selectedDiff} />
          </div>
        ) : null}
        {order.filter((key) => !key.startsWith('session:') && !key.startsWith('terminal:')
          && key !== (selectedFile && fileKey(selectedFile.id))
          && key !== (selectedDiff && diffKey(selectedDiff.id))).map((key) => (
          <div key={key} role="tabpanel" id={domId(key, 'panel')} aria-labelledby={domId(key, 'tab')} hidden />
        ))}
        {showEmptySessionLauncher && (
          <Empty className="flex-1 justify-center border-0 p-8">
            <EmptyHeader className="max-w-[420px]">
              <h2 className="text-xl font-semibold tracking-tight">Start with a session</h2>
              <EmptyDescription>
                Choose Claude or Codex to work with an agent, or open a terminal.
              </EmptyDescription>
            </EmptyHeader>
            {sessionLauncher}
          </Empty>
        )}
        {empty && !canCreateSession && <CreateWorkspaceEmptyState projects={[project]} />}
      </div>
    </div>
  );
}

function TerminalTabPanel({ terminal, workspaceId, id, tabId, visible, focusRequest }: {
  terminal: WorkspaceTerminalRef;
  workspaceId: string;
  id: string;
  tabId: string;
  visible: boolean;
  focusRequest?: { address: string };
}) {
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  return (
    <div role="tabpanel" id={id} aria-labelledby={tabId}
      hidden={!visible} className={cn(visible && 'flex', contentTabFrame)}>
      {opened && (
        <Suspense fallback={<Spinner label="Opening terminal" className="m-3 text-muted-foreground" />}>
          <WorkspaceTerminal workspaceId={workspaceId} address={terminal.address} live={terminal.state === 'live'}
            visible={visible} neovim={isNeovimTerminal(terminal)} focusRequest={focusRequest} />
        </Suspense>
      )}
    </div>
  );
}

function SessionTabPanel({ session, ws, id, tabId, visible }: {
  session: Session;
  ws: Workspace;
  id: string;
  tabId: string;
  visible: boolean;
}) {
  const [mode, setMode] = useState('chat');
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  const chatVisible = visible && mode === 'chat';
  const status = useUiStore((s) => chatVisible ? s.statuses[session.id] : undefined);
  useLayoutEffect(() => {
    if (!chatVisible) return;
    const acknowledge = () => useUiStore.getState().acknowledgeCompletion(session);
    if (document.hasFocus()) acknowledge();
    window.addEventListener('focus', acknowledge);
    return () => window.removeEventListener('focus', acknowledge);
  }, [chatVisible, session, status]);

  return (
    <div role="tabpanel" id={id} aria-labelledby={tabId}
      aria-hidden={!visible || undefined} {...(!visible && { inert: '' })}
      className={cn('absolute inset-0 flex min-h-0 min-w-0 flex-col', !visible && 'invisible')}>
      {opened && (
        <Tabs value={mode} onValueChange={setMode} className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 border-b border-border px-4">
            <TabsList aria-label="Session views" variant="line">
              <TabsTrigger value="chat" className="pt-0.5">Chat</TabsTrigger>
              <TabsTrigger value="log" className="pt-0.5">Log</TabsTrigger>
            </TabsList>
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            {/* Keep the virtualized chat laid out so hiding a panel preserves its scroll position. */}
            <TabsContent forceMount value="chat" aria-hidden={mode !== 'chat' || undefined}
              {...(mode !== 'chat' && { inert: '' })} className={cn('flex', contentTabFrame, mode !== 'chat' && 'invisible')}>
              <SessionView session={session} ws={ws} visible={chatVisible} />
            </TabsContent>
            <TabsContent value="log" className="absolute inset-0 flex min-h-0 min-w-0 flex-col data-[state=inactive]:hidden">
              {visible && mode === 'log' && <SessionLog sessionId={session.id} terminal={session.hc_terminal} />}
            </TabsContent>
          </div>
        </Tabs>
      )}
    </div>
  );
}

function CreateWorkspaceEmptyState({ projects }: { projects: Project[] }) {
  const createFor = (project: Project) => useUiStore.getState().setNewWorkspaceFor(project.id);

  return (
    <Empty className="flex-1 justify-center border-0 p-8">
      <EmptyHeader className="max-w-[420px]">
        <h2 className="text-xl font-semibold tracking-tight">Start with a workspace</h2>
        <EmptyDescription>
          A workspace brings your files, terminal, and agent sessions together for a project.
        </EmptyDescription>
      </EmptyHeader>
      {projects.length === 1 ? (
        <Button onClick={() => createFor(projects[0])}>
          <Plus data-icon="inline-start" /> Create new workspace
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>
              <Plus data-icon="inline-start" /> Create new workspace
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent aria-label="Choose a project">
            {projects.map((project) => (
              <DropdownMenuItem key={project.id} onSelect={() => createFor(project)}>
                {project.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </Empty>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="flex max-w-[420px] flex-col items-center gap-3 text-center">
        <h2 className="text-xl font-semibold tracking-tight">Start with a project</h2>
        <p className="text-sm text-muted-foreground">
          Click + next to Projects in the sidebar and pick a folder on this machine. The agent runs in that folder and keeps running when you close the app.
        </p>
        <Button className="mt-2" onClick={() => useUiStore.getState().setAddProjectOpen(true)}>
          <Plus /> Add project
        </Button>
      </div>
    </div>
  );
}
