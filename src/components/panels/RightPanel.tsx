// The side panel: the tabs that the user opened for the session on view, and the terminals of its folder below them.
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileDiff, FileText, FolderTree, Maximize2, MessagesSquare, Minimize2, Plus, SquareTerminal, X } from 'lucide-react';
import { SessionLog } from '@/components/conversation/SessionLog';
import { FileEditor } from '@/components/files/FileEditor';
import { FileTree } from '@/components/files/FileTree';
import { fileIcon } from '@/components/files/fileRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { PanelReveal } from '@/components/layout/PanelReveal';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { TerminalPanel } from '@/components/terminal/TerminalPanel';
import { Button, Kbd } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { OverlayScrollbarX } from '@/components/ui/overlay-scrollbar';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { closeSideChat, openSideChat } from '@/lib/actions';
import { PANEL_BESIDE_MIN, RIGHT } from '@/lib/layout';
import { hasSideChats, useView } from '@/lib/sessions';
import type { Folder, Session } from '@/lib/types';
import { useLayoutWidths, usePanelShows } from '@/lib/useLayoutWidths';
import { cn } from '@/lib/utils';
import { isUnsaved, usePanelStore, type DiffTab, type PanelTab, type SideTab } from '@/stores/usePanelStore';
import { robotState, useUiStore } from '@/stores/useUiStore';
import { DiffPanel } from './DiffPanel';
import type { WorktreePullsByProject } from './GitRemoteControls';
import { SideChat, useSideChat } from './SideChat';

const OPENERS = [
  { id: 'files', name: 'Files', key: 'f', Icon: FolderTree },
  { id: 'diff', name: 'Diff', key: 'd', Icon: FileDiff },
  { id: 'side', name: 'Side chat', key: 's', Icon: MessagesSquare },
  { id: 'terminal', name: 'Terminal', key: 't', Icon: SquareTerminal },
] as const;
type Opener = (typeof OPENERS)[number];

const NO_TABS: { tabs: PanelTab[]; active?: string } = { tabs: [] };

export function RightPanel({ pullRequestsByProject }: { pullRequestsByProject?: WorktreePullsByProject }) {
  const open = useUiStore((s) => s.rightOpen);
  const visible = useUiStore((s) => s.screen === 'projects');
  const maximized = useUiStore((s) => s.panelMaximized);
  const { right: width, rightMax } = useLayoutWidths();
  const { session, folder: current, view } = useView();
  const { projectId, sessionId, path } = current ?? {};
  const folder = useMemo<Folder | null>(() => projectId && path ? { projectId, sessionId, path } : null, [projectId, sessionId, path]);

  const opened = usePanelStore((s) => s.opened);
  const shown = useRef(view);
  useEffect(() => {
    const another = shown.current !== view;
    shown.current = view;
    // Without room beside the session, what the user opens lies over it. Another session shows itself first.
    if (opened && opened.view === view && rightMax < PANEL_BESIDE_MIN) useUiStore.getState().setPanelMaximized(true);
    else if (another) useUiStore.getState().setPanelMaximized(false);
  }, [opened, view]);

  return (
    <PanelReveal width={open ? width : 0} side="right" cover={maximized} splitter={
      <ResizeHandle
        side="right"
        className="left-0"
        label="Resize side panel"
        value={width}
        min={RIGHT.min}
        max={rightMax}
        onChange={(px) => useUiStore.getState().setRightWidth(px)}
        onReset={() => useUiStore.getState().setRightWidth(RIGHT.def)}
      />
    }>
      <aside className="tile flex h-full w-full flex-col bg-sidebar" aria-label="Side panel">
        <PanelTabs view={view} session={session} folder={folder} maximized={maximized} visible={visible} pullRequestsByProject={pullRequestsByProject} />
        {folder && !session?.folder_missing && <TerminalPanel folder={folder} visible={open && visible} />}
      </aside>
    </PanelReveal>
  );
}

