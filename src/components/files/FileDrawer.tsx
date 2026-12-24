// Shows a file, changes, Neovim or the log of a session over its conversation.
import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, SquareTerminal, X } from 'lucide-react';
import { SessionLog } from '@/components/conversation/SessionLog';
import { useDrawerWidth } from '@/components/layout/useDrawerWidth';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Folder, Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useFileStore, type DrawerItem } from '@/stores/useFileStore';
import { FileChanges } from './FileChanges';
import { FileEditor } from './FileEditor';
import { filePanelHeader } from './fileRows';

const TerminalView = lazy(() => import('@/components/terminal/TerminalView'));

export function FileDrawer({ view, session, folder, visible }: {
  /** undefined while it is not known what is on view. */
  view: string | undefined;
  session?: Session | null;
  folder: Folder | null;
  visible: boolean;
}) {
  const item = useFileStore((s) => view === undefined ? undefined : s.items[view]);
  const opened = useFileStore((s) => s.opened);
  const { area, width, covers, resizeHandle, expandButton } = useDrawerWidth('file panel', !!item);
  const panel = useRef<HTMLElement>(null);
  const openers = useRef(new Map<string, Element | null>());
  const taken = useRef(opened);
  const before = useRef<{ view?: string; item?: DrawerItem }>({});

  useEffect(() => {
    const previous = before.current;
    before.current = { view, item };
    // The message box of the session that comes on view takes the focus.
    if (view !== previous.view && document.activeElement === panel.current) panel.current?.blur();
    if (view === undefined || view !== previous.view || item || !previous.item) return;
    const opener = openers.current.get(view);
    openers.current.delete(view);
    if (document.activeElement !== document.body) return;
    const target = opener?.isConnected && opener !== document.body && !opener.closest('[inert], [hidden]')
      ? opener : document.querySelector(`[id^="composer-${view}"]`) ?? document.querySelector('main');
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }, [view, item]);

  // The drawer takes the focus when the user opens something, not when a session comes on view again.
  useEffect(() => {
    if (!opened || opened === taken.current || opened.view !== view) return;
    taken.current = opened;
    const focused = document.activeElement;
    if (!focused?.closest('[data-drawer]')) openers.current.set(view, focused);
    if (item?.kind !== 'neovim') panel.current?.focus({ preventScroll: true });
  }, [opened, view, item]);

  useEffect(() => {
    if (view === undefined || !item || !visible) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      // Esc has a meaning of its own there.
      if (event.target instanceof Element && event.target.closest('[data-slot="prompt-input"], .terminal-viewport')) return;
      event.preventDefault();
      useFileStore.getState().close(view);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [view, item, visible]);

  if (view === undefined || !item) return null;
  const name = item.kind === 'neovim' ? 'Neovim' : item.kind === 'log' ? 'Log' : item.name;
  const controls = (
    <>
      {expandButton}
      <Button variant="ghost" size="icon-sm" data-close-drawer="" aria-label={`Close ${name}`}
        title={item.kind === 'neovim' ? 'Close Neovim' : `Close ${name} (Esc)`} onClick={() => useFileStore.getState().close(view)}>
        <X aria-hidden="true" />
      </Button>
    </>
  );
  return (
    // Lies on the lines around it, so that the outline of the drawer does not double them.
    <div ref={area} className="pointer-events-none absolute -inset-[1.5px] z-10 overflow-hidden">
      <section ref={panel} data-drawer="" tabIndex={-1} aria-label={name} style={{ width }}
        className={cn('pointer-events-auto absolute inset-y-0 right-0 flex w-full min-w-0 flex-col overflow-clip border-[1.5px] border-edge bg-background outline-none motion-safe:animate-[github-detail-enter_220ms_ease-out_both]',
          !covers && 'rounded-l-xl')}>
        {resizeHandle}
        {item.kind === 'file' ? <FileEditor key={item.id} view={view} file={item} folder={folder} controls={controls} />
          : item.kind === 'changes' ? <FileChanges key={item.id} item={item} controls={controls} />
          : item.kind === 'neovim' ? <Neovim key={item.id} view={view} item={item} visible={visible} controls={controls} />
          : session && (
            <>
              <Header icon={<FileText />} name="Log" controls={controls} />
              <SessionLog sessionId={session.id} terminal={session.hc_terminal} />
            </>
          )}
      </section>
    </div>
  );
}

function Header({ icon, name, controls }: { icon: ReactNode; name: string; controls: ReactNode }) {
  return (
    <header className={cn(filePanelHeader, '[&>svg]:size-4 [&>svg]:text-muted-foreground')}>
      {icon}
      <h2 className="min-w-0 flex-1 truncate font-display text-[15px] font-extrabold">{name}</h2>
      {controls}
    </header>
  );
}

function Neovim({ view, item, visible, controls }: {
  view: string;
  item: Extract<DrawerItem, { kind: 'neovim' }>;
  visible: boolean;
  controls: ReactNode;
}) {
  const { folder, address } = item;
  const opened = useFileStore((s) => s.opened);
  const { data: terminals, isFetching } = useQuery({
    queryKey: qk.folderTerminals(folder.path), queryFn: () => api.folderTerminalList(folder),
  });
  const ended = !!terminals && !isFetching && !terminals.some((terminal) => terminal.address === address && terminal.state === 'live');
  useEffect(() => {
    if (ended) useFileStore.getState().release(view);
  }, [ended, view]);
  return (
    <>
      <Header icon={<SquareTerminal />} name="Neovim" controls={controls} />
      <Suspense fallback={<Spinner label="Opening Neovim" className="m-3 text-muted-foreground" />}>
        <TerminalView folder={folder} address={address} live visible={visible} neovim focusRequest={opened} />
      </Suspense>
    </>
  );
}
