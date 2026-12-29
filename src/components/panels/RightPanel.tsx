// The side panel: the tabs that the user opened for the session on view, and those with the terminals of its folder.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, FileDiff, FileText, FolderTree, Maximize2, MessagesSquare, Minimize2, Pencil, Plus, SquareSplitHorizontal, SquareSplitVertical, SquareTerminal, X } from 'lucide-react';
import { copyPath, openFileChanges, pathsIn, revealFailed } from '@/components/conversation/fileLinks';
import { SessionLog } from '@/components/conversation/SessionLog';
import { FileEditor } from '@/components/files/FileEditor';
import { FileTree } from '@/components/files/FileTree';
import { TaskIcon, taskName, TaskView } from '@/components/conversation/SessionTasks';
import { fileIcon } from '@/components/files/fileRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { PanelReveal } from '@/components/layout/PanelReveal';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { RenameDialog } from '@/components/project/RenameDialog';
import { ActionState, TerminalPanel, useCloseTerminal, useTerminals, type NamedTerminal, type TerminalTab } from '@/components/terminal/TerminalPanel';
import { Button, Kbd } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { OverlayScrollbarX } from '@/components/ui/overlay-scrollbar';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { closeSideChat, newTerminal, openSideChat, openWorkerThread } from '@/lib/actions';
import { api, type TerminalSplit } from '@/lib/api';
import { PANEL_BESIDE_MIN, RIGHT } from '@/lib/layout';
import { EXPAND_KEY, onExpandKey } from '@/lib/expandKey';
import { effectiveShortcut, shortcutLabel, useShortcutBindings, type ShortcutId } from '@/lib/keyboardShortcuts';
import { IS_MAC } from '@/lib/platform';
import { hasSideChats, useView } from '@/lib/sessions';
import { focusSidePanel } from '@/lib/sidebarShortcuts';
import type { Folder, Session } from '@/lib/types';
import { useLayoutWidths, usePanelShows } from '@/lib/useLayoutWidths';
import { cn } from '@/lib/utils';
import { closeTabs, isUnsaved, usePanelStore, type DiffTab, type FileTab, type Panel, type PanelTab, type SideTab, type TaskTab, type WorkerTab } from '@/stores/usePanelStore';
import { robotState, useUiStore } from '@/stores/useUiStore';
import { DiffPanel } from './DiffPanel';
import type { WorktreePullsByProject } from './GitRemoteControls';
import { SideChat, useSideChat, WorkerBeside } from './SideChat';
import { t } from '@/lib/i18n';

const OPENERS = [
  { id: 'files', name: 'Files', key: 'f', Icon: FolderTree },
  { id: 'diff', name: 'Diff', key: 'd', Icon: FileDiff },
  { id: 'side', name: 'Side chat', key: 's', Icon: MessagesSquare },
  { id: 'terminal', name: 'Terminal', key: 't', Icon: SquareTerminal },
] as const;
/** `needs` says what is missing while it cannot be opened. */
type Opener = (typeof OPENERS)[number] & { needs?: string };

const SPLITS = [
  { id: 'split-right', name: 'Split right', stacked: false, Icon: SquareSplitHorizontal },
  { id: 'split-down', name: 'Split down', stacked: true, Icon: SquareSplitVertical },
] as const;