function PanelTabs({ view, session, folder, maximized, visible, pullRequestsByProject }: {
  /** undefined while it is not known what is on view. */
  view: string | undefined;
  session?: Session | null;
  folder: Folder | null;
  maximized: boolean;
  /** False while another screen shows. */
  visible: boolean;
  pullRequestsByProject?: WorktreePullsByProject;
}) {
  const qc = useQueryClient();
  const shows = usePanelShows() && visible;
  const { tabs, active: activeId } = usePanelStore((s) => view === undefined ? undefined : s.panels[view]) ?? NO_TABS;
  const active = tabs.find(({ id }) => id === activeId);
  const diff = tabs.find((tab): tab is DiffTab => tab.kind === 'diff');
  const opened = usePanelStore((s) => s.opened);
  const fileTree = useUiStore((s) => s.fileTree);
  const panel = useRef<HTMLDivElement>(null);
  const before = useRef({ view, count: tabs.length });
  const openers = OPENERS.filter(({ id }) => folder && (id === 'side' ? !!session && hasSideChats(session) : id !== 'terminal' || !session?.folder_missing));

  // The panel takes the focus when the user opens something, not when a session comes on view again.
  useEffect(() => {
    if (!opened || opened.view !== view) return;
    usePanelStore.setState({ opened: null });
    if (!panel.current!.contains(document.activeElement)) panel.current!.focus({ preventScroll: true });
  }, [opened, view]);

  useEffect(() => {
    const { view: previous, count } = before.current;
    before.current = { view, count: tabs.length };
    // The message box of the session that comes on view takes the focus.
    if (view !== previous && document.activeElement === panel.current) panel.current!.blur();
    if (view !== previous || tabs.length >= count) return;
    // The focus was in the tab that closed.
    if (document.activeElement === document.body) panel.current!.focus({ preventScroll: true });
    if (!tabs.length) useUiStore.getState().setPanelMaximized(false);
  }, [view, tabs.length]);

  useEffect(() => {
    if (!maximized) return;
    const restore = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      // Esc has a meaning of its own there.
      if (event.target instanceof Element && event.target.closest('[data-slot="prompt-input"], .terminal-viewport')) return;
      event.preventDefault();
      useUiStore.getState().setPanelMaximized(false);
    };
    window.addEventListener('keydown', restore);
    return () => window.removeEventListener('keydown', restore);
  }, [maximized]);

  function run({ id }: Opener) {
    if (view === undefined) return;
    if (id === 'files') usePanelStore.getState().openFiles(view);
    else if (id === 'diff') usePanelStore.getState().openDiff(view);
    else if (id === 'side') { if (session) void openSideChat(qc, session); }
    else useUiStore.getState().setTerminalsOpen(true);
  }

  return (
    <Tabs ref={panel} data-panel-tabs="" tabIndex={-1} value={active?.id ?? ''} activationMode="manual"
      onValueChange={(id) => { if (view !== undefined) usePanelStore.getState().select(view, id); }}
      className="flex min-h-0 flex-1 flex-col outline-none">
      <div className="flex h-panel-bar shrink-0 items-center gap-1 border-b-[1.5px] border-edge px-3">
        {view !== undefined && tabs.length > 0 && <TabStrip view={view} session={session} tabs={tabs} active={active} />}
        {openers.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="muted" size="icon-sm" className="shrink-0" aria-label="Open in the side panel" title="Open in the side panel">
                <Plus aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent onKeyDown={(event) => {
              const opener = openers.find(({ key }) => key === event.key.toLowerCase());
              if (!opener || event.metaKey || event.ctrlKey || event.altKey) return;
              event.preventDefault();
              event.currentTarget.querySelector<HTMLElement>(`[data-key=${opener.key}]`)?.click();
            }}>
              {openers.map((opener) => (
                <DropdownMenuItem key={opener.id} data-key={opener.key} onSelect={() => run(opener)}>
                  <opener.Icon aria-hidden="true" className="text-muted-foreground" />
                  {opener.name}
                  <Kbd aria-hidden="true" className="ml-auto">{opener.key.toUpperCase()}</Kbd>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button variant="muted" size="icon" className="ml-auto shrink-0" aria-label={maximized ? 'Restore side panel' : 'Maximize side panel'}
          title={maximized ? 'Restore side panel (Esc)' : 'Maximize side panel'}
          onClick={() => useUiStore.getState().setPanelMaximized(!maximized)}>
          {maximized ? <Minimize2 className="size-[15px]" /> : <Maximize2 className="size-[15px]" />}
        </Button>
      </div>
      {active && view !== undefined ? (
        <div className={cn('@container grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)]',
          active.kind !== 'files' && 'bg-background')}>
          {diff && folder && (
            <TabsContent key={`${view}:diff`} forceMount value={diff.id} hidden={active !== diff}
              className={cn('col-[1/3] row-[1/3] min-h-0 min-w-0 flex-col', active === diff && 'flex')}>
              <DiffPanel view={view} tab={diff} folder={folder} session={session} visible={active === diff} pullRequestsByProject={pullRequestsByProject} />
            </TabsContent>
          )}
          {active.kind === 'side' && (
            <TabsContent key={active.id} value={active.id} className="col-[1/3] row-[1/3] flex min-h-0 min-w-0 flex-col">
              <SideChat view={view} tab={active} visible={shows} />
            </TabsContent>
          )}
          {active.kind === 'log' && session && (
            <TabsContent value={active.id} className="col-[1/3] row-[1/3] flex min-h-0 min-w-0 flex-col">
              <SessionLog sessionId={session.id} terminal={session.hc_terminal} />
            </TabsContent>
          )}
          {active.kind === 'file' && (
            <TabsContent key={active.id} value={active.id} className="col-[1/3] row-[1/3] grid min-h-0 min-w-0 grid-cols-subgrid grid-rows-subgrid">
              <FileEditor view={view} file={active} folder={folder} controls={folder && (
                <Button variant={fileTree ? 'secondary' : 'muted'} size="icon-sm" className="hidden shrink-0 @lg:inline-flex"
                  aria-label="File explorer" aria-pressed={fileTree} title={fileTree ? 'Hide file explorer' : 'Show file explorer'}
                  onClick={() => useUiStore.getState().toggleFileTree()}>
                  <FolderTree aria-hidden="true" />
                </Button>
              )} />
            </TabsContent>
          )}
          {/* The same tree beside every file, so that it stays as it is while the user goes from one to the next. */}
          {folder && (active.kind === 'files' || (active.kind === 'file' && fileTree)) && (
            <section key="files" role={active.kind === 'files' ? 'tabpanel' : undefined} aria-label="Files"
              className={cn('min-h-0 min-w-0 flex-col p-2', active.kind === 'files' ? 'col-[1/3] row-[1/3] flex'
                : 'col-start-2 row-start-2 hidden w-52 border-l border-border bg-sidebar @lg:flex')}>
              <FileTree key={folder.path} folder={folder} view={view} />
            </section>
          )}
        </div>
      ) : openers.length > 0 ? <OpenerList openers={openers} run={run} panel={panel} /> : view === '' && (
        <Empty className="m-3">
          <EmptyHeader><EmptyDescription>Open a project to see its files and changes.</EmptyDescription></EmptyHeader>
        </Empty>
      )}
    </Tabs>
  );
}

/** What an empty panel offers, also by the key of each. */
function OpenerList({ openers, run, panel }: { openers: Opener[]; run: (opener: Opener) => void; panel: React.RefObject<HTMLElement> }) {
  const latest = useRef({ openers, run });
  latest.current = { openers, run };
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const { target } = event;
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      // A key that the user types elsewhere is none for the panel.
      if (target !== document.body && !panel.current?.contains(target as Node)) return;
      const opener = latest.current.openers.find(({ key }) => key === event.key.toLowerCase());
      if (!opener) return;
      event.preventDefault();
      latest.current.run(opener);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panel]);

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6">
      <div className="w-full max-w-xs">
        <h2 className="mb-3 text-center text-sm font-medium">Open in the side panel</h2>
        {openers.map((opener) => (
          <Button key={opener.id} variant="ghost" size="sm" className="w-full justify-start gap-2 px-2 text-sm font-normal" onClick={() => run(opener)}>
            <opener.Icon aria-hidden="true" />
            <span className="flex-1 text-left">{opener.name}</span>
            <Kbd aria-hidden="true">{opener.key.toUpperCase()}</Kbd>
          </Button>
        ))}
      </div>
    </div>
  );
}

function TabStrip({ view, session, tabs, active }: { view: string; session?: Session | null; tabs: PanelTab[]; active?: PanelTab }) {
  const strip = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  // A tab under the pointer stays where it is, or the second click of a double click would land on its close button.
  useEffect(() => {
    const tab = strip.current?.querySelector('[aria-selected="true"]')?.parentElement;
    if (!tab?.matches(':hover')) tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active?.id]);

  return (
    <div className="group/scroller relative min-w-0">
      <div ref={strip} className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <TabsList asChild aria-label="Side panel tabs" className="flex h-auto w-max gap-1 border-0 bg-transparent p-0">
          <div ref={track}>
            {tabs.map((tab) => tab.kind === 'side'
              ? <SideChip key={tab.id} view={view} session={session} tab={tab} />
              : <TabChip key={tab.id} view={view} tab={tab} selected={tab === active} />)}
          </div>
        </TabsList>
      </div>
      <OverlayScrollbarX target={strip} content={track} />
    </div>
  );
}

const CHIP = 'flex h-7 shrink-0 items-center rounded-md border-[1.5px] border-transparent has-[[aria-selected=true]]:border-edge has-[[aria-selected=true]]:bg-selected';
const CHIP_NAME = 'h-full max-w-40 shrink-0 select-none border-0 px-1.5 whitespace-nowrap focus-visible:ring-inset';
const CHIP_CLOSE = 'group/close size-6 shrink-0 focus-visible:ring-inset focus-visible:ring-offset-0';