type Tab = PanelTab | TerminalTab;
const NO_TABS: Panel = { tabs: [] };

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
        label={t('Resize side panel')}
        value={width}
        min={RIGHT.min}
        max={rightMax}
        onChange={(px) => useUiStore.getState().setRightWidth(px)}
        onReset={() => useUiStore.getState().setRightWidth(RIGHT.def)}
      />
    }>
      <aside className="tile flex h-full w-full flex-col" aria-label={t('Side panel')}>
        <PanelTabs view={view} session={session} folder={folder} maximized={maximized} visible={visible} pullRequestsByProject={pullRequestsByProject} />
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
  const { tabs: own, active: activeId, terminal } = usePanelStore((s) => view === undefined ? undefined : s.panels[view]) ?? NO_TABS;
  const terminals = useTerminals(session?.folder_missing ? null : folder, visible);
  const tabs: Tab[] = [...own, ...terminals.tabs];
  const active = (terminal && terminals.tab) || own.find(({ id }) => id === activeId);
  const diff = own.find((tab): tab is DiffTab => tab.kind === 'diff');
  // Its conversation stays while one of its tasks is on view, because that is read with it.
  const beside = own.find((tab): tab is SideTab | WorkerTab => (tab.kind === 'side' || tab.kind === 'worker')
    && tab.id === (active?.kind === 'task' ? active.sessionId : active?.id));
  const start = useMutation({ mutationFn: (split?: TerminalSplit) => newTerminal(qc, folder!, split) });
  const bindings = useShortcutBindings();
  const withKey = (name: string, id: ShortcutId) => {
    const binding = effectiveShortcut(id, bindings);
    return binding ? `${name} (${shortcutLabel(binding)})` : name;
  };
  const opened = usePanelStore((s) => s.opened);
  const fileTree = useUiStore((s) => s.fileTree);
  const panel = useRef<HTMLDivElement>(null);
  const count = own.length + terminals.terminals.length;
  const before = useRef({ view, count });
  const [offers, setOffers] = useState(false);
  /** Where the focus was before the menu, until the user chooses something in it. */
  const back = useRef<HTMLElement | null>(null);
  const openers = OPENERS
    .filter(({ id }) => folder && (id === 'files' || id === 'diff' || !session?.folder_missing))
    .map((opener): Opener => opener.id === 'side' && !(session && hasSideChats(session)) ? { ...opener, needs: t('Needs a thread with Claude') } : opener);

  useEffect(() => {
    const { view: previous, count: earlier } = before.current;
    before.current = { view, count };
    const focused = document.activeElement as HTMLElement | null;
    // The message box of the session that comes on view takes the focus, also from a terminal that is only hidden.
    if (view !== previous && (focused === panel.current || focused?.closest('[data-panel-tabs] [hidden]'))) focused!.blur();
    if (view !== previous || count >= earlier) return;
    // The focus was in the tab that closed.
    if (focused === document.body) panel.current!.focus({ preventScroll: true });
    if (!active) useUiStore.getState().setPanelMaximized(false);
  }, [view, count]);

  // After the last terminal, the tab before it is on view again.
  useEffect(() => {
    if (view !== undefined && terminal && terminals.none) usePanelStore.getState().select(view, activeId);
  }, [view, terminal, terminals.none]);

  // The panel takes the focus when the user opens something, not when a session comes on view again.
  useEffect(() => {
    if (!opened || opened.view !== view) return;
    usePanelStore.setState({ opened: null });
    const focused = document.activeElement;
    // In a narrow panel, the tree goes away with the focus when it opens a file.
    if (!panel.current!.contains(focused) || focused?.checkVisibility?.() === false) panel.current!.focus({ preventScroll: true });
  }, [opened, view]);

  // With Vim keys the text of a file takes the focus from the panel, or from its tab.
  const loaded = active?.kind === 'file' && !!active.document;
  useEffect(() => {
    // A press on its tab gives the focus to the tab after this.
    const frame = requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused !== panel.current && !focused?.closest('[data-panel-tabs] [role="tablist"]')) return;
      panel.current!.querySelector<HTMLElement>('[data-vim] .cm-content')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [opened, active?.id, loaded]);

  useEffect(() => {
    if (!maximized) return;
    const restore = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      // Esc has a meaning of its own there.
      if (event.target instanceof Element && event.target.closest('[data-slot="prompt-input"], .terminal-viewport, [data-vim]')) return;
      event.preventDefault();
      useUiStore.getState().setPanelMaximized(false);
    };
    window.addEventListener('keydown', restore);
    return () => window.removeEventListener('keydown', restore);
  }, [maximized]);

  useEffect(() => {
    if (!shows) return;
    return onExpandKey(panel, () => useUiStore.setState((s) => ({ panelMaximized: !s.panelMaximized })));
  }, [shows]);

  function run({ id, needs }: Opener) {
    if (view === undefined || needs) return;
    if (id === 'files') usePanelStore.getState().openFiles(view);
    else if (id === 'diff') usePanelStore.getState().openDiff(view);
    else if (id === 'side') { if (session) void openSideChat(qc, session); }
    else start.mutate(undefined);
  }

  function select(id: string) {
    const tab = terminals.tabs.find((tab) => tab.id === id);
    if (view === undefined) return;
    if (!tab) usePanelStore.getState().select(view, id);
    else usePanelStore.getState().showTerminal(folder!, (tab === terminals.tab ? terminals.terminal! : tab.terminals[0]).address);
  }

  return (
    <Tabs ref={panel} data-panel-tabs="" tabIndex={-1} value={active?.id ?? ''} activationMode="manual"
      onValueChange={select} className="flex min-h-0 flex-1 flex-col outline-none">
      <div className="flex h-panel-bar shrink-0 items-center gap-1 px-2">
        {view !== undefined && tabs.length > 0 && <TabStrip view={view} session={session} folder={folder} tabs={tabs} active={active} />}
        {openers.length > 0 && (
          <DropdownMenu open={offers} onOpenChange={(open) => {
            if (open) back.current = document.activeElement as HTMLElement;
            setOffers(open);
          }}>
            <DropdownMenuTrigger asChild>
              <Button variant="muted" size="icon-sm" className="shrink-0" data-panel-menu={active ? '' : undefined}
                aria-label={t('Open in the side panel')} title={withKey(t('Open in the side panel'), 'new-terminal')}>
                {start.isPending ? <Spinner label={t('Opening terminal')} /> : <Plus aria-hidden="true" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (back.current) back.current.focus();
              else focusSidePanel();
            }} onKeyDown={(event) => {
              const opener = openers.find(({ key }) => key === event.key.toLowerCase());
              if (!opener || event.metaKey || event.ctrlKey || event.altKey) return;
              event.preventDefault();
              event.currentTarget.querySelector<HTMLElement>(`[data-key=${opener.key}]`)?.click();
            }}>
              {openers.map((opener) => (
                <DropdownMenuItem key={opener.id} data-key={opener.key} disabled={!!opener.needs} onSelect={() => { back.current = null; run(opener); }}>
                  <opener.Icon aria-hidden="true" className="text-muted-foreground" />
                  {t(opener.name)}
                  {opener.needs ? <span className="ml-auto pl-4">{opener.needs}</span>
                    : <Kbd aria-hidden="true" className="ml-auto">{opener.key.toUpperCase()}</Kbd>}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span className="flex-1" />
        {active?.kind === 'terminal' && SPLITS.map(({ id, name, stacked, Icon }) => (
          <Button key={id} variant="muted" size="icon-sm" className="shrink-0" data-split={id} aria-label={t(name)} title={withKey(t(name), id)} disabled={start.isPending}
            onClick={() => start.mutate({ tab: active.id, stacked })}>
            <Icon aria-hidden="true" />
          </Button>
        ))}
        {active?.kind === 'worker' && (
          <Button variant="muted" size="icon-sm" className="shrink-0" aria-label={t('Open worker as thread')} title={t('Open as thread')}
            onClick={() => void openWorkerThread(qc, api.sessionGet(active.id))}>
            <ArrowUpRight aria-hidden="true" />
          </Button>
        )}
        <Button variant={maximized ? 'secondary' : 'muted'} size="icon-sm" className="shrink-0" aria-label={maximized ? t('Restore side panel') : t('Maximize side panel')}
          title={`${maximized ? t('Restore side panel') : t('Maximize side panel')} (${shortcutLabel(EXPAND_KEY)})`} aria-keyshortcuts={shortcutLabel(EXPAND_KEY, true)}
          onClick={() => useUiStore.getState().setPanelMaximized(!maximized)}>
          {maximized ? <Minimize2 /> : <Maximize2 />}
        </Button>
      </div>
      {active && view !== undefined ? (
        <div className="@container grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)]">
          {diff && folder && (
            <TabsContent key={`${view}:diff`} forceMount value={diff.id} hidden={active !== diff}
              className={cn('col-[1/3] row-[1/3] min-h-0 min-w-0 flex-col', active === diff && 'flex')}>
              <DiffPanel view={view} tab={diff} folder={folder} session={session} visible={active === diff} pullRequestsByProject={pullRequestsByProject} />
            </TabsContent>
          )}
          {folder && terminals.tab && (
            <TerminalPanel key={`${folder.path}:terminals`} className="col-[1/3] row-[1/3]" folder={folder} terminals={terminals.terminals}
              tab={active.kind === 'terminal' ? active : undefined} focused={terminals.terminal} />
          )}
          {beside && (
            <TabsContent key={beside.id} forceMount value={beside.id} hidden={active !== beside}
              className={cn('col-[1/3] row-[1/3] min-h-0 min-w-0 flex-col', active === beside && 'flex')}>
              {beside.kind === 'side' ? <SideChat view={view} tab={beside} visible={shows && active === beside} />
                : <WorkerBeside view={view} tab={beside} visible={shows && active === beside} />}
            </TabsContent>
          )}
          {active.kind === 'task' && (
            <TabsContent key={active.id} value={active.id} className="col-[1/3] row-[1/3] flex min-h-0 min-w-0 flex-col">
              <TaskBeside tab={active} />
            </TabsContent>
          )}
          {active.kind === 'log' && session && (
            <TabsContent value={active.id} className="col-[1/3] row-[1/3] flex min-h-0 min-w-0 flex-col">
              <SessionLog sessionId={session.id} terminal={session.hc_terminal} />
            </TabsContent>
          )}
          {active.kind === 'file' && (
            <TabsContent key={active.id} value={active.id} className="col-[1/3] row-[1/3] grid min-h-0 min-w-0 grid-cols-subgrid grid-rows-subgrid">
              <FileEditor view={view} file={active} folder={active.worker ? active.folder : folder} controls={folder && !active.worker && (
                <Button variant={fileTree ? 'secondary' : 'muted'} size="icon-sm" className="hidden shrink-0 @lg:inline-flex"
                  aria-label={t('File explorer')} aria-pressed={fileTree} title={fileTree ? t('Hide file explorer') : t('Show file explorer')}
                  onClick={() => useUiStore.getState().toggleFileTree()}>
                  <FolderTree aria-hidden="true" />
                </Button>
              )} />
            </TabsContent>
          )}
          {/* The same tree beside every file, so that it stays as it is while the user goes from one to the next.
              A file of a worker is in another folder. */}
          {folder && (active.kind === 'files' || (active.kind === 'file' && !active.worker && fileTree)) && (
            <section key="files" role={active.kind === 'files' ? 'tabpanel' : undefined} aria-label={t('Files')}
              className={cn('min-h-0 min-w-0 flex-col px-2 pb-2', active.kind === 'files' ? 'col-[1/3] row-[1/3] flex'
                : 'col-start-2 row-start-2 hidden w-52 @lg:flex')}>
              <FileTree key={folder.path} folder={folder} view={view} />
            </section>
          )}
        </div>
      ) : openers.length > 0 ? <OpenerList openers={openers} run={run} panel={panel} /> : view === '' && (
        <Empty className="m-3">
          <EmptyHeader><EmptyDescription>{t('Open a project to see its files and changes.')}</EmptyDescription></EmptyHeader>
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
        <h2 className="mb-2 px-3 text-sm font-semibold">{t('Open in the side panel')}</h2>
        {openers.map((opener) => (
          <Button key={opener.id} variant="ghost" size="sm" className="h-9 w-full justify-start gap-2 rounded-lg text-sm font-normal" disabled={!!opener.needs} onClick={() => run(opener)}>
            <opener.Icon aria-hidden="true" className="text-muted-foreground" />
            <span className="flex-1 text-left">{t(opener.name)}</span>
            {opener.needs ? <span className="text-xs">{opener.needs}</span> : <Kbd aria-hidden="true">{opener.key.toUpperCase()}</Kbd>}
          </Button>
        ))}
      </div>
    </div>
  );
}

function TabStrip({ view, session, folder, tabs, active }: { view: string; session?: Session | null; folder: Folder | null; tabs: Tab[]; active?: Tab }) {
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
        <TabsList asChild aria-label={t('Side panel tabs')} className="flex h-auto w-max gap-1 bg-transparent p-0">
          <div ref={track}>
            {tabs.map((tab) => tab.kind === 'side' ? <SideChip key={tab.id} view={view} session={session} tab={tab} />
              : tab.kind === 'worker' ? <WorkerChip key={tab.id} view={view} tab={tab} />
              : tab.kind === 'task' ? <TaskChip key={tab.id} view={view} tab={tab} />
              : tab.kind === 'terminal' ? <TerminalChip key={tab.id} folder={folder!} tab={tab} />
              : <TabChip key={tab.id} view={view} folder={folder} tab={tab} tabs={tabs} active={active} />)}
          </div>
        </TabsList>
      </div>
      <OverlayScrollbarX target={strip} content={track} />
    </div>
  );
}

const CHIP = 'flex h-7 shrink-0 items-center rounded-full pr-0.5 transition-colors motion-reduce:transition-none hover:not-has-[[aria-selected=true]]:bg-accent has-[[aria-selected=true]]:bg-selected';
const CHIP_NAME = 'h-full max-w-40 shrink-0 select-none pr-1 whitespace-nowrap focus-visible:ring-inset aria-selected:bg-transparent';
const CHIP_CLOSE = 'group/close size-6 shrink-0 focus-visible:ring-inset focus-visible:ring-offset-0';

/** Its robot tells the state of the side chat, also while another tab is on view. */
function SideChip({ view, session, tab }: { view: string; session?: Session | null; tab: SideTab }) {
  const qc = useQueryClient();
  const { data: chat } = useSideChat(tab);
  const live = useUiStore((s) => s.statuses[tab.id]);
  const viewed = useUiStore((s) => s.viewedCompletions[tab.id]);
  const name = chat?.title ?? t('New side chat');
  return (
    <div className={CHIP}>
      <TabsTrigger value={tab.id} className={CHIP_NAME} title={t('Side chat: {name}', { name })}>
        {chat ? <StatusDot status={robotState(chat, live, viewed)} /> : <Spinner label={t('Opening the side chat')} />}
        <span className="truncate">{name}</span>
      </TabsTrigger>
      <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={t('Close {name}', { name })} title={t('Close {name}', { name })} className={CHIP_CLOSE}
        onClick={() => {
          if (chat && session) void closeSideChat(qc, session, chat);
          else usePanelStore.getState().close(view, tab.id);
        }}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Closing it leaves the worker as it is. */
function WorkerChip({ view, tab }: { view: string; tab: WorkerTab }) {
  const { data: worker } = useSideChat(tab);
  const live = useUiStore((s) => s.statuses[tab.id]);
  const viewed = useUiStore((s) => s.viewedCompletions[tab.id]);
  const name = worker?.title ?? t('Worker');
  return (
    <div className={CHIP}>
      <TabsTrigger value={tab.id} className={CHIP_NAME} title={t('Worker: {name}', { name })}>
        {worker && <StatusDot status={robotState(worker, live, viewed)} />}
        <span className="truncate">{name}</span>
      </TabsTrigger>
      <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={t('Close {name}', { name })} title={t('Close {name}', { name })} className={CHIP_CLOSE}
        onClick={() => usePanelStore.getState().close(view, tab.id)}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

function TaskBeside({ tab }: { tab: TaskTab }) {
  const { data: session } = useSideChat({ id: tab.sessionId });
  return session ? <TaskView key={tab.task.turnId} session={session} task={tab.task} /> : null;
}

/** Closing it leaves the task as it is. */
function TaskChip({ view, tab }: { view: string; tab: TaskTab }) {
  const { data: session } = useSideChat({ id: tab.sessionId });
  const name = taskName(tab.task);
  return (
    <div className={CHIP}>
      <TabsTrigger value={tab.id} className={CHIP_NAME} title={tab.task.agent?.label ?? name}>
        {session && <TaskIcon session={session} task={tab.task} />}
        <span className="truncate">{name}</span>
      </TabsTrigger>
      <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={t('Close {name}', { name })} title={t('Close {name}', { name })} className={CHIP_CLOSE}
        onClick={() => usePanelStore.getState().close(view, tab.id)}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Closing it ends all its terminals. */
function TerminalChip({ folder, tab: { id, terminals } }: { folder: Folder; tab: TerminalTab }) {
  const close = useCloseTerminal(folder);
  const [renaming, setRenaming] = useState<NamedTerminal>();
  const trigger = useRef<HTMLButtonElement>(null);
  const split = terminals.length > 1;
  const name = terminals.map(({ name }) => name).join(', ');
  return (
    <>
      <SidebarContextMenu label={t('Options for {name}', { name })} row={
        <div className={CHIP}>
          <TabsTrigger ref={trigger} value={id} className={cn(CHIP_NAME, split && 'max-w-60')} title={terminals.map(({ name, address }) => `${name} · ${address}`).join('\n')}>
            <ActionState terminals={terminals} />
            <span className="truncate">{name}</span>
          </TabsTrigger>
          <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={t('Close {name}', { name })} title={t('Close {name}', { name })} disabled={close.isPending} className={CHIP_CLOSE}
            onClick={() => terminals.forEach(({ address }) => close.mutate(address))}>
            <X aria-hidden="true" />
          </Button>
        </div>
      }>
        {terminals.map((terminal) => (
          <DropdownMenuItem key={terminal.address} onSelect={() => setRenaming(terminal)}>
            <Pencil aria-hidden="true" /> {split ? t('Rename {name}', { name: terminal.name }) : t('Rename')}
          </DropdownMenuItem>
        ))}
      </SidebarContextMenu>
      <RenameDialog open={!!renaming} title={t('Rename terminal')} initial={renaming?.name ?? ''}
        onOpenChange={() => {
          setRenaming(undefined);
          requestAnimationFrame(() => trigger.current?.focus());
        }}
        onSave={async (name) => useUiStore.getState().setTerminalName(renaming!.address, name)} />
    </>
  );
}

const TAB_ICON = { files: FolderTree, diff: FileDiff, log: FileText };
const TAB_NAME = { files: 'Files', diff: 'Diff', log: 'Log' } as const;

function FileMenu({ view, folder, tab, tabs, active, row }: { view: string; folder: Folder | null; tab: FileTab; tabs: Tab[]; active?: Tab; row: ReactElement }) {
  // A file of a worker is in the folder of the worker.
  const { data: worker } = useSideChat({ id: tab.worker ?? '', starting: !tab.worker });
  const place = tab.worker ? worker && { projectId: worker.project_id, sessionId: worker.id, path: worker.work_dir } : folder;
  const { full, inFolder } = pathsIn(place, tab.path);
  const unknown = !full.startsWith('/');
  const others = tabs.flatMap(({ kind, id }) => kind === 'file' && id !== tab.id ? [id] : []);
  /** The tabs close after the menu has given the focus back, so that it goes on from there. */
  const closing = useRef<string[]>([]);
  return (
    <SidebarContextMenu row={row} label={t('Options for {name}', { name: tab.name })} onClosed={() => {
      const ids = closing.current;
      closing.current = [];
      closeTabs(view, ids);
    }}>
      <DropdownMenuGroup>
        <DropdownMenuItem disabled={unknown} onSelect={() => copyPath(full)}>{t('Copy path')}</DropdownMenuItem>
        {inFolder && <DropdownMenuItem onSelect={() => copyPath(inFolder)}>{t('Copy relative path')}</DropdownMenuItem>}
        {place && inFolder && <DropdownMenuItem onSelect={() => void openFileChanges(place, inFolder)}>{t('Open changes')}</DropdownMenuItem>}
        {IS_MAC && <DropdownMenuItem disabled={unknown} onSelect={() => void api.absoluteFileReveal(full).catch(revealFailed)}>{t('Reveal in Finder')}</DropdownMenuItem>}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => { closing.current = [tab.id]; }}>{t('Close')}</DropdownMenuItem>
        <DropdownMenuItem disabled={!others.length} onSelect={() => {
          closing.current = others;
          if (active && others.includes(active.id)) usePanelStore.getState().select(view, tab.id);
        }}>
          {t('Close other files')}
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </SidebarContextMenu>
  );
}

function TabChip({ view, folder, tab, tabs, active }: {
  view: string;
  folder: Folder | null;
  tab: Exclude<PanelTab, SideTab | WorkerTab | TaskTab>;
  tabs: Tab[];
  active?: Tab;
}) {
  const file = tab.kind === 'file' ? tab : undefined;
  const Icon = tab.kind === 'file' ? undefined : TAB_ICON[tab.kind];
  const name = tab.kind === 'file' ? tab.name : t(TAB_NAME[tab.kind]);
  const unsaved = isUnsaved(tab);
  const keep = () => { if (file?.temporary) usePanelStore.getState().keep(view, tab.id); };
  const chip = (
    <div className={CHIP}>
      <TabsTrigger value={tab.id} className={CHIP_NAME}
        title={file && (file.temporary ? t('{path}\nDouble-click to keep this tab', { path: file.path }) : file.path)}
        onDoubleClick={keep} onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Enter' && tab === active) keep(); }}>
        {Icon ? <Icon aria-hidden="true" className="shrink-0" /> : <img src={materialFileIcon(name, false)} alt="" className={fileIcon} />}
        <span className={cn('truncate', file?.temporary && 'italic')}>{name}</span>
        {file?.worker && <>{' '}<span className="font-normal text-muted-foreground">{t('worker')}</span></>}
        {unsaved && <span className="sr-only">{t(', unsaved')}</span>}
      </TabsTrigger>
      <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={t('Close {name}', { name })} title={t('Close {name}', { name })}
        className={CHIP_CLOSE}
        onClick={() => usePanelStore.getState().close(view, tab.id)}>
        {unsaved && <span aria-hidden="true" className="size-2 rounded-full bg-current group-hover/close:hidden group-focus-visible/close:hidden" />}
        <X aria-hidden="true" className={cn(unsaved && 'hidden group-hover/close:block group-focus-visible/close:block')} />
      </Button>
    </div>
  );
  return file ? <FileMenu view={view} folder={folder} tab={file} tabs={tabs} active={active} row={chip} /> : chip;
}