/** Its robot tells the state of the side chat, also while another tab is on view. */
function SideChip({ view, session, tab }: { view: string; session?: Session | null; tab: SideTab }) {
  const qc = useQueryClient();
  const { data: chat } = useSideChat(tab);
  const live = useUiStore((s) => s.statuses[tab.id]);
  const viewed = useUiStore((s) => s.viewedCompletions[tab.id]);
  const name = chat?.title ?? 'New side chat';
  return (
    <div className={CHIP}>
      <TabsTrigger value={tab.id} className={CHIP_NAME} title={`Side chat: ${name}`}>
        {chat ? <StatusDot status={robotState(chat, live, viewed)} /> : <Spinner label="Opening the side chat" />}
        <span className="truncate">{name}</span>
      </TabsTrigger>
      <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={`Close ${name}`} title={`Close ${name}`} className={CHIP_CLOSE}
        onClick={() => {
          if (chat && session) void closeSideChat(qc, session, chat);
          else usePanelStore.getState().close(view, tab.id);
        }}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

const TAB_ICON = { files: FolderTree, diff: FileDiff, log: FileText };
const TAB_NAME = { files: 'Files', diff: 'Diff', log: 'Log' };

function TabChip({ view, tab, selected }: { view: string; tab: Exclude<PanelTab, SideTab>; selected: boolean }) {
  const file = tab.kind === 'file' ? tab : undefined;
  const Icon = tab.kind === 'file' ? undefined : TAB_ICON[tab.kind];
  const name = tab.kind === 'file' ? tab.name : TAB_NAME[tab.kind];
  const unsaved = isUnsaved(tab);
  const keep = () => { if (file?.temporary) usePanelStore.getState().keep(view, tab.id); };
  return (
    <div className={CHIP}>
      <TabsTrigger value={tab.id} className={CHIP_NAME}
        title={file && (file.temporary ? `${file.path}\nDouble-click to keep this tab` : file.path)}
        onDoubleClick={keep} onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Enter' && selected) keep(); }}>
        {Icon ? <Icon aria-hidden="true" className="shrink-0" /> : <img src={materialFileIcon(name, false)} alt="" className={fileIcon} />}
        <span className={cn('truncate', file?.temporary && 'italic')}>{name}</span>
        {unsaved && <span className="sr-only">, unsaved</span>}
      </TabsTrigger>
      <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={`Close ${name}`} title={`Close ${name}`}
        className={CHIP_CLOSE}
        onClick={() => usePanelStore.getState().close(view, tab.id)}>
        {unsaved && <span aria-hidden="true" className="size-2 rounded-full bg-current group-hover/close:hidden group-focus-visible/close:hidden" />}
        <X aria-hidden="true" className={cn(unsaved && 'hidden group-hover/close:block group-focus-visible/close:block')} />
      </Button>
    </div>
  );
}
